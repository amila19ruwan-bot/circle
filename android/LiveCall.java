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
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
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

/* Circle Live (like imo Live): one person shows their camera, people watch, comment, like and send (free) gifts.
   The Live page (cards) and Live settings are in the web app; this is the live itself, native.
   A viewer first only watches (own camera + mic never used). Tap the live: likes, comments, gifts, ask to join.
   Guests: a viewer asks and the host accepts, or the host invites and the viewer accepts. Up to 10 guests.
   A guest ALWAYS joins with camera and mic OFF and turns them on by hand.
   The server function "live" keeps the lists and talks to the Cloudflare Realtime SFU.
   Every phone has ONE connection: the host sends on it, everybody receives the "stage" (host + guests) on it,
   and a guest also sends their own camera on it. */
public class LiveCall {
  static final String TAG = "CircleLive";
  static final Handler ui = new Handler(Looper.getMainLooper());
  static final OkHttpClient http = new OkHttpClient.Builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).callTimeout(25, TimeUnit.SECONDS).build();

  static volatile String liveId = null;
  static volatile boolean host = false, over = true, muted = false, front = true, started = false;
  static volatile String title = "", hostName = "", hostAvatar = "";
  static volatile long t0 = 0, lastComment = 0;
  static volatile int viewers = 0, hearts = 0, peak = 0, maxGuests = 10;
  /* my own camera / mic: each on or off by itself (a guest starts with both off) */
  static volatile boolean camOn = false, micOn = false;
  /* first look at a live: watch only; a tap shows the controls */
  static volatile boolean calm = true;
  /* what the host allows (from the server) */
  static volatile boolean canComment = true, canRequest = true, canGift = true;
  static volatile String setRequests = "everyone", setComments = "everyone", setWatch = "everyone";
  static volatile boolean setGifts = true;
  static RtpTransceiver hostA, hostV;
  static final List<JSONObject> viewerList = new ArrayList<>();
  /* likes (thumbs up) and gifts so far; the host also gets who sent which gifts */
  static volatile int likes = 0, giftCount = 0;
  static final List<JSONObject> giftList = new ArrayList<>();
  static final String[][] GIFTS = { { "rose", "\uD83C\uDF39", "Rose" }, { "heart", "\uD83D\uDC96", "Heart" }, { "party", "\uD83C\uDF89", "Party" },
    { "crown", "\uD83D\uDC51", "Crown" }, { "rocket", "\uD83D\uDE80", "Rocket" }, { "diamond", "\uD83D\uDC8E", "Diamond" } };
  static final String[] REACTS = { "\uD83D\uDC4D", "\uD83D\uDE02", "\uD83D\uDE2E", "\uD83D\uDE0D", "\uD83D\uDC4F", "\uD83D\uDD25" };
  static String[] giftOf(String id) { for (String[] g : GIFTS) if (g[0].equals(id)) return g; return null; }
  static Context ctx;
  static ExecutorService work;
  static PeerConnection pc;
  static AudioSource aSrc; static AudioTrack aTrack;
  static VideoSource vSrc; static VideoTrack vTrack; static CameraVideoCapturer cam; static SurfaceTextureHelper camHelper;
  static final List<JSONObject> feed = new ArrayList<>();   /* the last comments / joins shown on screen */
  static final List<String> viewerNames = new ArrayList<>();

  /* the stage: everybody whose camera is in the live (host first) */
  static final List<JSONObject> stage = new ArrayList<>();
  static final Map<String, String> pulled = new HashMap<>();        /* sessionId/trackName -> mid */
  static final Map<String, String> midOwner = new HashMap<>();      /* mid -> userId */
  static final Map<String, VideoTrack> remoteVid = new HashMap<>(); /* userId -> video */
  /* requests to join (host) and my own guest state (viewer): null | requested | accepted | joined */
  static final List<JSONObject> requests = new ArrayList<>();
  static volatile String myGuest = null;
  static volatile boolean publishing = false, publishBusy = false;
  static RtpTransceiver pubA, pubV;
  static final Set<String> seenRequests = new HashSet<>();

  static boolean active() { return liveId != null && !over; }
  static String me() { return NativeSignal.userId == null ? "" : NativeSignal.userId; }
  interface OnScreen { void run(Screen s); }
  static void screen(final OnScreen f) { ui.post(() -> { Screen sc = Screen.inst; if (sc != null) f.run(sc); }); }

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
  static void apiLater(final JSONObject body) { new Thread(() -> { try { api(body); } catch (Exception e) { } }).start(); }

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
    final PeerConnection[] self = new PeerConnection[1];
    self[0] = f.createPeerConnection(cfg, new PeerConnection.Observer() {
      public void onSignalingChange(PeerConnection.SignalingState s) { }
      public void onIceConnectionChange(PeerConnection.IceConnectionState s) {
        Log.i(TAG, "ice " + s);
        if (self[0] != pc) return;
        if (s == PeerConnection.IceConnectionState.CONNECTED || s == PeerConnection.IceConnectionState.COMPLETED) screen(sc -> sc.setWait(null));
        if (s == PeerConnection.IceConnectionState.FAILED) ui.post(() -> { if (active() && self[0] == pc) reconnect(); });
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
        String who;
        synchronized (midOwner) { who = midOwner.get(t.getMid()); }
        if (who == null || !(tr instanceof VideoTrack)) return;
        synchronized (remoteVid) { remoteVid.put(who, (VideoTrack) tr); }
        screen(Screen::layoutTiles);
      }
    });
    return self[0];
  }

  static boolean busy() { return NativeCall.callId != null || GroupCall.active(); }

  /* ---------- my camera and my mic, each on its own (work thread) ---------- */
  static void startAudio() {
    if (aTrack != null) { aTrack.setEnabled(true); return; }
    PeerConnectionFactory f = NativeCall.factory(ctx);
    aSrc = f.createAudioSource(new MediaConstraints()); aTrack = f.createAudioTrack("live-audio", aSrc);
    aTrack.setEnabled(true);
  }
  static void stopAudio() {
    try { if (aSrc != null) aSrc.dispose(); } catch (Exception e) { } aSrc = null; aTrack = null;
  }
  static void startCamera() throws Exception {
    if (vTrack != null) return;
    PeerConnectionFactory f = NativeCall.factory(ctx);
    Camera2Enumerator en = new Camera2Enumerator(ctx);
    String pick = null;
    for (String n : en.getDeviceNames()) if (en.isFrontFacing(n) == front) { pick = n; break; }
    if (pick == null && en.getDeviceNames().length > 0) pick = en.getDeviceNames()[0];
    if (pick == null) throw new Exception("No camera found");
    front = en.isFrontFacing(pick);
    cam = en.createCapturer(pick, null);
    camHelper = SurfaceTextureHelper.create("live-cam", NativeCall.egl.getEglBaseContext());
    vSrc = f.createVideoSource(false);
    cam.initialize(camHelper, ctx, Beauty.wrap(vSrc.getCapturerObserver()));
    /* the host fills the screen: sharper; a guest is one box of several */
    if (host) cam.startCapture(1280, 720, 24); else cam.startCapture(640, 480, 20);
    vTrack = f.createVideoTrack("live-video", vSrc);
    screen(Screen::layoutTiles);
  }
  static void stopCamera() {
    try { if (cam != null) { cam.stopCapture(); cam.dispose(); } } catch (Exception e) { }
    cam = null;
    try { if (vSrc != null) vSrc.dispose(); } catch (Exception e) { } vSrc = null; vTrack = null;
    try { if (camHelper != null) camHelper.dispose(); } catch (Exception e) { } camHelper = null;
  }
  static void stopLocalMedia() { stopCamera(); stopAudio(); camOn = false; micOn = false; muted = true; }
  static RtpTransceiver sendA() { return host ? hostA : pubA; }
  static RtpTransceiver sendV() { return host ? hostV : pubV; }
  /* tell the others whether my camera / mic is on (they show my photo when the camera is off) */
  static void tellMedia() {
    if (!active()) return;
    try {
      if (host) api(act("media").put("cam", camOn).put("mic", micOn));
      else if (publishing) api(act("guest_media").put("cam", camOn).put("mic", micOn));
    } catch (Exception e) { }
  }
  static volatile boolean mediaBusy = false;
  /* turn my camera on / off (the Screen asks for the permission first) */
  static void setCam(final boolean on) {
    if (work == null || mediaBusy || (!host && !publishing)) return;
    mediaBusy = true;
    work.execute(() -> {
      try {
        RtpTransceiver t = sendV();
        if (on) { startCamera(); if (t != null) t.getSender().setTrack(vTrack, false); camOn = true; }
        else { if (t != null) t.getSender().setTrack(null, false); stopCamera(); camOn = false; }
        tellMedia();
      } catch (Exception e) { Log.w(TAG, "cam " + e); toast(on ? "Could not turn the camera on" : "Could not turn the camera off"); }
      mediaBusy = false;
      screen(sc -> { sc.layoutTiles(); sc.paint(); });
    });
  }
  static void setMic(final boolean on) {
    if (work == null || mediaBusy || (!host && !publishing)) return;
    mediaBusy = true;
    work.execute(() -> {
      try {
        RtpTransceiver t = sendA();
        if (on) { startAudio(); if (t != null) t.getSender().setTrack(aTrack, false); micOn = true; muted = false; }
        else { if (t != null) t.getSender().setTrack(null, false); stopAudio(); micOn = false; muted = true; }
        tellMedia();
      } catch (Exception e) { Log.w(TAG, "mic " + e); toast(on ? "Could not turn the microphone on" : "Could not turn the microphone off"); }
      mediaBusy = false;
      screen(sc -> { sc.layoutTiles(); sc.paint(); });
    });
  }
  static void limit(RtpTransceiver tv, int bps, int fps) {
    try {
      RtpSender snd = tv.getSender();
      RtpParameters p = snd.getParameters();
      for (RtpParameters.Encoding e : p.encodings) { e.maxBitrateBps = bps; e.maxFramerate = fps; }
      p.degradationPreference = RtpParameters.DegradationPreference.BALANCED;
      snd.setParameters(p);
    } catch (Throwable e) { }
  }

  /* ---------- host ---------- */
  static void startHost(final Context c, final String t) {
    if (active()) return;
    reset(c);
    host = true; title = t == null ? "" : t.trim();
    hostName = NativeCallActivity.myName == null ? "" : NativeCallActivity.myName;
    work.execute(() -> {
      try {
        try { if (NativeSignal.token != null) NativeCall.loadIce(NativeSignal.token); } catch (Throwable e) { }
        /* the server starts the live with my saved Live settings (camera / mic on or off, who can join...) */
        JSONObject s = api(new JSONObject().put("action", "start").put("title", title));
        liveId = s.getString("liveId");
        JSONObject set = s.optJSONObject("settings");
        if (set != null) readSettings(set);
        if (over) { stopQuiet(); return; }
        if (set == null || set.optBoolean("cam", true)) { startCamera(); camOn = true; }
        if (set == null || set.optBoolean("mic", true)) { startAudio(); micOn = true; muted = false; } else muted = true;
        screen(Screen::layoutTiles);
        hostPublish();
        started = true; t0 = System.currentTimeMillis();
        screen(sc -> { sc.setWait(null); sc.paint(); });
        tick();
      } catch (Exception e) {
        Log.w(TAG, "host " + e);
        final String m = e.getMessage();
        ui.post(() -> stop("Could not start the live: " + m));
      }
    });
  }
  static void hostPublish() throws Exception {
    PeerConnectionFactory f = NativeCall.factory(ctx);
    pc = newPc(f);
    RtpTransceiver.RtpTransceiverInit so = new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY);
    /* a slot for each, even when off: turning it on later needs no new connection */
    RtpTransceiver ta = aTrack != null && micOn ? pc.addTransceiver(aTrack, so) : pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO, so);
    RtpTransceiver tv = vTrack != null && camOn ? pc.addTransceiver(vTrack, so) : pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, so);
    hostA = ta; hostV = tv;
    limit(tv, 1500000, 24);
    SessionDescription o = offer(pc); setLocal(pc, o);
    JSONArray tr = new JSONArray()
      .put(new JSONObject().put("mid", ta.getMid()).put("kind", "audio"))
      .put(new JSONObject().put("mid", tv.getMid()).put("kind", "video"));
    JSONObject r = api(act("publish").put("sdp", pc.getLocalDescription().description).put("tracks", tr));
    setRemote(pc, sd(r.getJSONObject("sessionDescription")));
    tellMedia();
  }

  /* ---------- viewer ---------- */
  static void watch(final String id, int attempt) {
    try {
      if (over || !id.equals(liveId)) return;
      try { if (NativeSignal.token != null) NativeCall.loadIce(NativeSignal.token); } catch (Throwable e) { }
      PeerConnectionFactory f = NativeCall.factory(ctx);
      /* who and what first, so the screen is not empty */
      try { JSONObject st0 = api(act("state").put("after", 0)); if (id.equals(liveId)) applyState(st0, false); } catch (Exception e) { }
      if (over || !id.equals(liveId)) return;
      JSONObject r = api(new JSONObject().put("action", "watch").put("liveId", id));
      if (over || !id.equals(liveId)) return;
      if (pc != null) { try { pc.close(); } catch (Exception e) { } }
      clearPulled();
      publishing = false; pubA = null; pubV = null;
      pc = newPc(f);
      takePulled(r);
      if (r.has("sessionDescription")) {
        setRemote(pc, sd(r.getJSONObject("sessionDescription")));
        SessionDescription a = answer(pc); setLocal(pc, a);
        api(new JSONObject().put("action", "renegotiate").put("liveId", id).put("sdp", a.description));
      }
      if (!id.equals(liveId)) return;
      started = true; if (t0 == 0) t0 = System.currentTimeMillis();
      screen(Screen::paint);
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
    if (over || id == null || !id.equals(liveId)) return;
    if (feedMode && !inStage()) { dropFromFeed(id); if (ctx != null) Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show(); switchTo(feedPos); }
    else stop(msg);
  }

  /* ---------- the stage: receive every camera in the live ---------- */
  static void clearPulled() {
    synchronized (pulled) { pulled.clear(); }
    synchronized (midOwner) { midOwner.clear(); }
    synchronized (remoteVid) { remoteVid.clear(); }
    screen(Screen::layoutTiles);
  }
  /* the SFU's answer to a pull: which mid carries whose camera */
  static void takePulled(JSONObject r) throws Exception {
    JSONArray got = r.optJSONArray("tracks");
    Map<String, JSONObject> byName = new HashMap<>();
    synchronized (stage) { for (JSONObject p : stage) { JSONArray ts = p.optJSONArray("tracks"); for (int k = 0; ts != null && k < ts.length(); k++) byName.put(ts.getString(k), p); } }
    for (int i = 0; got != null && i < got.length(); i++) {
      JSONObject t = got.getJSONObject(i);
      String tn = t.optString("trackName"), mid = t.optString("mid", null);
      JSONObject p = byName.get(tn);
      if (mid == null || p == null) continue;
      String sid = t.optString("sessionId", p.optString("sessionId"));
      synchronized (pulled) { pulled.put(sid + "/" + tn, mid); }
      synchronized (midOwner) { midOwner.put(mid, p.optString("id")); }
    }
  }
  /* compare the stage with what this phone receives: pull new cameras, close the ones that left */
  static void syncStage() throws Exception {
    if (pc == null) return;
    String me = me();
    Set<String> want = new HashSet<>();
    JSONArray ask = new JSONArray();
    synchronized (stage) {
      for (JSONObject p : stage) {
        if (me.equals(p.optString("id"))) continue;
        JSONArray ts = p.optJSONArray("tracks");
        for (int k = 0; ts != null && k < ts.length(); k++) {
          String key = p.optString("sessionId") + "/" + ts.getString(k);
          want.add(key);
          boolean have; synchronized (pulled) { have = pulled.containsKey(key); }
          if (!have) ask.put(new JSONObject().put("sessionId", p.optString("sessionId")).put("trackName", ts.getString(k)));
        }
      }
    }
    /* cameras that left */
    JSONArray gone = new JSONArray();
    synchronized (pulled) {
      for (String k : new ArrayList<>(pulled.keySet())) if (!want.contains(k)) {
        String mid = pulled.remove(k); gone.put(mid);
        String who; synchronized (midOwner) { who = midOwner.remove(mid); }
        if (who != null) {
          boolean still = false;
          synchronized (midOwner) { still = midOwner.containsValue(who); }
          if (!still) synchronized (remoteVid) { remoteVid.remove(who); }
        }
      }
    }
    if (gone.length() > 0) { try { api(act("close").put("mids", gone)); } catch (Exception e) { } screen(Screen::layoutTiles); }
    if (ask.length() == 0) return;
    JSONObject r = api(act("pull").put("tracks", ask));
    takePulled(r);
    if (r.has("sessionDescription") && r.optBoolean("requiresImmediateRenegotiation", true)) {
      setRemote(pc, sd(r.getJSONObject("sessionDescription")));
      SessionDescription a = answer(pc); setLocal(pc, a);
      api(act("renegotiate").put("sdp", a.description));
    }
    screen(Screen::layoutTiles);
  }

  /* ---------- guests ---------- */
  static boolean inStage() { String g = myGuest; return g != null && (g.equals("accepted") || g.equals("joined") || g.equals("requested")) || publishing; }
  static void requestJoin() {
    if (!active() || host) return;
    work.execute(() -> {
      try { JSONObject r = api(act("request")); myGuest = r.optString("state", "requested"); screen(Screen::paint); toast("Request sent. Wait for the host to let you in"); }
      catch (Exception e) { toast(String.valueOf(e.getMessage())); }
    });
  }
  static void cancelJoin() {
    if (!active() || host) return;
    myGuest = null; screen(Screen::paint);
    work.execute(() -> { try { api(act("cancel")); } catch (Exception e) { } });
  }
  /* the host let me in: a slot for my camera + mic on my connection, but BOTH STAY OFF until I turn them on.
     keepCam / keepMic: after a reconnect, put them back as they were (the permission was given before) */
  static void guestPublish() { guestPublish(false, false); }
  static void guestPublish(final boolean keepCam, final boolean keepMic) {
    if (publishing || publishBusy || pc == null || host || work == null) return;
    publishBusy = true;
    work.execute(() -> {
      try {
        RtpTransceiver.RtpTransceiverInit so = new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY);
        pubA = pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO, so);
        pubV = pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, so);
        camOn = false; micOn = false; muted = true;
        limit(pubV, 500000, 20);
        SessionDescription o = offer(pc); setLocal(pc, o);
        JSONArray tr = new JSONArray()
          .put(new JSONObject().put("mid", pubA.getMid()).put("kind", "audio"))
          .put(new JSONObject().put("mid", pubV.getMid()).put("kind", "video"));
        JSONObject r = api(act("guest_publish").put("sdp", pc.getLocalDescription().description).put("tracks", tr)
          .put("media", new JSONObject().put("cam", false).put("mic", false)));
        setRemote(pc, sd(r.getJSONObject("sessionDescription")));
        publishing = true; myGuest = "joined"; calm = false;
        if (!keepCam && !keepMic) toast("You are in the live. Your camera and microphone are off");
        if (keepCam) { try { startCamera(); pubV.getSender().setTrack(vTrack, false); camOn = true; } catch (Exception x) { } }
        if (keepMic) { try { startAudio(); pubA.getSender().setTrack(aTrack, false); micOn = true; muted = false; } catch (Exception x) { } }
        if (keepCam || keepMic) tellMedia();
      } catch (Exception e) {
        Log.w(TAG, "guest publish " + e);
        toast("Could not join: " + e.getMessage());
        guestStopMedia();
        try { api(act("guest_leave")); } catch (Exception x) { }
        myGuest = null;
      }
      publishBusy = false;
      screen(sc -> { sc.layoutTiles(); sc.paint(); });
    });
  }
  /* stop sending my camera (I left, or the host took me out); I keep watching */
  static void guestStopMedia() {
    try { if (pubA != null) { pubA.getSender().setTrack(null, false); pubA.setDirection(RtpTransceiver.RtpTransceiverDirection.INACTIVE); } } catch (Exception e) { }
    try { if (pubV != null) { pubV.getSender().setTrack(null, false); pubV.setDirection(RtpTransceiver.RtpTransceiverDirection.INACTIVE); } } catch (Exception e) { }
    pubA = null; pubV = null; publishing = false;
    stopLocalMedia();
    screen(sc -> { sc.layoutTiles(); sc.paint(); });
  }
  /* the host invited me: yes or no */
  static void answerInvite(final boolean yes) {
    if (!active() || host) return;
    work.execute(() -> {
      try {
        JSONObject r = api(act(yes ? "invite_accept" : "invite_decline"));
        String st = r.isNull("state") ? null : r.optString("state", null);
        myGuest = st;
        if (yes && "accepted".equals(st)) ui.post(LiveCall::guestPublish);
      } catch (Exception e) { myGuest = null; toast(String.valueOf(e.getMessage())); }
      screen(Screen::paint);
    });
  }
  static void guestLeave() {
    if (host) return;
    myGuest = null;
    work.execute(() -> { guestStopMedia(); try { api(act("guest_leave")); } catch (Exception e) { } });
  }
  /* host: answer a request, or take a guest out */
  static void hostAnswer(final String userId, final String action) {
    if (!host || !active()) return;
    work.execute(() -> {
      try { api(act(action).put("userId", userId)); }
      catch (Exception e) { toast(String.valueOf(e.getMessage())); }
      ui.removeCallbacks(TICK); tick();
    });
  }

  /* ---------- the live feed (TikTok style: swipe up = next live) ---------- */
  static volatile boolean feedMode = false;
  static final List<JSONObject> feedList = new ArrayList<>();
  static volatile int feedPos = 0;
  static volatile boolean feedLoading = false;
  /* the two tabs at the top, like TikTok: Friends / All */
  static volatile boolean friendsTab = false;
  static void setTab(boolean friends) {
    if (friends) return; /* the Live page (web) lists everybody; no Friends / All tabs any more */
    if (inStage()) { toast("Leave the live as a guest first"); return; }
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
          Set<String> have = new HashSet<>();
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
      else screen(Screen::paint);
    });
  }
  static final Runnable FEED_REFRESH = new Runnable() { public void run() { if (over || !feedMode) return; refreshFeed(null, false); ui.postDelayed(this, 20000); } };

  static void resetPerLive() {
    started = false; t0 = 0; lastComment = 0; viewers = 0; hearts = 0; reconnects = 0;
    myGuest = null; publishing = false; pubA = null; pubV = null;
    calm = true; canComment = true; canRequest = true; canGift = true; likes = 0; giftCount = 0;
    synchronized (giftList) { giftList.clear(); }
    synchronized (viewerList) { viewerList.clear(); }
    synchronized (feed) { feed.clear(); }
    synchronized (stage) { stage.clear(); }
    synchronized (requests) { requests.clear(); }
    seenRequests.clear();
  }
  /* show live number "pos" of the feed (leaves the one on screen) */
  static void switchTo(int pos) {
    if (over) return;
    int n = feedSize();
    final String old = liveId;
    final int hb = heartBuf; heartBuf = 0;
    ui.removeCallbacks(TICK); ui.removeCallbacks(HEART_FLUSH);
    if (n == 0) {
      if (old != null) leaveOld(old, hb);
      liveId = null; resetPerLive();
      if (work != null) work.execute(() -> { try { if (pc != null) pc.close(); } catch (Exception e) { } pc = null; clearPulled(); });
      Screen sc = Screen.inst; if (sc != null) { sc.setWait(null); sc.showEmpty(true); sc.paint(); }
      return;
    }
    if (pos >= n) pos = n - 1;
    if (pos < 0) pos = 0;
    feedPos = pos;
    JSONObject it = feedAt(pos);
    final String id = it.optString("liveId");
    if (id.equals(old) && started) return;
    if (old != null && !old.equals(id)) leaveOld(old, hb);
    liveId = id; resetPerLive();
    JSONObject h = it.optJSONObject("host");
    hostName = h == null ? "" : h.optString("name", ""); hostAvatar = h == null ? "" : h.optString("avatar", "");
    title = it.optString("title", "");
    Screen sc = Screen.inst;
    if (sc != null) { sc.showEmpty(false); sc.setWait("Opening the live\u2026"); sc.paint(); }
    work.execute(() -> {
      try { if (pc != null) pc.close(); } catch (Exception e) { }
      pc = null; clearPulled();
      watch(id, 0);
    });
  }
  static void leaveOld(final String old, final int hb) {
    final boolean wasGuest = publishing;
    if (wasGuest) work.execute(LiveCall::guestStopMedia);
    new Thread(() -> {
      try { if (hb > 0) api(new JSONObject().put("action", "heart").put("liveId", old).put("count", hb)); } catch (Exception e) { }
      try { api(new JSONObject().put("action", "leave").put("liveId", old)); } catch (Exception e) { }
    }).start();
  }
  static void next() {
    if (inStage()) { toast("Leave the live as a guest first"); return; }
    if (feedPos + 1 < feedSize()) { switchTo(feedPos + 1); if (feedPos + 3 >= feedSize()) refreshFeed(null, false); }
    else { refreshFeed(null, false); toast("No more lives right now"); }
  }
  static void prev() { if (inStage()) { toast("Leave the live as a guest first"); return; } if (feedPos > 0) switchTo(feedPos - 1); }
  static void toast(final String t) { ui.post(() -> { if (ctx != null) Toast.makeText(ctx, t, Toast.LENGTH_SHORT).show(); }); }

  /* the connection broke (wifi <-> mobile data): viewers join again; the host starts a fresh publish */
  static volatile int reconnects = 0;
  static void reconnect() {
    if (!active() || work == null || reconnects >= 3) return;
    reconnects++;
    screen(sc -> sc.setWait("Reconnecting\u2026"));
    if (!host) {
      final String id = liveId;
      final boolean wasGuest = publishing || "accepted".equals(myGuest) || "joined".equals(myGuest);
      final boolean kc = camOn, km = micOn;
      work.execute(() -> {
        if (publishing) { pubA = null; pubV = null; publishing = false; stopLocalMedia(); }
        watch(id, 0);
        /* a guest goes back on stage after joining again, camera / mic as they were */
        if (wasGuest && id.equals(liveId)) { myGuest = "accepted"; ui.post(() -> guestPublish(kc, km)); }
      });
      return;
    }
    work.execute(() -> {
      try {
        try { if (pc != null) pc.close(); } catch (Exception e) { }
        clearPulled();
        api(act("restart"));
        hostPublish();
        screen(s2 -> s2.setWait(null));
      } catch (Exception e) { ui.post(() -> stop("Connection lost")); }
    });
  }

  /* ---------- every 2 seconds: stage, requests, viewers, comments, hearts ---------- */
  static final Runnable TICK = LiveCall::tick;
  static void tick() {
    if (!active() || work == null) return;
    work.execute(() -> {
      try {
        final String tid = liveId;
        JSONObject st = api(act("state").put("after", lastComment));
        if (!active() || !tid.equals(liveId)) return;
        applyState(st, true);
        if (st.optBoolean("ended") && !host) { ui.post(() -> cantWatch(tid, "The live has ended")); return; }
        if (started) syncStage();
      } catch (Exception e) { Log.w(TAG, "tick " + e); }
      ui.removeCallbacks(TICK); ui.postDelayed(TICK, 2000);
    });
  }
  static void applyState(JSONObject st, boolean live) throws Exception {
    viewers = st.optInt("viewers", viewers);
    if (viewers > peak) peak = viewers;
    hearts = st.optInt("hearts", hearts);
    likes = st.optInt("likes", likes); giftCount = st.optInt("gifts", giftCount);
    JSONArray gl = st.optJSONArray("giftList");
    if (gl != null) synchronized (giftList) { giftList.clear(); for (int i = 0; i < gl.length(); i++) giftList.add(gl.getJSONObject(i)); }
    maxGuests = st.optInt("maxGuests", 10);
    JSONObject set = st.optJSONObject("settings");
    if (set != null) readSettings(set);
    JSONObject can = st.optJSONObject("can");
    if (can != null) { canComment = can.optBoolean("comment", true); canRequest = can.optBoolean("request", true); canGift = can.optBoolean("gift", true); }
    JSONObject h = st.optJSONObject("host");
    if (h != null) { hostName = h.optString("name", hostName); hostAvatar = h.optString("avatar", ""); }
    if (title.isEmpty()) title = st.optString("title", "");
    if (t0 == 0 && st.has("startedAt")) { try { t0 = java.time.Instant.parse(st.optString("startedAt").replace("+00:00", "Z")).toEpochMilli(); } catch (Throwable e) { } }
    JSONArray vl = st.optJSONArray("viewerList");
    if (vl != null) {
      synchronized (viewerNames) { viewerNames.clear(); for (int i = 0; i < vl.length(); i++) viewerNames.add(vl.getJSONObject(i).optString("name")); }
      synchronized (viewerList) { viewerList.clear(); for (int i = 0; i < vl.length(); i++) viewerList.add(vl.getJSONObject(i)); }
    }
    JSONArray sg = st.optJSONArray("stage");
    if (sg != null) synchronized (stage) { stage.clear(); for (int i = 0; i < sg.length(); i++) stage.add(sg.getJSONObject(i)); }
    /* host: new requests to join */
    if (host) {
      JSONArray rq = st.optJSONArray("requests");
      List<String> fresh = new ArrayList<>();
      synchronized (requests) {
        requests.clear();
        for (int i = 0; rq != null && i < rq.length(); i++) {
          JSONObject r = rq.getJSONObject(i); requests.add(r);
          if (seenRequests.add(r.optString("id"))) fresh.add(r.optString("name"));
        }
      }
      if (!fresh.isEmpty() && live) toast("\uD83D\uDE4B " + fresh.get(0) + (fresh.size() > 1 ? " and " + (fresh.size() - 1) + " more" : "") + " want to join your live");
    } else if (live) {
      /* viewer: my request was answered */
      String g = st.isNull("myGuest") ? null : st.optString("myGuest", null);
      String was = myGuest;
      if (!publishBusy) {
        /* let in: on the stage with camera + mic OFF (no permission needed for that) */
        if ("accepted".equals(g) && !publishing) { myGuest = g; ui.post(LiveCall::guestPublish); }
        else if (g == null && publishing) { myGuest = null; work.execute(LiveCall::guestStopMedia); toast("The host took you out of the live"); }
        else if (g == null && "requested".equals(was)) { myGuest = null; toast("The host did not let you in this time"); }
        else if ("invited".equals(g) && !"invited".equals(was)) { myGuest = g; screen(Screen::askInvite); }
        else if (!"accepted".equals(g)) myGuest = g;
      }
    }
    JSONArray cs = st.optJSONArray("comments");
    int newHearts = 0;
    String me = me();
    if (cs != null) synchronized (feed) {
      for (int i = 0; i < cs.length(); i++) {
        JSONObject c = cs.getJSONObject(i);
        long id = c.optLong("id");
        if (id <= lastComment) continue;
        lastComment = id;
        String kind = c.optString("kind");
        JSONObject cu = c.optJSONObject("user");
        boolean mine = cu != null && me.equals(cu.optString("id"));
        /* a quick reaction floats up the screen (not a comment line) */
        if ("react".equals(kind)) {
          final String em = c.optString("body");
          boolean ok = false; for (String r0 : REACTS) if (r0.equals(em)) ok = true;
          if (live && !mine && ok) screen(sc -> sc.floatText(em));
          continue;
        }
        if ("gift".equals(kind) && live && !mine) { final String gid = c.optString("body"), gn = cu == null ? "Someone" : cu.optString("name", "Someone"); screen(sc -> sc.bigGift(gid, gn)); }
        if ("heart".equals(kind)) {
          JSONObject u = c.optJSONObject("user");
          /* my own hearts already floated when I tapped */
          if (u == null || !me.equals(u.optString("id"))) { int n = 1; try { n = Integer.parseInt(c.optString("body", "1")); } catch (Exception e) { } newHearts += Math.max(1, Math.min(5, n)); }
          continue;
        }
        feed.add(c);
      }
      while (feed.size() > 30) feed.remove(0);
    }
    final int nh = Math.min(newHearts, 12);
    screen(sc -> { sc.layoutTiles(); sc.paint(); for (int i = 0; i < nh; i++) ui.postDelayed(sc::floatHeart, i * 140L); });
  }

  /* ---------- actions ---------- */
  static void comment(final String text) {
    if (!active() || text == null || text.trim().isEmpty()) return;
    work.execute(() -> { try { api(act("comment").put("text", text.trim())); ui.removeCallbacks(TICK); tick(); } catch (Exception e) { toast("Could not send"); } });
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
  static void readSettings(JSONObject set) {
    setRequests = set.optString("requests", "everyone"); setComments = set.optString("comments", "everyone");
    setWatch = set.optString("watch", "everyone"); setGifts = set.optBoolean("gifts", true);
    maxGuests = set.optInt("maxGuests", maxGuests);
  }
  /* host: change who can join / comment / gift during the live */
  static void saveSettings(final JSONObject ns) {
    if (!host || !active()) return;
    work.execute(() -> {
      try { JSONObject r = api(act("settings").put("settings", ns)); JSONObject set = r.optJSONObject("settings"); if (set != null) readSettings(set); toast("Saved"); }
      catch (Exception e) { toast(String.valueOf(e.getMessage())); }
      screen(Screen::paint);
    });
  }
  static void gift(final String id) {
    if (!active() || host) return;
    work.execute(() -> { try { api(act("gift").put("gift", id)); } catch (Exception e) { toast(String.valueOf(e.getMessage())); } });
  }
  static void react(final String emoji) {
    if (!active()) return;
    work.execute(() -> { try { api(act("react").put("emoji", emoji)); } catch (Exception e) { } });
  }
  static volatile boolean flipping = false;
  static void flip() {
    if (cam == null || flipping || !camOn) { if (!camOn) toast("Turn the camera on first"); return; }
    flipping = true;
    CameraVideoCapturer.CameraSwitchHandler h = new CameraVideoCapturer.CameraSwitchHandler() {
      public void onCameraSwitchDone(boolean f) { front = f; flipping = false; screen(sc -> { sc.layoutTiles(); sc.paint(); }); }
      public void onCameraSwitchError(String e) { flipping = false; }
    };
    String to = ctx == null ? null : NativeCall.otherCam(ctx, !front);
    try { if (to != null) cam.switchCamera(h, to); else cam.switchCamera(h); } catch (Exception e) { flipping = false; }
  }

  static void reset(Context c) {
    ctx = c.getApplicationContext();
    over = false; muted = false; front = true; feedMode = false; feedPos = 0; peak = 0; heartBuf = 0;
    camOn = false; micOn = false; hostA = null; hostV = null; friendsTab = false;
    synchronized (feedList) { feedList.clear(); }
    title = ""; hostName = ""; hostAvatar = ""; liveId = null;
    resetPerLive();
    synchronized (pulled) { pulled.clear(); } synchronized (midOwner) { midOwner.clear(); } synchronized (remoteVid) { remoteVid.clear(); }
    synchronized (viewerNames) { viewerNames.clear(); }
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
    Mini.hide();
    Screen sc = Screen.inst; if (sc != null) sc.finish();
    liveId = null;
  }
  static void stopQuiet() {
    try { if (pc != null) pc.close(); } catch (Exception e) { }
    pc = null; pubA = null; pubV = null; hostA = null; hostV = null; publishing = false;
    synchronized (remoteVid) { remoteVid.clear(); }
    stopLocalMedia();
  }

  /* ---------- line icons (white, like the reference): SVG path data drawn on a 24x24 box ---------- */
  static final String I_CAM = "M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM15.5 12.5a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0z";
  static final String I_MIC = "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3";
  static final String I_FLIP = "M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4";
  static final String I_GUESTS = "M12.5 8a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0zM2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6M19.5 9a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0zM18 14c2.5.4 4 2.2 4 5";
  static final String I_INVITE = "M13.5 8a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0zM3.5 20c0-3.5 3-6 6.5-6 1.5 0 2.9.5 4 1.3M19 14v6M16 17h6";
  static final String I_HAND = "M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 8-7 8-3 0-4.5-1.5-6-4l-2-3.5a1.5 1.5 0 0 1 2.5-1.6L8 15";
  static final String I_BEAUTY = "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z";
  static final String I_GEAR = "M15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z";
  static final String I_GIFT = "M4 8h16a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM5 12v8h14v-8M12 8v12M12 8c-1.5-3-5-4-5-1.5S10 8 12 8zM12 8c1.5-3 5-4 5-1.5S14 8 12 8z";
  static final String I_SHARE = "M14 5l7 7-7 7v-4c-5 0-8.5 1.5-11 5 1-5.5 4-10 11-11z";
  static final String I_HEART = "M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.4h2c.7-1.2 2.2-2.4 4.3-2.4 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z";
  static final String I_LIKE = "M2 10h4v11H2zM8 21V10l5-7c1.5 0 2.5 1 2.2 2.6L14.5 9H20a2 2 0 0 1 2 2.3l-1.4 7.8A2.4 2.4 0 0 1 18.3 21z";
  static final String I_SMILE = "M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0zM8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01";
  static final String I_CHAT = "M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z";
  static final String I_SEND = "M4 12l16-8-6 16-2.5-6.5zM11.5 13.5L20 4";
  static final String I_END = "M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0";
  static final String I_LEAVE = "M14 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h8M11 12h10M17 8l4 4-4 4";
  static final String I_STAGE = "M12 4v10M7 9l5 5 5-5M5 20h14";
  static final String I_WAIT = "M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0zM12 7v5l3 2";
  static final String I_MAIL = "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 7l9 6 9-6";
  static final String I_EYE = "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0z";
  static final String I_LIVE = "M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8M13 12a1 1 0 1 1-2 0a1 1 0 1 1 2 0z";
  static final String I_X = "M6 6l12 12M18 6L6 18";
  static final String I_MENU = "M4 6h16M4 12h16M4 18h16";
  static final String I_SLASH = "M4 4l16 16";
  static final java.util.Set<String> FILLED = new java.util.HashSet<>(java.util.Arrays.asList(I_HEART, I_LIKE, I_SHARE));
  static class Icon extends android.graphics.drawable.Drawable {
    final android.graphics.Path path; final android.graphics.Paint p = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
    android.graphics.Path slash; final android.graphics.Paint sp = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
    Icon(String d, int color) {
      android.graphics.Path pp;
      try { pp = androidx.core.graphics.PathParser.createPathFromPathData(d); } catch (Throwable e) { pp = new android.graphics.Path(); }
      path = pp;
      p.setColor(color); p.setStrokeWidth(2f); p.setStrokeCap(android.graphics.Paint.Cap.ROUND); p.setStrokeJoin(android.graphics.Paint.Join.ROUND);
      p.setStyle(FILLED.contains(d) ? android.graphics.Paint.Style.FILL : android.graphics.Paint.Style.STROKE);
    }
    /* "off": a red line across the icon (Cam off, Mic off) */
    Icon off() {
      try { slash = androidx.core.graphics.PathParser.createPathFromPathData(I_SLASH); } catch (Throwable e) { slash = null; }
      sp.setColor(0xFFFF4D6D); sp.setStrokeWidth(2.6f); sp.setStrokeCap(android.graphics.Paint.Cap.ROUND); sp.setStyle(android.graphics.Paint.Style.STROKE);
      return this;
    }
    @Override public void draw(android.graphics.Canvas c) {
      android.graphics.Rect b = getBounds();
      float s = Math.min(b.width(), b.height()) / 24f;
      c.save();
      c.translate(b.left + (b.width() - 24 * s) / 2f, b.top + (b.height() - 24 * s) / 2f);
      c.scale(s, s);
      c.drawPath(path, p);
      if (slash != null) c.drawPath(slash, sp);
      c.restore();
    }
    @Override public void setAlpha(int a) { p.setAlpha(a); }
    @Override public void setColorFilter(android.graphics.ColorFilter f) { p.setColorFilter(f); }
    @Override public int getOpacity() { return android.graphics.PixelFormat.TRANSLUCENT; }
  }

  /* ---------- profile photos (small, kept in memory) ---------- */
  static final Map<String, Bitmap> photos = new HashMap<>();
  static final Map<String, List<ImageView>> photoWait = new HashMap<>();
  static void photoInto(final ImageView v, final String url) {
    if (url == null || url.isEmpty()) { v.setTag(null); v.setImageDrawable(null); return; }
    if (url.equals(v.getTag())) return;
    v.setTag(url);
    Bitmap have; synchronized (photos) { have = photos.get(url); }
    if (have != null) { v.setImageBitmap(have); return; }
    v.setImageDrawable(null);
    /* one download per photo, however many places show it */
    synchronized (photoWait) {
      List<ImageView> w = photoWait.get(url);
      if (w != null) { w.add(v); return; }
      w = new ArrayList<>(); w.add(v); photoWait.put(url, w);
    }
    new Thread(() -> {
      Bitmap got = null;
      try {
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
        c.setConnectTimeout(8000); c.setReadTimeout(8000);
        byte[] data;
        try (java.io.InputStream is = c.getInputStream()) { java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(); byte[] buf = new byte[16384]; int n; while ((n = is.read(buf)) > 0) o.write(buf, 0, n); data = o.toByteArray(); }
        BitmapFactory.Options op = new BitmapFactory.Options(); op.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, op);
        int sample = 1; while (Math.max(op.outWidth, op.outHeight) / (sample * 2) >= 256) sample *= 2;
        BitmapFactory.Options op2 = new BitmapFactory.Options(); op2.inSampleSize = sample;
        got = BitmapFactory.decodeByteArray(data, 0, data.length, op2);
        if (got != null) synchronized (photos) { if (photos.size() > 80) photos.clear(); photos.put(url, got); }
      } catch (Throwable e) { }
      final Bitmap bm = got;
      final List<ImageView> w; synchronized (photoWait) { w = photoWait.remove(url); }
      if (bm != null && w != null) ui.post(() -> { for (ImageView x : w) if (url.equals(x.getTag())) x.setImageBitmap(bm); });
      else if (w != null) ui.post(() -> { for (ImageView x : w) if (url.equals(x.getTag())) x.setTag(null); });
    }).start();
  }

  /* ---------- the small live window over Circle and over other apps (Back / Home) ---------- */
  static class Mini {
    static FrameLayout view; static WindowManager wm; static WindowManager.LayoutParams lp;
    static SurfaceViewRenderer r; static VideoTrack shown; static View cover; static ImageView pic; static TextView letter;
    static final Runnable tick = new Runnable() { public void run() {
      if (view == null) return;
      if (!active()) { hide(); return; }
      VideoTrack want = track();
      if (want != shown) {
        try { if (shown != null) shown.removeSink(r); } catch (Exception e) { }
        shown = want;
        try { if (want != null) want.addSink(r); else r.clearImage(); } catch (Exception e) { }
      }
      cover.setVisibility(want == null ? View.VISIBLE : View.GONE);
      try { r.setMirror(host && front); } catch (Exception e) { }
      ui.postDelayed(this, 1000);
    } };
    /* the main picture: my camera (host), else the host's */
    static VideoTrack track() {
      if (host) return camOn ? vTrack : null;
      String id = null;
      synchronized (stage) { if (!stage.isEmpty()) id = stage.get(0).optString("id"); }
      if (id == null) return null;
      synchronized (remoteVid) { return remoteVid.get(id); }
    }
    static boolean show(final Context c) {
      if (view != null) return true;
      if (!active()) return false;
      try {
        final float d = c.getResources().getDisplayMetrics().density;
        wm = (WindowManager) c.getSystemService(Context.WINDOW_SERVICE);
        FrameLayout box = new FrameLayout(c);
        box.setBackgroundColor(0xFF000000);
        r = new SurfaceViewRenderer(c);
        r.init(NativeCall.egl.getEglBaseContext(), null);
        r.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL);
        r.setZOrderMediaOverlay(true);
        box.addView(r, new FrameLayout.LayoutParams(-1, -1));
        /* camera off / not yet: the photo (or the first letter) */
        FrameLayout cv = new FrameLayout(c); cover = cv;
        cv.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{ 0xFF1E2A5A, 0xFF0B1026 }));
        String nm = host ? NativeCallActivity.myName : hostName;
        letter = new TextView(c); letter.setTextColor(0xFFFFFFFF); letter.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30); letter.setTypeface(Typeface.DEFAULT_BOLD); letter.setGravity(Gravity.CENTER);
        letter.setText(nm == null || nm.trim().isEmpty() ? "C" : nm.trim().substring(0, 1).toUpperCase());
        cv.addView(letter, new FrameLayout.LayoutParams(-1, -1));
        pic = new ImageView(c); pic.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cv.addView(pic, new FrameLayout.LayoutParams((int) (64 * d), (int) (64 * d), Gravity.CENTER));
        pic.setClipToOutline(true); pic.setOutlineProvider(new android.view.ViewOutlineProvider() { public void getOutline(View v, android.graphics.Outline o) { o.setOval(0, 0, v.getWidth(), v.getHeight()); } });
        String ph = host ? NativeCall.myAvatar : hostAvatar;
        if ((ph == null || ph.isEmpty()) && host) ph = hostAvatar;
        photoInto(pic, ph);
        box.addView(cv, new FrameLayout.LayoutParams(-1, -1));
        /* LIVE */
        TextView lv = new TextView(c); lv.setText("LIVE"); lv.setTextColor(0xFFFFFFFF); lv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10); lv.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable lb = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{ 0xFFFF2D55, 0xFFE11D48 }); lb.setCornerRadius(8 * d); lv.setBackground(lb);
        lv.setPadding((int) (6 * d), (int) (2 * d), (int) (6 * d), (int) (2 * d));
        FrameLayout.LayoutParams ll = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START); ll.leftMargin = ll.topMargin = (int) (6 * d);
        box.addView(lv, ll);
        /* a viewer can close it (= leave the live); the host ends the live from the full screen */
        if (!host && !publishing) {
          ImageView x = new ImageView(c); x.setImageDrawable(new Icon(I_X, 0xFFFFFFFF));
          int pp = (int) (5 * d); x.setPadding(pp, pp, pp, pp);
          GradientDrawable xb = new GradientDrawable(); xb.setShape(GradientDrawable.OVAL); xb.setColor(0x99000000); x.setBackground(xb);
          FrameLayout.LayoutParams xl = new FrameLayout.LayoutParams((int) (26 * d), (int) (26 * d), Gravity.TOP | Gravity.END); xl.rightMargin = xl.topMargin = (int) (5 * d);
          box.addView(x, xl);
          x.setOnClickListener(v -> stop(null));
        }
        GradientDrawable fr = new GradientDrawable(); fr.setColor(0); fr.setStroke((int) (2 * d), 0xCCFFFFFF); fr.setCornerRadius(10 * d);
        View frame = new View(c); frame.setBackground(fr);
        box.addView(frame, new FrameLayout.LayoutParams(-1, -1));
        int type = Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
        int w = (int) (112 * d), h = (int) (190 * d);
        lp = new WindowManager.LayoutParams(w, h, type,
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS, android.graphics.PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.x = c.getResources().getDisplayMetrics().widthPixels - w - (int) (12 * d);
        lp.y = (int) (110 * d);
        /* drag to move; a tap opens the live again */
        final float slop = 10 * d;
        box.setOnTouchListener(new View.OnTouchListener() {
          float sx, sy; int ox, oy; boolean moved;
          public boolean onTouch(View v, android.view.MotionEvent e) {
            switch (e.getActionMasked()) {
              case android.view.MotionEvent.ACTION_DOWN: sx = e.getRawX(); sy = e.getRawY(); ox = lp.x; oy = lp.y; moved = false; return true;
              case android.view.MotionEvent.ACTION_MOVE:
                float dx = e.getRawX() - sx, dy = e.getRawY() - sy;
                if (Math.abs(dx) > slop || Math.abs(dy) > slop) moved = true;
                if (moved) { lp.x = (int) (ox + dx); lp.y = (int) (oy + dy); try { wm.updateViewLayout(view, lp); } catch (Exception x) { } }
                return true;
              case android.view.MotionEvent.ACTION_UP: if (!moved) restore(c); return true;
            }
            return false;
          }
        });
        wm.addView(box, lp);
        view = box;
        shown = null;
        ui.post(tick);
        return true;
      } catch (Throwable e) {
        Log.w("LiveCall", "mini window: " + e);
        try { if (r != null) r.release(); } catch (Exception x) { }
        view = null; r = null;
        return false;
      }
    }
    static void restore(Context c) {
      hide();
      try { c.startActivity(new Intent(c, Screen.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)); } catch (Exception e) { }
    }
    static void hide() {
      ui.removeCallbacks(tick);
      if (view == null) return;
      try { if (shown != null) shown.removeSink(r); } catch (Exception e) { }
      shown = null;
      try { r.release(); } catch (Exception e) { }
      try { wm.removeView(view); } catch (Exception e) { }
      view = null; r = null;
    }
  }

  /* ================= the live screen ================= */
  public static class Screen extends Activity {
    static Screen inst;
    /* one box per camera on the stage */
    static class Tile { FrameLayout box; SurfaceViewRenderer r; TextView name, off, offName, hostTag; LinearLayout offBox; Av av; VideoTrack shown; String uid; }
    final Map<String, Tile> tiles = new HashMap<>();
    FrameLayout stageV;
    TextView nameV, liveV, countV, timeV, waitV, titleV, hintV, tapV, statHeart, statLike;
    View sendB;
    LinearLayout whoBox, emptyV, barV, sayV, ctlV, sideV; View coverV;
    Av avTop;
    /* host buttons on the upper right; the "wants to join" note; the extra counts (gifts) */
    LinearLayout hostCol; TextView statGift, reqV; View topV, bottomV;
    /* the buttons hide after 10 s with nothing pressed (host and guests); a tap brings them back */
    boolean ctlShown = true, armed = false, swallow = false, statsOpen = false, inPip = false, keepFull = false;
    final Runnable hideRun = () -> setShown(false);
    android.app.Dialog guestsDlg; LinearLayout guestsBody; String guestsKey = "";
    LinearLayout commentsV;
    EditText input;
    FrameLayout root;
    final Random rnd = new Random();
    String layoutKey = "", ctlKey = "";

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
    /* a round profile photo with the first letter under it (and a colourful ring) */
    static class Av { FrameLayout root; TextView letter; ImageView img; }
    Av avatar(int size, boolean ring) {
      Av a = new Av();
      a.root = new FrameLayout(this);
      if (ring) {
        GradientDrawable rg = new GradientDrawable(); rg.setShape(GradientDrawable.OVAL);
        rg.setGradientType(GradientDrawable.SWEEP_GRADIENT); rg.setColors(new int[]{ 0xFFFF2D87, 0xFFFF8A00, 0xFF5B8CFF, 0xFF7A5CFF, 0xFFFF2D87 });
        a.root.setBackground(rg); int p = dp(size >= 60 ? 3 : 2); a.root.setPadding(p, p, p, p);
      }
      FrameLayout in = new FrameLayout(this);
      in.setClipToOutline(true); in.setOutlineProvider(new android.view.ViewOutlineProvider() { public void getOutline(View v, android.graphics.Outline o) { o.setOval(0, 0, v.getWidth(), v.getHeight()); } });
      a.letter = label("", size * 0.42f, 0xFFFFFFFF, true); a.letter.setGravity(Gravity.CENTER); a.letter.setShadowLayer(0, 0, 0, 0);
      a.letter.setBackground(grad(0xFF2457D6, 0xFF7A5CFF, 0));
      a.img = new ImageView(this); a.img.setScaleType(ImageView.ScaleType.CENTER_CROP);
      in.addView(a.letter, new FrameLayout.LayoutParams(-1, -1)); in.addView(a.img, new FrameLayout.LayoutParams(-1, -1));
      a.root.addView(in, new FrameLayout.LayoutParams(-1, -1));
      return a;
    }
    void setAv(Av a, String name, String url) {
      String n = name == null || name.trim().isEmpty() ? "?" : name.trim().substring(0, 1).toUpperCase();
      a.letter.setText(n);
      photoInto(a.img, url);
    }
    /* my own photo: from the app, else from the live (the server sends it) */
    String myPhoto() {
      String a = NativeCall.myAvatar;
      if (a != null && !a.isEmpty()) return a;
      if (host && hostAvatar != null && !hostAvatar.isEmpty()) return hostAvatar;
      synchronized (stage) { for (JSONObject p : stage) if (me().equals(p.optString("id"))) return p.optString("avatar", ""); }
      return "";
    }
    String hostOrMe() { String n = host ? hostName : NativeCallActivity.myName; return n == null || n.isEmpty() ? "You" : n; }
    TextView stat(String icon, int color) {
      TextView t = label("", 11, 0xE6FFFFFF, true); t.setGravity(Gravity.CENTER_VERTICAL);
      Icon i = new Icon(icon, color); i.setBounds(0, 0, dp(12), dp(12)); t.setCompoundDrawables(i, null, null, null); t.setCompoundDrawablePadding(dp(3));
      return t;
    }
    LinearLayout.LayoutParams gapLp(int left) { LinearLayout.LayoutParams l = new LinearLayout.LayoutParams(-2, -2); l.leftMargin = dp(left); return l; }
    ImageView iconView(String path, int color, int pad) { ImageView v = new ImageView(this); v.setImageDrawable(new Icon(path, color)); v.setPadding(dp(pad), dp(pad), dp(pad), dp(pad)); return v; }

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
      stageV = new FrameLayout(this);
      root.addView(stageV, new FrameLayout.LayoutParams(-1, -1));
      stageV.addOnLayoutChangeListener((v, l, t, r, bt, ol, ot, or, ob) -> { if (r - l != or - ol || bt - t != ob - ot) { layoutKey = ""; ui.post(this::layoutTiles); } });

      coverV = new View(this); coverV.setBackgroundColor(0xFF000000); coverV.setVisibility(View.GONE);
      root.addView(coverV, new FrameLayout.LayoutParams(-1, -1));
      /* first tap: watch only -> the controls show; double tap: a heart; swipe up/down: next / previous live; host taps a guest: take them out */
      final android.view.GestureDetector gd = new android.view.GestureDetector(this, new android.view.GestureDetector.SimpleOnGestureListener() {
        @Override public boolean onDoubleTap(android.view.MotionEvent e) { if (!host && !calm) { heart(); floatHeart(); } return true; }
        @Override public boolean onSingleTapConfirmed(android.view.MotionEvent e) {
          hideKeyboard();
          if (!host && calm) { calm = false; paint(); return true; }
          /* host: a tap only brings the buttons back (guests are taken out from the Guests panel) */
          return true;
        }
        @Override public boolean onDown(android.view.MotionEvent e) { return true; }
        @Override public boolean onFling(android.view.MotionEvent e1, android.view.MotionEvent e2, float vx, float vy) {
          if (!feedMode || e1 == null || e2 == null) return false;
          float dy = e2.getY() - e1.getY(), dx = e2.getX() - e1.getX();
          if (Math.abs(dy) < dp(70) || Math.abs(dy) < Math.abs(dx)) return false;
          hideKeyboard();
          if (inStage()) { toast("Leave the live as a guest first"); return true; }
          if (dy < 0) { if (feedPos + 1 < feedSize()) slide(true); next(); }
          else { if (feedPos > 0) slide(false); prev(); }
          return true;
        }
      });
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

      /* ---- top: profile photo (gradient ring), "You are live", viewers / hearts / likes; LIVE, viewers, close ---- */
      LinearLayout top = new LinearLayout(this);
      top.setOrientation(LinearLayout.HORIZONTAL); top.setGravity(Gravity.CENTER_VERTICAL);
      top.setPadding(dp(10), dp(10), dp(10), dp(10));
      LinearLayout who = new LinearLayout(this); whoBox = who;
      who.setOrientation(LinearLayout.HORIZONTAL); who.setGravity(Gravity.CENTER_VERTICAL);
      GradientDrawable wb = pill(0x73000000, 28); wb.setStroke(dp(1), 0x22FFFFFF); who.setBackground(wb); who.setPadding(dp(4), dp(4), dp(14), dp(4));
      avTop = avatar(44, true);
      who.addView(avTop.root, new LinearLayout.LayoutParams(dp(44), dp(44)));
      LinearLayout nm = new LinearLayout(this); nm.setOrientation(LinearLayout.VERTICAL); nm.setPadding(dp(9), 0, 0, 0);
      nameV = label("", 15, 0xFFFFFFFF, true); nameV.setMaxLines(1); nameV.setMaxWidth(dp(150)); nameV.setEllipsize(android.text.TextUtils.TruncateAt.END);
      LinearLayout stats = new LinearLayout(this); stats.setOrientation(LinearLayout.HORIZONTAL); stats.setGravity(Gravity.CENTER_VERTICAL);
      statHeart = stat(I_HEART, 0xFFFF4D6D); statLike = stat(I_LIKE, 0xFF5B8CFF); statGift = stat(I_GIFT, 0xFFFF6FB5);
      timeV = label("", 11, 0xCCFFFFFF, true);
      stats.addView(statLike); stats.addView(statHeart, gapLp(8)); stats.addView(statGift, gapLp(8)); stats.addView(timeV, gapLp(8));
      who.setOnClickListener(v -> { statsOpen = !statsOpen; paint(); });
      nm.addView(nameV); nm.addView(stats);
      who.addView(nm);
      /* the name box takes what is left of the row (never pushes LIVE / viewers / close off the screen) */
      FrameLayout whoHold = new FrameLayout(this);
      whoHold.addView(who, new FrameLayout.LayoutParams(-2, -2, Gravity.START | Gravity.CENTER_VERTICAL));
      top.addView(whoHold, new LinearLayout.LayoutParams(0, -2, 1f));
      liveV = label("LIVE", 13, 0xFFFFFFFF, true); liveV.setShadowLayer(0, 0, 0, 0); liveV.setGravity(Gravity.CENTER_VERTICAL);
      liveV.setBackground(grad(0xFFFF2D55, 0xFFE11D48, 18)); liveV.setPadding(dp(10), dp(5), dp(12), dp(5));
      Icon li = new Icon(I_LIVE, 0xFFFFFFFF); li.setBounds(0, 0, dp(16), dp(16)); liveV.setCompoundDrawables(li, null, null, null); liveV.setCompoundDrawablePadding(dp(4));
      top.addView(liveV);
      countV = label("0", 13, 0xFFFFFFFF, true); countV.setShadowLayer(0, 0, 0, 0); countV.setGravity(Gravity.CENTER_VERTICAL);
      countV.setBackground(pill(0x80000000, 18)); countV.setPadding(dp(10), dp(5), dp(12), dp(5));
      Icon ce = new Icon(I_EYE, 0xFFFFFFFF); ce.setBounds(0, 0, dp(16), dp(16)); countV.setCompoundDrawables(ce, null, null, null); countV.setCompoundDrawablePadding(dp(4));
      top.addView(countV, gapLp(6));
      countV.setOnClickListener(v -> showViewers());
      ImageView close = new ImageView(this); close.setImageDrawable(new Icon(I_X, 0xFFFFFFFF)); close.setPadding(dp(9), dp(9), dp(9), dp(9));
      close.setBackground(grad(0x80000000, 0x80000000, 0));
      LinearLayout.LayoutParams xlp = new LinearLayout.LayoutParams(dp(38), dp(38)); xlp.leftMargin = dp(8);
      top.addView(close, xlp);
      close.setOnClickListener(v -> askClose()); pressAnim(close);
      root.addView(top, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
      topV = top;

      titleV = label("", 14, 0xFFFFFFFF, true);
      titleV.setBackground(pill(0x55000000, 10)); titleV.setPadding(dp(10), dp(4), dp(10), dp(4)); titleV.setVisibility(View.GONE);
      FrameLayout.LayoutParams tlp = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START); tlp.topMargin = dp(70); tlp.leftMargin = dp(12);
      root.addView(titleV, tlp);

      reqV = label("", 13, 0xFFFFFFFF, true); reqV.setShadowLayer(0, 0, 0, 0); reqV.setGravity(Gravity.CENTER_VERTICAL);
      reqV.setBackground(grad(0xF2F59E0B, 0xF2FBBF24, 16)); reqV.setPadding(dp(10), dp(6), dp(12), dp(6)); reqV.setCompoundDrawablePadding(dp(6));
      Icon rqi = new Icon(I_HAND, 0xFFFFFFFF); rqi.setBounds(0, 0, dp(16), dp(16)); reqV.setCompoundDrawables(rqi, null, null, null);
      reqV.setMaxLines(1); reqV.setMaxWidth(dp(230)); reqV.setEllipsize(android.text.TextUtils.TruncateAt.END); reqV.setVisibility(View.GONE);
      reqV.setOnClickListener(v -> showGuestsPanel()); pressAnim(reqV);
      FrameLayout.LayoutParams rql = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START); rql.topMargin = dp(106); rql.leftMargin = dp(12);
      root.addView(reqV, rql);

      hostCol = new LinearLayout(this); hostCol.setOrientation(LinearLayout.VERTICAL); hostCol.setGravity(Gravity.CENTER_HORIZONTAL); hostCol.setVisibility(View.GONE);
      FrameLayout.LayoutParams hcl = new FrameLayout.LayoutParams(dp(66), -2, Gravity.TOP | Gravity.END); hcl.topMargin = dp(70); hcl.rightMargin = dp(6);
      root.addView(hostCol, hcl);

      waitV = label("", 16, 0xFFFFFFFF, true); waitV.setGravity(Gravity.CENTER);
      root.addView(waitV, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

      /* ---- bottom: comments + comment box (left), round buttons (right side), "tap" hint, bottom bar ---- */
      LinearLayout bottom = new LinearLayout(this);
      bottom.setOrientation(LinearLayout.VERTICAL);
      bottom.setPadding(dp(8), 0, dp(8), dp(8));
      LinearLayout mid = new LinearLayout(this); mid.setOrientation(LinearLayout.HORIZONTAL); mid.setGravity(Gravity.BOTTOM);
      LinearLayout left = new LinearLayout(this); left.setOrientation(LinearLayout.VERTICAL);
      commentsV = new LinearLayout(this); commentsV.setOrientation(LinearLayout.VERTICAL);
      left.addView(commentsV, new LinearLayout.LayoutParams(-1, -2));

      LinearLayout say = new LinearLayout(this); sayV = say; barV = say;
      say.setOrientation(LinearLayout.HORIZONTAL); say.setGravity(Gravity.CENTER_VERTICAL);
      say.setPadding(0, dp(8), 0, dp(2));
      LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.HORIZONTAL); box.setGravity(Gravity.CENTER_VERTICAL);
      GradientDrawable boxBg = pill(0x8C000000, 22); boxBg.setStroke(dp(1), 0x33FFFFFF); box.setBackground(boxBg);
      box.setPadding(dp(12), 0, dp(4), 0);
      box.addView(iconView(I_CHAT, 0xE6FFFFFF, 0), new LinearLayout.LayoutParams(dp(20), dp(20)));
      input = new EditText(this);
      input.setHint(host ? "Reply to your viewers\u2026" : "Add a comment\u2026");
      input.setHintTextColor(0xB3FFFFFF); input.setTextColor(0xFFFFFFFF); input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
      input.setSingleLine(true); input.setImeOptions(EditorInfo.IME_ACTION_SEND); input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
      input.setFilters(new android.text.InputFilter[]{ new android.text.InputFilter.LengthFilter(200) });
      input.setBackground(null); input.setPadding(dp(8), 0, dp(4), 0);
      input.setOnEditorActionListener((v, id, e) -> { if (id == EditorInfo.IME_ACTION_SEND || (e != null && e.getKeyCode() == KeyEvent.KEYCODE_ENTER)) { send(); return true; } return false; });
      box.addView(input, new LinearLayout.LayoutParams(0, -1, 1f));
      if (!host) {
        /* reactions (viewers and guests) */
        ImageView emo = iconView(I_SMILE, 0xFFFFFFFF, 8);
        emo.setOnClickListener(v -> showReacts()); pressAnim(emo);
        box.addView(emo, new LinearLayout.LayoutParams(dp(38), dp(38)));
      }
      say.addView(box, new LinearLayout.LayoutParams(0, dp(44), 1f));
      sendB = iconView(I_SEND, 0xFFFFFFFF, 11);
      sendB.setBackground(grad(0xFF2457D6, 0xFF5B8CFF, 0));
      LinearLayout.LayoutParams sl = new LinearLayout.LayoutParams(dp(44), dp(44)); sl.leftMargin = dp(6);
      say.addView(sendB, sl);
      sendB.setOnClickListener(v -> send()); pressAnim(sendB);
      left.addView(say, new LinearLayout.LayoutParams(-1, -2));
      mid.addView(left, new LinearLayout.LayoutParams(0, -2, 1f));
      /* right side: heart, like, gift, share, join, leave (viewer) / requests, gifts, share (host) */
      sideV = new LinearLayout(this); sideV.setOrientation(LinearLayout.VERTICAL); sideV.setGravity(Gravity.CENTER_HORIZONTAL);
      LinearLayout.LayoutParams sdl = new LinearLayout.LayoutParams(dp(66), -2); sdl.leftMargin = dp(6);
      mid.addView(sideV, sdl);
      bottom.addView(mid, new LinearLayout.LayoutParams(-1, -2));

      tapV = label("Tap the screen to like, comment, send gifts or join", 13, 0xFFFFFFFF, true);
      tapV.setBackground(pill(0x88000000, 16)); tapV.setPadding(dp(14), dp(7), dp(14), dp(7)); tapV.setGravity(Gravity.CENTER);
      LinearLayout.LayoutParams tvl = new LinearLayout.LayoutParams(-2, -2); tvl.gravity = Gravity.CENTER_HORIZONTAL; tvl.topMargin = dp(8);
      bottom.addView(tapV, tvl);

      /* bottom bar: camera, mic, flip, guests, beauty, settings + a big End / Leave guest */
      ctlV = new LinearLayout(this); ctlV.setOrientation(LinearLayout.HORIZONTAL); ctlV.setGravity(Gravity.CENTER_VERTICAL);
      LinearLayout.LayoutParams dl = new LinearLayout.LayoutParams(-1, -2); dl.topMargin = dp(6);
      bottom.addView(ctlV, dl);
      root.addView(bottom, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
      bottomV = bottom;

      if (feedMode) {
        /* nobody live (any more): back to the Live page */
        emptyV = new LinearLayout(this); emptyV.setOrientation(LinearLayout.VERTICAL); emptyV.setGravity(Gravity.CENTER);
        emptyV.setPadding(dp(30), 0, dp(30), 0); emptyV.setBackgroundColor(0xFF000000);
        TextView ic = label("\uD83D\uDCFA", 54, 0xFFFFFFFF, false); ic.setGravity(Gravity.CENTER);
        TextView emptyMsg = label("Nobody is live right now", 17, 0xFFFFFFFF, true); emptyMsg.setGravity(Gravity.CENTER);
        TextView back = roundBtn("Back to Live", 0xFF2468FF, 16); back.setPadding(dp(26), dp(12), dp(26), dp(12)); back.setBackground(pill(0xFF2468FF, 24));
        back.setOnClickListener(v -> stop(null));
        emptyV.addView(ic); emptyV.addView(emptyMsg);
        LinearLayout.LayoutParams gl = new LinearLayout.LayoutParams(-2, -2); gl.topMargin = dp(20); emptyV.addView(back, gl);
        emptyV.setVisibility(View.GONE);
        FrameLayout.LayoutParams elp = new FrameLayout.LayoutParams(-1, -1); elp.topMargin = dp(60);
        root.addView(emptyV, elp);
        /* first time: show that swiping up opens more lives */
        hintV = label("\u2303  Swipe up for the next live", 13, 0xFFFFFFFF, true); hintV.setBackground(pill(0x66000000, 14)); hintV.setPadding(dp(12), dp(6), dp(12), dp(6)); hintV.setVisibility(View.GONE);
        FrameLayout.LayoutParams hl = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER); hl.topMargin = dp(120);
        root.addView(hintV, hl);
      }

      setContentView(root);
      boolean back = active() && (host ? started : (publishing || !remoteVid.isEmpty()));
      setWait(back ? null : host ? "Starting your live\u2026" : "Opening the live\u2026");
      Mini.hide();
      layoutTiles();
      paint();
      ui.post(clock);

      /* start once camera + mic are allowed (host) */
      Intent in = getIntent();
      String mode = in == null ? null : in.getStringExtra("mode");
      if ("host".equals(mode) && !active()) {
        if (needPerms()) { keepFull = true; requestPermissions(new String[]{ Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO }, 91); }
        else startHost(this, in.getStringExtra("title"));
      }
    }
    boolean needPerms() { return !has(Manifest.permission.CAMERA) || !has(Manifest.permission.RECORD_AUDIO); }
    boolean has(String p) { return Build.VERSION.SDK_INT < 23 || checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED; }
    @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) {
      super.onRequestPermissionsResult(code, p, r);
      if (code == 91) {
        if (needPerms()) { Toast.makeText(this, "Allow the camera and microphone to go live", Toast.LENGTH_LONG).show(); finish(); return; }
        startHost(this, getIntent().getStringExtra("title"));
      } else if (code == 93) {
        if (has(Manifest.permission.CAMERA)) setCam(true); else Toast.makeText(this, "Allow the camera to turn it on", Toast.LENGTH_LONG).show();
      } else if (code == 94) {
        if (has(Manifest.permission.RECORD_AUDIO)) setMic(true); else Toast.makeText(this, "Allow the microphone to turn it on", Toast.LENGTH_LONG).show();
      }
    }
    /* my camera / mic button: the permission is asked only when I turn it ON */
    void camTapped() {
      if (camOn) { setCam(false); return; }
      if (!has(Manifest.permission.CAMERA)) { keepFull = true; requestPermissions(new String[]{ Manifest.permission.CAMERA }, 93); return; }
      setCam(true);
    }
    void micTapped() {
      if (micOn) { setMic(false); return; }
      if (!has(Manifest.permission.RECORD_AUDIO)) { keepFull = true; requestPermissions(new String[]{ Manifest.permission.RECORD_AUDIO }, 94); return; }
      setMic(true);
    }
    void joinTapped() {
      String g = myGuest;
      if (publishing || "joined".equals(g) || "accepted".equals(g)) {
        new AlertDialog.Builder(this).setTitle("Leave the stage?").setMessage("Your camera and microphone go off. You keep watching the live.")
          .setPositiveButton("Leave", (d, w) -> { guestLeave(); paint(); }).setNegativeButton("Stay", null).show();
      } else if ("requested".equals(g)) {
        new AlertDialog.Builder(this).setTitle("Waiting for the host").setMessage("Cancel your request to join?")
          .setPositiveButton("Cancel request", (d, w) -> cancelJoin()).setNegativeButton("Keep waiting", null).show();
      } else if ("invited".equals(g)) {
        askInvite();
      } else if (!canRequest) {
        toast("off".equals(setRequests) ? "The host is not taking requests to join" : "Only the host's friends can ask to join");
      } else {
        new AlertDialog.Builder(this).setTitle("Ask to join this live?")
          .setMessage("If the host lets you in, you join with your camera and microphone OFF. You turn them on yourself.")
          .setPositiveButton("Ask to join", (d, w) -> requestJoin()).setNegativeButton("Not now", null).show();
      }
    }
    /* the host invited me */
    AlertDialog inviteDlg;
    void askInvite() {
      if (!"invited".equals(myGuest) || isFinishing()) return;
      if (inviteDlg != null && inviteDlg.isShowing()) return;
      String hn = hostName == null || hostName.isEmpty() ? "The host" : hostName;
      inviteDlg = new AlertDialog.Builder(this).setTitle(hn + " invites you to join the live")
        .setMessage("You join with your camera and microphone OFF. You can turn them on yourself.")
        .setPositiveButton("Accept", (d, w) -> answerInvite(true))
        .setNegativeButton("Decline", (d, w) -> answerInvite(false))
        .setCancelable(false).show();
    }
    void showRequests() {
      final List<JSONObject> rq; synchronized (requests) { rq = new ArrayList<>(requests); }
      int on = guestsOn();
      if (rq.isEmpty()) { Toast.makeText(this, "No requests right now \u00B7 " + on + " of " + maxGuests + " guests in the live", Toast.LENGTH_SHORT).show(); return; }
      String[] names = new String[rq.size()];
      for (int i = 0; i < rq.size(); i++) names[i] = rq.get(i).optString("name", "Circle user");
      new AlertDialog.Builder(this).setTitle("Want to join (" + on + " of " + maxGuests + " in)")
        .setItems(names, (d, i) -> {
          final JSONObject r = rq.get(i);
          new AlertDialog.Builder(this).setTitle("Let " + r.optString("name", "this person") + " into your live?")
            .setMessage("They join with camera and microphone off.")
            .setPositiveButton("Accept", (d2, w) -> hostAnswer(r.optString("id"), "accept"))
            .setNegativeButton("Decline", (d2, w) -> hostAnswer(r.optString("id"), "decline"))
            .setNeutralButton("Later", null).show();
        }).setNegativeButton("Close", null).show();
    }
    int guestsOn() { int on = 0; synchronized (stage) { for (JSONObject p : stage) if (!p.optBoolean("host")) on++; } return on; }
    /* host: who is watching, with Invite / Accept / Remove */
    void showInvite() {
      final List<JSONObject> vl = new ArrayList<>();
      synchronized (viewerList) { for (JSONObject v : viewerList) if (!me().equals(v.optString("id"))) vl.add(v); }
      if (vl.isEmpty()) { Toast.makeText(this, "Nobody is watching yet", Toast.LENGTH_SHORT).show(); return; }
      String[] rows = new String[vl.size()];
      for (int i = 0; i < vl.size(); i++) {
        String g = vl.get(i).isNull("guest") ? "" : vl.get(i).optString("guest", "");
        String tag = "invited".equals(g) ? "  \u00B7 invited" : ("joined".equals(g) || "accepted".equals(g)) ? "  \u00B7 in the live" : "requested".equals(g) ? "  \u00B7 wants to join" : "";
        rows[i] = vl.get(i).optString("name", "Circle user") + tag;
      }
      new AlertDialog.Builder(this).setTitle(viewers + " watching \u00B7 " + guestsOn() + " of " + maxGuests + " guests")
        .setItems(rows, (d, i) -> {
          final JSONObject v = vl.get(i);
          final String id = v.optString("id"), n = v.optString("name", "this person");
          String g = v.isNull("guest") ? "" : v.optString("guest", "");
          if ("joined".equals(g) || "accepted".equals(g)) {
            new AlertDialog.Builder(this).setTitle("Take " + n + " out of your live?")
              .setPositiveButton("Remove", (d2, w) -> hostAnswer(id, "remove")).setNegativeButton("Cancel", null).show();
          } else if ("invited".equals(g)) {
            Toast.makeText(this, "Waiting for " + n + " to answer", Toast.LENGTH_SHORT).show();
          } else if ("requested".equals(g)) {
            hostAnswer(id, "accept");
          } else {
            new AlertDialog.Builder(this).setTitle("Invite " + n + " to join your live?")
              .setMessage("They join only if they accept, with camera and microphone off.")
              .setPositiveButton("Invite", (d2, w) -> { hostAnswer(id, "invite"); Toast.makeText(this, "Invitation sent", Toast.LENGTH_SHORT).show(); })
              .setNegativeButton("Cancel", null).show();
          }
        }).setNegativeButton("Close", null).show();
    }
    /* host: change the settings during the live (tap a line to change it) */
    void showLiveSettings() {
      final String[] req = { setRequests }, com = { setComments };
      final boolean[] gf = { setGifts };
      final int[] mg = { maxGuests };
      final Runnable[] show = new Runnable[1];
      show[0] = () -> {
        String[] rows = {
          "Who can ask to join: " + word(req[0]),
          "Comments: " + word(com[0]),
          "Gifts: " + (gf[0] ? "On" : "Off"),
          "Most guests: " + mg[0],
          "Share this live",
          "Gifts you got: " + giftCount,
        };
        new AlertDialog.Builder(this).setTitle("Live settings")
          .setItems(rows, (d, i) -> {
            if (i == 4) { shareLive(); return; }
            if (i == 5) { showGiftsIn(); return; }
            if (i == 0) req[0] = "everyone".equals(req[0]) ? "friends" : "friends".equals(req[0]) ? "off" : "everyone";
            else if (i == 1) com[0] = "everyone".equals(com[0]) ? "friends" : "friends".equals(com[0]) ? "off" : "everyone";
            else if (i == 2) gf[0] = !gf[0];
            else mg[0] = mg[0] >= 10 ? 1 : mg[0] + 1;
            show[0].run();
          })
          .setPositiveButton("Save", (d, w) -> {
            try { saveSettings(new JSONObject().put("requests", req[0]).put("comments", com[0]).put("gifts", gf[0]).put("maxGuests", mg[0])); } catch (Exception e) { }
          })
          .setNegativeButton("Cancel", null).show();
      };
      show[0].run();
    }
    String word(String v) { return "friends".equals(v) ? "Friends" : "off".equals(v) ? "Nobody / Off" : "Anyone"; }
    void showGifts() {
      if (!canGift) { toast("Gifts are off in this live"); return; }
      String[] rows = new String[GIFTS.length];
      for (int i = 0; i < GIFTS.length; i++) rows[i] = GIFTS[i][1] + "   " + GIFTS[i][2];
      new AlertDialog.Builder(this).setTitle("Send a free gift")
        .setItems(rows, (d, i) -> { bigGift(GIFTS[i][0], "You"); gift(GIFTS[i][0]); giftCount++; ctlKey = ""; paint(); })
        .setNegativeButton("Close", null).show();
    }
    void showReacts() {
      new AlertDialog.Builder(this).setTitle("React")
        .setItems(REACTS, (d, i) -> { floatText(REACTS[i]); react(REACTS[i]); })
        .setNegativeButton("Close", null).show();
    }
    void shareLive() {
      if (liveId == null) return;
      String who = host ? "my" : (hostName == null || hostName.isEmpty() ? "this" : hostName + "'s");
      Intent s = new Intent(Intent.ACTION_SEND).setType("text/plain")
        .putExtra(Intent.EXTRA_TEXT, "Watch " + who + " live on Circle: __SITE_URL__/?live=" + liveId);
      keepFull = true;
      try { startActivity(Intent.createChooser(s, "Share live")); } catch (Exception e) { }
    }
    /* host taps a guest's box: take them out */
    void tapTile(float x, float y) {
      for (Tile t : tiles.values()) {
        if (t.uid.equals(me())) continue;
        int[] loc = new int[2]; t.box.getLocationInWindow(loc);
        int[] rl = new int[2]; root.getLocationInWindow(rl);
        float lx = loc[0] - rl[0], ly = loc[1] - rl[1];
        if (x >= lx && x < lx + t.box.getWidth() && y >= ly && y < ly + t.box.getHeight()) {
          final String uid = t.uid; final String nm = t.name.getText().toString();
          new AlertDialog.Builder(this).setTitle("Take " + nm + " out of your live?")
            .setPositiveButton("Remove", (d, w) -> hostAnswer(uid, "remove")).setNegativeButton("Cancel", null).show();
          return;
        }
      }
    }

    final Runnable clock = new Runnable() { public void run() {
      if (inst != Screen.this) return;
      if (t0 > 0 && started) { long s = (System.currentTimeMillis() - t0) / 1000; timeV.setText(String.format(java.util.Locale.US, "%d:%02d", s / 60, s % 60)); }
      ui.postDelayed(this, 1000);
    } };

    /* ---------- the camera boxes ---------- */
    /* who is on screen, in order: the stage (host first); plus me when I am not on the server yet.
       {userId, name, cam "1"/"0", mic "1"/"0", host "1"/"0", photo} */
    List<String[]> people() {
      List<String[]> out = new ArrayList<>();
      String me = me();
      Set<String> seen = new HashSet<>();
      synchronized (stage) {
        for (JSONObject p : stage) {
          String id = p.optString("id");
          if (seen.add(id)) out.add(new String[]{ id, p.optString("name", ""), p.optBoolean("cam", true) ? "1" : "0", p.optBoolean("mic", true) ? "1" : "0", p.optBoolean("host") ? "1" : "0", p.optString("avatar", "") });
        }
      }
      if (host && !seen.contains(me)) out.add(0, new String[]{ me, "You", "1", "1", "1", "" });
      if (!host && publishing && !seen.contains(me)) out.add(new String[]{ me, "You", "1", "1", "0", "" });
      if (!host && out.isEmpty() && liveId != null) out.add(new String[]{ "@host", hostName, "1", "1", "1", hostAvatar });
      return out;
    }
    VideoTrack trackFor(String uid) {
      String me = me();
      if (uid.equals(me)) return camOn ? vTrack : null;
      synchronized (remoteVid) {
        if (uid.equals("@host")) { synchronized (stage) { if (!stage.isEmpty()) return remoteVid.get(stage.get(0).optString("id")); } return null; }
        return remoteVid.get(uid);
      }
    }
    void layoutTiles() {
      if (inst != this || stageV == null) return;
      List<String[]> ps = people();
      int W = stageV.getWidth(), H = stageV.getHeight();
      if (W == 0 || H == 0) return;
      /* remove boxes of people who left */
      Set<String> keep = new HashSet<>(); for (String[] p : ps) keep.add(p[0]);
      for (String id : new ArrayList<>(tiles.keySet())) if (!keep.contains(id)) {
        Tile t = tiles.remove(id);
        try { if (t.shown != null) t.shown.removeSink(t.r); } catch (Exception e) { }
        try { t.r.release(); } catch (Exception e) { }
        stageV.removeView(t.box);
      }
      int n = Math.max(1, ps.size());
      /* host + up to 10 guests: 1 / 2 stacked / 2 columns / 3 columns */
      int cols = n <= 2 ? 1 : n <= 6 ? 2 : 3;
      int rows = (n + cols - 1) / cols;
      String key = W + "x" + H + ":" + n;
      String me = me();
      for (int i = 0; i < ps.size(); i++) {
        String[] p = ps.get(i);
        Tile t = tiles.get(p[0]);
        if (t == null) {
          t = new Tile(); t.uid = p[0];
          t.box = new FrameLayout(this);
          t.box.setBackgroundColor(0xFF111827);
          t.r = new SurfaceViewRenderer(this);
          t.r.init(NativeCall.egl.getEglBaseContext(), null);
          t.r.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL);
          t.r.setEnableHardwareScaler(true);
          t.box.addView(t.r, new FrameLayout.LayoutParams(-1, -1));
          /* camera off / connecting: the person's name on a dark blue box */
          t.offBox = new LinearLayout(this); t.offBox.setOrientation(LinearLayout.VERTICAL); t.offBox.setGravity(Gravity.CENTER);
          t.offBox.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{ 0xFF1E2A5A, 0xFF0B1026 }));
          t.av = avatar(72, true);
          t.offBox.addView(t.av.root, new LinearLayout.LayoutParams(dp(72), dp(72)));
          t.offName = label("", 14, 0xFFFFFFFF, true); t.offName.setGravity(Gravity.CENTER); t.offName.setMaxLines(1); t.offName.setEllipsize(android.text.TextUtils.TruncateAt.END);
          LinearLayout.LayoutParams onl = new LinearLayout.LayoutParams(-2, -2); onl.topMargin = dp(8);
          t.offBox.addView(t.offName, onl);
          t.off = label("", 12, 0xCCFFFFFF, true); t.off.setGravity(Gravity.CENTER_VERTICAL); t.off.setCompoundDrawablePadding(dp(5));
          t.off.setBackground(pill(0x59000000, 12)); t.off.setPadding(dp(10), dp(4), dp(10), dp(4));
          LinearLayout.LayoutParams ofl = new LinearLayout.LayoutParams(-2, -2); ofl.topMargin = dp(6);
          t.offBox.addView(t.off, ofl);
          t.box.addView(t.offBox, new FrameLayout.LayoutParams(-1, -1));
          t.hostTag = label("HOST", 10, 0xFFFFFFFF, true); t.hostTag.setBackground(pill(0xFF2457D6, 6)); t.hostTag.setPadding(dp(6), dp(1), dp(6), dp(1));
          FrameLayout.LayoutParams hl = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START); hl.leftMargin = dp(6); hl.topMargin = dp(6);
          t.box.addView(t.hostTag, hl);
          t.name = label("", 12, 0xFFFFFFFF, true); t.name.setGravity(Gravity.CENTER_VERTICAL); t.name.setCompoundDrawablePadding(dp(4));
          t.name.setBackground(pill(0x73000000, 10)); t.name.setPadding(dp(8), dp(3), dp(8), dp(3));
          FrameLayout.LayoutParams nl = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.START); nl.leftMargin = dp(6); nl.bottomMargin = dp(6);
          t.box.addView(t.name, nl);
          stageV.addView(t.box);
          tiles.put(p[0], t);
          key = "";
        }
        int c = i % cols, r = i / cols;
        /* the last row with fewer boxes is centred */
        int inRow = Math.min(cols, n - r * cols);
        int w = W / cols, h = H / rows;
        int x = (W - inRow * w) / 2 + c * w, y = r * h;
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) t.box.getLayoutParams();
        if (lp == null || lp.width != w || lp.height != h || lp.leftMargin != x || lp.topMargin != y) {
          lp = new FrameLayout.LayoutParams(w, h); lp.leftMargin = x; lp.topMargin = y;
          t.box.setLayoutParams(lp);
        }
        boolean mine = p[0].equals(me);
        boolean cOn = mine ? camOn : "1".equals(p[2]);
        boolean mOn = mine ? micOn : "1".equals(p[3]);
        VideoTrack want = trackFor(p[0]);
        boolean connecting = !mine && cOn && want == null;
        String shown = mine ? "You" : p[1];
        t.name.setText(shown);
        if (mOn) t.name.setCompoundDrawables(null, null, null, null);
        else { Icon mi = new Icon(I_MIC, 0xFFFFFFFF).off(); mi.setBounds(0, 0, dp(13), dp(13)); t.name.setCompoundDrawables(null, null, mi, null); }
        t.name.setVisibility(n > 1 ? View.VISIBLE : View.GONE);
        t.hostTag.setVisibility(n > 1 && "1".equals(p[4]) ? View.VISIBLE : View.GONE);
        t.offName.setText(shown == null ? "" : shown);
        setAv(t.av, mine ? hostOrMe() : p[1], mine ? myPhoto() : p[5]);
        float avs = Math.min(w, h) < dp(150) ? 48 : 72;
        LinearLayout.LayoutParams al = (LinearLayout.LayoutParams) t.av.root.getLayoutParams();
        if (al.width != dp(avs)) { al.width = dp(avs); al.height = dp(avs); t.av.root.setLayoutParams(al); t.av.letter.setTextSize(TypedValue.COMPLEX_UNIT_SP, avs * 0.42f); }
        t.offName.setVisibility(Math.min(w, h) < dp(120) ? View.GONE : View.VISIBLE);
        t.off.setText(connecting ? "Connecting\u2026" : "Camera off");
        if (connecting) t.off.setCompoundDrawables(null, null, null, null);
        else { Icon ci = new Icon(I_CAM, 0xFFFFFFFF).off(); ci.setBounds(0, 0, dp(14), dp(14)); t.off.setCompoundDrawables(ci, null, null, null); }
        t.offBox.setVisibility(!cOn || connecting ? View.VISIBLE : View.GONE);
        if (want != t.shown) {
          try { if (t.shown != null) t.shown.removeSink(t.r); } catch (Exception e) { }
          t.shown = want;
          if (want != null) want.addSink(t.r); else { try { t.r.clearImage(); } catch (Exception e) { } }
        }
        t.r.setMirror(mine && front);
      }
      layoutKey = key;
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
      emptyV.setVisibility(on ? View.VISIBLE : View.GONE);
      if (on) setWait(null);
      layoutTiles(); paint();
    }
    /* the picture slides away like TikTok, then the next live opens */
    void slide(boolean up) {
      if (root == null) return;
      final View snap = new View(this); snap.setBackgroundColor(0xFF000000);
      root.addView(snap, 2, new FrameLayout.LayoutParams(-1, -1));
      snap.setTranslationY(up ? root.getHeight() : -root.getHeight());
      snap.animate().translationY(0).setDuration(220).withEndAction(() -> root.removeView(snap)).start();
    }

    /* buttons: round, gradient, a word under each, a small "press" bounce */
    static final int[] G_GREY = { 0x40FFFFFF, 0x26FFFFFF }, G_GREEN = { 0xFF16A34A, 0xFF22C55E }, G_BLUE = { 0xFF2457D6, 0xFF5B8CFF },
      G_VIOLET = { 0xFF6D4AFF, 0xFFA78BFA }, G_PINK = { 0xFFFF2D87, 0xFFFF6FB5 }, G_HEART = { 0xFFFF2D55, 0xFFFF5C7A },
      G_RED = { 0xFFE11D48, 0xFFFF4D6D }, G_WAIT = { 0xFFF59E0B, 0xFFFBBF24 },
      G_LIME = { 0xFF4D7C0F, 0xFF84CC16 }, G_GLASS = { 0x59000000, 0x40000000 };
    static final int RING_CAM = 0xFF4ADE80, RING_MIC = 0xFFC6F432;
    GradientDrawable grad(int a, int b, float corner) {
      GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{ a, b });
      if (corner <= 0) g.setShape(GradientDrawable.OVAL); else g.setCornerRadius(dp(corner));
      return g;
    }
    void pressAnim(View v) {
      v.setOnTouchListener((x, e) -> {
        if (e.getAction() == android.view.MotionEvent.ACTION_DOWN) x.animate().scaleX(0.86f).scaleY(0.86f).setDuration(90).start();
        else if (e.getAction() == android.view.MotionEvent.ACTION_UP || e.getAction() == android.view.MotionEvent.ACTION_CANCEL) x.animate().scaleX(1f).scaleY(1f).setDuration(120).start();
        return false;
      });
    }
    /* size: the circle in dp; corner: 0 = round, >0 = rounded square (the big End button); ring: 0 or a colour */
    View ctl(String icon, String word, int[] g, boolean off, String badge, int size, float corner, int ring, View.OnClickListener on) {
      LinearLayout b = new LinearLayout(this); b.setOrientation(LinearLayout.VERTICAL); b.setGravity(Gravity.CENTER_HORIZONTAL);
      FrameLayout ic = new FrameLayout(this);
      ImageView i = new ImageView(this);
      Icon d = new Icon(icon, 0xFFFFFFFF); if (off) d.off();
      i.setImageDrawable(d);
      int pad = Math.round(size * (corner > 0 ? 0.27f : 0.25f)); i.setPadding(dp(pad), dp(pad), dp(pad), dp(pad));
      GradientDrawable bg = grad(g[0], g[1], corner);
      if (ring != 0) bg.setStroke(dp(3), ring); else bg.setStroke(dp(1), 0x38FFFFFF);
      i.setBackground(bg);
      if (Build.VERSION.SDK_INT >= 21) i.setElevation(dp(4));
      ic.addView(i, new FrameLayout.LayoutParams(dp(size), dp(size), Gravity.CENTER));
      if (badge != null) {
        TextView bd = roundBtn(badge, 0xFF2468FF, 10); bd.setPadding(dp(5), 0, dp(5), 0);
        boolean ratio = badge.contains("/");
        GradientDrawable bb = ratio ? grad(0xFF2457D6, 0xFF5B8CFF, 10) : grad(0xFFE11D48, 0xFFFF4D6D, 10); bb.setStroke(dp(2), 0xFF0B1026); bd.setBackground(bb);
        if (Build.VERSION.SDK_INT >= 21) bd.setElevation(dp(6));
        ic.addView(bd, new FrameLayout.LayoutParams(-2, dp(20), Gravity.TOP | Gravity.END));
      }
      b.addView(ic, new LinearLayout.LayoutParams(dp(size + 8), dp(size + 8)));
      boolean small = size < 42;
      TextView w = label(word, small ? 10.5f : narrow() ? 11 : 12, 0xFFFFFFFF, true); w.setGravity(Gravity.CENTER); w.setMaxLines(1); w.setEllipsize(android.text.TextUtils.TruncateAt.END);
      w.setShadowLayer(dp(3), 0, dp(1), 0xCC000000);
      if (narrow() || small) w.setLetterSpacing(-0.03f);
      b.addView(w, new LinearLayout.LayoutParams(-2, -2));
      b.setOnClickListener(on);
      pressAnim(b);
      return b;
    }
    String fmtN(int n) { return n >= 10000 ? (n / 1000) + "K" : n >= 1000 ? String.format(java.util.Locale.US, "%.1fK", n / 1000f).replace(".0K", "K") : String.valueOf(n); }
    /* how big the buttons can be on this phone, so nothing is cut off */
    int keySize(int count, int extra) {
      int w = (int) (getResources().getDisplayMetrics().widthPixels / getResources().getDisplayMetrics().density);
      int per = (w - 16 - 8 - extra) / Math.max(1, count) - 8;
      return Math.max(36, Math.min(48, per));
    }
    boolean narrow() { return getResources().getDisplayMetrics().widthPixels / getResources().getDisplayMetrics().density < 380; }
    LinearLayout.LayoutParams weightLp() { return new LinearLayout.LayoutParams(0, -2, 1f); }
    void drawControls() {
      String g = myGuest;
      boolean guest = publishing;
      int nReq; synchronized (requests) { nReq = requests.size(); }
      int on = guestsOn();
      String key = host + "|" + guest + "|" + g + "|" + camOn + "|" + micOn + "|" + nReq + "|" + canRequest + "|" + canGift + "|" + hearts + "|" + likes + "|" + giftCount + "|" + on + "|" + maxGuests + "|" + Beauty.level;
      if (key.equals(ctlKey)) return;
      ctlKey = key;
      sideV.removeAllViews(); ctlV.removeAllViews();
      int sideSz = (int) (getResources().getDisplayMetrics().heightPixels / getResources().getDisplayMetrics().density) < 640 ? 38 : 46;
      LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(-2, -2); sp.topMargin = dp(sideSz < 46 ? 4 : 8);
      /* ---- host: camera, mic, switch camera, beauty on the upper right; Guests / Settings / End along the bottom ---- */
      if (host) {
        hostCol.removeAllViews();
        hostCol.addView(ctl(I_CAM, camOn ? "Cam On" : "Cam Off", camOn ? G_GREEN : G_GLASS, !camOn, null, sideSz, 0, camOn ? RING_CAM : 0, v -> camTapped()));
        hostCol.addView(ctl(I_MIC, micOn ? "Mic On" : "Mic Off", micOn ? G_LIME : G_GLASS, !micOn, null, sideSz, 0, micOn ? RING_MIC : 0, v -> micTapped()), sp);
        hostCol.addView(ctl(I_FLIP, "Switch", G_GLASS, false, null, sideSz, 0, 0, v -> flip()), sp);
        hostCol.addView(ctl(I_BEAUTY, Beauty.level > 0 ? "Beauty " + Beauty.level : "Beauty", Beauty.level > 0 ? G_VIOLET : G_GLASS, false, null, sideSz, 0, 0,
          v -> { int l = Beauty.cycle(); Toast.makeText(this, l == 0 ? "Beauty off" : "Beauty " + l, Toast.LENGTH_SHORT).show(); ctlKey = ""; paint(); }), sp);
        ctlV.setVisibility(View.VISIBLE);
        int rowSz = narrow() ? 46 : 50;
        FrameLayout l1 = new FrameLayout(this), l2 = new FrameLayout(this), l3 = new FrameLayout(this);
        /* Settings (three lines) on the left edge, Guests in the middle, End Live on the right */
        l1.addView(ctl(I_MENU, "Settings", G_GLASS, false, null, rowSz, 0, 0, v -> showLiveSettings()), new FrameLayout.LayoutParams(-2, -2, Gravity.START | Gravity.BOTTOM));
        l2.addView(ctl(I_GUESTS, "Guests", nReq > 0 ? G_WAIT : on > 0 ? G_BLUE : G_GLASS, false, nReq > 0 ? String.valueOf(nReq) : on + "/" + maxGuests, rowSz, 0, 0, v -> showGuestsPanel()),
          new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER_HORIZONTAL | Gravity.BOTTOM));
        int bigSz = narrow() ? 54 : 60;
        l3.addView(ctl(I_END, "End Live", G_RED, false, null, bigSz, 18, 0, v -> askClose()), new FrameLayout.LayoutParams(-2, -2, Gravity.END | Gravity.BOTTOM));
        ctlV.addView(l1, new LinearLayout.LayoutParams(0, -2, 1f)); ctlV.addView(l2, new LinearLayout.LayoutParams(0, -2, 1f)); ctlV.addView(l3, new LinearLayout.LayoutParams(0, -2, 1f));
        return;
      } else {
        sideV.addView(ctl(I_HEART, hearts > 0 ? fmtN(hearts) : "Love", G_HEART, false, null, sideSz, 0, 0, v -> { heart(); hearts++; floatHeart(); ctlKey = ""; paint(); }), sp);
        sideV.addView(ctl(I_LIKE, likes > 0 ? fmtN(likes) : "Like", G_BLUE, false, null, sideSz, 0, 0, v -> { floatText("\uD83D\uDC4D"); react("\uD83D\uDC4D"); likes++; ctlKey = ""; paint(); }), sp);
        if (canGift) sideV.addView(ctl(I_GIFT, giftCount > 0 ? fmtN(giftCount) : "Gift", G_PINK, false, null, sideSz, 0, 0, v -> showGifts()), sp);
        sideV.addView(ctl(I_SHARE, "Share", G_GLASS, false, null, sideSz, 0, 0, v -> shareLive()), sp);
        if (!(guest || "joined".equals(g) || "accepted".equals(g))) {
          if ("requested".equals(g)) sideV.addView(ctl(I_WAIT, "Waiting", G_WAIT, false, null, sideSz, 0, 0, v -> joinTapped()), sp);
          else if ("invited".equals(g)) sideV.addView(ctl(I_MAIL, "Invited", G_BLUE, false, null, sideSz, 0, 0, v -> joinTapped()), sp);
          else if (canRequest) sideV.addView(ctl(I_HAND, "Join", G_VIOLET, false, null, sideSz, 0, 0, v -> joinTapped()), sp);
        }
        sideV.addView(ctl(I_LEAVE, "Leave", G_RED, false, null, sideSz, 0, 0, v -> askClose()), sp);
      }
      /* ---- bottom bar ---- */
      if (!host && !guest) { ctlV.setVisibility(View.GONE); return; }
      ctlV.setVisibility(View.VISIBLE);
      LinearLayout tray = new LinearLayout(this); tray.setOrientation(LinearLayout.HORIZONTAL); tray.setGravity(Gravity.CENTER_VERTICAL);
      GradientDrawable tb = pill(0xA6000000, 26); tb.setStroke(dp(1), 0x26FFFFFF); tray.setBackground(tb);
      tray.setPadding(dp(4), dp(8), dp(4), dp(6));
      int n = host ? 6 : 3;
      int bigW = narrow() ? 64 : 76;
      int sz = keySize(n, bigW + 8);
      tray.addView(ctl(I_CAM, camOn ? "Cam On" : "Cam Off", camOn ? G_GREEN : G_GLASS, !camOn, null, sz, 0, camOn ? RING_CAM : 0, v -> camTapped()), weightLp());
      tray.addView(ctl(I_MIC, micOn ? "Mic On" : "Mic Off", micOn ? G_LIME : G_GLASS, !micOn, null, sz, 0, micOn ? RING_MIC : 0, v -> micTapped()), weightLp());
      tray.addView(ctl(I_FLIP, "Flip", G_GLASS, false, null, sz, 0, 0, v -> flip()), weightLp());
      if (host) {
        tray.addView(ctl(I_GUESTS, "Guests", on > 0 ? G_BLUE : G_GLASS, false, on + "/" + maxGuests, sz, 0, 0, v -> showGuests()), weightLp());
        tray.addView(ctl(I_BEAUTY, Beauty.level > 0 ? "Beauty " + Beauty.level : "Beauty", Beauty.level > 0 ? G_VIOLET : G_GLASS, false, null, sz, 0, 0,
          v -> { int l = Beauty.cycle(); Toast.makeText(this, l == 0 ? "Beauty off" : "Beauty " + l, Toast.LENGTH_SHORT).show(); ctlKey = ""; paint(); }), weightLp());
        tray.addView(ctl(I_GEAR, "Settings", G_GLASS, false, null, sz, 0, 0, v -> showLiveSettings()), weightLp());
      }
      ctlV.addView(tray, new LinearLayout.LayoutParams(0, -2, 1f));
      LinearLayout.LayoutParams bl = new LinearLayout.LayoutParams(dp(bigW), -2); bl.leftMargin = dp(6);
      int bigSz = narrow() ? 50 : 58;
      if (host) ctlV.addView(ctl(I_END, "End", G_RED, false, null, bigSz, 18, 0, v -> askClose()), bl);
      else ctlV.addView(ctl(I_STAGE, "Leave guest", G_RED, false, null, bigSz, 18, 0, v -> joinTapped()), bl);
    }
    /* host: guests now (remove) and invite more */
    void showGuests() {
      final List<JSONObject> gs = new ArrayList<>();
      synchronized (stage) { for (JSONObject p : stage) if (!p.optBoolean("host")) gs.add(p); }
      String[] rows = new String[gs.size()];
      for (int i = 0; i < gs.size(); i++) {
        JSONObject p = gs.get(i);
        rows[i] = p.optString("name", "Guest") + (p.optBoolean("cam", true) ? "" : "  \u00B7 \uD83D\uDCF7 off") + (p.optBoolean("mic", true) ? "" : "  \u00B7 \uD83D\uDD07");
      }
      AlertDialog.Builder d = new AlertDialog.Builder(this).setTitle("Guests \u00B7 " + gs.size() + " of " + maxGuests)
        .setPositiveButton("Invite viewers", (x, w) -> showInvite()).setNegativeButton("Close", null);
      if (gs.isEmpty()) d.setMessage("No guests yet. Guests join with camera and microphone off.");
      else d.setItems(rows, (x, i) -> {
        final String id = gs.get(i).optString("id"), nm = gs.get(i).optString("name", "this guest");
        new AlertDialog.Builder(this).setTitle("Take " + nm + " out of your live?")
          .setPositiveButton("Remove", (d2, w) -> hostAnswer(id, "remove")).setNegativeButton("Cancel", null).show();
      });
      d.show();
    }
    /* host: the gifts people sent */
    void showGiftsIn() {
      final List<JSONObject> gl; synchronized (giftList) { gl = new ArrayList<>(giftList); }
      if (gl.isEmpty()) { Toast.makeText(this, "No gifts yet", Toast.LENGTH_SHORT).show(); return; }
      String[] rows = new String[gl.size()];
      for (int i = 0; i < gl.size(); i++) {
        JSONObject x = gl.get(i); JSONObject u = x.optJSONObject("user");
        String[] g = giftOf(x.optString("gift"));
        int n = x.optInt("n", 1);
        rows[i] = (u == null ? "Circle user" : u.optString("name", "Circle user")) + "   " + (g == null ? "\uD83C\uDF81 Gift" : g[1] + " " + g[2]) + (n > 1 ? " \u00D7 " + n : "");
      }
      new AlertDialog.Builder(this).setTitle("Gifts you got \u00B7 " + giftCount).setItems(rows, null).setPositiveButton("OK", null).show();
    }

    void paint() {
      if (inst != this) return;
      boolean none = !host && liveId == null;
      if (whoBox != null) whoBox.setVisibility(none ? View.INVISIBLE : View.VISIBLE);
      countV.setVisibility(none ? View.GONE : View.VISIBLE);
      nameV.setText(host ? "You are live" : (hostName.isEmpty() ? "Live" : hostName));
      countV.setText(fmtN(viewers));
      statHeart.setText(fmtN(hearts)); statLike.setText(fmtN(likes)); statGift.setText(fmtN(giftCount));
      /* only the likes until the box is tapped; then likes, hearts and gifts */
      statHeart.setVisibility(statsOpen ? View.VISIBLE : View.GONE);
      statGift.setVisibility(statsOpen ? View.VISIBLE : View.GONE);
      timeV.setVisibility(started && t0 > 0 ? View.VISIBLE : View.GONE);
      liveV.setVisibility(started && !none ? View.VISIBLE : View.GONE);
      if (title != null && !title.isEmpty() && !none) { titleV.setText(title); titleV.setVisibility(View.VISIBLE); } else titleV.setVisibility(View.GONE);
      /* watch only until the first tap (a viewer); the host always has the controls */
      boolean quiet = !host && calm && !publishing;
      boolean canSay = host || canComment;
      sayV.setVisibility(none || quiet ? View.GONE : (canSay ? View.VISIBLE : View.INVISIBLE));
      sideV.setVisibility(none || quiet || host ? View.GONE : View.VISIBLE);
      hostCol.setVisibility(host && !none ? View.VISIBLE : View.GONE);
      int nRq; String firstRq = "";
      synchronized (requests) { nRq = requests.size(); if (nRq > 0) firstRq = requests.get(0).optString("name", "Someone"); }
      reqV.setText(nRq == 1 ? firstRq + " wants to join" : nRq + " people want to join");
      reqV.setVisibility(host && nRq > 0 && !none ? View.VISIBLE : View.GONE);
      tapV.setVisibility(!none && quiet ? View.VISIBLE : View.GONE);
      drawControls();
      if (none || quiet) ctlV.setVisibility(View.GONE);
      setAv(avTop, host ? hostOrMe() : hostName, host ? myPhoto() : hostAvatar);
      if (autoHide() && !armed) poke();
      applyHidden();
      if (guestsDlg != null) fillGuests();
      applyPip();
      /* comments: the newest 7, oldest at the top */
      commentsV.removeAllViews();
      List<JSONObject> list;
      synchronized (feed) { list = new ArrayList<>(feed.subList(Math.max(0, feed.size() - 7), feed.size())); }
      for (JSONObject c : list) {
        JSONObject u = c.optJSONObject("user");
        String n = u == null ? "Friend" : u.optString("name", "Friend");
        String kind = c.optString("kind");
        LinearLayout row = new LinearLayout(this); row.setOrientation(LinearLayout.HORIZONTAL); row.setGravity(Gravity.CENTER_VERTICAL);
        boolean gift = "gift".equals(kind);
        if (gift) row.setBackground(grad(0xD9FF2D87, 0x99FF6FB5, 18)); else row.setBackground(pill(0x59000000, 18));
        row.setPadding(dp(4), dp(4), dp(12), dp(4));
        Av a = avatar(30, false); setAv(a, n, u == null ? "" : u.optString("avatar", ""));
        row.addView(a.root, new LinearLayout.LayoutParams(dp(30), dp(30)));
        LinearLayout txt = new LinearLayout(this); txt.setOrientation(LinearLayout.VERTICAL); txt.setPadding(dp(8), 0, 0, 0);
        int col = "join".equals(kind) ? 0xFF93C5FD : "request".equals(kind) || "guest".equals(kind) ? 0xFF86EFAC : gift ? 0xFFFFFFFF : 0xFFFDE68A;
        TextView nv = label(n, 12, col, true); nv.setMaxLines(1); nv.setEllipsize(android.text.TextUtils.TruncateAt.END);
        String body;
        if ("join".equals(kind)) body = "joined the live";
        else if ("request".equals(kind)) body = "wants to join \uD83D\uDE4B";
        else if ("guest".equals(kind)) body = "is now in the live \uD83C\uDFA5";
        else if (gift) { String[] gg = giftOf(c.optString("body")); body = "sent " + (gg == null ? "a gift \uD83C\uDF81" : gg[1] + " " + gg[2]); }
        else body = c.optString("body");
        TextView bv = label(body, 14, 0xFFFFFFFF, gift); bv.setMaxLines(3); bv.setEllipsize(android.text.TextUtils.TruncateAt.END);
        txt.addView(nv); txt.addView(bv);
        row.addView(txt, new LinearLayout.LayoutParams(-2, -2));
        LinearLayout.LayoutParams l = new LinearLayout.LayoutParams(-2, -2); l.topMargin = dp(5);
        commentsV.addView(row, l);
      }
    }

    /* a heart (or a reaction) that floats up the right side and fades */
    void floatHeart() { floatText(null); }
    void floatText(String what) {
      if (inst != this || root == null) return;
      final View h;
      FrameLayout.LayoutParams l;
      if (what == null) {
        int hs = dp(30 + rnd.nextInt(12));
        h = iconView(I_HEART, new int[]{0xFFFF4D6D, 0xFFFF8FAB, 0xFFF43F5E, 0xFFFB7185, 0xFFFF2D87}[rnd.nextInt(5)], 0);
        l = new FrameLayout.LayoutParams(hs, hs, Gravity.BOTTOM | Gravity.END);
      } else {
        TextView tv = label(what, 28 + rnd.nextInt(8), 0xFFFFFFFF, false); tv.setShadowLayer(0, 0, 0, 0); h = tv;
        l = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.END);
      }
      l.rightMargin = dp(22 + rnd.nextInt(18)); l.bottomMargin = dp(120);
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
    /* a free gift: big in the middle for a moment */
    void bigGift(String id, String who) {
      String[] g = giftOf(id);
      if (inst != this || root == null || g == null) return;
      LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL); box.setGravity(Gravity.CENTER_HORIZONTAL);
      TextView e = label(g[1], 84, 0xFFFFFFFF, false); e.setGravity(Gravity.CENTER);
      TextView t = label(who + " sent " + g[2], 15, 0xFFFFFFFF, true); t.setBackground(pill(0x99000000, 14)); t.setPadding(dp(12), dp(5), dp(12), dp(5));
      box.addView(e); box.addView(t);
      FrameLayout.LayoutParams l = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER); l.bottomMargin = dp(80);
      root.addView(box, l);
      box.setScaleX(0.3f); box.setScaleY(0.3f); box.setAlpha(0f);
      box.animate().scaleX(1f).scaleY(1f).alpha(1f).setDuration(350).withEndAction(() ->
        box.animate().translationY(-dp(120)).alpha(0f).setStartDelay(1500).setDuration(700).withEndAction(() -> root.removeView(box)).start()).start();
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
      if (host) { showInvite(); return; }
      Toast.makeText(this, viewers + " watching", Toast.LENGTH_SHORT).show();
    }
    void askClose() {
      if (host && started) {
        new AlertDialog.Builder(this).setTitle("End your live?")
          .setPositiveButton("End live", (d, w) -> stop(null))
          .setNegativeButton("Keep going", null).show();
        return;
      }
      if (publishing) {
        new AlertDialog.Builder(this).setTitle("Leave this live?").setMessage("You are in the live as a guest. Your camera and microphone go off.")
          .setPositiveButton("Leave", (d, w) -> stop(null)).setNegativeButton("Stay", null).show();
        return;
      }
      stop(null);
    }
    /* Back: the live keeps going in a small window, and the rest of Circle can be used */
    @Override public void onBackPressed() {
      if (!active()) { askClose(); return; }
      minimize(true);
    }
    /* Home / Recents: the same small window (the live keeps going) */
    @Override protected void onUserLeaveHint() {
      super.onUserLeaveHint();
      if (keepFull || isFinishing() || !active()) return;
      minimize(false);
    }
    boolean overlayOk() { return Build.VERSION.SDK_INT < 23 || android.provider.Settings.canDrawOverlays(this); }
    void minimize(boolean back) {
      hideKeyboard();
      if (overlayOk() && Mini.show(getApplicationContext())) { if (back) finish(); return; }
      /* no "display over other apps": Android's own small window */
      if (Build.VERSION.SDK_INT >= 26) {
        try { if (enterPictureInPictureMode(new android.app.PictureInPictureParams.Builder().setAspectRatio(new android.util.Rational(9, 16)).build())) return; } catch (Exception e) { }
      }
      if (back) askClose();
    }
    @Override public void onPictureInPictureModeChanged(boolean pip, android.content.res.Configuration c) {
      super.onPictureInPictureModeChanged(pip, c);
      inPip = pip;
      if (pip) { try { if (guestsDlg != null) guestsDlg.dismiss(); } catch (Exception e) { } }
      layoutKey = ""; ui.post(this::layoutTiles);
      paint();
    }
    void applyPip() {
      int v = inPip ? View.GONE : View.VISIBLE;
      if (topV != null) topV.setVisibility(v);
      if (bottomV != null) bottomV.setVisibility(v);
      if (inPip) { titleV.setVisibility(View.GONE); reqV.setVisibility(View.GONE); hostCol.setVisibility(View.GONE); if (hintV != null) hintV.setVisibility(View.GONE); }
    }
    @Override protected void onResume() {
      super.onResume();
      keepFull = false;
      Mini.hide();
      if (autoHide()) poke();
    }

    /* ---------- the buttons hide by themselves ---------- */
    boolean autoHide() { return (host || publishing) && liveId != null; }
    View[] hideable() { return new View[]{ hostCol, ctlV, publishing && !host ? sideV : null }; }
    View[] allCtl() { return new View[]{ hostCol, ctlV, sideV }; }
    void poke() {
      armed = true;
      ui.removeCallbacks(hideRun);
      if (!ctlShown) setShown(true);
      if (autoHide() && !inPip) ui.postDelayed(hideRun, 10000);
    }
    void setShown(boolean show) {
      if (inst != this) return;
      if (!show && !autoHide()) return;
      ctlShown = show;
      for (final View v : hideable()) {
        if (v == null || v.getVisibility() == View.GONE) continue;
        v.animate().cancel();
        if (show) { v.setVisibility(View.VISIBLE); v.animate().alpha(1f).setDuration(180).start(); }
        else v.animate().alpha(0f).setDuration(260).withEndAction(() -> { if (!ctlShown && v.getVisibility() == View.VISIBLE) v.setVisibility(View.INVISIBLE); }).start();
      }
    }
    void applyHidden() {
      if (!autoHide() && !ctlShown) ctlShown = true;
      if (ctlShown) {
        for (View v : allCtl()) if (v != null && v.getVisibility() == View.INVISIBLE) { v.animate().cancel(); v.setVisibility(View.VISIBLE); v.setAlpha(1f); }
      } else {
        for (View v : hideable()) if (v != null && v.getVisibility() == View.VISIBLE) { v.animate().cancel(); v.setAlpha(0f); v.setVisibility(View.INVISIBLE); }
      }
    }
    /* a touch anywhere brings the buttons back; the first tap only shows them (it does not press what is under it) */
    @Override public boolean dispatchTouchEvent(android.view.MotionEvent e) {
      if (e.getActionMasked() == android.view.MotionEvent.ACTION_DOWN) {
        boolean wasHidden = !ctlShown && autoHide();
        poke();
        swallow = wasHidden && !onAlwaysThere(e);
      }
      if (swallow) {
        int a = e.getActionMasked();
        if (a == android.view.MotionEvent.ACTION_UP || a == android.view.MotionEvent.ACTION_CANCEL) swallow = false;
        return true;
      }
      return super.dispatchTouchEvent(e);
    }
    boolean onAlwaysThere(android.view.MotionEvent e) {
      for (View v : new View[]{ topV, sayV, reqV, commentsV }) {
        if (v == null || v.getVisibility() != View.VISIBLE) continue;
        int[] l = new int[2]; v.getLocationOnScreen(l);
        if (e.getRawX() >= l[0] && e.getRawX() < l[0] + v.getWidth() && e.getRawY() >= l[1] && e.getRawY() < l[1] + v.getHeight()) return true;
      }
      return false;
    }

    /* ---------- Guests: requests, invite viewers, who is in, remove, connected or not ---------- */
    void showGuestsPanel() {
      if (guestsDlg != null && guestsDlg.isShowing()) return;
      final android.app.Dialog d = new android.app.Dialog(this);
      d.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
      LinearLayout box = new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL);
      GradientDrawable bg = new GradientDrawable(); bg.setColor(0xF7111733); bg.setCornerRadii(new float[]{ dp(22), dp(22), dp(22), dp(22), 0, 0, 0, 0 }); box.setBackground(bg);
      box.setPadding(dp(16), dp(10), dp(16), dp(16));
      View grip = new View(this); grip.setBackground(pill(0x55FFFFFF, 3));
      LinearLayout.LayoutParams gl = new LinearLayout.LayoutParams(dp(40), dp(5)); gl.gravity = Gravity.CENTER_HORIZONTAL; gl.bottomMargin = dp(8);
      box.addView(grip, gl);
      LinearLayout head = new LinearLayout(this); head.setOrientation(LinearLayout.HORIZONTAL); head.setGravity(Gravity.CENTER_VERTICAL);
      ImageView hi = iconView(I_GUESTS, 0xFFFFFFFF, 0); head.addView(hi, new LinearLayout.LayoutParams(dp(22), dp(22)));
      TextView ht = label("Guests", 18, 0xFFFFFFFF, true); ht.setShadowLayer(0, 0, 0, 0); ht.setPadding(dp(10), 0, 0, 0);
      head.addView(ht, new LinearLayout.LayoutParams(0, -2, 1f));
      ImageView x = iconView(I_X, 0xFFFFFFFF, 8); x.setBackground(grad(0x33FFFFFF, 0x22FFFFFF, 0)); x.setOnClickListener(v -> d.dismiss());
      head.addView(x, new LinearLayout.LayoutParams(dp(36), dp(36)));
      box.addView(head);
      android.widget.ScrollView sc = new android.widget.ScrollView(this);
      guestsBody = new LinearLayout(this); guestsBody.setOrientation(LinearLayout.VERTICAL);
      sc.addView(guestsBody, new FrameLayout.LayoutParams(-1, -2));
      LinearLayout.LayoutParams scl = new LinearLayout.LayoutParams(-1, 0, 1f); scl.topMargin = dp(6);
      box.addView(sc, scl);
      TextView inv = label("Invite viewers", 15, 0xFFFFFFFF, true); inv.setShadowLayer(0, 0, 0, 0); inv.setGravity(Gravity.CENTER);
      inv.setBackground(grad(0xFF2457D6, 0xFF5B8CFF, 24)); inv.setCompoundDrawablePadding(dp(8));
      Icon ii = new Icon(I_INVITE, 0xFFFFFFFF); ii.setBounds(0, 0, dp(20), dp(20)); inv.setCompoundDrawables(ii, null, null, null);
      inv.setPadding(dp(18), 0, dp(18), 0);
      inv.setOnClickListener(v -> showInvite()); pressAnim(inv);
      LinearLayout.LayoutParams il = new LinearLayout.LayoutParams(-1, dp(48)); il.topMargin = dp(12);
      box.addView(inv, il);
      d.setContentView(box);
      android.view.Window w = d.getWindow();
      if (w != null) {
        w.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0));
        w.setGravity(Gravity.BOTTOM);
        int hpx = (int) (getResources().getDisplayMetrics().heightPixels * 0.62f);
        w.setLayout(WindowManager.LayoutParams.MATCH_PARENT, hpx);
      }
      d.setOnDismissListener(v -> { if (guestsDlg == d) { guestsDlg = null; guestsBody = null; } });
      guestsDlg = d; guestsKey = "";
      fillGuests();
      d.show();
    }
    void fillGuests() {
      if (guestsDlg == null || guestsBody == null) return;
      final List<JSONObject> rq; synchronized (requests) { rq = new ArrayList<>(requests); }
      final List<JSONObject> gs = new ArrayList<>(); synchronized (stage) { for (JSONObject p : stage) if (!p.optBoolean("host")) gs.add(p); }
      Set<String> onStage = new HashSet<>(); for (JSONObject p : gs) onStage.add(p.optString("id"));
      final List<JSONObject> waitL = new ArrayList<>();
      synchronized (viewerList) {
        for (JSONObject v : viewerList) {
          String g = v.isNull("guest") ? "" : v.optString("guest", "");
          if (("invited".equals(g) || "accepted".equals(g) || "joined".equals(g)) && !onStage.contains(v.optString("id"))) waitL.add(v);
        }
      }
      StringBuilder k = new StringBuilder();
      for (JSONObject r : rq) k.append("r").append(r.optString("id")).append(',');
      for (JSONObject p : gs) { String id = p.optString("id"); boolean live; synchronized (remoteVid) { live = remoteVid.containsKey(id); }
        k.append("g").append(id).append(p.optBoolean("cam", true)).append(p.optBoolean("mic", true)).append(live).append(p.optString("sessionId")).append(','); }
      for (JSONObject v : waitL) k.append("w").append(v.optString("id")).append(v.optString("guest")).append(',');
      k.append(maxGuests);
      if (k.toString().equals(guestsKey)) return;
      guestsKey = k.toString();
      guestsBody.removeAllViews();
      section("Want to join", rq.size() > 0 ? String.valueOf(rq.size()) : null);
      if (rq.isEmpty()) emptyLine("No requests right now");
      for (final JSONObject r : rq) {
        final String id = r.optString("id");
        guestsBody.addView(personRow(r.optString("name", "Circle user"), r.optString("avatar", ""), "Asks to join \u00B7 joins with camera and mic off", 0xCCFFFFFF,
          smallBtn("Accept", G_BLUE, b -> { b.setEnabled(false); b.setAlpha(0.5f); hostAnswer(id, "accept"); }),
          smallBtn("Decline", G_GLASS, b -> { b.setEnabled(false); b.setAlpha(0.5f); hostAnswer(id, "decline"); })));
      }
      section("In the live", gs.size() + " of " + maxGuests);
      if (gs.isEmpty()) emptyLine("No guests yet");
      for (final JSONObject p : gs) {
        final String id = p.optString("id"), nm = p.optString("name", "Guest");
        boolean cam = p.optBoolean("cam", true), mic = p.optBoolean("mic", true);
        boolean conn; synchronized (remoteVid) { conn = remoteVid.containsKey(id); }
        if (!cam) conn = !p.optString("sessionId").isEmpty();
        String st = (conn ? "Connected" : "Connecting\u2026") + " \u00B7 camera " + (cam ? "on" : "off") + " \u00B7 mic " + (mic ? "on" : "off");
        guestsBody.addView(personRow(nm, p.optString("avatar", ""), st, conn ? 0xFF86EFAC : 0xFFFBBF24,
          smallBtn("Remove", G_RED, b -> new AlertDialog.Builder(this).setTitle("Take " + nm + " out of your live?")
            .setPositiveButton("Remove", (d2, w) -> { b.setEnabled(false); b.setAlpha(0.5f); hostAnswer(id, "remove"); }).setNegativeButton("Cancel", null).show())));
      }
      if (!waitL.isEmpty()) {
        section("Invited", null);
        for (JSONObject v : waitL) {
          String g = v.optString("guest", "");
          guestsBody.addView(personRow(v.optString("name", "Circle user"), v.optString("avatar", ""), "invited".equals(g) ? "Waiting for an answer" : "Joining\u2026", 0xFFFBBF24));
        }
      }
    }
    void section(String t, String count) {
      LinearLayout r = new LinearLayout(this); r.setOrientation(LinearLayout.HORIZONTAL); r.setGravity(Gravity.CENTER_VERTICAL);
      TextView tv = label(t, 13, 0xB3FFFFFF, true); tv.setShadowLayer(0, 0, 0, 0); tv.setAllCaps(true); tv.setLetterSpacing(0.06f);
      r.addView(tv);
      if (count != null) { TextView c = label(count, 12, 0xFFFFFFFF, true); c.setShadowLayer(0, 0, 0, 0); c.setBackground(pill(0x33FFFFFF, 10)); c.setPadding(dp(8), dp(1), dp(8), dp(1)); r.addView(c, gapLp(8)); }
      LinearLayout.LayoutParams l = new LinearLayout.LayoutParams(-1, -2); l.topMargin = dp(14); l.bottomMargin = dp(4);
      guestsBody.addView(r, l);
    }
    void emptyLine(String t) { TextView tv = label(t, 14, 0x99FFFFFF, false); tv.setShadowLayer(0, 0, 0, 0); tv.setPadding(0, dp(6), 0, dp(6)); guestsBody.addView(tv); }
    interface Press { void on(TextView b); }
    TextView smallBtn(String word, int[] g, final Press p) {
      final TextView b = label(word, 13, 0xFFFFFFFF, true); b.setShadowLayer(0, 0, 0, 0); b.setGravity(Gravity.CENTER);
      GradientDrawable bg = grad(g[0], g[1], 16); bg.setStroke(dp(1), 0x26FFFFFF); b.setBackground(bg); b.setPadding(dp(12), dp(7), dp(12), dp(7));
      b.setOnClickListener(v -> p.on(b)); pressAnim(b);
      return b;
    }
    View personRow(String name, String photo, String status, int statusColor, View... btns) {
      LinearLayout r = new LinearLayout(this); r.setOrientation(LinearLayout.HORIZONTAL); r.setGravity(Gravity.CENTER_VERTICAL);
      r.setBackground(pill(0x14FFFFFF, 16)); r.setPadding(dp(10), dp(8), dp(10), dp(8));
      Av a = avatar(40, false); setAv(a, name, photo);
      r.addView(a.root, new LinearLayout.LayoutParams(dp(40), dp(40)));
      LinearLayout t = new LinearLayout(this); t.setOrientation(LinearLayout.VERTICAL); t.setPadding(dp(10), 0, dp(6), 0);
      TextView n = label(name, 15, 0xFFFFFFFF, true); n.setShadowLayer(0, 0, 0, 0); n.setMaxLines(1); n.setEllipsize(android.text.TextUtils.TruncateAt.END);
      TextView st = label(status, 12, statusColor, false); st.setShadowLayer(0, 0, 0, 0); st.setMaxLines(2);
      t.addView(n); t.addView(st);
      r.addView(t, new LinearLayout.LayoutParams(0, -2, 1f));
      for (View b : btns) r.addView(b, gapLp(6));
      LinearLayout.LayoutParams l = new LinearLayout.LayoutParams(-1, -2); l.topMargin = dp(6); r.setLayoutParams(l);
      return r;
    }

    @Override protected void onDestroy() {
      ui.removeCallbacks(clock);
      ui.removeCallbacks(hideRun);
      try { if (guestsDlg != null) guestsDlg.dismiss(); } catch (Exception e) { }
      /* a viewer who closes Android's small window leaves the live (the host keeps going; the notification brings the live back) */
      if (inPip && isFinishing() && !host && active()) stop(null);
      try { if (inviteDlg != null) inviteDlg.dismiss(); } catch (Exception e) { }
      for (Tile t : tiles.values()) {
        try { if (t.shown != null) t.shown.removeSink(t.r); } catch (Exception e) { }
        try { t.r.release(); } catch (Exception e) { }
      }
      tiles.clear();
      if (inst == this) inst = null;
      super.onDestroy();
    }
  }

  /* ---------- open the screen ---------- */
  static boolean openHost(Context c, String title) {
    if (busy()) return false;
    if (active() && host) { c.startActivity(new Intent(c, Screen.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)); return true; }
    if (!over) stop(null);
    host = true;
    c.startActivity(new Intent(c, Screen.class).putExtra("mode", "host").putExtra("title", title == null ? "" : title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    return true;
  }
  /* the live feed; startId = open this live first (a friend's bubble), or null for the top of the list */
  static boolean openFeed(Context c, String startId) {
    if (busy()) return false;
    if (active() && (host || publishing)) { c.startActivity(new Intent(c, Screen.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)); return true; }
    if (!over) stop(null);
    final Context app = c.getApplicationContext();
    ui.postDelayed(() -> {
      reset(app);
      host = false; feedMode = true; liveId = null; friendsTab = false;
      app.startActivity(new Intent(app, Screen.class).putExtra("mode", "feed").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      refreshFeed(startId, true);
      ui.postDelayed(FEED_REFRESH, 20000);
    }, 350);
    return true;
  }
  static boolean openViewer(Context c, String id) { return openFeed(c, id); }
}
