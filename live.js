/* Circle Live (like imo Live): one person shows their camera, friends watch, comment and send hearts.
   Inside the Android app the native live screen is used (CircleNative.startLive / watchLive).
   In the browser (PWA) this file runs the live itself through the Cloudflare Realtime SFU.
   The server function "live" keeps the list, viewers and comments. */
(function(){
  const LV_URL = SUPABASE_URL + "/functions/v1/live";
  const ICE = [{ urls: "stun:stun.cloudflare.com:3478" }];
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const native = () => window.CircleNative && CircleNative.startLive;
  let lives = [], listT = null, lv = null;

  async function api(body){
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error("not signed in");
    const r = await fetch(LV_URL, { method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: "Bearer " + SUPABASE_KEY, "x-user-token": session.access_token },
      body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error){ const e = new Error(d.error || ("error " + r.status)); e.retry = !!d.retry; throw e; }
    return d;
  }

  /* ---------- styles ---------- */
  function css(){
    if (document.getElementById("lv-style")) return;
    const s = document.createElement("style"); s.id = "lv-style";
    s.textContent = `
#lv-strip{display:flex;gap:12px;align-items:flex-start;overflow-x:auto;padding:12px 14px;scrollbar-width:none}
#lv-strip::-webkit-scrollbar{display:none}
#lv-strip .lv-it{flex:0 0 auto;width:66px;display:flex;flex-direction:column;align-items:center;gap:5px;background:none;border:0;padding:0;color:inherit;font:inherit;cursor:pointer}
#lv-strip .lv-ring{position:relative;width:62px;height:62px;border-radius:50%;padding:3px;background:linear-gradient(135deg,#FF3B5C,#FF8A00)}
#lv-strip .lv-ring.go{background:linear-gradient(135deg,#2468FF,#7A5CFF)}
#lv-strip .lv-ring>.av,#lv-strip .lv-ring>span.in{width:100%!important;height:100%!important;border-radius:50%;border:2px solid #fff;box-sizing:border-box;display:flex;align-items:center;justify-content:center;overflow:hidden;font-size:22px;color:#fff;font-weight:700}
#lv-strip .lv-ring>span.in{background:#fff;color:#2468FF;font-size:26px}
#lv-strip .lv-tag{position:absolute;left:50%;bottom:-6px;transform:translateX(-50%);background:#E11D48;color:#fff;font-size:10px;font-weight:800;letter-spacing:.5px;padding:1px 6px;border-radius:5px;border:2px solid #fff}
#lv-strip .lv-nm{font-size:12px;max-width:66px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:4px}
#lv-ui{position:fixed;inset:0;z-index:2147482000;background:#000;color:#fff;display:flex;flex-direction:column;font-family:inherit}
#lv-ui video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}
#lv-ui video.mir{transform:scaleX(-1)}
#lv-ui .lv-top{position:relative;z-index:2;display:flex;align-items:center;gap:6px;padding:calc(env(safe-area-inset-top,0px) + 10px) 12px 30px;background:linear-gradient(#0009,#0000)}
#lv-ui .lv-who{display:flex;align-items:center;gap:8px;background:#0006;border-radius:22px;padding:4px 12px 4px 4px;min-width:0}
#lv-ui .lv-who .av{width:36px!important;height:36px!important;font-size:15px!important;flex:0 0 auto}
#lv-ui .lv-who b{display:block;font-size:14px;max-width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#lv-ui .lv-who small{font-size:11px;opacity:.8}
#lv-ui .lv-pill{font-size:12px;font-weight:800;padding:4px 10px;border-radius:6px;background:#0006;border:0;color:#fff}
#lv-ui .lv-pill.red{background:#E11D48}
#lv-ui .lv-x{margin-left:6px;width:36px;height:36px;border-radius:50%;border:0;background:#0006;color:#fff;font-size:16px}
#lv-ui .lv-title{position:relative;z-index:2;align-self:flex-start;margin:0 12px;background:#0005;border-radius:10px;padding:4px 10px;font-weight:700;font-size:14px}
#lv-ui .lv-wait{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:1;font-weight:700;font-size:16px;text-shadow:0 1px 3px #000}
#lv-ui .lv-bot{position:absolute;left:0;right:0;bottom:0;z-index:2;padding:40px 12px calc(env(safe-area-inset-bottom,0px) + 12px);background:linear-gradient(#0000,#000b)}
#lv-ui .lv-cms{display:flex;flex-direction:column;gap:4px;max-width:290px;margin-bottom:10px}
#lv-ui .lv-cms div{align-self:flex-start;background:#0004;border-radius:12px;padding:5px 10px;font-size:14px;text-shadow:0 1px 2px #0009;word-break:break-word}
#lv-ui .lv-cms b{color:#FDE68A}#lv-ui .lv-cms .j b{color:#93C5FD}
#lv-ui .lv-bar{display:flex;gap:8px;align-items:center}
#lv-ui .lv-bar input{flex:1;min-width:0;height:44px;border-radius:22px;border:0;background:#0006;color:#fff;padding:0 16px;font-size:14px;outline:none}
#lv-ui .lv-bar input::placeholder{color:#fffb}
#lv-ui .lv-bar button{flex:0 0 44px;height:44px;border-radius:50%;border:0;background:#0006;color:#fff;font-size:18px}
#lv-ui .lv-bar button.send{background:#2468FF}#lv-ui .lv-bar button.hrt{background:#E11D48}#lv-ui .lv-bar button.on{background:#E11D48}
#lv-ui .lv-h{position:absolute;right:26px;bottom:90px;z-index:3;font-size:28px;pointer-events:none;animation:lvUp 2s ease-out forwards}
@keyframes lvUp{0%{transform:translate(0,0) scale(.6);opacity:1}100%{transform:translate(var(--dx),-340px) scale(1.2);opacity:0}}
#lv-ui .lv-tabs{position:relative;z-index:2;display:flex;justify-content:center;gap:4px;padding-top:calc(env(safe-area-inset-top,0px) + 8px);margin-bottom:-6px}
#lv-ui .lv-tabs button{background:none;border:0;color:#fff;font-size:17px;font-weight:800;padding:6px 14px;opacity:.6;text-shadow:0 1px 3px #0009}
#lv-ui .lv-tabs button.on{opacity:1;text-decoration:underline;text-underline-offset:6px;text-decoration-thickness:2px}
#lv-ui.feed .lv-top{padding-top:10px}
#lv-ui .lv-go{position:absolute;z-index:2;right:12px;top:calc(env(safe-area-inset-top,0px) + 108px);border:0;border-radius:18px;background:#E11D48;color:#fff;font-weight:800;font-size:13px;padding:8px 14px}
#lv-ui .lv-empty{position:absolute;inset:0;z-index:2;display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 30px;gap:6px}
#lv-ui .lv-empty b{font-size:17px}#lv-ui .lv-empty span{opacity:.7;font-size:14px}
#lv-ui .lv-empty button{margin-top:16px;border:0;border-radius:24px;background:#E11D48;color:#fff;font-weight:800;font-size:16px;padding:12px 26px}
#lv-ui.empty .lv-bar,#lv-ui.empty .lv-who,#lv-ui.empty .lv-cnt,#lv-ui.empty .lv-on{visibility:hidden}
#lv-ui.empty .lv-empty{display:flex}
#lv-ui .lv-hint{position:absolute;z-index:3;left:50%;top:55%;transform:translateX(-50%);background:#0006;border-radius:14px;padding:6px 12px;font-weight:700;font-size:13px;transition:opacity .6s}
#lv-start{position:fixed;inset:0;z-index:2147482100;background:#000a;display:flex;align-items:flex-end;justify-content:center}
#lv-start .card{width:100%;max-width:480px;margin:0;border-radius:20px 20px 0 0;padding:20px 18px calc(env(safe-area-inset-bottom,0px) + 18px)}
#lv-start h3{margin:0 0 6px}#lv-start p{margin:0 0 12px;opacity:.75;font-size:14px}
#lv-start input{width:100%;box-sizing:border-box;margin-bottom:12px}
#lv-start .row2{display:flex;gap:10px}#lv-start .row2 button{flex:1}
`;
    document.head.appendChild(s);
  }

  /* ---------- the "Live" row on Home ---------- */
  function avHtml(p){ try { return avatar(p.name || "?", false, p.avatar || p.avatar_url || "", p.id); } catch (e) { return `<span class="av">${E((p.name || "?").slice(0, 1))}</span>`; } }
  function drawStrip(){
    const feedEl = document.getElementById("feed");
    if (!feedEl || !me) return;
    css();
    let el = document.getElementById("lv-strip");
    if (!el){ el = document.createElement("div"); el.id = "lv-strip"; el.className = "card"; feedEl.parentNode.insertBefore(el, feedEl); }
    el.innerHTML = `<button class="lv-it" onclick="lvFeed()" aria-label="Live"><span class="lv-ring"><span class="in" style="color:#E11D48">📺</span><span class="lv-tag">LIVE</span></span><span class="lv-nm">Live</span></button>` +
      `<button class="lv-it" onclick="lvGoLive()" aria-label="Go live"><span class="lv-ring go"><span class="in">●</span></span><span class="lv-nm">Go Live</span></button>` +
      lives.filter(l => l.friend).map(l => `<button class="lv-it" onclick="lvWatch('${E(l.liveId)}')" aria-label="Watch ${E(l.host.name)} live"><span class="lv-ring">${avHtml(l.host)}<span class="lv-tag">LIVE</span></span><span class="lv-nm">${E((l.host.name || "Friend").split(" ")[0])}</span></button>`).join("");
  }
  async function loadLives(){
    if (!me || !document.getElementById("feed")) return;
    try { const d = await api({ action: "list" }); lives = d.lives || []; } catch (e) { /* server not ready yet: just the Go Live button */ }
    drawStrip();
  }
  /* Home is redrawn by app.js: add the strip whenever the feed box appears */
  let lastFeed = null;
  setInterval(() => {
    try {
      const f = document.getElementById("feed");
      if (f && f !== lastFeed){ lastFeed = f; drawStrip(); loadLives(); }
      if (!f) lastFeed = null;
    } catch (e) {}
  }, 400);
  setInterval(() => { if (!document.hidden && document.getElementById("feed")) loadLives(); }, 20000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadLives(); });

  /* ---------- go live ---------- */
  window.lvGoLive = function(){
    css();
    if (document.getElementById("lv-start")) return;
    const w = document.createElement("div"); w.id = "lv-start";
    w.innerHTML = `<div class="card"><h3>Go Live</h3><p>Your friends will get a message and can watch, comment and send hearts.</p>
      <input id="lv-tt" maxlength="80" placeholder="What is your live about? (optional)">
      <div class="row2"><button class="btn" style="background:#888" onclick="document.getElementById('lv-start').remove()">Cancel</button><button class="btn" style="background:#E11D48" onclick="lvStartNow()">● Start live</button></div></div>`;
    w.addEventListener("click", e => { if (e.target === w) w.remove(); });
    document.body.appendChild(w);
  };
  window.lvStartNow = function(){
    const t = (document.getElementById("lv-tt") || {}).value || "";
    const w = document.getElementById("lv-start"); if (w) w.remove();
    if (native()){ if (!CircleNative.startLive(t)) alert("Finish the current call first"); return; }
    if (typeof call !== "undefined" && call) return alert("Finish the current call first");
    webHost(t.trim());
  };
  window.lvWatch = function(id){
    if (native() && CircleNative.watchLive){ if (!CircleNative.watchLive(id)) alert("Finish the current call first"); return; }
    if (typeof call !== "undefined" && call) return alert("Finish the current call first");
    webFeed(id);
  };
  window.lvFeed = function(){
    if (native() && CircleNative.liveFeed){ if (!CircleNative.liveFeed()) alert("Finish the current call first"); return; }
    if (typeof call !== "undefined" && call) return alert("Finish the current call first");
    webFeed(null);
  };

  /* ---------- browser live screen ---------- */
  function screen(isHost, feed){
    css();
    const u = document.createElement("div"); u.id = "lv-ui"; if (feed) u.className = "feed";
    u.innerHTML = (feed ? `<div class="lv-tabs"><button class="tf">Friends</button><button class="ta">All</button></div>` : "") + `<video autoplay playsinline ${isHost ? "muted" : ""}></video><div class="lv-wait">${isHost ? "Starting your live…" : "Opening the live…"}</div>
      <div class="lv-top"><div class="lv-who"><span class="lv-av"></span><div><b class="lv-nm"></b><small class="lv-tm"></small></div></div><span style="flex:1"></span>
      <span class="lv-pill red lv-on" style="display:none">LIVE</span><button class="lv-pill lv-cnt">👁 0</button><button class="lv-x" aria-label="Close">✕</button></div>
      <div class="lv-title" style="display:none"></div>${feed ? `<button class="lv-go">● Go Live</button><div class="lv-empty"><div style="font-size:54px">📺</div><b class="lv-em"></b><span>Be the first one: go live now</span><button class="lv-go2">● Go Live</button></div>` : ""}
      <div class="lv-bot"><div class="lv-cms"></div><div class="lv-bar"><input maxlength="200" placeholder="${isHost ? "Reply to your viewers…" : "Say something…"}" enterkeyhint="send">
      <button class="send" aria-label="Send">➤</button>${isHost ? `<button class="flip" aria-label="Switch camera">⟳</button><button class="mic" aria-label="Mute">🎙</button>` : `<button class="hrt" aria-label="Send a heart">❤</button>`}</div></div>`;
    document.body.appendChild(u);
    const q = s => u.querySelector(s);
    /* no pull-to-refresh / page bounce while the live is open */
    document.documentElement.style.overscrollBehavior = "none"; document.body.style.overscrollBehavior = "none";
    u.addEventListener("touchmove", e => { if (!e.target.closest("input,.lv-cms")) e.preventDefault(); }, { passive: false });
    q(".lv-x").onclick = () => lvClose();
    if (feed){
      q(".tf").onclick = () => setTab(true); q(".ta").onclick = () => setTab(false);
      const go = () => { lvClose(); setTimeout(lvGoLive, 50); };
      q(".lv-go").onclick = go; q(".lv-go2").onclick = go;
      /* swipe up = next live, down = the one before (like TikTok) */
      let y0 = null, x0 = 0;
      const vid = q("video");
      u.addEventListener("touchstart", e => { if (e.target.closest(".lv-bar,.lv-top,.lv-tabs,button,input")) { y0 = null; return; } y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; }, { passive: true });
      u.addEventListener("touchend", e => {
        if (y0 == null) return;
        const t = e.changedTouches[0], dy = t.clientY - y0, dx = t.clientX - x0; y0 = null;
        if (Math.abs(dy) < 70 || Math.abs(dy) < Math.abs(dx)) return;
        if (dy < 0) next(); else prev();
      }, { passive: true });
      u.addEventListener("wheel", e => { if (Math.abs(e.deltaY) < 40 || (lv && lv.wheelT > Date.now())) return; if (lv) lv.wheelT = Date.now() + 700; if (e.deltaY > 0) next(); else prev(); }, { passive: true });
      void vid;
    }
    const inp = q(".lv-bar input");
    const send = () => { const t = inp.value.trim(); if (!t || !lv) return; inp.value = ""; api({ action: "comment", liveId: lv.id, text: t }).then(tick).catch(() => {}); };
    q(".send").onclick = send;
    inp.addEventListener("keydown", e => { if (e.key === "Enter") send(); });
    if (isHost){
      q(".mic").onclick = () => { if (!lv || !lv.stream) return; lv.muted = !lv.muted; lv.stream.getAudioTracks().forEach(t => t.enabled = !lv.muted); q(".mic").classList.toggle("on", lv.muted); };
      q(".flip").onclick = flipCam;
      q(".lv-cnt").onclick = () => { if (lv && lv.viewerList) alert(lv.viewerList.length ? lv.viewerList.map(v => v.name).join("\n") : "Nobody yet"); };
    } else {
      const hrt = () => { floatHeart(); if (!lv) return; lv.hb = (lv.hb || 0) + 1; clearTimeout(lv.hT); lv.hT = setTimeout(() => { const n = lv && lv.hb; if (!n) return; lv.hb = 0; api({ action: "heart", liveId: lv.id, count: n }).catch(() => {}); }, 700); };
      q(".hrt").onclick = hrt;
      q("video").addEventListener("dblclick", hrt);
    }
    return u;
  }
  function floatHeart(){
    const u = document.getElementById("lv-ui"); if (!u) return;
    const h = document.createElement("div"); h.className = "lv-h";
    h.textContent = "❤"; h.style.color = ["#FF4D6D", "#FF8FAB", "#F43F5E", "#FB7185", "#FFB703"][Math.floor(Math.random() * 5)];
    h.style.setProperty("--dx", ((Math.random() - .5) * 70) + "px"); h.style.right = (20 + Math.random() * 20) + "px";
    u.appendChild(h); setTimeout(() => h.remove(), 2100);
  }
  function wait(t){ const w = document.querySelector("#lv-ui .lv-wait"); if (w){ w.textContent = t || ""; w.style.display = t ? "flex" : "none"; } }
  function newPc(){
    const turn = (typeof CALL_ICE !== "undefined" && CALL_ICE.iceServers) ? CALL_ICE.iceServers.filter(s => [].concat(s.urls).some(x => /^turns?:/.test(x))) : [];
    return new RTCPeerConnection({ iceServers: ICE.concat(turn), bundlePolicy: "max-bundle" });
  }
  async function getCam(facing){
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } } });
  }
  async function publish(){
    lv.pc = newPc();
    lv.pc.oniceconnectionstatechange = () => { const s = lv && lv.pc && lv.pc.iceConnectionState; if (s === "connected" || s === "completed") wait(null); if (s === "failed") hostRestart(); };
    const ta = lv.pc.addTransceiver(lv.stream.getAudioTracks()[0], { direction: "sendonly" });
    const tv = lv.pc.addTransceiver(lv.stream.getVideoTracks()[0], { direction: "sendonly", sendEncodings: [{ maxBitrate: 1500000 }] });
    await lv.pc.setLocalDescription(await lv.pc.createOffer());
    const r = await api({ action: "publish", liveId: lv.id, sdp: lv.pc.localDescription.sdp, tracks: [{ mid: ta.mid, kind: "audio" }, { mid: tv.mid, kind: "video" }] });
    await lv.pc.setRemoteDescription(r.sessionDescription);
  }
  async function hostRestart(){
    if (!lv || !lv.host || lv.restarts >= 3) return lvClose("Connection lost");
    lv.restarts = (lv.restarts || 0) + 1; wait("Reconnecting…");
    try { lv.pc.close(); } catch (e) {}
    try { await api({ action: "restart", liveId: lv.id }); await publish(); } catch (e) { lvClose("Connection lost"); }
  }
  async function webHost(title){
    if (lv) return;
    lv = { host: true, id: null, title, after: 0, front: true, muted: false, feed: [] };
    const u = screen(true);
    try {
      lv.stream = await getCam("user");
      const v = u.querySelector("video"); v.srcObject = lv.stream; v.classList.add("mir");
      const d = await api({ action: "start", title });
      if (!lv) return;
      lv.id = d.liveId;
      await publish();
      lv.t0 = Date.now(); lv.started = true;
      paint(); tick();
    } catch (e) { lvClose("Could not start the live: " + (e && e.message || e)); }
  }
  async function flipCam(){
    if (!lv || !lv.stream || !lv.pc) return;
    try {
      lv.front = !lv.front;
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: lv.front ? "user" : "environment", width: { ideal: 1280 }, height: { ideal: 720 } } });
      const nt = s.getVideoTracks()[0];
      const snd = lv.pc.getSenders().find(x => x.track && x.track.kind === "video");
      if (snd) await snd.replaceTrack(nt);
      lv.stream.getVideoTracks().forEach(t => { t.stop(); lv.stream.removeTrack(t); });
      lv.stream.addTrack(nt);
      const v = document.querySelector("#lv-ui video"); if (v){ v.srcObject = lv.stream; v.classList.toggle("mir", lv.front); }
    } catch (e) {}
  }
  /* ---------- the live feed page ---------- */
  async function webFeed(startId){
    if (lv) return;
    lv = { host: false, feedMode: true, list: [], pos: 0, friends: !!startId, id: null, after: 0, feed: [], gen: "" };
    screen(false, true);
    paint(); wait("Loading…");
    await refreshList(startId);
    switchTo(lv ? lv.pos : 0);
    lv && (lv.listT = setInterval(() => refreshList(null), 20000));
  }
  async function refreshList(startId){
    if (!lv) return;
    try {
      const d = await api({ action: "list" });
      if (!lv) return;
      const have = new Set(lv.list.map(x => x.liveId));
      (d.lives || []).forEach(x => { if (lv.friends && !x.friend) return; if (!have.has(x.liveId)) lv.list.push(x); });
      if (startId){ let at = lv.list.findIndex(x => x.liveId === startId); if (at < 0){ lv.list.unshift({ liveId: startId }); at = 0; } lv.pos = at; }
    } catch (e) {}
  }
  function setTab(friends){
    if (!lv || !lv.feedMode || lv.friends === friends) return;
    lv.friends = friends; lv.list = []; lv.pos = 0;
    paint(); wait("Loading…");
    refreshList(null).then(() => switchTo(0));
  }
  function leaveCurrent(){
    if (!lv || !lv.id) return;
    const old = lv.id, hb = lv.hb || 0; lv.hb = 0; clearTimeout(lv.hT); clearTimeout(lv.tickT);
    if (hb) api({ action: "heart", liveId: old, count: hb }).catch(() => {});
    api({ action: "leave", liveId: old }).catch(() => {});
    try { if (lv.pc) lv.pc.close(); } catch (e) {}
    lv.pc = null;
    const v = document.querySelector("#lv-ui video"); if (v) v.srcObject = null;
  }
  function switchTo(pos){
    if (!lv) return;
    const u = document.getElementById("lv-ui");
    if (!lv.list.length){
      leaveCurrent(); lv.id = null; lv.feed = []; lv.started = false;
      if (u){ u.classList.add("empty"); const em = u.querySelector(".lv-em"); if (em) em.textContent = lv.friends ? "None of your friends are live right now" : "Nobody is live right now"; }
      wait(null); paint(); return;
    }
    if (u) u.classList.remove("empty");
    pos = Math.max(0, Math.min(pos, lv.list.length - 1));
    const it = lv.list[pos];
    if (it.liveId === lv.id && lv.started) return;
    leaveCurrent();
    lv.pos = pos; lv.id = it.liveId; lv.after = 0; lv.feed = []; lv.gen = ""; lv.started = false; lv.t0 = 0; lv.viewers = 0; lv.hearts = 0; lv.tries = 0; lv.re = 0;
    lv.hostP = it.host || null; lv.title = it.title || "";
    wait("Opening the live…"); paint();
    webWatch(it.liveId, true);
  }
  function next(){
    if (!lv || !lv.feedMode) return;
    if (lv.pos + 1 < lv.list.length){ switchTo(lv.pos + 1); if (lv.pos + 3 >= lv.list.length) refreshList(null); }
    else { refreshList(null); toast("No more lives right now"); }
  }
  function prev(){ if (lv && lv.feedMode && lv.pos > 0) switchTo(lv.pos - 1); }
  function toast(t){
    const u = document.getElementById("lv-ui"); if (!u) return;
    const h = document.createElement("div"); h.className = "lv-hint"; h.textContent = t; u.appendChild(h);
    setTimeout(() => { h.style.opacity = 0; setTimeout(() => h.remove(), 700); }, 1800);
  }
  /* a live could not be opened: in the feed go on to the next, otherwise close */
  function cantWatch(id, msg){
    if (!lv || lv.id !== id) return;
    if (lv.feedMode){ lv.list = lv.list.filter(x => x.liveId !== id); lv.id = null; toast(msg); switchTo(lv.pos); }
    else lvClose(msg);
  }

  async function webWatch(id, again){
    if (lv && !again) return;
    if (!again){ lv = { host: false, id, after: 0, feed: [], gen: "" }; screen(false); }
    const mine = () => lv && lv.id === id;
    try {
      try { const st = await api({ action: "state", liveId: id, after: 0 }); if (mine()) apply(st); } catch (e) {}
      if (!mine()) return;
      const r = await api({ action: "watch", liveId: id });
      if (!mine()) return;
      if (lv.pc) try { lv.pc.close(); } catch (e) {}
      const pc = lv.pc = newPc();
      pc.ontrack = e => { if (!mine() || lv.pc !== pc) return; const v = document.querySelector("#lv-ui video"); if (!v) return; if (!v.srcObject) v.srcObject = new MediaStream(); v.srcObject.addTrack(e.track); v.play().catch(() => {}); };
      pc.oniceconnectionstatechange = () => { if (!mine() || lv.pc !== pc) return; const s = pc.iceConnectionState; if (s === "connected" || s === "completed"){ wait(null); if (lv.feedMode && lv.list.length > 1 && !lv.hinted){ lv.hinted = true; toast("⌃ Swipe up for the next live"); } } if (s === "failed" && (lv.re = (lv.re || 0) + 1) <= 3){ wait("Reconnecting…"); webWatch(id, true); } };
      const v = document.querySelector("#lv-ui video"); if (v) v.srcObject = null;
      if (r.sessionDescription){
        await pc.setRemoteDescription(r.sessionDescription);
        await pc.setLocalDescription(await pc.createAnswer());
        await api({ action: "renegotiate", liveId: id, sdp: pc.localDescription.sdp });
      }
      if (!mine()) return;
      const first = !lv.started;
      lv.started = true; if (!lv.t0) lv.t0 = Date.now();
      paint();
      if (first) tick();
    } catch (e) {
      if (e && e.retry && mine() && (lv.tries = (lv.tries || 0) + 1) < 6) return setTimeout(() => mine() && webWatch(id, true), 1500);
      cantWatch(id, /ended/.test(e && e.message) ? "This live has ended" : (e && e.message) || "Could not open the live");
    }
  }
  async function tick(){
    if (!lv || !lv.id) return;
    clearTimeout(lv.tickT);
    try {
      const tid = lv.id;
      const st = await api({ action: "state", liveId: tid, after: lv.after });
      if (!lv || lv.id !== tid) return;
      apply(st);
      if (st.ended && !lv.host) return cantWatch(tid, "The live has ended");
    } catch (e) {}
    if (lv) lv.tickT = setTimeout(tick, 2000);
  }
  function apply(st){
    if (!lv || !st) return;
    lv.viewers = st.viewers || 0; lv.peak = Math.max(lv.peak || 0, lv.viewers); lv.hearts = st.hearts || 0;
    lv.hostP = st.host || lv.hostP; if (!lv.title) lv.title = st.title || "";
    if (st.viewerList) lv.viewerList = st.viewerList;
    if (!lv.host && st.gen){ if (lv.gen && st.gen !== lv.gen && st.ready && lv.started){ lv.gen = st.gen; wait("Reconnecting…"); webWatch(lv.id, true); } else if (!lv.gen) lv.gen = st.gen; }
    let nh = 0;
    (st.comments || []).forEach(c => {
      if (c.id <= lv.after) return; lv.after = c.id;
      if (c.kind === "heart"){ if (!me || c.user.id !== me.id) nh += Math.min(5, Number(c.body) || 1); return; }
      lv.feed.push(c);
    });
    lv.feed = lv.feed.slice(-30);
    for (let i = 0; i < Math.min(nh, 12); i++) setTimeout(floatHeart, i * 140);
    paint();
  }
  function paint(){
    const u = document.getElementById("lv-ui"); if (!u || !lv) return;
    const q = s => u.querySelector(s);
    if (lv.feedMode){ const tf = q(".tf"), ta = q(".ta"); if (tf){ tf.classList.toggle("on", !!lv.friends); ta.classList.toggle("on", !lv.friends); } }
    const hp = lv.host ? { name: me.name, avatar: me.avatar_url, id: me.id } : (lv.hostP || { name: "Live" });
    q(".lv-nm").textContent = lv.host ? "You are live" : (hp.name || "Live");
    const key = hp.id + "|" + (hp.avatar || ""); if (q(".lv-av").dataset.k !== key){ q(".lv-av").dataset.k = key; q(".lv-av").innerHTML = avHtml(hp); }
    q(".lv-cnt").textContent = "👁 " + (lv.viewers || 0);
    q(".lv-on").style.display = lv.started ? "" : "none";
    const t = q(".lv-title"); t.textContent = lv.title || ""; t.style.display = lv.title ? "" : "none";
    q(".lv-cms").innerHTML = lv.feed.slice(-7).map(c => c.kind === "join" ? `<div class="j"><b>${E(c.user.name)}</b> joined</div>` : `<div><b>${E(c.user.name)}</b>  ${E(c.body)}</div>`).join("");
  }
  setInterval(() => {
    if (!lv || !lv.t0) return;
    const el = document.querySelector("#lv-ui .lv-tm"); if (!el) return;
    const s = Math.floor((Date.now() - lv.t0) / 1000);
    el.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + (lv.hearts ? "  ❤ " + lv.hearts : "");
  }, 1000);
  window.lvClose = function(msg){
    if (!lv) return;
    if (lv.host && lv.started && !msg && !confirm("End your live?")) return;
    const l = lv; lv = null;
    clearTimeout(l.tickT); clearInterval(l.listT); clearTimeout(l.hT);
    if (l.hb && l.id && !l.host) api({ action: "heart", liveId: l.id, count: l.hb }).catch(() => {});
    if (l.id) api({ action: l.host ? "end" : "leave", liveId: l.id }).catch(() => {});
    try { if (l.pc) l.pc.close(); } catch (e) {}
    try { if (l.stream) l.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    const u = document.getElementById("lv-ui"); if (u) u.remove();
    document.documentElement.style.overscrollBehavior = ""; document.body.style.overscrollBehavior = "";
    if (msg) alert(msg);
    else if (l.host && l.started) alert("Live ended · " + (l.peak || 0) + " watched at most · " + (l.hearts || 0) + " ❤");
    loadLives();
  };
})();
