package com.circle.test;

import android.Manifest;
import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.AnimatorSet;
import android.animation.ObjectAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONArray;
import org.json.JSONObject;
import org.webrtc.AudioSource;
import org.webrtc.AudioTrack;
import org.webrtc.Camera2Enumerator;
import org.webrtc.CameraVideoCapturer;
import org.webrtc.DataChannel;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.MediaStream;
import org.webrtc.MediaStreamTrack;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.RendererCommon;
import org.webrtc.RtpParameters;
import org.webrtc.RtpReceiver;
import org.webrtc.RtpSender;
import org.webrtc.RtpTransceiver;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;
import org.webrtc.SurfaceTextureHelper;
import org.webrtc.SurfaceViewRenderer;
import org.webrtc.VideoSource;
import org.webrtc.VideoTrack;

/* Circle Live (like imo Live): one person shows their camera, friends watch, comment and send hearts.
   The server function "live" keeps the list and talks to the Cloudflare Realtime SFU.
   Host: one connection that only sends. Viewer: one connection that only receives. */
public class LiveCall {
  static final String TAG = "CircleLive";
  static final Handler ui = new Handler(Looper.getMainLooper());
  static final OkHttpClient http = new OkHttpClient.Builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).callTimeout(25, TimeUnit.SECONDS).build();

  static volatile String liveId = null;
  static volatile boolean host = false, over = true, muted = false, front = true, started = false;
  static volatile String title = "", hostName = "", hostAvatar = "";
  static volatile long t0 = 0, lastComment = 0;
  static volatile int viewers = 0, hearts = 0, peak = 0;
  static Context ctx;
  static ExecutorService work;
  static PeerConnection pc;
  static AudioSource aSrc; static AudioTrack aTrack;
  static VideoSource vSrc; static VideoTrack vTrack; static CameraVideoCapturer cam; static SurfaceTextureHelper camHelper;
  static volatile VideoTrack remoteVid;
  static final List<JSONObject> feed = new ArrayList<>();   /* the last comments / joins shown on screen */
  static final List<String> viewerNames = new ArrayList<>();

  static boolean active() { return liveId != null && !over; }

  /* ---------- server ---------- */
  static JSONObject api(JSONObject body) throws Exception {
    String tok = NativeSignal.token;
    if (tok == null && ctx != null) tok = ctx.getSharedPreferences("circle_native", 0).getString("access", null);
    Request rq = new Request.Builder()
      .url("https://" + NativeCall.HOST + "/functions/v1/live")
      .addHeader("apikey", NativeSignal.KEY).addHeader("Authorization", "Bearer " + NativeSignal.KEY)
      .addHeader("x-user-token", tok == null ? "" : tok)
      .post(RequestBody.create(body.toString(), MediaType.parse("application/json"))).build();
    try (Response r = http.newCall(rq).execute()) {
      String t = r.body() == null ? "{}" : r.body().string();
      JSONObject j = new JSONObject(t.isEmpty() ? "{}" : t);
      if (!r.isSuccessful() || j.has("error")) {
        Exception e = new Exception(j.optString("error", "error " + r.code()));
        if (j.optBoolean("retry")) throw new RetryLater(e.getMessage());
        throw e;
      }
      return j;
    }
  }
  static class RetryLater extends Exception { RetryLater(String m) { super(m); } }
  static JSONObject act(String a) throws Exception { return new JSONObject().put("action", a).put("liveId", liveId); }

  /* ---------- blocking SDP helpers (work thread) ---------- */
  static class Sync implements SdpObserver {
    final CountDownLatch l = new CountDownLatch(1); SessionDescription sd; String err;
    public void onCreateSuccess(SessionDescription d) { sd = d; l.countDown(); }
    public void onSetSuccess() { l.countDown(); }
    public void onCreateFailure(String e) { err = e; l.countDown(); }
    public void onSetFailure(String e) { err = e; l.countDown(); }
    SessionDescription await() throws Exception { if (!l.await(10, TimeUnit.SECONDS)) throw new Exception("sdp timeout"); if (err != null) throw new Exception(err); return sd; }
  }
  static SessionDescription offer(PeerConnection p) throws Exception { Sync s = new Sync(); p.createOffer(s, new MediaConstraints()); return s.await(); }
  static SessionDescription answer(PeerConnection p) throws Exception { Sync s = new Sync(); p.createAnswer(s, new MediaConstraints()); return s.await(); }
  static void setLocal(PeerConnection p, SessionDescription d) throws Exception { Sync s = new Sync(); p.setLocalDescription(s, d); s.await(); }
  static void setRemote(PeerConnection p, SessionDescription d) throws Exception { Sync s = new Sync(); p.setRemoteDescription(s, d); s.await(); }
  static SessionDescription sd(JSONObject j) { return new SessionDescription(SessionDescription.Type.fromCanonicalForm(j.optString("type")), j.optString("sdp")); }

  static PeerConnection newPc(PeerConnectionFactory f) {
    List<PeerConnection.IceServer> ice = new ArrayList<>();
    ice.add(PeerConnection.IceServer.builder("stun:stun.cloudflare.com:3478").createIceServer());
    try { for (PeerConnection.IceServer s : NativeCall.ice) if (s.urls != null && !s.urls.isEmpty() && s.urls.get(0).startsWith("turn")) ice.add(s); } catch (Exception e) { }
    PeerConnection.RTCConfiguration cfg = new PeerConnection.RTCConfiguration(ice);
    cfg.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
    cfg.bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE;
    return f.createPeerConnection(cfg, new PeerConnection.Observer() {
      public void onSignalingChange(PeerConnection.SignalingState s) { }
      public void onIceConnectionChange(PeerConnection.IceConnectionState s) {
        Log.i(TAG, "ice " + s);
        if (s == PeerConnection.IceConnectionState.CONNECTED || s == PeerConnection.IceConnectionState.COMPLETED) ui.post(() -> { Screen sc = Screen.inst; if (sc != null) sc.setWait(null); });
        if (s == PeerConnection.IceConnectionState.FAILED) ui.post(() -> { if (active()) reconnect(); });
      }
      public void onIceConnectionReceivingChange(boolean b) { }
      public void onIceGatheringChange(PeerConnection.IceGatheringState s) { }
      public void onIceCandidate(IceCandidate c) { }
      public void onIceCandidatesRemoved(IceCandidate[] cs) { }
      public void onAddStream(MediaStream s) { }
      public void onRemoveStream(MediaStream s) { }
      public void onDataChannel(DataChannel d) { }
      public void onRenegotiationNeeded() { }
      public void onAddTrack(RtpReceiver r, MediaStream[] s) { }
      public void onTrack(RtpTransceiver t) {
        MediaStreamTrack tr = t.getReceiver().track();
        if (tr instanceof VideoTrack) { remoteVid = (VideoTrack) tr; ui.post(() -> { Screen sc = Screen.inst; if (sc != null) sc.attachVideo(); }); }
      }
    });
  }

  static boolean busy() { return NativeCall.callId != null || GroupCall.active(); }

  /* ---------- host ---------- */
  static void startHost(final Context c, final String t) {
    if (active()) return;
    reset(c);
    host = true; title = t == null ? "" : t.trim();
    hostName = NativeCallActivity.myName == null ? "" : NativeCallActivity.myName;
    work.execute(() -> {
      try {
        try { if (NativeSignal.token != null) NativeCall.loadIce(NativeSignal.token); } catch (Throwable e) { }
        PeerConnectionFactory f = NativeCall.factory(ctx);
        aSrc = f.createAudioSource(new MediaConstraints());
        aTrack = f.createAudioTrack("live-audio", aSrc);
        Camera2Enumerator en = new Camera2Enumerator(ctx);
        String pick = null;
        for (String n : en.getDeviceNames()) if (en.isFrontFacing(n)) { pick = n; break; }
        if (pick == null && en.getDeviceNames().length > 0) pick = en.getDeviceNames()[0];
        if (pick == null) throw new Exception("No camera found");
        front = en.isFrontFacing(pick);
        cam = en.createCapturer(pick, null);
        camHelper = SurfaceTextureHelper.create("live-cam", NativeCall.egl.getEglBaseContext());
        vSrc = f.createVideoSource(false);
        cam.initialize(camHelper, ctx, Beauty.wrap(vSrc.getCapturerObserver()));
        /* portrait-friendly, sharper than calls: lives are watched full screen */
        cam.startCapture(1280, 720, 24);
        vTrack = f.createVideoTrack("live-video", vSrc);
        ui.post(() -> { Screen sc = Screen.inst; if (sc != null) sc.attachVideo(); });

        JSONObject s = api(new JSONObject().put("action", "start").put("title", title));
        liveId = s.getString("liveId");
        if (over) { stopQuiet(); return; }
        pc = newPc(f);
        RtpTransceiver.RtpTransceiverInit so = new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY);
        RtpTransceiver ta = pc.addTransceiver(aTrack, so);
        RtpTransceiver tv = pc.addTransceiver(vTrack, so);
        try {
          RtpSender snd = tv.getSender();
          RtpParameters p = snd.getParameters();
          for (RtpParameters.Encoding e : p.encodings) { e.maxBitrateBps = 1500000; e.maxFramerate = 24; }
          p.degradationPreference = RtpParameters.DegradationPreference.BALANCED;
          snd.setParameters(p);
        } catch (Throwable e) { }
        SessionDescription o = offer(pc); setLocal(pc, o);
        JSONArray tr = new JSONArray()
          .put(new JSONObject().put("mid", ta.getMid()).put("kind", "audio"))
          .put(new JSONObject().put("mid", tv.getMid()).put("kind", "video"));
        JSONObject r = api(act("publish").put("sdp", pc.getLocalDescription().description).put("tracks", tr));
        setRemote(pc, sd(r.getJSONObject("sessionDescription")));
        started = true; t0 = System.currentTimeMillis();
        ui.post(() -> { Screen sc = Screen.inst; if (sc != null) { sc.setWait(null); sc.paint(); } });
        tick();
      } catch (Exception e) {
        Log.w(TAG, "host " + e);
        final String m = e.getMessage();
        ui.post(() -> stop("Could not start the live: " + m));
      }
    });
  }

  /* ---------- viewer ---------- */
  static void watch(final String id, int attempt) {
    try {
      if (over || !id.equals(liveId)) return;
      try { if (NativeSignal.token != null) NativeCall.loadIce(NativeSignal.token); } catch (Throwable e) { }
      PeerConnectionFactory f = NativeCall.factory(ctx);
      /* who and what first, so the screen is not empty */
      try { JSONObject st0 = api(act("state").put("after", 0)); if (id.equals(liveId)) applyState(st0); } catch (Exception e) { }
      if (over || !id.equals(liveId)) return;
      JSONObject r = api(new JSONObject().put("action", "watch").put("liveId", id));
      if (over || !id.equals(liveId)) return;
      if (pc != null) { try { pc.close(); } catch (Exception e) { } }
      pc = newPc(f);
      if (r.has("sessionDescription")) {
        setRemote(pc, sd(r.getJSONObject("sessionDescription")));
        SessionDescription a = answer(pc); setLocal(pc, a);
        api(new JSONObject().put("action", "renegotiate").put("liveId", id).put("sdp", a.description));
      }
      if (!id.equals(liveId)) return;
      started = true; if (t0 == 0) t0 = System.currentTimeMillis();
      ui.post(() -> { Screen sc = Screen.inst; if (sc != null) sc.paint(); });
      tick();
    } catch (RetryLater e) {
      if (attempt < 6 && active() && id.equals(liveId)) { final int n = attempt + 1; ui.postDelayed(() -> { if (active() && id.equals(liveId)) work.execute(() -> watch(id, n)); }, 1500); }
      else ui.post(() -> cantWatch(id, "The live has not started yet"));
    } catch (Exception e) {
      Log.w(TAG, "watch " + e);
      final String m = e.getMessage();
      ui.post(() -> cantWatch(id, m == null ? "Could not open the live" : (m.contains("ended") ? "This live has ended" : m)));
    }
  }
  /* a live could not be opened: in the live feed, go on to the next one; otherwise close */
  static void cantWatch(String id, String msg) {
    if (over || !id.equals(liveId)) return;
    if (feedMode) { dropFromFeed(id); if (ctx != null) Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show(); switchTo(feedPos); }
    else stop(msg);
  }

  /* ---------- the live feed (TikTok style: swipe up = next live) ---------- */
  static volatile boolean feedMode = false;
  static final List<JSONObject> feedList = new ArrayList<>();
  static volatile int feedPos = 0;
  static volatile boolean feedLoading = false;
  /* the two tabs at the top, like TikTok: Friends / All */
  static volatile boolean friendsTab = false;
  static void setTab(boolean friends) {
    if (friendsTab == friends && feedSize() > 0) return;
    friendsTab = friends;
    synchronized (feedList) { feedList.clear(); } feedPos = 0;
    Screen sc = Screen.inst; if (sc != null) { sc.paint(); sc.setWait("Loading\u2026"); }
    refreshFeed(null, true);
  }

  static JSONObject feedAt(int i) { synchronized (feedList) { return i >= 0 && i < feedList.size() ? feedList.get(i) : null; } }
  static int feedSize() { synchronized (feedList) { return feedList.size(); } }
  static void dropFromFeed(String id) {
    synchronized (feedList) { for (int i = 0; i < feedList.size(); i++) if (id.equals(feedList.get(i).optString("liveId"))) { feedList.remove(i); if (i < feedPos) feedPos--; break; } }
  }
  /* the list of lives from the server; new ones are added at the end (the order already seen stays) */
  static void refreshFeed(final String startId, final boolean openFirst) {
    if (work == null || (feedLoading && !openFirst)) return;
    feedLoading = true;
    work.execute(() -> {
      try {
        JSONArray ls = api(new JSONObject().put("action", "list")).optJSONArray("lives");
        synchronized (feedList) {
          java.util.Set<String> have = new java.util.HashSet<>();
          for (JSONObject o : feedList) have.add(o.optString("liveId"));
          for (int i = 0; ls != null && i < ls.length(); i++) {
            JSONObject o = ls.getJSONObject(i);
            if (friendsTab && !o.optBoolean("friend")) continue;
            if (!have.contains(o.optString("liveId"))) feedList.add(o);
          }
          if (startId != null && !startId.isEmpty()) {
            int at = -1;
            for (int i = 0; i < feedList.size(); i++) if (startId.equals(feedList.get(i).optString("liveId"))) at = i;
            if (at < 0) { feedList.add(0, new JSONObject().put("liveId", startId)); at = 0; }
            feedPos = at;
          }
        }
      } catch (Exception e) { Log.w(TAG, "feed " + e); }
      feedLoading = false;
      if (openFirst) ui.post(() -> { if (over) return; switchTo(feedPos); });
      else ui.post(() -> { Screen sc = Screen.inst; if (sc != null) sc.paint(); });
    });
  }
  static final Runnable FEED_REFRESH = new Runnable() { public void run() { if (over || !feedMode) return; refreshFeed(null, false); ui.postDelayed(this, 20000); } };

  /* show live number "pos" of the feed (leaves the one on screen) */
  static void switchTo(int pos) {
    if (over) return;
    int n = feedSize();
    if (n == 0) {
      final String old0 = liveId;
      if (old0 != null) { ui.removeCallbacks(TICK); new Thread(() -> { try { api(new JSONObject().put("action", "leave").put("liveId", old0)); } catch (Exception e) { } }).start(); }
      liveId = null; started = false; remoteVid = null; synchronized (feed) { feed.clear(); }
      if (work != null) work.execute(() -> { try { if (pc != null) pc.close(); } catch (Exception e) { } pc = null; });
      Screen sc = Screen.inst; if (sc != null) { sc.setWait(null); sc.showEmpty(true); sc.paint(); }
      return;
    }
    if (pos >= n) pos = n - 1;
    if (pos < 0) pos = 0;
    feedPos = pos;
    JSONObject it = feedAt(pos);
    final String id = it.optString("liveId");
    final String old = liveId;
    if (id.equals(old) && started) return;
    ui.removeCallbacks(TICK); ui.removeCallbacks(HEART_FLUSH);
    final int hb = heartBuf; heartBuf = 0;
    if (old != null && !old.equals(id)) new Thread(() -> {
      try { if (hb > 0) api(new JSONObject().put("action", "heart").put("liveId", old).put("count", hb)); } catch (Exception e) { }
      try { api(new JSONObject().put("action", "leave").put("liveId", old)); } catch (Exception e) { }
    }).start();
    liveId = id; started = false; t0 = 0; lastComment = 0; viewers = 0; hearts = 0; gen = ""; reconnects = 0;
    JSONObject h = it.optJSONObject("host");
    hostName = h == null ? "" : h.optString("name", ""); hostAvatar = h == null ? "" : h.optString("avatar", "");
    title = it.optString("title", "");
    remoteVid = null;
    synchronized (feed) { feed.clear(); }
    Screen sc = Screen.inst;
    if (sc != null) { sc.showEmpty(false); sc.setWait("Opening the live\u2026"); sc.paint(); }
    work.execute(() -> {
      try { if (pc != null) pc.close(); } catch (Exception e) { }
      pc = null;
      watch(id, 0);
    });
  }
  static void next() {
    if (feedPos + 1 < feedSize()) { switchTo(feedPos + 1); if (feedPos + 3 >= feedSize()) refreshFeed(null, false); }
    else { refreshFeed(null, false); if (ctx != null) Toast.makeText(ctx, "No more lives right now", Toast.LENGTH_SHORT).show(); }
  }
  static void prev() { if (feedPos > 0) switchTo(feedPos - 1); }

  /* the connection broke (wifi <-> mobile data): viewers join again; the host starts a fresh publish */
  static volatile int reconnects = 0;
  static void reconnect() {
    if (!active() || work == null || reconnects >= 3) return;
    reconnects++;
    Screen sc = Screen.inst; if (sc != null) sc.setWait("Reconnecting\u2026");
    if (!host) { final String id = liveId; work.execute(() -> watch(id, 0)); return; }
    work.execute(() -> {
      try {
        PeerConnectionFactory f = NativeCall.factory(ctx);
        try { if (pc != null) pc.close(); } catch (Exception e) { }
        api(act("restart"));
        pc = newPc(f);
        RtpTransceiver.RtpTransceiverInit so = new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY);
        RtpTransceiver ta = pc.addTransceiver(aTrack, so);
        RtpTransceiver tv = pc.addTransceiver(vTrack, so);
        SessionDescription o = offer(pc); setLocal(pc, o);
        JSONArray tr = new JSONArray()
          .put(new JSONObject().put("mid", ta.getMid()).put("kind", "audio"))
          .put(new JSONObject().put("mid", tv.getMid()).put("kind", "video"));
        JSONObject r = api(act("publish").put("sdp", pc.getLocalDescription().description).put("tracks", tr));
        setRemote(pc, sd(r.getJSONObject("sessionDescription")));
        ui.post(() -> { Screen s2 = Screen.inst; if (s2 != null) s2.setWait(null); });
      } catch (Exception e) { ui.post(() -> stop("Connection lost")); }
    });
  }

  /* ---------- every 2 seconds: viewers, comments, hearts ---------- */
  static final Runnable TICK = LiveCall::tick;
  static void tick() {
    if (!active() || work == null) return;
    work.execute(() -> {
      try {
        final String tid = liveId;
        JSONObject st = api(act("state").put("after", lastComment));
        if (!active() || !tid.equals(liveId)) return;
        applyState(st);
        if (st.optBoolean("ended") && !host) { final String eid = liveId; ui.post(() -> cantWatch(eid, "The live has ended")); return; }
      } catch (Exception e) { Log.w(TAG, "tick " + e); }
      ui.removeCallbacks(TICK); ui.postDelayed(TICK, 2000);
    });
  }
  static volatile String gen = "";
  static void applyState(JSONObject st) throws Exception {
    /* viewer: the host reconnected (new connection on the server): join again */
    String g = st.optString("gen", "");
    if (!host && started && !g.isEmpty() && !gen.isEmpty() && !g.equals(gen) && st.optBoolean("ready")) {
      gen = g; reconnects = 0;
      ui.post(() -> { Screen sc = Screen.inst; if (sc != null) sc.setWait("Reconnecting\u2026"); });
      final String wid = liveId;
      work.execute(() -> watch(wid, 0));
    }
    if (!g.isEmpty() && (gen.isEmpty() || !started)) gen = g;
    viewers = st.optInt("viewers", viewers);
    if (viewers > peak) peak = viewers;
    int oldHearts = hearts;
    hearts = st.optInt("hearts", hearts);
    JSONObject h = st.optJSONObject("host");
    if (h != null) { hostName = h.optString("name", hostName); hostAvatar = h.optString("avatar", ""); }
    if (title.isEmpty()) title = st.optString("title", "");
    if (t0 == 0 && st.has("startedAt")) { try { t0 = java.time.Instant.parse(st.optString("startedAt").replace("+00:00", "Z")).toEpochMilli(); } catch (Throwable e) { } }
    JSONArray vl = st.optJSONArray("viewerList");
    if (vl != null) { synchronized (viewerNames) { viewerNames.clear(); for (int i = 0; i < vl.length(); i++) viewerNames.add(vl.getJSONObject(i).optString("name")); } }
    JSONArray cs = st.optJSONArray("comments");
    int newHearts = 0;
    String me = NativeSignal.userId;
    if (cs != null) synchronized (feed) {
      for (int i = 0; i < cs.length(); i++) {
        JSONObject c = cs.getJSONObject(i);
        long id = c.optLong("id");
        if (id <= lastComment) continue;
        lastComment = id;
        if ("heart".equals(c.optString("kind"))) {
          JSONObject u = c.optJSONObject("user");
          /* my own hearts already floated when I tapped */
          if (u == null || me == null || !me.equals(u.optString("id"))) newHearts += Math.max(1, Math.min(5, Integer.parseInt(c.optString("body", "1").replaceAll("[^0-9]", "0"))));
          continue;
        }
        feed.add(c);
      }
      while (feed.size() > 30) feed.remove(0);
    }
    final int nh = Math.min(newHearts, 12);
    ui.post(() -> { Screen sc = Screen.inst; if (sc != null) { sc.paint(); for (int i = 0; i < nh; i++) ui.postDelayed(sc::floatHeart, i * 140L); } });
  }

  /* ---------- actions ---------- */
  static void comment(final String text) {
    if (!active() || text == null || text.trim().isEmpty()) return;
    work.execute(() -> { try { api(act("comment").put("text", text.trim())); ui.removeCallbacks(TICK); tick(); } catch (Exception e) { ui.post(() -> Toast.makeText(ctx, "Could not send", Toast.LENGTH_SHORT).show()); } });
  }
  static volatile int heartBuf = 0;
  static final Runnable HEART_FLUSH = () -> {
    final int n = heartBuf; heartBuf = 0;
    if (n <= 0 || !active() || work == null) return;
    work.execute(() -> { try { api(act("heart").put("count", n)); } catch (Exception e) { } });
  };
  static void heart() {
    if (!active()) return;
    heartBuf++;
    ui.removeCallbacks(HEART_FLUSH); ui.postDelayed(HEART_FLUSH, 700);
  }
  static void toggleMute() { muted = !muted; if (aTrack != null) aTrack.setEnabled(!muted); }
  static volatile boolean flipping = false;
  static void flip() {
    if (cam == null || flipping) return;
    flipping = true;
    CameraVideoCapturer.CameraSwitchHandler h = new CameraVideoCapturer.CameraSwitchHandler() {
      public void onCameraSwitchDone(boolean f) { front = f; flipping = false; ui.post(() -> { Screen sc = Screen.inst; if (sc != null) sc.paint(); }); }
      public void onCameraSwitchError(String e) { flipping = false; }
    };
    String to = ctx == null ? null : NativeCall.otherCam(ctx, !front);
    try { if (to != null) cam.switchCamera(h, to); else cam.switchCamera(h); } catch (Exception e) { flipping = false; }
  }

  static void reset(Context c) {
    ctx = c.getApplicationContext();
    over = false; started = false; muted = false; front = true; reconnects = 0; feedMode = false; feedPos = 0;
    synchronized (feedList) { feedList.clear(); }
    t0 = 0; lastComment = 0; gen = ""; viewers = 0; hearts = 0; peak = 0; heartBuf = 0;
    title = ""; hostName = ""; hostAvatar = ""; remoteVid = null; liveId = null;
    synchronized (feed) { feed.clear(); } synchronized (viewerNames) { viewerNames.clear(); }
    work = Executors.newSingleThreadExecutor();
    NativeCall.audioMode(ctx, true);
    try {
      androidx.core.content.ContextCompat.startForegroundService(ctx, new Intent(ctx, CallService.class).putExtra("name", "Circle Live").putExtra("video", true).putExtra("live", true));
    } catch (Exception e) { }
  }

  static void stop(String msg) {
    if (over) return;
    over = true;
    final String id = liveId; final boolean wasHost = host;
    final int pk = peak, hs = hearts;
    final ExecutorService w = work;
    ui.removeCallbacks(TICK); ui.removeCallbacks(HEART_FLUSH); ui.removeCallbacks(FEED_REFRESH);
    if (ctx != null) {
      String m = msg;
      if (wasHost && started && m == null) m = "Live ended \u00B7 " + pk + " watched at most \u00B7 " + hs + " \u2764";
      if (m != null) try { Toast.makeText(ctx, m, Toast.LENGTH_LONG).show(); } catch (Exception e) { }
    }
    final int hb = heartBuf; heartBuf = 0;
    if (id != null) new Thread(() -> {
      try { if (!wasHost && hb > 0) api(new JSONObject().put("action", "heart").put("liveId", id).put("count", hb)); } catch (Exception e) { }
      try { api(new JSONObject().put("action", wasHost ? "end" : "leave").put("liveId", id)); } catch (Exception e) { }
    }).start();
    if (w != null) w.execute(() -> { stopQuiet(); w.shutdown(); });
    else stopQuiet();
    try { NativeCall.audioRestore(ctx); } catch (Exception e) { }
    try { ctx.stopService(new Intent(ctx, CallService.class)); } catch (Exception e) { }
    Screen sc = Screen.inst; if (sc != null) sc.finish();
    liveId = null;
  }
  static void stopQuiet() {
    try { if (cam != null) { cam.stopCapture(); cam.dispose(); } } catch (Exception e) { }
    cam = null;
    try { if (pc != null) pc.close(); } catch (Exception e) { }
    pc = null; remoteVid = null;
    try { if (vSrc != null) vSrc.dispose(); } catch (Exception e) { } vSrc = null; vTrack = null;
    try { if (aSrc != null) aSrc.dispose(); } catch (Exception e) { } aSrc = null; aTrack = null;
    try { if (camHelper != null) camHelper.dispose(); } catch (Exception e) { } camHelper = null;
  }

  /* ================= the live screen ================= */
  public static class Screen extends Activity {
    static Screen inst;
    SurfaceViewRenderer video;
    VideoTrack shown;
    TextView nameV, liveV, countV, timeV, waitV, titleV, muteB, flipB, beautyB, tabFriends, tabAll, hintV;
    LinearLayout whoBox, emptyV, barV; View coverV;
    TextView emptyMsg;
    ImageView avV;
    LinearLayout commentsV;
    EditText input;
    FrameLayout root;
    final Random rnd = new Random();
    String photoUrl = "";

    int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }
    GradientDrawable pill(int color, float r) { GradientDrawable g = new GradientDrawable(); g.setColor(color); g.setCornerRadius(dp(r)); return g; }
    TextView label(String t, float sp, int color, boolean bold) {
      TextView v = new TextView(this); v.setText(t); v.setTextColor(color); v.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
      if (bold) v.setTypeface(Typeface.DEFAULT_BOLD);
      v.setShadowLayer(dp(2), 0, dp(1), 0x99000000);
      return v;
    }
    TextView roundBtn(String t, int bg, float sp) {
      TextView b = label(t, sp, 0xFFFFFFFF, true);
      b.setGravity(Gravity.CENTER); b.setBackground(pill(bg, 26)); b.setShadowLayer(0, 0, 0, 0);
      return b;
    }

    @Override protected void onCreate(Bundle b) {
      super.onCreate(b);
      inst = this;
      getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
      if (Build.VERSION.SDK_INT >= 21) { getWindow().setStatusBarColor(0xFF000000); getWindow().setNavigationBarColor(0xFF000000); }
      NativeCall.factory(getApplicationContext());

      root = new FrameLayout(this);
      root.setBackgroundColor(0xFF000000);
      root.setFitsSystemWindows(true);
      video = new SurfaceViewRenderer(this);
      video.init(NativeCall.egl.getEglBaseContext(), null);
      video.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL);
      video.setEnableHardwareScaler(true);
      root.addView(video, new FrameLayout.LayoutParams(-1, -1));
      /* double tap the picture: a heart */
      final android.view.GestureDetector gd = new android.view.GestureDetector(this, new android.view.GestureDetector.SimpleOnGestureListener() {
        @Override public boolean onDoubleTap(android.view.MotionEvent e) { if (!host) { heart(); floatHeart(); } return true; }
        @Override public boolean onSingleTapConfirmed(android.view.MotionEvent e) { hideKeyboard(); return true; }
        @Override public boolean onDown(android.view.MotionEvent e) { return true; }
        @Override public boolean onFling(android.view.MotionEvent e1, android.view.MotionEvent e2, float vx, float vy) {
          if (!feedMode || e1 == null || e2 == null) return false;
          float dy = e2.getY() - e1.getY(), dx = e2.getX() - e1.getX();
          if (Math.abs(dy) < dp(70) || Math.abs(dy) < Math.abs(dx)) return false;
          hideKeyboard();
          if (dy < 0) { if (feedPos + 1 < feedSize()) slide(true); next(); }
          else { if (feedPos > 0) slide(false); prev(); }
          return true;
        }
      });
      coverV = new View(this); coverV.setBackgroundColor(0xFF000000); coverV.setVisibility(View.GONE);
      root.addView(coverV, new FrameLayout.LayoutParams(-1, -1));
      View tapLayer = new View(this);
      tapLayer.setOnTouchListener((v, e) -> gd.onTouchEvent(e));
      root.addView(tapLayer, new FrameLayout.LayoutParams(-1, -1));

      /* soft dark fade top and bottom so text is readable on any picture */
      View topShade = new View(this);
      topShade.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0x99000000, 0x00000000}));
      root.addView(topShade, new FrameLayout.LayoutParams(-1, dp(140), Gravity.TOP));
      View botShade = new View(this);
      botShade.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP, new int[]{0xB3000000, 0x00000000}));
      root.addView(botShade, new FrameLayout.LayoutParams(-1, dp(320), Gravity.BOTTOM));

      /* ---- top bar: photo, name, LIVE, viewers, close ---- */
      LinearLayout topWrap = new LinearLayout(this); topWrap.setOrientation(LinearLayout.VERTICAL);
      if (feedMode) {
        LinearLayout tabs = new LinearLayout(this); tabs.setOrientation(LinearLayout.HORIZONTAL); tabs.setGravity(Gravity.CENTER);
        tabs.setPadding(0, dp(8), 0, 0);
        tabFriends = label("Friends", 17, 0xFFFFFFFF, true); tabFriends.setPadding(dp(14), dp(6), dp(14), dp(6));
        tabAll = label("All", 17, 0xFFFFFFFF, true); tabAll.setPadding(dp(14), dp(6), dp(14), dp(6));
        View bar1 = new View(this); bar1.setBackgroundColor(0x80FFFFFF);
        tabs.addView(tabFriends); tabs.addView(bar1, new LinearLayout.LayoutParams(dp(1), dp(14))); tabs.addView(tabAll);
        tabFriends.setOnClickListener(v -> setTab(true));
        tabAll.setOnClickListener(v -> setTab(false));
        topWrap.addView(tabs, new LinearLayout.LayoutParams(-1, -2));
      }
      LinearLayout top = new LinearLayout(this);
      top.setOrientation(LinearLayout.HORIZONTAL); top.setGravity(Gravity.CENTER_VERTICAL);
      top.setPadding(dp(12), dp(10), dp(12), dp(10));
      LinearLayout who = new LinearLayout(this); whoBox = who;
      who.setOrientation(LinearLayout.HORIZONTAL); who.setGravity(Gravity.CENTER_VERTICAL);
      who.setBackground(pill(0x66000000, 22)); who.setPadding(dp(4), dp(4), dp(12), dp(4));
      avV = new ImageView(this); avV.setScaleType(ImageView.ScaleType.CENTER_CROP);
      GradientDrawable avBg = new GradientDrawable(); avBg.setShape(GradientDrawable.OVAL); avBg.setColor(0xFF4B63FF); avV.setBackground(avBg);
      avV.setClipToOutline(true); avV.setOutlineProvider(new android.view.ViewOutlineProvider() { public void getOutline(View v, android.graphics.Outline o) { o.setOval(0, 0, v.getWidth(), v.getHeight()); } });
      who.addView(avV, new LinearLayout.LayoutParams(dp(36), dp(36)));
      LinearLayout nm = new LinearLayout(this); nm.setOrientation(LinearLayout.VERTICAL); nm.setPadding(dp(8), 0, 0, 0);
      nameV = label("", 14, 0xFFFFFFFF, true); nameV.setMaxLines(1); nameV.setMaxWidth(dp(150)); nameV.setEllipsize(android.text.TextUtils.TruncateAt.END);
      timeV = label("", 11, 0xCCFFFFFF, false);
      nm.addView(nameV); nm.addView(timeV);
      who.addView(nm);
      top.addView(who);
      View sp = new View(this); top.addView(sp, new LinearLayout.LayoutParams(0, 1, 1f));
      liveV = roundBtn("LIVE", 0xFFE11D48, 12); liveV.setPadding(dp(10), dp(4), dp(10), dp(4)); liveV.setBackground(pill(0xFFE11D48, 6));
      top.addView(liveV);
      countV = roundBtn("\uD83D\uDC41 0", 0x66000000, 12); countV.setPadding(dp(10), dp(4), dp(10), dp(4)); countV.setBackground(pill(0x66000000, 6));
      LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(-2, -2); clp.leftMargin = dp(6);
      top.addView(countV, clp);
      countV.setOnClickListener(v -> showViewers());
      TextView close = roundBtn("\u2715", 0x66000000, 16);
      LinearLayout.LayoutParams xlp = new LinearLayout.LayoutParams(dp(36), dp(36)); xlp.leftMargin = dp(8);
      top.addView(close, xlp);
      close.setOnClickListener(v -> askClose());
      topWrap.addView(top, new LinearLayout.LayoutParams(-1, -2));
      root.addView(topWrap, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));

      titleV = label("", 14, 0xFFFFFFFF, true);
      titleV.setBackground(pill(0x55000000, 10)); titleV.setPadding(dp(10), dp(4), dp(10), dp(4)); titleV.setVisibility(View.GONE);
      FrameLayout.LayoutParams tlp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START); tlp.topMargin = dp(feedMode ? 104 : 64); tlp.leftMargin = dp(12);
      root.addView(titleV, tlp);

      waitV = label("", 16, 0xFFFFFFFF, true); waitV.setGravity(Gravity.CENTER);
      root.addView(waitV, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

      /* ---- bottom: comments, then the controls ---- */
      LinearLayout bottom = new LinearLayout(this);
      bottom.setOrientation(LinearLayout.VERTICAL);
      bottom.setPadding(dp(12), 0, dp(12), dp(12));
      commentsV = new LinearLayout(this); commentsV.setOrientation(LinearLayout.VERTICAL);
      bottom.addView(commentsV, new LinearLayout.LayoutParams(dp(290), -2));

      LinearLayout bar = new LinearLayout(this);
      bar.setOrientation(LinearLayout.HORIZONTAL); bar.setGravity(Gravity.CENTER_VERTICAL);
      bar.setPadding(0, dp(10), 0, 0);
      input = new EditText(this);
      input.setHint(host ? "Reply to your viewers\u2026" : "Say something\u2026");
      input.setHintTextColor(0xB3FFFFFF); input.setTextColor(0xFFFFFFFF); input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
      input.setSingleLine(true); input.setImeOptions(EditorInfo.IME_ACTION_SEND); input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
      input.setFilters(new android.text.InputFilter[]{ new android.text.InputFilter.LengthFilter(200) });
      input.setBackground(pill(0x59000000, 22)); input.setPadding(dp(16), dp(10), dp(16), dp(10));
      input.setOnEditorActionListener((v, id, e) -> { if (id == EditorInfo.IME_ACTION_SEND || (e != null && e.getKeyCode() == KeyEvent.KEYCODE_ENTER)) { send(); return true; } return false; });
      bar.addView(input, new LinearLayout.LayoutParams(0, dp(44), 1f));
      TextView sendB = roundBtn("\u27A4", 0xFF2468FF, 16);
      bar.addView(sendB, lp44());
      sendB.setOnClickListener(v -> send());
      if (host) {
        flipB = roundBtn("\u27F3", 0x66000000, 20); bar.addView(flipB, lp44()); flipB.setOnClickListener(v -> flip());
        muteB = roundBtn("\uD83C\uDF99", 0x66000000, 18); bar.addView(muteB, lp44()); muteB.setOnClickListener(v -> { toggleMute(); paint(); });
        beautyB = roundBtn("\u2728", 0x66000000, 18); bar.addView(beautyB, lp44());
        beautyB.setOnClickListener(v -> { int lv = Beauty.cycle(); Toast.makeText(this, lv == 0 ? "Beauty off" : "Beauty " + lv, Toast.LENGTH_SHORT).show(); paint(); });
      } else {
        TextView heartB = roundBtn("\u2764", 0xFFE11D48, 18);
        bar.addView(heartB, lp44());
        heartB.setOnClickListener(v -> { heart(); floatHeart(); });
      }
      bottom.addView(bar, new LinearLayout.LayoutParams(-1, -2));
      root.addView(bottom, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
      barV = bar;

      if (feedMode) {
        /* Go Live from the feed */
        TextView go = roundBtn("\u25CF  Go Live", 0xFFE11D48, 13); go.setPadding(dp(14), dp(8), dp(14), dp(8)); go.setBackground(pill(0xFFE11D48, 18));
        FrameLayout.LayoutParams glp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.END); glp.topMargin = dp(feedMode ? 104 : 64); glp.rightMargin = dp(12);
        root.addView(go, glp);
        go.setOnClickListener(v -> goLiveFromFeed());
        /* nobody live */
        emptyV = new LinearLayout(this); emptyV.setOrientation(LinearLayout.VERTICAL); emptyV.setGravity(Gravity.CENTER);
        emptyV.setPadding(dp(30), 0, dp(30), 0);
        TextView ic = label("\uD83D\uDCFA", 54, 0xFFFFFFFF, false); ic.setGravity(Gravity.CENTER);
        emptyMsg = label("", 17, 0xFFFFFFFF, true); emptyMsg.setGravity(Gravity.CENTER);
        TextView sub = label("Be the first one: go live now", 14, 0xB3FFFFFF, false); sub.setGravity(Gravity.CENTER);
        TextView go2 = roundBtn("\u25CF  Go Live", 0xFFE11D48, 16); go2.setPadding(dp(26), dp(12), dp(26), dp(12)); go2.setBackground(pill(0xFFE11D48, 24));
        go2.setOnClickListener(v -> goLiveFromFeed());
        emptyV.addView(ic); emptyV.addView(emptyMsg);
        LinearLayout.LayoutParams sl = new LinearLayout.LayoutParams(-2, -2); sl.topMargin = dp(6); emptyV.addView(sub, sl);
        LinearLayout.LayoutParams gl = new LinearLayout.LayoutParams(-2, -2); gl.topMargin = dp(20); emptyV.addView(go2, gl);
        emptyV.setVisibility(View.GONE);
        root.addView(emptyV, new FrameLayout.LayoutParams(-1, -1));
        /* first time: show that swiping up opens more lives */
        hintV = label("\u2303  Swipe up for the next live", 13, 0xFFFFFFFF, true); hintV.setBackground(pill(0x66000000, 14)); hintV.setPadding(dp(12), dp(6), dp(12), dp(6)); hintV.setVisibility(View.GONE);
        FrameLayout.LayoutParams hl = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER); hl.topMargin = dp(120);
        root.addView(hintV, hl);
      }

      setContentView(root);
      setWait(host ? "Starting your live\u2026" : (feedMode ? "Loading\u2026" : "Opening the live\u2026"));
      attachVideo();
      paint();
      ui.post(clock);

      /* start once camera + mic are allowed (host) */
      Intent in = getIntent();
      String mode = in == null ? null : in.getStringExtra("mode");
      if ("host".equals(mode) && !active()) {
        if (needPerms()) requestPermissions(new String[]{ Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO }, 91);
        else startHost(this, in.getStringExtra("title"));
      }
    }
    LinearLayout.LayoutParams lp44() { LinearLayout.LayoutParams l = new LinearLayout.LayoutParams(dp(44), dp(44)); l.leftMargin = dp(8); return l; }
    boolean needPerms() {
      return Build.VERSION.SDK_INT >= 23 && (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED
        || checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED);
    }
    @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) {
      super.onRequestPermissionsResult(code, p, r);
      if (code != 91) return;
      if (needPerms()) { Toast.makeText(this, "Allow the camera and microphone to go live", Toast.LENGTH_LONG).show(); finish(); return; }
      startHost(this, getIntent().getStringExtra("title"));
    }

    final Runnable clock = new Runnable() { public void run() {
      if (inst != Screen.this) return;
      if (t0 > 0 && started) { long s = (System.currentTimeMillis() - t0) / 1000; timeV.setText(String.format(java.util.Locale.US, "%d:%02d", s / 60, s % 60) + (hearts > 0 ? "  \u2764 " + hearts : "")); }
      ui.postDelayed(this, 1000);
    } };

    void attachVideo() {
      VideoTrack t = host ? vTrack : remoteVid;
      if (t == shown || video == null) return;
      try { if (shown != null) shown.removeSink(video); } catch (Exception e) { }
      shown = t;
      if (t != null) t.addSink(video); else { try { video.clearImage(); } catch (Exception e) { } }
      video.setMirror(host && front);
    }
    void setWait(String t) {
      if (waitV == null) return;
      waitV.setText(t == null ? "" : t); waitV.setVisibility(t == null ? View.GONE : View.VISIBLE);
      if (coverV != null && feedMode) {
        if (t != null) { coverV.animate().cancel(); coverV.setAlpha(1f); coverV.setVisibility(View.VISIBLE); }
        else coverV.animate().alpha(0f).setDuration(250).withEndAction(() -> coverV.setVisibility(View.GONE)).start();
      }
      if (t == null && hintV != null && feedSize() > 1 && !hintShown) {
        hintShown = true; hintV.setVisibility(View.VISIBLE); hintV.setAlpha(1f);
        hintV.animate().alpha(0f).setStartDelay(2500).setDuration(600).withEndAction(() -> hintV.setVisibility(View.GONE)).start();
      }
    }
    boolean hintShown = false;
    void showEmpty(boolean on) {
      if (emptyV == null) return;
      emptyMsg.setText(friendsTab ? "None of your friends are live right now" : "Nobody is live right now");
      emptyV.setVisibility(on ? View.VISIBLE : View.GONE);
      if (on) setWait(null);
      if (barV != null) barV.setVisibility(on ? View.GONE : View.VISIBLE);
      paint();
    }
    /* the picture slides away like TikTok, then the next live opens */
    void slide(boolean up) {
      if (root == null) return;
      final View snap = new View(this); snap.setBackgroundColor(0xFF000000);
      root.addView(snap, 2, new FrameLayout.LayoutParams(-1, -1));
      snap.setTranslationY(up ? root.getHeight() : -root.getHeight());
      snap.animate().translationY(0).setDuration(220).withEndAction(() -> root.removeView(snap)).start();
    }
    void goLiveFromFeed() {
      final Context app = getApplicationContext();
      stop(null);
      ui.postDelayed(() -> openHost(app, ""), 400);
    }

    void paint() {
      if (inst != this) return;
      attachVideo();
      if (video != null) video.setMirror(host && front);
      if (tabFriends != null) {
        tabFriends.setAlpha(friendsTab ? 1f : 0.6f); tabAll.setAlpha(friendsTab ? 0.6f : 1f);
        tabFriends.setPaintFlags(friendsTab ? (tabFriends.getPaintFlags() | android.graphics.Paint.UNDERLINE_TEXT_FLAG) : (tabFriends.getPaintFlags() & ~android.graphics.Paint.UNDERLINE_TEXT_FLAG));
        tabAll.setPaintFlags(!friendsTab ? (tabAll.getPaintFlags() | android.graphics.Paint.UNDERLINE_TEXT_FLAG) : (tabAll.getPaintFlags() & ~android.graphics.Paint.UNDERLINE_TEXT_FLAG));
      }
      boolean none = !host && liveId == null;
      if (whoBox != null) whoBox.setVisibility(none ? View.INVISIBLE : View.VISIBLE);
      countV.setVisibility(none ? View.GONE : View.VISIBLE);
      nameV.setText(host ? "You are live" : (hostName.isEmpty() ? "Live" : hostName));
      countV.setText("\uD83D\uDC41 " + viewers);
      liveV.setVisibility(started ? View.VISIBLE : View.GONE);
      if (title != null && !title.isEmpty()) { titleV.setText(title); titleV.setVisibility(View.VISIBLE); } else titleV.setVisibility(View.GONE);
      if (muteB != null) muteB.setBackground(pill(muted ? 0xFFE11D48 : 0x66000000, 26));
      if (beautyB != null) beautyB.setBackground(pill(Beauty.level > 0 ? 0xFF7A5CFF : 0x66000000, 26));
      String av = host ? NativeCall.myAvatar : hostAvatar;
      if (av != null && !av.isEmpty() && !av.equals(photoUrl)) loadPhoto(av);
      else if ((av == null || av.isEmpty()) && !photoUrl.isEmpty()) { photoUrl = ""; avV.setImageDrawable(null); }
      /* comments: the newest 7, oldest at the top */
      commentsV.removeAllViews();
      List<JSONObject> list;
      synchronized (feed) { list = new ArrayList<>(feed.subList(Math.max(0, feed.size() - 7), feed.size())); }
      for (JSONObject c : list) {
        JSONObject u = c.optJSONObject("user");
        String n = u == null ? "Friend" : u.optString("name", "Friend");
        SpannableStringBuilder s = new SpannableStringBuilder();
        s.append(n);
        s.setSpan(new StyleSpan(Typeface.BOLD), 0, n.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        s.setSpan(new ForegroundColorSpan("join".equals(c.optString("kind")) ? 0xFF93C5FD : 0xFFFDE68A), 0, n.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        s.append("join".equals(c.optString("kind")) ? " joined" : "  " + c.optString("body"));
        TextView v = label("", 14, 0xFFFFFFFF, false);
        v.setText(s); v.setBackground(pill(0x40000000, 12)); v.setPadding(dp(10), dp(5), dp(10), dp(5));
        LinearLayout.LayoutParams l = new LinearLayout.LayoutParams(-2, -2); l.topMargin = dp(4);
        commentsV.addView(v, l);
      }
    }

    void loadPhoto(final String url) {
      photoUrl = url;
      new Thread(() -> {
        try {
          java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
          c.setConnectTimeout(8000); c.setReadTimeout(8000);
          try (java.io.InputStream is = c.getInputStream()) { final Bitmap bm = BitmapFactory.decodeStream(is); if (bm != null) ui.post(() -> { if (avV != null) avV.setImageBitmap(bm); }); }
        } catch (Exception e) { }
      }).start();
    }

    /* a heart that floats up the right side and fades */
    void floatHeart() {
      if (inst != this || root == null) return;
      final TextView h = label("\u2764", 26 + rnd.nextInt(10), new int[]{0xFFFF4D6D, 0xFFFF8FAB, 0xFFF43F5E, 0xFFFB7185, 0xFFFFB703}[rnd.nextInt(5)], false);
      h.setShadowLayer(0, 0, 0, 0);
      FrameLayout.LayoutParams l = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.END);
      l.rightMargin = dp(22 + rnd.nextInt(18)); l.bottomMargin = dp(80);
      root.addView(h, l);
      float rise = -dp(260 + rnd.nextInt(120));
      AnimatorSet a = new AnimatorSet();
      a.playTogether(
        ObjectAnimator.ofFloat(h, "translationY", 0f, rise),
        ObjectAnimator.ofFloat(h, "translationX", 0f, (rnd.nextFloat() - 0.5f) * dp(70)),
        ObjectAnimator.ofFloat(h, "alpha", 1f, 0f),
        ObjectAnimator.ofFloat(h, "scaleX", 0.6f, 1.2f),
        ObjectAnimator.ofFloat(h, "scaleY", 0.6f, 1.2f));
      a.setDuration(1800 + rnd.nextInt(600));
      a.addListener(new AnimatorListenerAdapter() { @Override public void onAnimationEnd(Animator an) { root.removeView(h); } });
      a.start();
    }

    void send() {
      String t = input.getText().toString().trim();
      if (t.isEmpty()) return;
      input.setText("");
      comment(t);
    }
    void hideKeyboard() {
      try { ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(input.getWindowToken(), 0); } catch (Exception e) { }
      input.clearFocus();
    }
    void showViewers() {
      if (!host) return;
      List<String> n; synchronized (viewerNames) { n = new ArrayList<>(viewerNames); }
      new AlertDialog.Builder(this).setTitle(viewers + " watching")
        .setItems(n.isEmpty() ? new String[]{ "Nobody yet" } : n.toArray(new String[0]), null)
        .setPositiveButton("OK", null).show();
    }
    void askClose() {
      if (!host || !started) { stop(null); return; }
      new AlertDialog.Builder(this).setTitle("End your live?")
        .setPositiveButton("End live", (d, w) -> stop(null))
        .setNegativeButton("Keep going", null).show();
    }
    @Override public void onBackPressed() { askClose(); }

    @Override protected void onDestroy() {
      ui.removeCallbacks(clock);
      try { if (shown != null && video != null) shown.removeSink(video); } catch (Exception e) { }
      try { if (video != null) video.release(); } catch (Exception e) { }
      if (inst == this) inst = null;
      super.onDestroy();
    }
  }

  /* ---------- open the screen ---------- */
  static boolean openHost(Context c, String title) {
    if (busy()) return false;
    if (active() && host) { c.startActivity(new Intent(c, Screen.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)); return true; }
    if (active()) stop(null);
    host = true;
    c.startActivity(new Intent(c, Screen.class).putExtra("mode", "host").putExtra("title", title == null ? "" : title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    return true;
  }
  /* the live feed; startId = open this live first (a friend's bubble), or null for the top of the list */
  static boolean openFeed(Context c, String startId) {
    if (busy()) return false;
    if (active() && host) { c.startActivity(new Intent(c, Screen.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)); return true; }
    if (!over) stop(null);
    final Context app = c.getApplicationContext();
    ui.postDelayed(() -> {
      reset(app);
      host = false; feedMode = true; liveId = null; friendsTab = startId != null && !startId.isEmpty();
      app.startActivity(new Intent(app, Screen.class).putExtra("mode", "feed").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      refreshFeed(startId, true);
      ui.postDelayed(FEED_REFRESH, 20000);
    }, over ? 0 : 350);
    return true;
  }
  static boolean openViewer(Context c, String id) { return openFeed(c, id); }
}
