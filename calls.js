/* Circle v28: voice + video calls (WebRTC). No SQL needed.
   Signals travel over Supabase Realtime broadcast: each user listens on channel "call-<their id>".
   Works while both people have the app open. */
const CALL_RING_SEC = 45; /* the same as in the Android app */
const seenCalls = new Set(); /* ring ids already handled, so repeated rings do not bring back a declined call */
/* Add a TURN server here if calls do not connect on mobile data, e.g.
   { urls: "turn:YOUR_HOST:443", username: "USER", credential: "PASS" } */
const CALL_STUN = { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] };
/* v74: iceCandidatePoolSize 0 (pool of 2 gathered every TURN candidate twice and slowed connecting) */
let CALL_ICE = { iceServers: [CALL_STUN], iceCandidatePoolSize: 0 };
/* v29: TURN credentials come from the "turn-credentials" Edge Function (the Cloudflare token stays in Supabase secrets).
   Only logged-in users get them; they last 2 hours, so we cache and refresh. Port 53 is removed (browsers block it). */
const TURN_URL = SUPABASE_URL + "/functions/v1/turn-credentials";
let turnExp = 0, turnP = null, turnOkFlag = false;
/* v68: reuse the TURN credentials saved on the phone, so a cold start does not have to fetch them again.
   v74: key renamed to circle-turn2 so old (unfiltered, many-URL) servers saved by v73 are not reused */
try{const t=JSON.parse(localStorage.getItem("circle-turn2")||"null");
if(t&&t.exp>Date.now()){CALL_ICE={iceServers:[CALL_STUN,...t.s],iceCandidatePoolSize:0};turnExp=t.exp;turnOkFlag=true;}}catch(e){}
try{localStorage.removeItem("circle-turn");}catch(e){}
/* v74: keep only the URLs that matter: STUN, TURN udp 3478, TURNS 443 (fallback for blocked networks).
   Cloudflare returns ~8 URLs; each one makes its own relay candidate, which made connecting slow (18 relay candidates). */
function cleanIce(list){
  const out = [];
  (list || []).forEach(sv => {
    if (!sv || !sv.urls) return;
    let urls = (Array.isArray(sv.urls) ? sv.urls : [sv.urls]).filter(u => typeof u === "string" && !/:53(\?|$)/.test(u));
    const keep = urls.filter(u => /^stun:/.test(u) || /^turn:.*:3478\?transport=udp/.test(u) || /^turns:.*:443/.test(u));
    if (keep.length) urls = keep;
    if (urls.length) out.push({ ...sv, urls });
  });
  return out;
}
async function fetchTurn(){
  const { data: { session } } = await sb.auth.getSession();
  if (!session) throw new Error("no session");
  const r = await fetch(TURN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "apikey": SUPABASE_KEY, "Authorization": "Bearer " + session.access_token },
    body: "{}"
  });
  if (!r.ok) throw new Error("turn " + r.status);
  const j = await r.json();
  let list = j.iceServers || j.ice_servers || j;
  if (list && !Array.isArray(list)) list = [list];
  const servers = cleanIce(list);
  if (!servers.length) throw new Error("no servers");
  CALL_ICE = { iceServers: [CALL_STUN, ...servers], iceCandidatePoolSize: 0 };
  console.log("TURN ok", servers.length, "servers");
  turnOkFlag = true;
  const ttl = Number(j.ttl) > 0 ? Number(j.ttl) : 7200;
  turnExp = Date.now() + ttl * 750; /* refresh at 75% of the lifetime */
  try{localStorage.setItem("circle-turn2",JSON.stringify({exp:turnExp,s:servers}));}catch(e){}
}
/* wait (max 1.5s) for TURN so the first offer already has it; if it fails, calls still try STUN only */
function ensureIce(){
  if (Date.now() < turnExp) return Promise.resolve();
  if (!turnP){
    turnP = Promise.race([fetchTurn(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 1500))])
      .catch(e => { console.warn("TURN", e && e.message); turnExp = Date.now() + 30000; })
      .then(() => { turnP = null; });
  }
  return turnP;
}

const endedCalls = new Set();
let callCh = null, callPeerCh = {}, call = null, callStarting = false;

const CL_CSS = `
#call-ui{position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;align-items:center;color:#fff;
  background:#0d0d12;padding:env(safe-area-inset-top,0) 0 env(safe-area-inset-bottom,0);overflow:hidden}
#call-ui video{background:#000}
#call-ui .cl-rv{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#call-ui .cl-lv{position:absolute;right:14px;top:calc(env(safe-area-inset-top,0px) + 14px);width:96px;height:136px;object-fit:cover;border-radius:14px;border:2px solid rgba(255,255,255,.6);z-index:3;transform:scaleX(-1)}
#call-ui .cl-poff{position:absolute;inset:0;z-index:1;display:flex;align-items:center;justify-content:center;background:#0d0d12}
#call-ui .cl-mid{position:relative;z-index:2;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:20px;text-shadow:0 1px 8px rgba(0,0,0,.35)}
#call-ui .cl-mid .av{width:128px;height:128px;border-radius:50%;object-fit:cover;font-size:44px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;box-shadow:0 0 0 6px rgba(255,255,255,.18)}
#call-ui .cl-name{font-size:26px;font-weight:700}
#call-ui .cl-st{font-size:16px;opacity:.9}
#call-ui.cl-vid.cl-on .cl-mid{justify-content:flex-start;flex:0;padding-top:calc(env(safe-area-inset-top,0px) + 20px);align-self:flex-start;align-items:flex-start;text-align:left}
#call-ui.cl-vid.cl-on .cl-mid .av{display:none}
#call-ui .cl-btns{position:relative;z-index:3;display:flex;gap:18px;justify-content:center;padding:18px 16px 34px;width:100%}
#call-ui .cl-b{width:62px;height:62px;border-radius:50%;border:0;background:rgba(255,255,255,.2);color:#fff;font-size:26px;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(8px)}
#call-ui .cl-b.off{background:#fff;color:#1747D9}
#call-ui .cl-b.red{background:#E5334B}
#call-ui .cl-b.grn{background:#1FB45A}
#call-ui .hidden{display:none !important}
/* v79: floating window (video AND voice). Own class cl-fl so the app's #call-ui.cl-min styles can never hide it.
   Drag it anywhere; tap it once to show two buttons: end call + full screen. */
#call-ui.cl-fl{display:block !important;visibility:visible !important;opacity:1 !important;pointer-events:auto !important;transform:none !important;
  position:fixed !important;inset:auto;right:12px;bottom:auto;left:auto;top:calc(env(safe-area-inset-top,0px) + 70px);
  width:112px !important;height:160px !important;border-radius:18px;overflow:hidden;box-shadow:0 6px 24px rgba(0,0,0,.45);padding:0 !important;
  z-index:2147483000 !important;touch-action:none;user-select:none;-webkit-user-select:none}
#call-ui.cl-fl .cl-btns,#call-ui.cl-fl .cl-lv{display:none !important}
#call-ui.cl-fl.cl-vid .cl-mid{display:none !important}
#call-ui.cl-fl.cl-vid .cl-rv:not(.hidden){display:block !important;position:absolute !important;inset:0 !important;width:100% !important;height:100% !important;object-fit:cover;opacity:1 !important;border:0;border-radius:0;transform:none}
#call-ui.cl-fl.cl-vid:has(.cl-rv.hidden) .cl-lv:not(.hidden){display:block !important;position:absolute !important;inset:0 !important;width:100% !important;height:100% !important;border:0;border-radius:0}
#call-ui.cl-fl:not(.cl-vid) .cl-mid{display:flex !important;position:absolute !important;inset:0 !important;padding:8px !important;gap:4px !important;align-items:center !important;justify-content:center !important;text-align:center !important}
#call-ui.cl-fl:not(.cl-vid) .cl-mid .av{width:60px !important;height:60px !important;font-size:22px !important;box-shadow:0 0 0 3px rgba(255,255,255,.18)}
#call-ui.cl-fl:not(.cl-vid) .cl-name{font-size:13px;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#call-ui.cl-fl:not(.cl-vid) .cl-st{font-size:12px}
#call-ui .cl-fbtns{display:none}
#call-ui.cl-fl .cl-fbtns{position:absolute;left:0;right:0;bottom:0;z-index:5;display:none;justify-content:space-around;padding:22px 8px 8px;background:linear-gradient(transparent,rgba(0,0,0,.65))}
#call-ui.cl-fl.cl-fshow .cl-fbtns{display:flex}
#call-ui .cl-fbtns button{width:42px;height:42px;border-radius:50%;border:0;color:#fff;background:rgba(255,255,255,.28);display:flex;align-items:center;justify-content:center;padding:0}
#call-ui .cl-fbtns button.red{background:#E5334B}
#call-ui .cl-fbtns svg{width:22px;height:22px}
/* APK native PiP: the whole app is a tiny window, so the call screen fills it */
html.cl-pipmode #call-ui{display:flex !important;position:fixed !important;inset:0 !important;top:0 !important;left:0 !important;right:0 !important;width:100% !important;height:100% !important;border-radius:0 !important;box-shadow:none !important;z-index:2147483000 !important}
html.cl-pipmode #call-ui .cl-btns,html.cl-pipmode #call-ui .cl-lv,html.cl-pipmode #call-ui .cl-fbtns{display:none !important}
html.cl-pipmode #call-ui .cl-mid{display:flex !important;position:relative !important;inset:auto !important}
html.cl-pipmode #call-ui.cl-vid .cl-mid{display:none !important}
html.cl-pipmode #call-ui .cl-mid .av{width:64px !important;height:64px !important;font-size:22px !important}
html.cl-pipmode #call-ui .cl-name{font-size:14px !important}
html.cl-pipmode #call-ui .cl-st{font-size:12px !important}
`;
function clStyle(){
  if (document.getElementById("cl-style")) return;
  const s = document.createElement("style"); s.id = "cl-style"; s.textContent = CL_CSS; document.head.appendChild(s);
}

/* ---------- signalling ---------- */
function callsInit(){
  if (callCh || !me || inCircleApp()) return; /* the Android app uses only the native call engine */
  clStyle();
  ensureIce(); /* TURN credentials ready before any call */
  try {
    callCh = sb.channel("call-" + me.id)
      .on("broadcast", { event: "sig" }, m => { try { onSig(m.payload); } catch (e) {} })
      .subscribe();
  } catch (e) {}
}
function peerChannel(id){
  if (callPeerCh[id]) return callPeerCh[id];
  const ch = sb.channel("call-" + id);
  callPeerCh[id] = new Promise(res => ch.subscribe(st => { if (st === "SUBSCRIBED") res(ch); }));
  return callPeerCh[id];
}
async function sendSig(to, payload){
  try {
    const ch = await Promise.race([peerChannel(to), new Promise((_, rej) => setTimeout(rej, 8000))]);
    const r = await ch.send({ type: "broadcast", event: "sig", payload: { ...payload, from: me.id } });
    if (r && r !== "ok") setSt("Signal not sent (" + payload.type + "): " + r);
  } catch (e) { setSt("Signal failed (" + payload.type + "): " + (e && e.message || e)); }
}

/* ---------- start / receive ---------- */
async function startCall(kind){
  if (!me || !chatId) return;
  enablePush(true).catch(() => {}); /* ask for notification permission on the first call */
  if (call || callStarting || (window.gcBusy && gcBusy())) return soon("You are already in a call");
  try { if (window.CircleNative && CircleNative.callBusy && CircleNative.callBusy()) return soon("You are already in a call"); } catch (e) {}
  if (typeof blockSet !== "undefined" && (blockSet.has(chatId) || (typeof blockedBy !== "undefined" && blockedBy.has(chatId)))) return soon("You cannot call this person");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return soon("Calls are not supported in this browser");
  callStarting = true;
  ensureIce();
  const peer = chatId;
  try { touchRecent(peer); } catch (e) {} /* this chat goes to the top of the list */
  /* Android app: the native side rings and runs the call (video and audio) */
  if (window.CircleNative && window.CircleNative.startOutgoing && me){
    const cidN = "c" + Date.now() + Math.random().toString(36).slice(2, 6);
    /* hand the phone a fresh login first, so the call is not rejected with an old token (the "try many times" problem) */
    try {
      const { data: { session: s0 } } = await Promise.race([sb.auth.getSession(), new Promise(r => setTimeout(() => r({ data: { session: null } }), 3000))]);
      if (s0 && window.CircleNative.setSession) window.CircleNative.setSession(JSON.stringify(s0));
    } catch (e) {}
    callStarting = false;
    let okN = false;
    try { okN = !!window.CircleNative.startOutgoing(peer, cidN, kind === "video", me.id, (window.profCache || {})[peer] && window.profCache[peer].name || "", me.name || "", (window.profCache || {})[peer] && window.profCache[peer].avatar_url || ""); } catch (e) {
      okN = false;
      /* the reason goes to the server log, so it can be found */
      try { fetch(SUPABASE_URL + "/functions/v1/group-call?diag=1", { method: "POST", headers: { "apikey": SUPABASE_KEY, "Authorization": "Bearer " + SUPABASE_KEY, "Content-Type": "text/plain" }, body: "call start failed (page): " + String(e && e.message || e).slice(0, 300) }).catch(() => {}); } catch (x) {}
    }
    if (okN) {
      try { pushNotify(peer, { kind: "call", callId: cidN, callKind: kind, callerId: me.id, callerName: me.name, avatar: me.avatar_url || "" }).catch(() => {}); } catch (e) { }
      return;
    }
  }
  /* the Android app never falls back to the web call (the native call engine is the only one) */
  if (inCircleApp()){ callStarting = false; return soon("Could not start the call"); }
  /* show the call screen at once; camera/mic and the profile load behind it */
  const c0 = newCall(peer, (window.profCache || {})[peer] || { id: peer, name: "…", avatar_url: "" }, kind, true, "c" + Date.now() + Math.random().toString(36).slice(2, 6));
  c0.state = "starting";
  call = c0;
  drawCall();
  setSt("Starting…");
  const dropStart = () => { callStarting = false; if (call === c0){ const ui0 = document.getElementById("call-ui"); if (ui0) ui0.remove(); call = null; } };
  try {
    /* ring at once: the other phone is told now, not after the camera/mic and the profile are ready */
    c0.state = "calling";
    callStarting = false;
    setSt("Calling…");
    ringLoop("out");
    c0.ringT = setTimeout(() => { if (call === c0 && c0.state === "calling") endCall("noanswer"); }, CALL_RING_SEC * 1000);
    const ringEnd = Date.now() + CALL_RING_SEC * 1000;
    const sendRing = () => sendSig(peer, { type: "ring", callId: c0.id, kind, left: Math.max(0, ringEnd - Date.now()) });
    sendRing();
    /* v75: the push only means the phone is being woken up: it still says "Calling…". "Ringing…" appears only when the other side really answers with a "ringing" signal */
    pushNotify(peer, { kind: "call", callId: c0.id, callKind: kind, callerId: me.id, callerName: me.name, avatar: me.avatar_url || "" }).catch(() => {});
    /* the real name fills in when the profile arrives (placeholder until then) */
    Promise.resolve(sb.from("profiles").select("id,name,avatar_url").eq("id", peer).maybeSingle()).then(r => {
      if (r && r.data && call === c0){ c0.u = r.data; const nm = document.querySelector("#call-ui .cl-name"); if (nm) nm.textContent = r.data.name; }
    }, () => {});
    /* camera / mic open while the other phone rings; prepOffer and beginCaller wait for this */
    c0.streamP = getMedia(kind).then(stream => {
      if (call !== c0){ stopStream(stream); return; }
      c0.stream = stream;
    });
    await c0.streamP;
    if (call !== c0) return; /* hung up while starting */
    drawCall();
    /* keep ringing while the other phone wakes up and opens the app from the notification */
    const cid = call.id;
    const reI = setInterval(() => {
      if (!call || call.id !== cid || call.state !== "calling") return clearInterval(reI);
      sendRing();
      if (call.pre && call.offerSdp) sendSig(peer, { type: "offer", callId: cid, sdp: call.offerSdp });
    }, 1000);
    wakeOn();
  } catch (e) {
    /* the ring has already gone out, so cancel it properly (the other phone stops ringing) */
    if (call === c0 && c0.state === "calling") endCall("failed");
    else dropStart();
    callStarting = false;
    soon(kind === "video" ? "Allow camera and microphone to call" : "Allow microphone to call");
  }
}
function newCall(peer, u, kind, caller, id){
  return { id, peer, u, kind, caller, state: caller ? "calling" : "incoming", stream: null, pc: null, q: [], t0: 0, tick: null, ringI: null, ringT: null, muted: false, camOff: false, front: true, ended: false };
}
async function getMedia(kind, facing){
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: kind === "video" ? { facingMode: facing || "user", width: { ideal: 640 }, height: { ideal: 480 } } : false
  });
}
function stopStream(s){ try { s && s.getTracks().forEach(t => t.stop()); } catch (e) {} }

async function onSig(p){
  if (!p || !me || !p.from || p.from === me.id) return;
  if (p.type === "ring"){
    /* inside the APK the phone's own ring screen is the only incoming-call UI: the web page never shows one */
    if (inCircleApp()) return; /* Android app: only the native call screen, never the web call screen */
    /* already told "busy" or "decline" and it still rings: that answer was lost, say it again */
    if (callReplies.has(p.callId)) return void sendSig(p.from, { type: callReplies.get(p.callId), callId: p.callId });
    /* both sides stop at the same moment: the caller says how long it will still ring */
    if (call && call.id === p.callId && call.state === "incoming" && p.left >= 0) ringLeft(call, p.left + 1500);
    if (seenCalls.has(p.callId)) return;
    seenCalls.add(p.callId);
    /* already declined / cancelled on the phone's own ringing screen: do not ring it again inside the app */
    try { const NN = window.CircleNative; if (NN && ((NN.isCallDone && NN.isCallDone(p.callId)) || (NN.isNativeHandling && NN.isNativeHandling(p.callId)))) return; } catch (e) {}
    if (endedCalls.has(p.callId)) return; /* the caller already cancelled */
    if (call || callStarting || (window.gcBusy && gcBusy())){
      if (call && call.id === p.callId) return;
      /* a call that is still ringing (in or out): no second call comes in, the caller hears "busy" */
      if (!call || ["starting", "calling", "incoming", "busy"].includes(call.state)) return sayBusy(p);
      return void waitRing(p);
    }
    if (typeof blockSet !== "undefined" && (blockSet.has(p.from) || (typeof blockedBy !== "undefined" && blockedBy.has(p.from)))) return;
    const [{ data: u }, { data: f }, { data: cx }] = await Promise.all([
      sb.from("profiles").select("id,name,avatar_url").eq("id", p.from).maybeSingle(),
      sb.from("friendships").select("id").eq("status", "accepted")
        .or(`and(requester.eq.${me.id},addressee.eq.${p.from}),and(requester.eq.${p.from},addressee.eq.${me.id})`).maybeSingle(),
      sb.from("call_cancels").select("call_id").eq("call_id", p.callId).maybeSingle()
    ]);
    if (!u || !f) return;
    if (call || callStarting) return sayBusy(p); /* another call began to ring while this one was looked up */
    /* inside the APK the phone's own ring screen is the only incoming UI: give a late push 4s to show it, then stay silent if it did */
    try {
      const NN = window.CircleNative;
      if (NN && NN.isNativeHandling && !(NN.isAccepted && NN.isAccepted(p.callId))){
        await new Promise(r => setTimeout(r, 4000));
        if (NN.isNativeHandling(p.callId) || (NN.isCallDone && NN.isCallDone(p.callId))) return;
      }
    } catch (e) {}
    if (call) return;
    if (cx) return; /* v75: a cancel row already exists: the caller hung up before we even showed the screen */
    if (endedCalls.has(p.callId)) return; /* the caller already hung up */
    try { const NN = window.CircleNative; if (NN && ((NN.isCallDone && NN.isCallDone(p.callId)) || (NN.isNativeHandling && NN.isNativeHandling(p.callId)))) return; } catch (e) {}
    try { touchRecent(p.from); } catch (e) {} /* their chat moves to the top of the list */
    try { if (cur && cur.t === "inbox" && typeof renderInbox === "function") renderInbox(); } catch (e) {}
    call = newCall(p.from, u, p.kind === "video" ? "video" : "audio", false, p.callId);
    ensureIce();
    peerChannel(p.from); /* join the caller's channel now so Answer can reply at once */
    drawCall();
    ringLoop("in");
    sendSig(p.from, { type: "ringing", callId: p.callId, pre: true });
    /* backup for a lost cancel signal: look for the caller's cancel row while ringing */
    const c1 = call, cid1 = p.callId;
    c1.cancelI = setInterval(async () => {
      if (call !== c1 || c1.state !== "incoming") return clearInterval(c1.cancelI);
      try {
        const { data } = await sb.from("call_cancels").select("call_id").eq("call_id", cid1).maybeSingle();
        if (data && call === c1 && c1.state === "incoming") endCall("remote", true);
      } catch (e) {}
    }, 1500);
    ringLeft(call, p.left >= 0 ? p.left + 1500 : 50000);
    return;
  }
  /* remember cancelled calls: the cancel can arrive while the ring is still being set up */
  if ((p.type === "cancel" || p.type === "end") && p.callId) endedCalls.add(p.callId);
  if (waitC && waitC.p.callId === p.callId && (p.type === "cancel" || p.type === "end")) return waitClose();
  if (!call || call.id !== p.callId || call.peer !== p.from) return;
  if ((p.type === "ringing" || p.type === "waiting") && call.caller && call.state === "calling") peerSong(call);
  if (p.type === "ringing" && call.state === "calling"){ call.ringSeen = true; setSt("Ringing…"); if (p.pre && call.caller && !call.pre){ call.pre = true; prepOffer(); } }
  else if (p.type === "waiting" && call.caller && call.state === "calling") setSt("On another call · please wait");
  else if (p.type === "accept" && call.caller && call.state === "calling") beginCaller();
  else if (p.type === "offer" && !call.caller){ setSt("Step: offer received"); if (call.state === "incoming") call.pendingOffer = call.pendingOffer || p.sdp; else await gotOffer(p.sdp); }
  else if (p.type === "answer" && call.caller && call.pc){
    /* v72: the answer can arrive twice at almost the same moment; the flag is set before the await so the second copy is ignored */
    if (call.gotAns) return;
    call.gotAns = true;
    try { await call.pc.setRemoteDescription(p.sdp); flushIce(); }
    catch (e) { console.warn("answer", e); if (call && call.pc && call.pc.signalingState === "stable") return; call.failWhy = "setRemote: " + (e && e.message); endCall("failed"); }
  }
  else if (p.type === "ice") { (p.cands || (p.cand ? [p.cand] : [])).forEach(cd => { call.rc = (call.rc || 0) + 1; call.pc && call.pc.remoteDescription ? call.pc.addIceCandidate(cd).catch(() => {}) : call.q.push(cd); }); }
  else if (p.type === "cam"){ call.peerCamOff = !!p.off; paintPeerCam(); }
  else if (p.type === "decline" && call.caller){ soon("Call declined"); endCall("remote", true); }
  else if (p.type === "busy" && call.caller && call.state === "calling") peerBusy(call);
  else if (p.type === "cancel" && !call.caller){ endCall("remote", true); }
  else if (p.type === "end"){ endCall("remote", true); }
}

/* ---------- a second call while a call is going on: a small box at the top, the call itself is not touched ---------- */
const callReplies = new Map(); /* call id -> "busy" or "decline" */
function sayBusy(p){
  if (typeof blockSet !== "undefined" && (blockSet.has(p.from) || (typeof blockedBy !== "undefined" && blockedBy.has(p.from)))) return;
  callReplies.set(p.callId, "busy"); endedCalls.add(p.callId);
  sendSig(p.from, { type: "busy", callId: p.callId });
}
/* not answered: this side stops by itself after ms, and tells the caller */
function ringLeft(c, ms){
  clearTimeout(c.ringT);
  c.ringT = setTimeout(() => { if (call === c && c.state === "incoming" && !c.accepting) endCall("missed"); }, ms);
}
let waitC = null; /* { p: the ring message, el, t } */
function waitClose(){ if (!waitC) return; clearInterval(waitC.t); if (waitC.el) waitC.el.remove(); waitC = null; }
async function waitRing(p){
  if (waitC) return sayBusy(p); /* one waiting call at a time */
  if (typeof blockSet !== "undefined" && (blockSet.has(p.from) || (typeof blockedBy !== "undefined" && blockedBy.has(p.from)))) return;
  const w = waitC = { p, el: null, t: null };
  const [{ data: u }, { data: f }] = await Promise.all([
    sb.from("profiles").select("id,name,avatar_url").eq("id", p.from).maybeSingle(),
    sb.from("friendships").select("id").eq("status", "accepted")
      .or(`and(requester.eq.${me.id},addressee.eq.${p.from}),and(requester.eq.${p.from},addressee.eq.${me.id})`).maybeSingle()
  ]).catch(() => [{}, {}]);
  if (waitC !== w) return;
  if (!u || !f || endedCalls.has(p.callId)) return waitClose();
  const b = w.el = document.createElement("div"); b.className = "cw-box"; b.setAttribute("role", "alertdialog");
  b.innerHTML = `${avatar(u.name, false, u.avatar_url)}<div class="cw-t"><b>${esc(u.name)}</b><small>${p.kind === "video" ? "Incoming video call…" : "Incoming call…"}</small></div><button class="cw-no" aria-label="Decline">${CALL_IC.end}</button><button class="cw-yes" aria-label="End this call and answer">${p.kind === "video" ? CALL_IC.cam : CALL_IC.mic}</button>`;
  b.querySelector(".cw-no").onclick = () => { endedCalls.add(p.callId); callReplies.set(p.callId, "decline"); sendSig(p.from, { type: "decline", callId: p.callId }); waitClose(); };
  b.querySelector(".cw-yes").onclick = () => { waitClose(); endCall("end"); waitTake(p, true); };
  document.body.appendChild(b);
  const t0 = Date.now(); let n = 0;
  const tick = async () => {
    if (waitC !== w) return;
    if (!call && !callStarting){ waitClose(); return waitTake(p, false); } /* the first call ended by itself: ring normally */
    if (Date.now() - t0 > CALL_RING_SEC * 1000){ endedCalls.add(p.callId); return waitClose(); }
    if (n % 2 === 0) sendSig(p.from, { type: "waiting", callId: p.callId });
    if (n++ % 3 === 0){ try { tone("in"); } catch (e) {} if (await callCancelled({ id: p.callId }) && waitC === w) waitClose(); }
  };
  tick(); w.t = setInterval(tick, 1000);
}
/* the waiting call becomes the normal incoming call; answered at once when Answer was pressed */
function waitTake(p, answer){
  setTimeout(async () => {
    if (call || endedCalls.has(p.callId)) return;
    seenCalls.delete(p.callId); await onSig(p);
    if (answer && call && call.id === p.callId && call.state === "incoming") acceptCall();
  }, 700); /* the page of the old call closes first */
}

/* the other person is in a call: the call page stays for a moment and says so, instead of vanishing */
function peerBusy(c){
  stopRing(); clearTimeout(c.ringT); c.state = "busy"; setSt("Busy · on another call");
  setTimeout(() => { if (call === c && c.state === "busy") endCall("remote", true); }, 5000);
}

/* ---------- WebRTC ---------- */
function makePc(){
  const c = call, pc = new RTCPeerConnection(CALL_ICE);
  c.pc = pc;
  c.stream.getTracks().forEach(t => pc.addTrack(t, c.stream));
  c.cands = { host: 0, srflx: 0, relay: 0 };
  c.myCands = []; c.candBuf = []; c.candT = null;
  /* v71: send candidates in small batches (one message per ~150ms) instead of one message each: 16 TURN candidates in a burst were flooding the realtime channel */
  const flushCands = () => {
    c.candT = null;
    if (!c.candBuf.length || call !== c) return;
    const list = c.candBuf; c.candBuf = [];
    sendSig(c.peer, { type: "ice", callId: c.id, cands: list });
  };
  pc.onicecandidate = e => {
    if (e.candidate){
      const t = e.candidate.type; if (c.cands[t] != null) c.cands[t]++;
      const cj = e.candidate.toJSON(); c.myCands.push(cj); c.candBuf.push(cj);
      if (!c.candT) c.candT = setTimeout(flushCands, 150);
    }
  };
  /* one batched resend at 3s and 7s (if still not connected), in case the other phone was not ready the first time */
  const resendCands = () => {
    const st = pc.iceConnectionState;
    if (call !== c || st === "connected" || st === "completed" || st === "closed" || !c.myCands.length) return;
    sendSig(c.peer, { type: "ice", callId: c.id, cands: c.myCands });
  };
  setTimeout(resendCands, 3000); setTimeout(resendCands, 7000);
  pc.onicecandidateerror = e => { c.iceErr = (e.errorCode || "") + " " + (e.errorText || "") + " " + (e.url || ""); console.warn("ICE error", c.iceErr); };
  pc.oniceconnectionstatechange = () => { console.log("ICE state", pc.iceConnectionState, JSON.stringify(c.cands)); };
  pc.ontrack = e => {
    c.rs = e.streams[0]; /* v79: kept, so a redraw of the call screen can attach it again */
    const v = document.getElementById("cl-rv");
    if (v && v.srcObject !== e.streams[0]){ v.srcObject = e.streams[0]; if (c.kind === "video") v.classList.remove("hidden"); v.play().catch(() => {}); }
  };
  pc.onconnectionstatechange = () => {
    if (!call || call !== c) return;
    const s = pc.connectionState;
    if (s === "connected") connected();
    else if (s === "disconnected"){ setSt("Reconnecting…"); clearTimeout(c.dcT); c.dcT = setTimeout(() => { if (call === c && c.pc && c.pc.connectionState !== "connected") endCall("lost"); }, 7000); }
    else if (s === "failed"){ c.failWhy = "ice failed " + JSON.stringify(c.cands) + (c.iceErr ? " err:" + c.iceErr : ""); endCall("failed"); }
  };
  return pc;
}
/* v74: wait until the phone has collected enough candidates, then go on.
   early=true: stop waiting as soon as at least one TURN (relay) candidate exists (after 300ms), instead of waiting for every candidate.
   The remaining candidates still go out one by one through the "ice" messages (trickle), so nothing is lost.
   Hard limit: ms. */
function waitGather(pc, ms, early){
  return new Promise(res => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const hasRelay = call && call.cands && call.cands.relay > 0;
      if (pc.iceGatheringState === "complete" || (early && hasRelay && Date.now() - t0 > 300) || Date.now() - t0 >= ms){
        clearInterval(iv); res();
      }
    }, 50);
  });
}
const sdpOf = (pc, offer) => pc.localDescription.toJSON ? pc.localDescription.toJSON() : { type: offer.type, sdp: offer.sdp };
/* new-style phones: the offer is made while the other phone is still ringing, so answering connects faster */
async function prepOffer(){
  const c = call; if (!c || c.pc) return;
  try {
    await ensureIce();
    if (c.streamP) await c.streamP; /* camera/mic must be open before the offer */
    if (call !== c || c.pc) return;
    if (!c.stream){ c.pre = false; return; } /* no stream yet: beginCaller makes the offer after Accept */
    const pc = makePc();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitGather(pc, 2500); /* the other phone is still ringing, so this wait costs nothing */
    if (call !== c) return;
    c.offerSdp = sdpOf(pc, offer);
    sendSig(c.peer, { type: "offer", callId: c.id, sdp: c.offerSdp });
  } catch (e) {
    c.pre = false; console.warn("prepOffer", e);
    if (call === c && c.state === "connecting") beginCaller();
  }
}
async function beginCaller(){
  const c = call;
  stopRing(); clearTimeout(c.ringT);
  c.state = "connecting"; setSt("Connecting…"); connTimer(c);
  if (c.pre){
    /* send the offer at once, then resend every 0.4s until the answer arrives, so one lost message cannot hang the call */
    const send = () => c.offerSdp && sendSig(c.peer, { type: "offer", callId: c.id, sdp: c.offerSdp });
    send();
    const re = setInterval(() => {
      if (call !== c || (c.pc && c.pc.remoteDescription)) return clearInterval(re);
      send();
    }, 400);
    return;
  }
  try {
    if (c.pc){ try { c.pc.close(); } catch (e) {} c.pc = null; }
    if (c.streamP) await c.streamP;
    await ensureIce();
    if (call !== c) return;
    const pc = makePc();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitGather(pc, 1500, true);
    if (call !== c) return;
    sendSig(c.peer, { type: "offer", callId: c.id, sdp: sdpOf(pc, offer) });
  } catch (e) { console.warn("beginCaller", e); c.failWhy = "offer: " + (e && e.message); endCall("failed"); }
}
/* v75: stop every kind of ringing at once (in-app tone AND the phone's own ringtone), whatever started it */
function killRing(){
  stopRing();
  try { const N = window.CircleNative; if (N && N.stopRingtone) N.stopRingtone(); } catch (e) {}
}
/* v75: is this incoming call already cancelled? (memory first, then the database, max 700ms) */
async function callCancelled(c){
  if (!c) return false;
  if (endedCalls.has(c.id)) return true;
  try { const NN = window.CircleNative; if (NN && NN.isCallDone && NN.isCallDone(c.id)) return true; } catch (e) {}
  try {
    const r = await Promise.race([
      Promise.resolve(sb.from("call_cancels").select("call_id").eq("call_id", c.id).maybeSingle()).then(x => !!(x && x.data), () => false),
      new Promise(res => setTimeout(() => res(false), 700))
    ]);
    return r;
  } catch (e) { return false; }
}
async function acceptCall(){
  const c = call; if (!c || c.state !== "incoming" || c.accepting) return;
  c.accepting = true;
  { /* after Accept the screen is no longer "incoming": hide the buttons and the "Incoming Call" title */
    const b0 = document.getElementById("cl-btns"); if (b0) b0.style.visibility = "hidden";
    const ui0 = document.getElementById("call-ui");
    if (ui0) ui0.classList.remove("cl-in");
    const t0 = ui0 && ui0.querySelector(".cl-title"); if (t0) t0.style.display = "none";
  }
  killRing(); clearTimeout(c.ringT); /* v75: ring stops the instant Answer is pressed */
  setSt("Connecting…");
  /* camera / mic start now, at the same time as the cancel check (saves the check's wait) */
  const mediaP = getMedia(c.kind);
  mediaP.catch(() => {});
  /* v75: a call that was cut while the phone was locked must not be answered after unlocking */
  if (await callCancelled(c)){
    mediaP.then(s => stopStream(s), () => {});
    if (call === c){ soon("Call was cancelled"); endCall("remote", true); }
    return;
  }
  if (call !== c){ mediaP.then(s => stopStream(s), () => {}); return; }
  setSt("Step: accept sent"); sendSig(c.peer, { type: "accept", callId: c.id });
  try {
    c.stream = await mediaP;
  } catch (e) {
    soon(c.kind === "video" ? "Allow camera and microphone to answer" : "Allow microphone to answer");
    return endCall("decline");
  }
  if (call !== c){ stopStream(c.stream); return; }
  c.state = "connecting"; drawCall(); setSt("Connecting…"); wakeOn(); connTimer(c);
  if (c.pendingOffer){ const o = c.pendingOffer; c.pendingOffer = null; gotOffer(o); }
}
async function gotOffer(sdp){
  const c = call;
  if (c && c.gotOff && c.ansSdp){ sendSig(c.peer, { type: "answer", callId: c.id, sdp: c.ansSdp }); return; } /* caller sent the offer again: our answer was lost, resend it */
  if (!c || c.gotOff || (c.pc && c.pc.remoteDescription)) return; /* already answering */
  c.gotOff = true;
  try {
    if (!c.pc) await ensureIce();
    if (call !== c) return;
    const pc = c.pc || makePc();
    await pc.setRemoteDescription(sdp);
    flushIce();
    const ans = await pc.createAnswer();
    await pc.setLocalDescription(ans);
    await waitGather(pc, 1500, true); /* answer carries our first candidates inside the SDP, the rest trickle */
    if (call !== c) return;
    c.ansSdp = sdpOf(pc, ans);
    setSt("Step: answer sent"); sendSig(c.peer, { type: "answer", callId: c.id, sdp: c.ansSdp });
  } catch (e) { console.warn("gotOffer", e); c.failWhy = "answer: " + (e && e.message); endCall("failed"); }
}
/* if the call is still "connecting" after 20s, end it and show WHY (ice state, candidates, TURN, offer/answer) */
function connTimer(c){
  clearTimeout(c.connT); c.tConn = Date.now();
  c.connT = setTimeout(() => {
    if (call !== c || c.state !== "connecting") return;
    const pc = c.pc;
    c.failWhy = "timeout; ice=" + (pc ? pc.iceConnectionState : "nopc") + " conn=" + (pc ? pc.connectionState : "-") +
      " remoteDesc=" + (pc && pc.remoteDescription ? "yes" : "no") + " cands=" + JSON.stringify(c.cands || {}) +
      " gotRemoteCands=" + (c.rc || 0) + " turn=" + (turnOkFlag ? "ok" : "FAILED") + (c.iceErr ? " err:" + c.iceErr : "");
    endCall("failed");
  }, 20000);
}
function flushIce(){
  if (!call || !call.pc) return;
  const q = call.q; call.q = [];
  q.forEach(cd => call.pc.addIceCandidate(cd).catch(() => {}));
}
function connected(){
  const c = call; if (!c || c.state === "connected") return;
  clearTimeout(c.dcT); clearTimeout(c.connT);
  c.state = "connected"; c.t0 = Date.now(); setSt("");
  const ui = document.getElementById("call-ui"); if (ui) ui.classList.add("cl-on");
  paintTime(); c.tick = setInterval(paintTime, 1000);
  c.statsI = setInterval(clStats, 3000); setTimeout(clStats, 1200);
  /* the browser engine resets the audio route when the call audio starts, so set the chosen output again */
  applySpk(); setTimeout(applySpk, 400); setTimeout(applySpk, 1500);
  try { navigator.vibrate && navigator.vibrate(60); } catch (e) {}
  ongoingOn(c);
  /* APK: start the native foreground service (keeps mic/camera alive in background + ongoing notification) */
  try { window.CircleNative && window.CircleNative.callStart && window.CircleNative.callStart(c.u ? c.u.name : "Call", c.kind === "video"); } catch (e) {}
  if (c.camOff) sendSig(c.peer, { type: "cam", callId: c.id, off: true }); /* camera was switched off before the call connected */
}
function paintTime(){
  if (!call || !call.t0) return;
  const s = Math.floor((Date.now() - call.t0) / 1000);
  setSt(String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"));
}

/* ---------- v75: ongoing-call notification (shown while the call is connected) ---------- */
function ongoingOn(c){
  try {
    const N = window.CircleNative;
    if (N && N.showOngoingCall){ N.showOngoingCall(c.u ? c.u.name : "Call", c.kind); return; }
    if (N && N.callStart) return; /* APK: the native CallService shows the ongoing-call notification, so no second web one */
  } catch (e) {}
  try {
    if (!("Notification" in window) || Notification.permission !== "granted" || !navigator.serviceWorker) return;
    navigator.serviceWorker.ready.then(reg => reg.showNotification(c.u ? c.u.name : "Call", {
      body: c.kind === "video" ? "Ongoing video call · tap to return" : "Ongoing voice call · tap to return",
      tag: "circle-ongoing-call", renotify: false, silent: true, requireInteraction: true, icon: "icon-192.png"
    })).catch(() => {});
  } catch (e) {}
}
function ongoingOff(){
  try { const N = window.CircleNative; if (N && N.hideOngoingCall) N.hideOngoingCall(); } catch (e) {}
  try {
    if (navigator.serviceWorker) navigator.serviceWorker.ready.then(reg => reg.getNotifications({ tag: "circle-ongoing-call" }).then(l => l.forEach(n => n.close()))).catch(() => {});
  } catch (e) {}
}

/* ---------- ending ---------- */
async function endCall(why, fromRemote){
  const c = call; if (!c || c.ended) return;
  c.ended = true;
  clSmallPos = null;
  const was = c.state;
  callStarting = false;
  if (!fromRemote){
    if (was === "starting"){ /* never rang: nothing to tell the other side */ }
    else if (was === "incoming") callReplies.set(c.id, "decline"), sendSig(c.peer, { type: "decline", callId: c.id });
    else if (was === "calling"){
      /* tell the other side to stop ringing: realtime (sent 3 times so one lost message does not matter) ... */
      const cancel = () => sendSig(c.peer, { type: "cancel", callId: c.id });
      cancel(); setTimeout(cancel, 800); setTimeout(cancel, 2500);
      /* ... and a row in the database, which a closed / background phone checks while it is ringing */
      try { sb.from("call_cancels").insert({ call_id: c.id }).then(() => {}, () => {}); } catch (e) {}
    }
    else sendSig(c.peer, { type: "end", callId: c.id });
  }
  if (c.caller && was === "calling" && (why === "noanswer" || why === "hang")){
    /* leave a note in the chat so they see it when they open the app */
    sb.from("messages").insert({ sender: me.id, receiver: c.peer, body: c.kind === "video" ? "📹 Missed video call" : "📞 Missed voice call" }).then(() => {
      if (cur && cur.t === "chat" && cur.id === c.peer && typeof loadChat === "function") loadChat(false);
    }, () => {});
  }
  if (why === "noanswer") soon("No answer");
  if (why === "failed") { try { console.warn("Call failed", c.failWhy); } catch (e) {} soon("Call failed. Check your internet and try again"); }
  if (why === "lost") soon("Call lost");
  if (c.state === "connected" || c.t0){ const s = Math.floor((Date.now() - c.t0) / 1000); soon("Call ended · " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0")); }
  killRing(); clearTimeout(c.ringT); clearTimeout(c.dcT); clearTimeout(c.connT); clearInterval(c.tick); clearInterval(c.cancelI); clearInterval(c.statsI); clearInterval(c.dbgI); clearInterval(c.candI);
  try { c.pc && c.pc.close(); } catch (e) {}
  stopStream(c.stream);
  wakeOff();
  ongoingOff();
  /* APK: stop the native foreground service (every way a call can end passes through here) */
  try { window.CircleNative && window.CircleNative.callEnd && window.CircleNative.callEnd(); } catch (e) {}
  const ui = document.getElementById("call-ui"); if (ui) ui.remove();
  const mini = document.getElementById("call-mini"); if (mini) mini.remove();
  callMini = false;
  call = null;
  /* v75: remove the extra history entry this call added, so calls do not pile up back-button steps */
  try {
    if (c.guarded && history.state && history.state.callguard){ popIgnore = true; history.back(); setTimeout(() => { popIgnore = false; }, 600); }
  } catch (e) {}
  /* calls made or received both move that chat to the top of the Messages list */
  try { touchRecent(c.peer); if (cur && cur.t === "inbox" && typeof renderInbox === "function") renderInbox(); } catch (e) {}
}
function hangUp(){ endCall(call && call.state === "calling" ? "hang" : "end"); }

/* ---------- controls ---------- */
function toggleMute(){
  if (!call || !call.stream) return;
  call.muted = !call.muted;
  call.stream.getAudioTracks().forEach(t => t.enabled = !call.muted);
  const b = document.getElementById("cl-mute"); if (b){ b.classList.toggle("off", call.muted); b.innerHTML = call.muted ? CALL_IC.micOff : CALL_IC.mic; }
}
function toggleCam(){
  if (!call || !call.stream) return;
  call.camOff = !call.camOff;
  call.stream.getVideoTracks().forEach(t => t.enabled = !call.camOff);
  const b = document.getElementById("cl-cam"); if (b){ b.classList.toggle("off", call.camOff); b.innerHTML = call.camOff ? CALL_IC.camOff : CALL_IC.cam; }
  /* v75: camera off hides your own small box, camera on shows it again */
  const lv = document.getElementById("cl-lv"); if (lv) lv.classList.toggle("hidden", call.camOff);
  clAutoLayout();
  /* tell the other side, so they show your picture instead of a black screen */
  if (call.state === "connected" || call.state === "connecting") sendSig(call.peer, { type: "cam", callId: call.id, off: call.camOff });
}
/* v75: the other person switched their camera off: show their picture over the black video */
function paintPeerCam(){
  const p = document.getElementById("cl-poff");
  if (p) p.classList.toggle("hidden", !(call && call.peerCamOff));
  clAutoLayout();
}
/* big/small boxes: they have their camera off and mine is on -> I am the big picture and they become a small box;
   when they switch their camera on again (or mine goes off) it goes back to them big, me small */
function clAutoLayout(){
  const ui = document.getElementById("call-ui"); if (!ui || !call || call.kind !== "video") return;
  const me_big = !!(call.peerCamOff && !call.camOff);
  ui.classList.toggle("cl-swap", me_big);
  ui.classList.toggle("cl-pcoff", !!call.peerCamOff);
}
async function flipCam(){
  const c = call; if (!c || c.kind !== "video" || !c.stream || c.flipping) return;
  c.flipping = true;
  const cur = c.facing || "user", next = cur === "user" ? "environment" : "user";
  const old = c.stream.getVideoTracks()[0];
  try {
    /* many phones open the camera only once at a time: release the current camera first, then open the other one */
    if (old){ old.stop(); c.stream.removeTrack(old); }
    let ns, used = next;
    try { ns = await getMedia("video", next); }
    catch (e) { used = cur; ns = await getMedia("video", cur); } /* other camera failed: go back to the current one */
    const nt = ns.getVideoTracks()[0];
    ns.getAudioTracks().forEach(t => t.stop());
    const sender = c.pc && c.pc.getSenders().find(s => s.track && s.track.kind === "video");
    if (sender) await sender.replaceTrack(nt);
    c.stream.addTrack(nt);
    nt.enabled = !c.camOff;
    c.facing = used;
    const lv = document.getElementById("cl-lv");
    if (lv){ lv.srcObject = c.stream; lv.style.transform = used === "user" ? "scaleX(-1)" : "none"; }
  } catch (e) { soon("Could not switch camera"); }
  c.flipping = false;
}


async function toggleShare(){
  const c = call; if (!c || c.kind !== "video" || !c.pc) return;
  const sender = c.pc.getSenders().find(x => x.track && x.track.kind === "video");
  if (!sender) return;
  try {
    if (c.sharing){
      if (c.camTrack) await sender.replaceTrack(c.camTrack);
      if (c.shareTrack) c.shareTrack.stop();
      c.sharing = false; c.shareTrack = null;
    } else {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) return soon("Screen share is not supported here");
      const ds = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const dt = ds.getVideoTracks()[0];
      c.camTrack = sender.track;
      await sender.replaceTrack(dt);
      c.shareTrack = dt; c.sharing = true;
      dt.onended = () => { if (call === c && c.sharing) toggleShare(); };
    }
  } catch (e) { soon("Screen share cancelled"); }
  const sb = document.getElementById("cl-share"); if (sb) sb.classList.toggle("on", !!c.sharing);
}

/* ---------- screen ---------- */
function drawCall(){
  clStyle();
  const c = call, old = document.getElementById("call-ui"); if (old) old.remove();
  const ui = document.createElement("div");
  ui.id = "call-ui"; ui.className = c.kind === "video" ? "cl-vid" : "";
  const incoming = c.state === "incoming";
  ui.innerHTML =
    `<video id="cl-rv" poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" class="cl-rv ${c.kind === "video" ? "hidden" : ""}" ${c.kind === "video" ? "" : 'style="opacity:0;pointer-events:none"'} autoplay playsinline></video>` +
    (c.kind === "video" ? `<div id="cl-poff" class="cl-poff ${c.peerCamOff ? "" : "hidden"}">${avatar(c.u.name, "xl", c.u.avatar_url)}</div>` : "") +
    (c.kind === "video" ? `<video id="cl-lv" poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" class="cl-lv ${incoming || !c.stream || c.camOff ? "hidden" : ""}" autoplay playsinline muted></video>` : "") +
    `<div class="cl-mid">${avatar(c.u.name, "xl", c.u.avatar_url)}<div class="cl-name">${esc(c.u.name)}</div><div class="cl-st" id="cl-st">${incoming ? (c.kind === "video" ? "Incoming video call…" : "Incoming voice call…") : ""}</div></div>` +
    `<div class="cl-btns" id="cl-btns"></div>`;
  document.body.appendChild(ui);
  if (callMini) floatOn(ui); /* v79: a redraw keeps the floating window */
  else clGuard();
  { const rv = document.getElementById("cl-rv"); if (c.rs && rv){ rv.srcObject = c.rs; if (c.kind === "video") rv.classList.remove("hidden"); rv.play().catch(() => {}); } }
  paintBtns();
  const lv = document.getElementById("cl-lv"); if (lv && c.stream){ lv.srcObject = c.stream; lv.play().catch(() => {}); }
  clAutoLayout();
}
const CALL_IC = {
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  micOff: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="13" height="12" rx="3" fill="currentColor"/><path d="M16 10.5l5-3v9l-5-3z" fill="currentColor"/></svg>',
  camOff: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="13" height="12" rx="3" fill="currentColor"/><path d="M16 10.5l5-3v9l-5-3zM3 3l18 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  share: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 13V7M9 10l3-3 3 3M8 20h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  flip: '<svg viewBox="0 0 24 24"><path d="M4 9a8 8 0 0 1 14-3M20 15a8 8 0 0 1-14 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M18 3v4h-4M6 21v-4h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  msg: '<svg viewBox="0 0 24 24"><path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" fill="currentColor"/></svg>',
  spk: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  end: '<svg viewBox="0 0 24 24"><path d="M3 13c4-4 14-4 18 0l-2.5 3-3.5-2v-2c-2-.7-4-.7-6 0v2l-3.5 2L3 13z" fill="currentColor"/></svg>'
};
CALL_IC.full = '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/* ---------- video quality: Low / Medium / High (saved per viewer) ---------- */
const VQ = { auto: { bps: 900000, scale: 1, label: "Auto" }, low: { bps: 120000, scale: 4, fps: 10, label: "Low" }, medium: { bps: 900000, scale: 1, label: "Med" }, high: { bps: 2500000, scale: 1, label: "High" } };
let vq = "auto";
try { vq = localStorage.getItem("cl-vq") || "auto"; if (!VQ[vq]) vq = "auto"; } catch (e) {}
/* the tier really used: in Auto it follows the network (call.autoTier), otherwise the chosen one */
function vqEff(){ return vq === "auto" ? ((call && call.autoTier) || "medium") : vq; }
function applyVq(){
  const eff = vqEff();
  if (!call || !call.pc || call.vqSet === eff) return;
  let done = false;
  call.pc.getSenders().forEach(s => {
    if (!s.track || s.track.kind !== "video") return;
    const p = s.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = VQ[eff].bps;
    p.encodings[0].scaleResolutionDownBy = VQ[eff].scale;
    p.encodings[0].maxFramerate = VQ[eff].fps || 30;
    s.setParameters(p).then(() => { done = true; }).catch(() => {});
  });
  call.vqSet = eff;
}
function setVq(k){
  if (!VQ[k]) return;
  vq = k;
  try { localStorage.setItem("cl-vq", vq); } catch (e) {}
  if (call) call.vqSet = null;
  applyVq(); paintBtns();
  soon("Video quality: " + k);
  if (typeof cur !== "undefined" && cur && cur.t === "settings" && typeof drawSettings === "function") drawSettings();
}
function vqChips(){
  const names = { auto: "Auto", low: "Low", medium: "Medium", high: "High" };
  return ["auto", "low", "medium", "high"].map(k => `<button class="btn ${k === vq ? "vqs" : "vqb"}" style="margin:4px 4px 0 0" onclick="setVq('${k}')">${k === vq ? "✓ " : ""}${names[k]}</button>`).join("") +
    `<div class="meta" style="margin-top:10px">Auto lowers or raises quality by itself to match your network.</div>`;
}
function cycleVq(){
  const order = ["auto", "low", "medium", "high"];
  vq = order[(order.indexOf(vq) + 1) % order.length];
  try { localStorage.setItem("cl-vq", vq); } catch (e) {}
  if (call) call.vqSet = null;
  applyVq(); paintBtns();
}

/* ---------- v29: network stats -> adaptive video quality + data usage ---------- */
const VQ_ORDER = ["low", "medium", "high"];
async function clStats(){
  const c = call;
  if (!c || !c.pc || c.state !== "connected") return;
  let rep;
  try { rep = await c.pc.getStats(); } catch (e) { return; }
  let rtt = null, loss = 0, avail = null, pk = null;
  rep.forEach(r => {
    if (r.type === "remote-inbound-rtp"){
      if (r.fractionLost != null) loss = Math.max(loss, r.fractionLost);
      if (r.roundTripTime != null) rtt = Math.max(rtt || 0, r.roundTripTime * 1000);
    }
    else if (r.type === "inbound-rtp" && (r.kind === "audio" || r.mediaType === "audio")){
      if (r.packetsReceived != null) pk = r.packetsReceived;
    }
    else if (r.type === "candidate-pair" && r.nominated){
      if (rtt == null && r.currentRoundTripTime != null) rtt = r.currentRoundTripTime * 1000;
      if (r.availableOutgoingBitrate) avail = r.availableOutgoingBitrate;
    }
  });
  /* v75: no audio packets arriving for ~15s (5 checks x 3s) = the other side is gone: end the call by itself */
  if (pk != null){
    if (c.lastPk != null && pk <= c.lastPk) c.noPk = (c.noPk || 0) + 1; else c.noPk = 0;
    c.lastPk = pk;
    if (c.noPk >= 3){ c.failWhy = "no packets"; return endCall("lost"); }
  }
  /* adaptive quality: video calls in Auto mode only */
  if (c.kind !== "video" || vq !== "auto") return;
  c.autoTier = c.autoTier || "medium";
  let i = VQ_ORDER.indexOf(c.autoTier);
  const veryBad = loss > 0.2 || (rtt != null && rtt > 1000);
  const bad = loss > 0.08 || (rtt != null && rtt > 600);
  const good = loss < 0.02 && (rtt == null || rtt < 300);
  if (veryBad){ c.badN = 0; c.goodN = 0; i = Math.max(0, i - 1); }
  else if (bad){ c.goodN = 0; c.badN = (c.badN || 0) + 1; if (c.badN >= 2){ c.badN = 0; i = Math.max(0, i - 1); } }
  else if (good){
    c.badN = 0; c.goodN = (c.goodN || 0) + 1;
    const next = VQ_ORDER[i + 1];
    /* go up only after ~15s of a clean network, and only if the estimate can carry the next tier */
    if (c.goodN >= 5 && next && (avail == null || avail > VQ[next].bps * 1.2)){ c.goodN = 0; i++; }
  } else { c.badN = 0; c.goodN = 0; }
  const nt = VQ_ORDER[i];
  if (nt !== c.autoTier){ c.autoTier = nt; c.vqSet = null; applyVq(); }
}
function applySpk(){
  const N = window.CircleNative;
  if (call && N && N.setSpeaker && call.spk !== undefined){ try { N.setSpeaker(call.spk); } catch (e) {} }
}
function toggleSpeaker(){
  if (!call || !window.CircleNative || !window.CircleNative.setSpeaker) return;
  call.spk = !call.spk;
  applySpk(); setTimeout(applySpk, 300);
  paintBtns();
}
function paintBtns(){
  const c = call, b = document.getElementById("cl-btns"); if (!c || !b) return;
  const w = (btn, label) => `<div class="cl-w">${btn}<span>${label}</span></div>`;
  if (c.state === "incoming"){
    b.innerHTML =
      w(`<button class="cl-b red" onclick="endCall('decline')" aria-label="Decline">${CALL_IC.end}</button>`, "Decline") +
      w(`<button class="cl-b msg" onclick="msgFromCall()" aria-label="Message">${CALL_IC.msg}</button>`, "Message") +
      w(`<button class="cl-b grn" onclick="acceptCall()" aria-label="Answer">${c.kind === "video" ? CALL_IC.cam : CALL_IC.mic}</button>`, "Answer");
    return;
  }
  const nat = window.CircleNative && window.CircleNative.setSpeaker;
  if (nat && c.spk === undefined){ c.spk = c.kind === "video"; try { window.CircleNative.setSpeaker(c.spk); } catch (e) {} }
  b.innerHTML =
    w(`<button id="cl-mute" class="cl-b ${c.muted ? "off" : ""}" onclick="toggleMute()" aria-label="Mute">${c.muted ? CALL_IC.micOff : CALL_IC.mic}</button>`, "Mute") +
    (nat ? w(`<button id="cl-spk" class="cl-b ${c.spk ? "on" : ""}" onclick="toggleSpeaker()" aria-label="Speaker">${CALL_IC.spk}</button>`, "Speaker") : "") +
    (c.kind === "video" ? w(`<button id="cl-cam" class="cl-b ${c.camOff ? "off" : ""}" onclick="toggleCam()" aria-label="Video">${c.camOff ? CALL_IC.camOff : CALL_IC.cam}</button>`, "Video") : "") +
    (c.kind === "video" && !CALL_IS_PHONE ? w(`<button id="cl-share" class="cl-b ${c.sharing ? "on" : ""}" onclick="toggleShare()" aria-label="Screen share">${CALL_IC.share}</button>`, "Screen Share") : "") +
    (c.kind === "video" ? w(`<button class="cl-b" onclick="flipCam()" aria-label="Switch camera">${CALL_IC.flip}</button>`, "Switch") : "") +
    (c.kind === "video" ? w(`<button class="cl-b vq" onclick="cycleVq()" aria-label="Video quality">${VQ[vq].label}</button>`, "Quality") : "") +
    w(`<button class="cl-b red" onclick="hangUp()" aria-label="End call">${CALL_IC.end}</button>`, "End Call");
}

function setSt(t){
  const el = document.getElementById("cl-st"); if (el) el.textContent = t;
  if (call && call.state === "connecting"){ const b = document.getElementById("cl-btns"); if (b && !document.getElementById("cl-mute")) paintBtns(); const lv = document.getElementById("cl-lv"); if (lv){ if (!call.camOff) lv.classList.remove("hidden"); if (call.stream && lv.srcObject !== call.stream){ lv.srcObject = call.stream; lv.play().catch(() => {}); } } }
}

/* ---------- ring sound + screen lock ---------- */
/* FIX: inside the APK (window.CircleNative exists) an INCOMING call never plays the web / in-app tone.
   Only the phone's own native ringtone is used (started here when the app is in the foreground,
   or already started by the native push when the app is in the background / screen locked).
   The web tone still plays for outgoing calls (caller's ringback) and in a normal browser / Web App. */
function ringLoop(dir){
  stopRing();
  const nat = window.CircleNative;
  if (dir === "in" && nat){
    const bg = nat.isForeground && !nat.isForeground();
    if (!bg && nat.startRingtone){
      try { if (!(nat.isRinging && nat.isRinging())) nat.startRingtone(); call.natRing = true; } catch (e) {}
    }
    return; /* never start the web tone inside the APK */
  }
  const go = () => {
    try { tone(dir === "in" ? "in" : "out"); } catch (e) {}
  };
  go();
  call.ringI = setInterval(go, dir === "in" ? 2200 : 3200);
}
/* the song the other person chose for their callers: it takes over from the normal tone when their phone really rings
   (a phone that is off never says "ringing", so the song is not heard then), until they answer */
async function peerSong(c){
  if (c.songOn) return; c.songOn = true;
  const off = () => call !== c || c.state !== "calling" || !c.ringI;
  try {
    const { data: s } = await sb.rpc("caller_song", { p_user: c.peer });
    if (!s || !/^https:/.test(s.url) || off()) return;
    const a = playSongPart(s.url, +s.from, +s.len); c.songA = a;
    await a.play();
    if (off() || c.songA !== a){ a.pause(); return; }
    clearInterval(c.ringI); c.ringI = null;
  } catch (e) { /* no song: the normal tone goes on */ }
}
function stopRing(){
  if (!call) return;
  if (call.ringI){ clearInterval(call.ringI); call.ringI = null; }
  if (call.songA){ try { call.songA.pause(); } catch (e) {} call.songA = null; }
  if (call.natRing){ call.natRing = false; try { window.CircleNative.stopRingtone(); } catch (e) {} }
}
/* v75: volume key pressed while a call is ringing: silence the ring only (volume level stays as it is) */
function muteRingOnly(){
  if (!call || call.state !== "incoming" || call.ringMuted) return;
  call.ringMuted = true;
  try { const N = window.CircleNative; if (N && N.muteRingtone) N.muteRingtone(); else if (N && N.stopRingtone) N.stopRingtone(); } catch (e) {}
  if (call.ringI){ clearInterval(call.ringI); call.ringI = null; } /* in-app beep too */
  try { navigator.vibrate && navigator.vibrate(0); } catch (e) {}
}
document.addEventListener("keydown", e => {
  if (e.key === "AudioVolumeDown" || e.key === "AudioVolumeUp" || e.keyCode === 174 || e.keyCode === 175){
    if (call && call.state === "incoming"){ muteRingOnly(); try { e.preventDefault(); } catch (x) {} }
  }
}, true);
/* the native app can call this from its volume-key handler: window.circleMuteRing() */
window.circleMuteRing = muteRingOnly;
/* APK: MainActivity.onPictureInPictureModeChanged calls window.circlePip(true/false) */
window.circlePip = function(on){
  document.documentElement.classList.toggle("cl-pipmode", !!on);
  { const cu = document.getElementById("call-ui"); if (cu){ if (on) clResetSmall(cu); else setTimeout(() => clApplySmall(cu), 0); } }
  if (!on && call && callMini){ const ui = document.getElementById("call-ui"); if (ui) floatOn(ui); }
  if (!on && call && call.backOut){ call.backOut = false; setTimeout(() => { if (call && !call.ended) callExpand(); }, 150); }
};
let wl = null;
async function wakeOn(){ try { if (navigator.wakeLock) wl = await navigator.wakeLock.request("screen"); } catch (e) {} }
function wakeOff(){ try { wl && wl.release(); } catch (e) {} wl = null; }
document.addEventListener("visibilitychange", () => { if (!document.hidden && call && call.state !== "incoming") wakeOn(); });
/* v75: coming back to the app (for example after unlocking) while a call is "incoming": if the caller already hung up, close it now */
async function recheckIncoming(){
  const c = call;
  if (!c || c.state !== "incoming" || c.accepting) return;
  if (await callCancelled(c) && call === c && c.state === "incoming") endCall("remote", true);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) recheckIncoming(); });
window.addEventListener("focus", recheckIncoming);

/* start listening as soon as the user is logged in */
setInterval(() => { try { if (typeof me !== "undefined" && me && !callCh) callsInit(); } catch (e) {} }, 250);

/* ---------- call screen: auto-hide buttons, swap big/small video ---------- */
let clIdleT = null;
function clWake(){
  const ui = document.getElementById("call-ui"); if (!ui) return;
  ui.classList.remove("cl-idle");
  clearTimeout(clIdleT);
  if (call && call.state === "connected") clIdleT = setTimeout(() => { const u = document.getElementById("call-ui"); if (u) u.classList.add("cl-idle"); }, 4000);
}
document.addEventListener("pointerdown", e => { if (e.target.closest && e.target.closest("#call-ui")) clWake(); }, true);
setInterval(() => {
  const ui = document.getElementById("call-ui");
  if (ui && call && call.state === "connected" && !ui.dataset.armed){ ui.dataset.armed = "1"; clWake(); }
}, 1000);
document.addEventListener("click", e => {
  const ui = document.getElementById("call-ui");
  if (!ui || !call || call.kind !== "video" || call.state !== "connected") return;
  const small = ui.classList.contains("cl-swap") ? "#cl-rv" : "#cl-lv";
  if (e.target.closest && e.target.closest(small)) ui.classList.toggle("cl-swap");
});
/* v75: double tap on an empty part of the call screen switches the front / back camera.
   Buttons, the small video box and the top bar are ignored, so they never trigger it.
   v76: ignored while the call is shrunk into the floating window (callMini). */
let clLastTap = 0, clLastX = 0, clLastY = 0;
document.addEventListener("pointerup", e => {
  if (!call || call.kind !== "video" || call.state !== "connected" || callMini) return;
  const t = e.target;
  if (!t || !t.closest || !t.closest("#call-ui")) return;
  if (t.closest("button, .cl-btns, .cl-w, #cl-lv, #call-mini")) { clLastTap = 0; return; }
  const now = Date.now();
  if (now - clLastTap < 320 && Math.abs(e.clientX - clLastX) < 60 && Math.abs(e.clientY - clLastY) < 60){
    clLastTap = 0;
    flipCam();
  } else { clLastTap = now; clLastX = e.clientX; clLastY = e.clientY; }
}, true);

/* phones (Android Chrome) do not support screen capture, so hide that button there */
const CALL_IS_PHONE = /Android|iPhone|iPad/i.test(navigator.userAgent);
function msgFromCall(){
  const id = call && (call.peer || call.caller);
  endCall("decline");
  if (id) openChat(id);
}

/* ---------- back button during a call ----------
   v76: video call  -> WhatsApp style small floating window (drag it anywhere, tap it to go full screen)
        voice call  -> the top bar, as before */
let callMini = false, popIgnore = false, flPos = null, flT = null;
function flClamp(ui){
  if (!flPos) return;
  const w = ui.offsetWidth || 112, h = ui.offsetHeight || 160;
  flPos.l = Math.max(0, Math.min(innerWidth - w, flPos.l));
  flPos.t = Math.max(0, Math.min(innerHeight - h, flPos.t));
  ui.style.right = "auto"; ui.style.left = flPos.l + "px"; ui.style.top = flPos.t + "px";
}
window.addEventListener("resize", () => { const ui = document.getElementById("call-ui"); if (ui && ui.classList.contains("cl-fl")) flClamp(ui); });
/* tap on the floating window: show / hide the two buttons (end call, full screen) */
function flShowBtns(ui, on){
  clearTimeout(flT);
  ui.classList.toggle("cl-fshow", on);
  if (on) flT = setTimeout(() => ui.classList.remove("cl-fshow"), 4000);
}
function clFloatDrag(ui){
  if (ui._drag) return; ui._drag = 1;
  let sx = null, sy = 0, ox = 0, oy = 0, mv = false;
  ui.addEventListener("pointerdown", e => {
    if (!ui.classList.contains("cl-fl")) return;
    if (e.target.closest && e.target.closest(".cl-fbtns button")) return; /* buttons handle their own tap */
    const r = ui.getBoundingClientRect();
    sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top; mv = false;
    try { ui.setPointerCapture(e.pointerId); } catch (x) {}
  });
  ui.addEventListener("pointermove", e => {
    if (sx == null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!mv && Math.abs(dx) + Math.abs(dy) < 8) return;
    mv = true;
    flPos = { l: ox + dx, t: oy + dy };
    flClamp(ui);
    if (ui.classList.contains("cl-fshow")) flShowBtns(ui, true);
    try { e.preventDefault(); } catch (x) {}
  });
  ui.addEventListener("pointerup", () => {
    if (sx == null) return;
    sx = null;
    if (!mv && ui.classList.contains("cl-fl")) flShowBtns(ui, !ui.classList.contains("cl-fshow"));
  });
  ui.addEventListener("pointercancel", () => { sx = null; });
}
function floatOn(ui){
  if (typeof clResetSmall === "function") clResetSmall(ui);
  ui.classList.add("cl-fl");
  ui.classList.remove("cl-swap", "cl-idle", "cl-min");
  if (!ui.querySelector(".cl-fbtns")){
    const b = document.createElement("div");
    b.className = "cl-fbtns";
    b.innerHTML = `<button class="red" data-a="end" aria-label="End call">${CALL_IC.end}</button><button data-a="full" aria-label="Full screen">${CALL_IC.full}</button>`;
    b.addEventListener("click", e => {
      e.stopPropagation();
      const a = e.target.closest && e.target.closest("button"); if (!a) return;
      if (a.dataset.a === "full") callExpand();
      else if (call && call.state === "incoming") endCall("decline");
      else hangUp();
    });
    ui.appendChild(b);
  }
  clFloatDrag(ui);
  flClamp(ui);
}
function callMinimize(){
  const ui = document.getElementById("call-ui");
  if (!call || !ui) return;
  callMini = true;
  floatOn(ui);
  const old = document.getElementById("call-mini"); if (old) old.remove(); /* the old top bar is not used any more */
}
function callExpand(){
  const ui = document.getElementById("call-ui");
  if (ui){
    ui.classList.remove("cl-fl", "cl-fshow", "cl-min");
    ui.style.left = ui.style.top = ui.style.right = "";
    const b = ui.querySelector(".cl-fbtns"); if (b) b.remove();
  }
  clearTimeout(flT);
  if (ui) setTimeout(() => clApplySmall(ui), 0);
  callMini = false; backStage = 0;
  const m = document.getElementById("call-mini"); if (m) m.remove();
  clGuard(); /* v77: full screen again, so the next back must shrink it again */
}
/* v77: the extra history entry that catches the back button */
function clGuard(){
  if (!call || call.ended || (history.state && history.state.callguard)) return;
  history.pushState(Object.assign({}, history.state, { callguard: true }), "");
  call.guarded = true;
}
/* v77: Chrome skips history entries added without a tap, so add the guard on the first tap on the call screen too */
document.addEventListener("click", e => {
  if (!callMini && e.target.closest && e.target.closest("#call-ui")) clGuard();
});
/* v77: for the APK back button. Returns true when the call used this back press */
window.circleBack = function(){
  if (!call || call.ended || !document.getElementById("call-ui")) return false;
  if (!callMini){ backStage = 0; callMinimize(); return true; }
  /* already floating and we are on the home feed: back would close the app.
     Send the app to the background / PiP instead, so the call and the popup stay alive */
  if (cur && cur.t === "home"){
    call.backOut = true; /* when the user comes back (notification / popup tap) show the full call screen */
    try {
      const N = window.CircleNative;
      if (N && N.enterPip) N.enterPip();
      else if (N && N.toBackground) N.toBackground();
    } catch (e) {}
    return true;
  }
  return false; /* app.js goes inbox -> home as before */
};
/* coming back to the app after a back-out: open the full call screen */
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !call || call.ended || !call.backOut) return;
  if (document.documentElement.classList.contains("cl-pipmode")) return;
  call.backOut = false;
  setTimeout(() => { if (call && !call.ended) callExpand(); }, 150);
});
/* back order while a call is in the floating window / top bar: 1st back = floating window / top bar, 2nd back = Messages list, 3rd back = home feed */
let backStage = 0;
window.addEventListener("popstate", () => {
  if (popIgnore){ popIgnore = false; return; } /* v75: this is our own cleanup step after a call ended */
  if (!call) return;
  if (!callMini){ backStage = 0; callMinimize(); return; } /* first back: call becomes a floating window (video) or top bar (voice) */
  backStage++;
  if (backStage === 1){
    if (cur && cur.t !== "inbox") navTo({ t: "inbox" }, true); /* 2nd back: Messages list */
    return;
  }
  /* 3rd back: home feed. Stay on home while a call is running, so back never leaves the app (that would drop the call). */
  navTo({ t: "home" }, false);
});
setInterval(() => {
  document.documentElement.classList.toggle("in-call", !!call);
  if (!call){ if (document.getElementById("call-mini")) callExpand(); return; }
  if (!call.guarded){ call.guarded = true; clGuard(); } /* added once per call here; taps and callExpand re-add it */
  applyVq();
  const m = document.getElementById("call-mini");
  if (m){ const st = document.getElementById("cl-st"); m.querySelector(".cm-st").textContent = st ? st.textContent : ""; }
}, 1000);

/* v79: the floating window must survive moving around the app: if the page code ever removes it, put it back (stream re-attached in drawCall) */
setInterval(() => {
  if (!call || call.ended || !callMini) return;
  const ui = document.getElementById("call-ui");
  if (!ui) drawCall();
  else if (!ui.classList.contains("cl-fl")) floatOn(ui);
}, 400);

/* ---------- video call: floating picture-in-picture window over other apps ---------- */
function callPip(){
  const v = document.getElementById("cl-rv");
  if (!call || call.kind !== "video" || !v || !document.pictureInPictureEnabled) return soon("Floating window is not supported here");
  if (document.pictureInPictureElement) return document.exitPictureInPicture().catch(() => {});
  v.play().catch(() => {});
  v.requestPictureInPicture().catch(() => soon("Could not open the floating window"));
}
document.addEventListener("visibilitychange", () => {
  if (!window.CircleNative && document.hidden && call && call.kind === "video" && call.state === "connected" && !document.pictureInPictureElement) callPip();
});
/* let Chrome open the floating window on its own when the user leaves the app (no button) */
setInterval(() => {
  const v = document.getElementById("cl-rv");
  if (v && call && call.kind === "video" && "autoPictureInPicture" in v) v.autoPictureInPicture = true;
  /* v75: Chrome on Android opens the floating window by itself when the page registers this action while a video call is playing */
  try {
    if (call && call.kind === "video" && call.state === "connected" && navigator.mediaSession && !call.pipReg){
      call.pipReg = true;
      navigator.mediaSession.setActionHandler("enterpictureinpicture", () => { if (!document.pictureInPictureElement) callPip(); });
      try { navigator.mediaSession.setActionHandler("hangup", () => hangUp()); } catch (x) {} /* v79: end-call button inside the floating PiP window */
    }
  } catch (e) {}
}, 1000);

/* ---------- v73: keep the TURN credentials fresh in the background, so a call never has to wait for (or lose) the 1.5s race ---------- */
setInterval(() => { try { if (typeof me !== "undefined" && me) ensureIce(); } catch (e) {} }, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { try { if (typeof me !== "undefined" && me) ensureIce(); } catch (e) {} } });
/* v83: no pull-to-refresh at all while a call is running (full screen, floating window, anywhere).
   The app can switch refresh back on by itself, so while a call exists we switch it off again every 80ms. */
(function(){
  const off = () => { try { window.CircleNative && window.CircleNative.setTop && window.CircleNative.setTop(false); } catch (x) {} };
  const live = () => !!(call && !call.ended);
  setInterval(() => { if (live()) off(); }, 80);
  const hold = () => { if (live()) off(); };
  document.addEventListener("pointerdown", hold, { passive: true, capture: true });
  document.addEventListener("touchstart", hold, { passive: true, capture: true });
  document.addEventListener("touchmove", e => {
    if (!live()) return;
    off();
    if (e.target && e.target.closest && e.target.closest("#call-ui") && e.cancelable) e.preventDefault(); /* the call screen never scrolls or pulls */
  }, { passive: false, capture: true });
})();

/* v78: the APK asks window.__appBack() on every Back press. Handle the call here, without relying on browser history */
(function(){
  const appBack = window.__appBack;
  window.__appBack = function(){
    if (window.circleBack()) return true;
    return appBack ? appBack() : false;
  };
})();

/* v82: native "End call" button (notification bar / PiP popup) ends the call */
window.circleEndCall = function(){
  if (!call || call.ended) return;
  if (call.state === "incoming") endCall("decline"); else hangUp();
};

/* v82: the small video box on the call screen can be dragged anywhere.
   A drag never counts as a tap, so it does not swap the two videos by mistake. */
let clSmallPos = null, clDragMoved = 0, clDrag = null;
function clSmallEl(ui){ return ui.querySelector(ui.classList.contains("cl-swap") ? "#cl-rv" : "#cl-lv"); }
function clResetSmall(ui){
  ["#cl-rv", "#cl-lv"].forEach(q => { const v = ui.querySelector(q); if (v){ v.style.left = v.style.top = v.style.right = v.style.bottom = ""; v.style.touchAction = ""; } });
}
function clApplySmall(ui){
  if (!ui || ui.classList.contains("cl-fl") || document.documentElement.classList.contains("cl-pipmode")) return;
  const small = clSmallEl(ui);
  const rv = ui.querySelector("#cl-rv"), lv = ui.querySelector("#cl-lv");
  const other = small === rv ? lv : rv;
  if (other){ other.style.left = other.style.top = other.style.right = other.style.bottom = ""; other.style.touchAction = ""; }
  if (!small) return;
  small.style.touchAction = "none";
  if (!clSmallPos) return;
  const w = small.offsetWidth || 96, h = small.offsetHeight || 136;
  clSmallPos.l = Math.max(0, Math.min(innerWidth - w, clSmallPos.l));
  clSmallPos.t = Math.max(0, Math.min(innerHeight - h, clSmallPos.t));
  small.style.right = "auto"; small.style.bottom = "auto";
  small.style.left = clSmallPos.l + "px"; small.style.top = clSmallPos.t + "px";
}
document.addEventListener("pointerdown", e => {
  const ui = document.getElementById("call-ui");
  if (!ui || !call || call.kind !== "video" || ui.classList.contains("cl-fl")) return;
  if (document.documentElement.classList.contains("cl-pipmode")) return;
  const small = clSmallEl(ui);
  if (!small || e.target !== small) return;
  clApplySmall(ui);
  const r = small.getBoundingClientRect();
  clDrag = { el: small, id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, mv: false };
  try { small.setPointerCapture(e.pointerId); } catch (x) {}
});
document.addEventListener("pointermove", e => {
  if (!clDrag || e.pointerId !== clDrag.id) return;
  const dx = e.clientX - clDrag.sx, dy = e.clientY - clDrag.sy;
  if (!clDrag.mv && Math.abs(dx) + Math.abs(dy) < 8) return;
  clDrag.mv = true; clDragMoved = Date.now();
  clSmallPos = { l: clDrag.ox + dx, t: clDrag.oy + dy };
  clApplySmall(document.getElementById("call-ui"));
  try { e.preventDefault(); } catch (x) {}
}, { passive: false });
const clDragEnd = e => { if (clDrag && e.pointerId === clDrag.id){ if (clDrag.mv) clDragMoved = Date.now(); clDrag = null; } };
document.addEventListener("pointerup", clDragEnd);
document.addEventListener("pointercancel", clDragEnd);
/* swallow the click that follows a drag (it would swap the videos) */
document.addEventListener("click", e => {
  if (Date.now() - clDragMoved < 400){ e.stopPropagation(); e.preventDefault(); }
}, true);
/* after a tap-swap, put the position on whichever box is the small one now */
document.addEventListener("click", () => { const ui = document.getElementById("call-ui"); if (ui) clApplySmall(ui); });
window.addEventListener("resize", () => { const ui = document.getElementById("call-ui"); if (ui) clApplySmall(ui); });

/* a call came or went while the app was in the background: re-draw the list so that chat is at the top */
document.addEventListener("visibilitychange", () => { if (!document.hidden) { try { if (cur && cur.t === "inbox" && typeof renderInbox === "function") renderInbox(); } catch (e) {} } });

/* own internet lost during a call: say so, and end it after 10s (the other side would otherwise wait on a frozen screen) */
let clOffT = null;
window.addEventListener("offline", () => {
  if (!call || call.state !== "connected") return;
  setSt("No internet…"); clearTimeout(clOffT);
  clOffT = setTimeout(() => { if (call && !navigator.onLine){ call.failWhy = "own offline"; endCall("lost"); } }, 10000);
});
window.addEventListener("online", () => { clearTimeout(clOffT); if (call && call.state === "connected") setSt(""); });
