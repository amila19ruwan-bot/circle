/* Group calls (up to 8 people) through the Cloudflare Realtime SFU.
   Every phone sends its own camera + microphone once to the SFU and pulls everybody else's.
   The server function "group-call" does the bookkeeping (who is in the call, SFU sessions). */
(function(){
  const GC_URL = SUPABASE_URL + "/functions/v1/group-call";
  const ICE = [{ urls: "stun:stun.cloudflare.com:3478" }];
  let gc = null, gcInv = null, gcInvCh = null, gcPoll = null, gcRingT = null;

  async function api(body){
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error("not signed in");
    const r = await fetch(GC_URL, { method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: "Bearer " + SUPABASE_KEY, "x-user-token": session.access_token },
      body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error) throw new Error(d.error || ("error " + r.status));
    return d;
  }
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- listen for invites while the app is open ---------- */
  function gcInit(){
    if (gcInvCh || !me) return;
    try {
      gcInvCh = sb.channel("gc-u-" + me.id).on("broadcast", { event: "gc" }, m => { try { gcInvite(m.payload); } catch (e) {} }).subscribe();
    } catch (e) {}
    gcCheckPending();
  }
  setInterval(() => { try { if (me && !gcInvCh) gcInit(); } catch (e) {} }, 500);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) gcCheckPending(); });
  /* an invite that came while the app was closed (push): ask the server for open invites */
  async function gcCheckPending(){
    if (!me || gc || gcInv) return;
    if (inCircleApp()) return;
    try { const d = await api({ action: "pending" }); if (d.invite) gcInvite(d.invite); } catch (e) {}
  }
  window.gcCheckPending = gcCheckPending;
  window.gcBusy = () => !!(gc || gcInv); /* a group call is ringing or going on in this page */
  /* accepted on the phone's own ring screen (app was closed / in the background) */
  setInterval(() => {
    try {
      if (!me || gc || !window.CircleNative || !CircleNative.takePendingGroup) return;
      const v = CircleNative.takePendingGroup();
      if (v){ const [id, kind] = v.split("|"); gcJoin(id, kind === "audio" ? "audio" : "video"); }
    } catch (e) {}
  }, 700);

  function gcInvite(p){
    if (inCircleApp()) return; /* inside the app only the phone's own ring screen is used */
    if (!p || !p.callId || gc || gcInv || (typeof call !== "undefined" && call)) return;
    gcInv = p;
    const ui = document.createElement("div"); ui.id = "gc-inv";
    ui.innerHTML = `<div class="gci"><div class="gci-av">${E((p.name || "?").slice(0, 1).toUpperCase())}</div><b>${E(p.name || "A friend")}</b><span>Group ${p.kind === "audio" ? "voice" : "video"} call…</span>
      <div class="gci-b"><button class="red" onclick="gcDecline()" aria-label="Decline">✕</button><button class="grn" onclick="gcAccept()" aria-label="Join">✓</button></div></div>`;
    document.body.appendChild(ui);
    const ring = () => { try { tone("in"); } catch (e) {} };
    ring(); gcRingT = setInterval(ring, 2200);
    setTimeout(() => { if (gcInv === p) gcInvClose(); }, 45000);
  }
  function gcInvClose(){ clearInterval(gcRingT); const u = document.getElementById("gc-inv"); if (u) u.remove(); gcInv = null; }
  window.gcDecline = function(){ const p = gcInv; gcInvClose(); if (p) api({ action: "decline", callId: p.callId }).catch(() => {}); };
  window.gcAccept = function(){ const p = gcInv; gcInvClose(); if (p) gcJoin(p.callId, p.kind); };

  /* ---------- group calls in the chat list: tap a row to open that group, or call it again ---------- */
  let gcGroups = [];
  window.gcHistory = async function(){
    const box = document.getElementById("gc-hist"); if (!box || !me) return;
    try {
      const d = await api({ action: "history" });
      gcGroups = d.groups || [];
      const b2 = document.getElementById("gc-hist"); if (!b2) return;
      b2.innerHTML = gcGroups.map((g, i) => {
        const names = g.people.map(p => (p.name || "Friend").split(" ")[0]).join(", ");
        const how = g.missed ? "↙ Missed" : g.outgoing ? "↗ Outgoing" : "↙ Incoming";
        const ic = g.kind === "audio" ? "📞" : "📹";
        if (g.live) return `<div class="card crow" onclick="gcJoinLive(${i})"><span class="av gcav" aria-hidden="true">👥</span><div class="mid"><div class="top"><span class="name">${E(names)}<span class="gclive">LIVE</span></span></div><div class="last">${ic} Group call going on now</div></div><div class="qcalls"><button class="gcjoin" onclick="event.stopPropagation();gcJoinLive(${i})">Join</button></div></div>`;
        return `<div class="card crow" onclick="gcOpenGroup(${i})"><span class="av gcav" aria-hidden="true">👥</span><div class="mid"><div class="top"><span class="name">${E(names)}</span><span class="meta">${typeof ago === "function" ? ago(g.at) : ""}</span></div><div class="last"${g.missed ? ' style="color:#e5334b"' : ' style="color:#16a34a"'}>${ic} Group call · ${how}</div></div><div class="qcalls"><button class="qb grn" onclick="event.stopPropagation();gcCallGroup(${i},'audio')" aria-label="Group voice call">${typeof ICON_PHONE !== "undefined" ? ICON_PHONE : "📞"}</button><button class="qb blu" onclick="event.stopPropagation();gcCallGroup(${i},'video')" aria-label="Group video call">${typeof ICON_VIDEO !== "undefined" ? ICON_VIDEO : "📹"}</button></div></div>`;
      }).join("") || `<div class="meta" style="padding:18px 22px">No group calls yet</div>`;
      /* keep the LIVE labels fresh while this page is open */
      clearTimeout(window.gcHistT); window.gcHistT = setTimeout(() => { if (document.getElementById("gc-hist")) gcHistory(); }, 8000);
    } catch (e) {}
  };
  /* a group call is still going on: join that same call (no new call, nobody is rung again) */
  window.gcJoinLive = async function(i){
    const g = gcGroups[i]; if (!g) return;
    try { if (window.CircleNative && CircleNative.groupActive && CircleNative.groupActive()){ if (CircleNative.showGroup) CircleNative.showGroup(); return; } } catch (e) {}
    if (gc) return soon("You are already in a group call");
    if (typeof call !== "undefined" && call) return soon("Finish the current call first");
    if (window.CircleNative && CircleNative.startGroup){ if (!CircleNative.startGroup(g.callId, g.kind)) alert("Finish the current call first"); return; }
    await gcJoin(g.callId, g.kind, false);
  };
  /* call the same people again */
  window.gcCallGroup = function(i, kind){
    const g = gcGroups[i]; if (!g) return;
    gcStart(g.people.map(p => p.id), kind);
  };
  /* tap a group row: the people picker opens with that group already ticked */
  window.gcOpenGroup = async function(i){
    const g = gcGroups[i]; if (!g) return;
    await openGroupPicker(g.people.map(p => p.id), true);
  };
  let gcStarting = false;
  async function gcStart(invite, kind){
    if (gc) return soon("You are already in a group call");
    /* the app already has a group call running: show it instead of starting (and ringing) a new one */
    try { if (window.CircleNative && CircleNative.groupActive && CircleNative.groupActive()){ if (CircleNative.showGroup) CircleNative.showGroup(); return; } } catch (e) {}
    try { if (window.CircleNative && CircleNative.callBusy && CircleNative.callBusy()) return soon("Finish the current call first"); } catch (e) {}
    if (gcStarting) return;
    gcStarting = true; setTimeout(() => { gcStarting = false; }, 4000);
    /* a dark "starting" screen at once, so the chat list does not sit there while the call is set up */
    const wait = document.createElement("div"); wait.id = "gc-wait";
    wait.style.cssText = "position:fixed;inset:0;z-index:99999;background:#0d0d12;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font-size:17px";
    wait.innerHTML = `<div style="font-size:44px">👥</div><div>Starting group ${kind === "audio" ? "voice" : "video"} call…</div>`;
    document.body.appendChild(wait);
    setTimeout(() => { try { wait.remove(); } catch (e) {} }, 6000);
    const gone = () => { if (document.hidden){ try { wait.remove(); } catch (e) {} document.removeEventListener("visibilitychange", gone); } };
    document.addEventListener("visibilitychange", gone);
    if (typeof call !== "undefined" && call) return soon("Finish the current call first");
    if (!invite.length) return soon("Pick at least one friend");
    try {
      const d = await api({ action: "create", kind, invite });
      /* inside the Android app the call runs in the native call screen, never in the web page */
      if (window.CircleNative && CircleNative.startGroup){ if (!CircleNative.startGroup(d.callId, kind)){ wait.remove(); alert("Finish the current call first"); } return; }
      wait.remove();
      await gcJoin(d.callId, kind, true);
    }
    catch (e) { wait.remove(); alert("Could not start the call: " + e.message); }
  }

  /* ---------- start: pick friends ---------- */
  window.openGroupPicker = async function(pre, only){
    const preSet = new Set(Array.isArray(pre) ? pre : []);
    if (gc) return soon("You are already in a group call");
    if (typeof call !== "undefined" && call) return soon("Finish the current call first");
    const { data: fr } = await sb.from("friendships").select("requester,addressee").eq("status", "accepted").or(`requester.eq.${me.id},addressee.eq.${me.id}`);
    const ids = (fr || []).map(f => f.requester === me.id ? f.addressee : f.requester).filter(i => !(typeof blockSet !== "undefined" && blockSet.has(i)));
    if (!ids.length) return soon("Add some friends first");
    /* a group from Recents: only the people of that group, not the whole friends list */
    const { data: ps } = await sb.from("profiles").select("id,name,avatar_url").in("id", only ? ids.filter(i => preSet.has(i)) : ids).order("name");
    const d = document.createElement("div"); d.id = "gc-pick";
    d.innerHTML = `<div class="gcp"><div class="gcp-h"><button onclick="gcPickClose()" aria-label="Close">✕</button><b>${only ? "Group call" : "New group call"}</b><span id="gcp-n">0/7</span></div>
      <div class="gcp-l">${(ps || []).map(p => `<label class="gcp-r"><input type="checkbox" value="${E(p.id)}"${preSet.has(p.id) ? " checked" : ""} onchange="gcPickCount()">${avatar(p.name, false, p.avatar_url, p.id)}<span>${E(p.name)}</span></label>`).join("")}</div>
      <div class="gcp-f"><button class="btn alt" onclick="gcPickGo('audio')">📞 Voice</button><button class="btn" onclick="gcPickGo('video')">📹 Video</button></div></div>`;
    document.body.appendChild(d);
    if (preSet.size) gcPickCount();
    /* phone Back closes this sheet first */
    if (typeof ovOpen === "function") ovOpen("gcpick", () => { const x = document.getElementById("gc-pick"); if (x) x.remove(); });
  };
  window.gcPickClose = function(){
    if (typeof ovClose === "function" && ovClose("gcpick")) return;
    const d = document.getElementById("gc-pick"); if (d) d.remove();
  };
  window.gcPickCount = function(){
    const boxes = [...document.querySelectorAll("#gc-pick input:checked")];
    if (boxes.length > 7){ boxes[boxes.length - 1].checked = false; soon("Up to 8 people with you"); }
    const n = document.querySelectorAll("#gc-pick input:checked").length; const t = document.getElementById("gcp-n"); if (t) t.textContent = n + "/7";
  };
  window.gcPickGo = async function(kind){
    const invite = [...document.querySelectorAll("#gc-pick input:checked")].map(i => i.value);
    if (!invite.length) return soon("Pick at least one friend");
    gcPickClose();
    await gcStart(invite, kind);
  };

  /* ---------- in the call ---------- */
  async function gcJoin(callId, kind, host){
    if (gc) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return alert("Calls are not supported here");
    const G = gc = { callId, kind, host: !!host, pc: null, pull: null, local: null, camTrack: null, mics: null, front: true, camOff: false, muted: false,
      mids: {}, pulled: new Set(), users: {}, streams: {}, busy: false, over: false, t0: Date.now() };
    gcDraw();
    try {
      try { G.local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: kind === "video" ? { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } } : false }); }
      catch (e) { throw new Error(kind === "video" ? "Allow camera and microphone" : "Allow the microphone"); }
      G.camTrack = G.local.getVideoTracks()[0] || null;
      await api({ action: "join", callId });
      /* publish my tracks */
      const pc = G.pc = new RTCPeerConnection({ iceServers: ICE, bundlePolicy: "max-bundle" });
      const sent = [];
      G.local.getTracks().forEach(t => { const tr = pc.addTransceiver(t, { direction: "sendonly", streams: [G.local] }); sent.push({ tr, kind: t.kind === "audio" ? "audio" : "video" }); });
      await pc.setLocalDescription(await pc.createOffer());
      const pub = await api({ action: "publish", callId, sdp: pc.localDescription.sdp, tracks: sent.map(s => ({ mid: s.tr.mid, kind: s.kind })) });
      await pc.setRemoteDescription(pub.sessionDescription);
      G.sender = sent.find(s => s.kind === "video") ? sent.find(s => s.kind === "video").tr.sender : null;
      G.pull = pc; /* Cloudflare: one connection per session sends and receives */
      pc.ontrack = e => gcOnTrack(e);
      pc.onconnectionstatechange = () => { if (gc === G && pc.connectionState === "failed") gcLeave("Connection lost"); };
      G.poll = setInterval(gcTick, 2500); gcTick();
      G.tick = setInterval(gcClock, 1000);
      try { window.CircleNative && CircleNative.callStart && CircleNative.callStart("Group call", kind === "video"); } catch (e) {}
      try { if (typeof wakeOn === "function") wakeOn(); } catch (e) {}
    } catch (e) { const m = e.message; await gcLeave(); alert("Group call: " + m); }
  }
  function gcOnTrack(e){
    const G = gc; if (!G) return;
    const info = G.mids[e.transceiver.mid]; if (!info) { (G.orphans = G.orphans || []).push(e); return; }
    let ms = G.streams[info.user]; if (!ms) ms = G.streams[info.user] = new MediaStream();
    ms.addTrack(e.track);
    if (e.track.kind === "video"){ e.track.onmute = () => gcPaint(); e.track.onunmute = () => gcPaint(); }
    gcPaint();
  }
  async function gcTick(){
    const G = gc; if (!G || G.busy || G.over) return;
    G.busy = true;
    try {
      const st = await api({ action: "state", callId: G.callId });
      if (gc !== G) return;
      if (st.ended) return gcLeave("Call ended");
      G.members = st.members; G.users = {}; st.members.forEach(m => G.users[m.id] = m);
      /* pull every track of the others that I do not have yet */
      const want = [];
      st.members.forEach(m => { if (m.id !== me.id && m.state === "joined" && m.sessionId) (m.tracks || []).forEach(t => { const k = m.sessionId + "/" + t.trackName; if (!G.pulled.has(k)) want.push({ k, sessionId: m.sessionId, trackName: t.trackName, user: m.id }); }); });
      /* forget people who left, so a rejoin is pulled again */
      const live = new Set(st.members.filter(m => m.state === "joined").map(m => m.sessionId));
      [...G.pulled].forEach(k => { if (!live.has(k.split("/")[0])) G.pulled.delete(k); });
      Object.keys(G.streams).forEach(u => { const m = G.users[u]; if (!m || m.state !== "joined"){ delete G.streams[u]; } });
      if (want.length){
        const r = await api({ action: "pull", callId: G.callId, tracks: want.map(w => ({ sessionId: w.sessionId, trackName: w.trackName })) });
        (r.tracks || []).forEach(t => { const w = want.find(x => x.trackName === t.trackName && x.sessionId === (t.sessionId || x.sessionId)) || want.find(x => x.trackName === t.trackName); if (w && t.mid != null){ G.mids[t.mid] = { user: w.user, kind: w.trackName.split("-").pop() }; G.pulled.add(w.k); } });
        if (r.sessionDescription && r.requiresImmediateRenegotiation !== false){
          await G.pull.setRemoteDescription(r.sessionDescription);
          const ans = await G.pull.createAnswer(); await G.pull.setLocalDescription(ans);
          await api({ action: "renegotiate", callId: G.callId, sdp: ans.sdp });
        }
        (G.orphans || []).splice(0).forEach(gcOnTrack);
      }
      gcPaint();
    } catch (e) { console.warn("gc tick", e); }
    if (gc === G) G.busy = false;
  }

  /* ---------- screen ---------- */
  function gcDraw(){
    const G = gc; if (!G) return;
    let ui = document.getElementById("gc-ui");
    if (!ui){ ui = document.createElement("div"); ui.id = "gc-ui"; document.body.appendChild(ui); }
    ui.innerHTML = `<div class="gc-top"><span id="gc-t">Group call</span></div><div class="gc-grid" id="gc-grid"></div>
      <div class="gc-btns"><button id="gc-mic" onclick="gcMute()" aria-label="Mute">🎤</button>${G.kind === "video" ? `<button id="gc-cam" onclick="gcCam()" aria-label="Camera">📹</button><button onclick="gcFlip()" aria-label="Flip camera">🔄</button>` : ""}<button onclick="gcAdd()" aria-label="Add people">➕</button><button class="red" onclick="gcLeave()" aria-label="Leave">✕</button></div>`;
    gcPaint();
  }
  function gcPaint(){
    const G = gc, grid = document.getElementById("gc-grid"); if (!G || !grid) return;
    const people = (G.members || [{ id: me.id, name: me.name, avatar: me.avatar_url, state: "joined" }]).filter(m => m.state === "joined" || m.state === "invited");
    const n = Math.max(1, people.length);
    grid.className = "gc-grid n" + Math.min(n, 8);
    /* keep existing <video> elements (no flicker): update by id */
    const keep = new Set();
    people.forEach(m => {
      const id = "gct-" + m.id; keep.add(id);
      let t = document.getElementById(id);
      if (!t){ t = document.createElement("div"); t.id = id; t.className = "gc-tile"; t.innerHTML = `<video autoplay playsinline ${m.id === me.id ? "muted" : ""}></video><div class="gc-av"></div><i class="gc-nm"></i>`; grid.appendChild(t); }
      const v = t.querySelector("video"), mine = m.id === me.id;
      const stream = mine ? G.local : G.streams[m.id];
      if (stream && v.srcObject !== stream){ v.srcObject = stream; v.play().catch(() => {}); }
      if (mine) v.style.transform = G.front ? "scaleX(-1)" : "none";
      const vt = stream && stream.getVideoTracks()[0];
      const showVideo = G.kind === "video" && vt && (mine ? !G.camOff : !vt.muted && vt.readyState === "live");
      t.classList.toggle("novid", !showVideo);
      t.querySelector(".gc-av").innerHTML = m.avatar ? `<img src="${E(m.avatar)}" alt="">` : `<b>${E((m.name || "?").slice(0, 1).toUpperCase())}</b>`;
      t.querySelector(".gc-nm").textContent = (mine ? "You" : m.name || "Friend") + (m.state === "invited" ? " · ringing…" : "");
      t.classList.toggle("ring", m.state === "invited");
    });
    [...grid.children].forEach(c => { if (!keep.has(c.id)) c.remove(); });
  }
  function gcClock(){
    const G = gc, t = document.getElementById("gc-t"); if (!G || !t) return;
    const s = Math.floor((Date.now() - G.t0) / 1000), on = (G.members || []).filter(m => m.state === "joined").length;
    t.textContent = "Group call · " + on + " in call · " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  window.gcMute = function(){
    const G = gc; if (!G) return; G.muted = !G.muted;
    G.local.getAudioTracks().forEach(t => t.enabled = !G.muted);
    const b = document.getElementById("gc-mic"); if (b){ b.classList.toggle("off", G.muted); b.textContent = G.muted ? "🔇" : "🎤"; }
  };
  window.gcCam = async function(){
    const G = gc; if (!G || !G.sender) return; G.camOff = !G.camOff;
    try { await G.sender.replaceTrack(G.camOff ? null : G.camTrack); } catch (e) {}
    if (G.camTrack) G.camTrack.enabled = !G.camOff;
    const b = document.getElementById("gc-cam"); if (b){ b.classList.toggle("off", G.camOff); b.textContent = G.camOff ? "🚫" : "📹"; }
    gcPaint();
  };
  window.gcFlip = async function(){
    const G = gc; if (!G || !G.camTrack || G.flipping) return; G.flipping = true;
    try {
      const next = G.front ? "environment" : "user";
      G.camTrack.stop();
      const ns = await navigator.mediaDevices.getUserMedia({ video: { facingMode: next, width: { ideal: 640 }, height: { ideal: 480 } } });
      const nt = ns.getVideoTracks()[0];
      G.local.removeTrack(G.camTrack); G.local.addTrack(nt); G.camTrack = nt; G.front = !G.front;
      nt.enabled = !G.camOff;
      if (G.sender && !G.camOff) await G.sender.replaceTrack(nt);
      const v = document.querySelector("#gct-" + me.id + " video"); if (v){ v.srcObject = null; v.srcObject = G.local; v.style.transform = G.front ? "scaleX(-1)" : "none"; }
    } catch (e) { soon("Could not switch camera"); }
    G.flipping = false; gcPaint();
  };
  window.gcAdd = async function(){
    const G = gc; if (!G) return;
    const { data: fr } = await sb.from("friendships").select("requester,addressee").eq("status", "accepted").or(`requester.eq.${me.id},addressee.eq.${me.id}`);
    const inCall = new Set((G.members || []).filter(m => m.state === "joined" || m.state === "invited").map(m => m.id));
    const ids = (fr || []).map(f => f.requester === me.id ? f.addressee : f.requester).filter(i => !inCall.has(i) && !(typeof blockSet !== "undefined" && blockSet.has(i)));
    if (!ids.length) return soon("Everyone is already in the call");
    if (inCall.size >= 8) return soon("The call is full (8)");
    const { data: ps } = await sb.from("profiles").select("id,name").in("id", ids).order("name");
    sheet((ps || []).map(p => ({ label: "👤 " + esc(p.name), fn: () => api({ action: "invite", callId: G.callId, invite: [p.id] }).then(() => soon("Calling " + p.name), e => alert(e.message)) })));
  };
  window.gcLeave = async function(msg){
    const G = gc; if (!G) return; gc = null; G.over = true;
    clearInterval(G.poll); clearInterval(G.tick);
    try { G.local && G.local.getTracks().forEach(t => t.stop()); } catch (e) {}
    try { G.pc && G.pc.close(); } catch (e) {}
    const ui = document.getElementById("gc-ui"); if (ui) ui.remove();
    try { window.CircleNative && CircleNative.callEnd && CircleNative.callEnd(); } catch (e) {}
    try { if (typeof wakeOff === "function") wakeOff(); } catch (e) {}
    if (typeof msg === "string") soon(msg);
    try { await api({ action: "leave", callId: G.callId }); } catch (e) {}
  };
  window.addEventListener("pagehide", () => { if (gc) { try { navigator.sendBeacon && 0; } catch (e) {} gcLeave(); } });
})();
