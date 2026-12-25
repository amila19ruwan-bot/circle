package com.circle.test;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import okhttp3.Request;
import okhttp3.Response;

/* A second call while a call is going on: a small box at the top of the call page (Decline / End and answer).
   No ringing page and no ringtone, only a soft beep; the call that is going on is not touched.
   When another app is on the screen, a normal notification with the same two buttons is shown instead. */
public class WaitBox {
  static final int NOTIF = 7003;
  static final String CH = "call_waiting";
  static final Handler ui = new Handler(Looper.getMainLooper());

  static volatile String id = "";          /* the waiting call; empty = none */
  private static volatile String from = "", name = "", avatar = "", kind = "audio";
  private static volatile boolean group = false;
  private static volatile Context ctx;
  /* main thread only */
  private static View box;
  private static Activity host;
  private static boolean noted;
  private static int n;
  private static ToneGenerator tone;

  /* true = this call is waiting in the box; false = another call is already waiting there */
  static synchronized boolean offer(Context c, String callId, String callerId, String callerName, String photo, String callKind, boolean isGroup) {
    if (callId == null || callId.isEmpty() || c == null) return false;
    if (callId.equals(id)) return true;
    if (!id.isEmpty()) return false;
    ctx = c.getApplicationContext();
    from = callerId == null ? "" : callerId;
    name = callerName == null || callerName.trim().isEmpty() ? "Circle" : callerName.trim();
    avatar = photo == null ? "" : photo;
    kind = "video".equals(callKind) ? "video" : "audio";
    group = isGroup;
    id = callId;
    CallHelper.nativeSeen.add(callId); /* no other part of the app rings for it */
    ui.post(() -> { n = 0; ui.removeCallbacks(tick); tick.run(); });
    return true;
  }

  /* the caller hung up, or it was declined from the notification */
  static void cancel(String callId) {
    if (callId != null && !callId.isEmpty() && callId.equals(id)) clear();
  }

  private static void clear() {
    id = "";
    ui.post(() -> { if (id.isEmpty()) { ui.removeCallbacks(tick); hide(); } });
  }

  private static void hide() {
    if (box != null && box.getParent() instanceof ViewGroup) ((ViewGroup) box.getParent()).removeView(box);
    box = null; host = null;
    if (noted) { noted = false; try { nm().cancel(NOTIF); } catch (Exception e) { } }
    if (tone != null) { try { tone.release(); } catch (Exception e) { } tone = null; }
  }

  private static NotificationManager nm() { return (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE); }

  /* the page on the screen now: the call page, the group call page, or the app itself */
  private static Activity screen() {
    for (Activity a : new Activity[]{NativeCallScreen.inst, GroupCall.Screen.inst, MainActivity.cur})
      if (a != null && !a.isFinishing() && a.getWindow().getDecorView().hasWindowFocus()) return a;
    return null;
  }

  private static final Runnable tick = new Runnable() { public void run() {
    final String cid = id;
    if (cid.isEmpty()) { hide(); return; }
    if (CallHelper.isDone(cid)) { clear(); return; }
    if (!CallHelper.inOtherCall(cid)) { ringNormally(); return; } /* the first call ended by itself */
    if (n >= 45) { CallHelper.markDone(cid); clear(); return; }
    Activity a = screen();
    if (a != null && a != host) {
      if (box != null && box.getParent() instanceof ViewGroup) ((ViewGroup) box.getParent()).removeView(box);
      try { box = build(a); a.addContentView(box, params(a)); host = a; } catch (Exception e) { Log.w("WaitBox", "box " + e); box = null; host = null; }
      if (noted) { noted = false; nm().cancel(NOTIF); }
    } else if (a == null && !noted && (host == null || n > 0)) {
      if (host == null || host.isFinishing() || host.getWindow().getDecorView().getWindowVisibility() != View.VISIBLE) note();
    }
    if (n % 4 == 0) beep();
    if (n % 3 == 2) checkCancelled(cid);
    n++;
    ui.postDelayed(this, 1000);
  } };

  private static void beep() {
    try {
      if (tone == null) tone = new ToneGenerator(AudioManager.STREAM_VOICE_CALL, 60);
      tone.startTone(ToneGenerator.TONE_SUP_CALL_WAITING, 900);
    } catch (Exception e) { }
  }

  /* a lost "cancel" message: ask the database whether the caller already hung up */
  private static void checkCancelled(final String cid) {
    if (group) return;
    new Thread(() -> {
      try {
        Request rq = new Request.Builder()
          .url("https://" + NativeCall.HOST + "/rest/v1/call_cancels?select=call_id&call_id=eq." + java.net.URLEncoder.encode(cid, "UTF-8"))
          .header("apikey", NativeSignal.KEY).header("Authorization", "Bearer " + NativeSignal.KEY).build();
        try (Response r = NativeCall.http.newCall(rq).execute()) {
          if (r.isSuccessful() && r.body() != null && r.body().string().contains(cid)) { CallHelper.markDone(cid); cancel(cid); }
        }
      } catch (Exception e) { }
    }).start();
  }

  private static Intent ringIntent() {
    return new Intent(ctx, IncomingCallActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
      .putExtra("callId", id).putExtra("callerId", from).putExtra("callerName", name).putExtra("avatar", avatar)
      .putExtra("callKind", kind).putExtra("group", group);
  }
  private static Intent answerIntent() { return ringIntent().putExtra("autoAccept", true).putExtra("endCurrent", true); }

  private static void ringNormally() {
    final Intent full = ringIntent();
    final String cid = id, who = from, nameNow = name, kindNow = kind;
    final boolean g = group, seen = host != null || CallHelper.foreground;
    clear();
    CallHelper.lastRing = new String[]{cid, who, nameNow, kindNow};
    CallHelper.startRing(ctx);
    if (!g) { CallHelper.watchCancel(ctx, cid); CallHelper.sendRinging(ctx, who, cid); }
    if (seen) { try { ctx.startActivity(full); return; } catch (Exception e) { } }
    CallHelper.CallRingService.start(ctx, cid, who, nameNow, kindNow);
  }

  private static void decline() {
    final String cid = id; if (cid.isEmpty()) return;
    CallHelper.markDone(cid);
    if (!group) CallHelper.sendDecline(ctx, from, cid);
    clear();
  }

  private static void answer(Activity a) {
    if (id.isEmpty()) return;
    Intent i = answerIntent();
    clear();
    try { a.startActivity(i); } catch (Exception e) { Log.w("WaitBox", "answer " + e); }
  }

  /* ends the call that is going on, for "End and answer" */
  static void endCurrent(String keep) {
    clear();
    if (GroupCall.active() && !GroupCall.callId.equals(keep)) GroupCall.leave(null);
    if (NativeCall.callId != null && !NativeCall.callId.equals(keep)) NativeCallActivity.endNow();
  }

  /* ---------- how it looks ---------- */
  private static int dp(Context c, int v) { return Math.round(v * c.getResources().getDisplayMetrics().density); }
  private static GradientDrawable shape(int color, int radius) { GradientDrawable g = new GradientDrawable(); g.setColor(color); g.setCornerRadius(radius); return g; }

  private static FrameLayout.LayoutParams params(Activity a) {
    int top = 0;
    if (Build.VERSION.SDK_INT >= 23) { WindowInsets w = a.getWindow().getDecorView().getRootWindowInsets(); if (w != null) top = w.getSystemWindowInsetTop(); }
    FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(-1, -2, Gravity.TOP);
    p.setMargins(dp(a, 10), top + dp(a, 8), dp(a, 10), 0);
    return p;
  }

  private static Button button(Activity a, String t, int color) {
    Button b = new Button(a);
    b.setText(t); b.setAllCaps(false); b.setTextColor(Color.WHITE); b.setTextSize(15);
    b.setBackground(shape(color, dp(a, 23))); b.setMinHeight(dp(a, 46)); b.setMinimumHeight(dp(a, 46));
    return b;
  }

  private static View build(final Activity a) {
    LinearLayout v = new LinearLayout(a);
    v.setOrientation(LinearLayout.VERTICAL);
    v.setBackground(shape(0xF514204F, dp(a, 22)));
    v.setPadding(dp(a, 14), dp(a, 12), dp(a, 14), dp(a, 12));
    v.setElevation(dp(a, 12));
    v.setClickable(true); /* a tap on the box must not reach the call page under it */
    TextView t = new TextView(a);
    t.setText(name); t.setTextColor(Color.WHITE); t.setTextSize(18); t.setSingleLine(true); t.setEllipsize(TextUtils.TruncateAt.END);
    t.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
    TextView s = new TextView(a);
    s.setText(what()); s.setTextColor(0xFFC7D2FE); s.setTextSize(14);
    v.addView(t); v.addView(s);
    LinearLayout r = new LinearLayout(a);
    Button no = button(a, "Decline", 0xFFEF4444), yes = button(a, "End & answer", 0xFF16A34A);
    LinearLayout.LayoutParams l1 = new LinearLayout.LayoutParams(0, -2, 1f), l2 = new LinearLayout.LayoutParams(0, -2, 1f);
    l2.setMarginStart(dp(a, 10));
    r.addView(no, l1); r.addView(yes, l2);
    LinearLayout.LayoutParams lr = new LinearLayout.LayoutParams(-1, -2); lr.topMargin = dp(a, 10);
    v.addView(r, lr);
    no.setOnClickListener(x -> decline());
    yes.setOnClickListener(x -> answer(a));
    return v;
  }

  private static String what() { return group ? "Incoming group call" : "video".equals(kind) ? "Incoming video call" : "Incoming call"; }

  private static void note() {
    try {
      Notification.Builder b;
      if (Build.VERSION.SDK_INT >= 26) {
        NotificationChannel ch = new NotificationChannel(CH, "Second call during a call", NotificationManager.IMPORTANCE_HIGH);
        ch.setSound(null, null); ch.enableVibration(false); ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm().createNotificationChannel(ch);
        b = new Notification.Builder(ctx, CH);
      } else b = new Notification.Builder(ctx).setPriority(Notification.PRIORITY_HIGH);
      int f = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
      PendingIntent yes = PendingIntent.getActivity(ctx, 21, answerIntent(), f);
      PendingIntent no = PendingIntent.getBroadcast(ctx, 22, new Intent(ctx, CallActionReceiver.class).putExtra("callId", id).putExtra("callerId", from), f);
      nm().notify(NOTIF, b.setSmallIcon(R.drawable.ic_circle_mark).setContentTitle(name).setContentText(what())
        .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_PUBLIC).setOngoing(true).setShowWhen(false)
        .addAction(new Notification.Action.Builder(null, "Decline", no).build())
        .addAction(new Notification.Action.Builder(null, "End & answer", yes).build()).build());
      noted = true;
    } catch (Exception e) { Log.w("WaitBox", "note " + e); }
  }
}
