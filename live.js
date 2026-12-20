/* Circle Live (like imo Live): one person shows their camera, people watch, comment and send hearts.
   Viewers can ask to join; the host lets in up to 8 guests, whose camera + mic show next to the host.
   Inside the Android app the native live screen is used (CircleNative.startLive / liveFeed / watchLive).
   In the browser (PWA) this file runs the live itself through the Cloudflare Realtime SFU.
   The server function "live" keeps the lists, viewers, guests and comments. */
(function(){
  const LV_URL = SUPABASE_URL + "/functions/v1/live";
  const ICE = [{ urls: "stun:stun.cloudflare.com:3478" }];
  /* an empty picture, so the phone never draws its own big "play" sign on an empty video */
  const NO_POSTER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const native = () => window.CircleNative && CircleNative.startLive;
  let lives = [], lv = null;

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
  const myId = () => (typeof me !== "undefined" && me) ? me.id : "";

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
#lv-ui{position:fixed;inset:0;z-index:2147482000;background:#000;color:#fff;display:flex;flex-direction:column;font-family:inherit;overscroll-behavior:none;touch-action:none}
#lv-ui .lv-stage{position:absolute;inset:0;display:grid;background:#000}
#lv-ui .lv-tile{position:relative;overflow:hidden;background:#000}
#lv-ui .lv-tile video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}
#lv-ui .lv-tile video.mir{transform:scaleX(-1)}
#lv-ui .lv-tile span{position:absolute;left:6px;bottom:6px;background:#0006;border-radius:8px;padding:3px 8px;font-size:12px;font-weight:700}
#lv-ui .lv-tile.one span{display:none}
#lv-ui .lv-tabs{position:relative;z-index:2;display:flex;justify-content:center;gap:4px;padding-top:calc(env(safe-area-inset-top,0px) + 8px);margin-bottom:-6px}
#lv-ui .lv-tabs button{background:none;border:0;color:#fff;font-size:17px;font-weight:800;padding:6px 14px;opacity:.6;text-shadow:0 1px 3px #0009}
#lv-ui .lv-tabs button.on{opacity:1;text-decoration:underline;text-underline-offset:6px;text-decoration-thickness:2px}
#lv-ui .lv-top{position:relative;z-index:2;display:flex;align-items:center;gap:6px;padding:calc(env(safe-area-inset-top,0px) + 10px) 12px 30px;background:linear-gradient(#0009,#0000)}
#lv-ui.feed .lv-top{padding-top:10px}
#lv-ui .lv-who{display:flex;align-items:center;gap:8px;background:#0006;border-radius:22px;padding:4px 12px 4px 4px;min-width:0}
#lv-ui .lv-who .av{width:36px!important;height:36px!important;font-size:15px!important;flex:0 0 auto}
#lv-ui .lv-who b{display:block;font-size:14px;max-width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#lv-ui .lv-who small{font-size:11px;opacity:.8}
#lv-ui .lv-pill{font-size:12px;font-weight:800;padding:4px 10px;border-radius:6px;background:#0006;border:0;color:#fff}
#lv-ui .lv-pill.red{background:#E11D48}
#lv-ui .lv-x{margin-left:6px;width:36px;height:36px;border-radius:50%;border:0;background:#0006;color:#fff;font-size:16px;flex:0 0 auto}
#lv-ui .lv-row2{position:relative;z-index:2;display:flex;align-items:flex-start;gap:8px;margin:-18px 12px 0}
#lv-ui .lv-title{background:#0005;border-radius:10px;padding:4px 10px;font-weight:700;font-size:14px;max-width:60%}
#lv-ui .lv-go{margin-left:auto;border:0;border-radius:18px;background:#E11D48;color:#fff;font-weight:800;font-size:13px;padding:8px 14px;flex:0 0 auto}
#lv-ui .lv-wait{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:1;font-weight:700;font-size:16px;text-shadow:0 1px 3px #000;background:#000;pointer-events:none}
#lv-ui .lv-bot{position:absolute;left:0;right:0;bottom:0;z-index:2;padding:40px 12px calc(env(safe-area-inset-bottom,0px) + 12px);background:linear-gradient(#0000,#000b)}
#lv-ui .lv-cms{display:flex;flex-direction:column;gap:4px;max-width:290px;margin-bottom:10px}
#lv-ui .lv-cms div{align-self:flex-start;background:#0004;border-radius:12px;padding:5px 10px;font-size:14px;text-shadow:0 1px 2px #0009;word-break:break-word}
#lv-ui .lv-cms b{color:#FDE68A}#lv-ui .lv-cms .j b{color:#93C5FD}#lv-ui .lv-cms .g b{color:#86EFAC}
#lv-ui .lv-bar{display:flex;gap:8px;align-items:center}
#lv-ui .lv-bar input{flex:1;min-width:0;height:44px;border-radius:22px;border:0;background:#0006;color:#fff;padding:0 16px;font-size:14px;outline:none}
#lv-ui .lv-bar input::placeholder{color:#fffb}
#lv-ui .lv-bar button{flex:0 0 44px;height:44px;border-radius:50%;border:0;background:#0006;color:#fff;font-size:18px;padding:0}
#lv-ui .lv-bar button.send{background:#2468FF}#lv-ui .lv-bar button.hrt{background:#E11D48}#lv-ui .lv-bar button.on{background:#E11D48}#lv-ui .lv-bar button.blue{background:#2468FF}
#lv-ui .lv-bar button.req{font-size:13px}
#lv-ui .lv-h{position:absolute;right:26px;bottom:90px;z-index:3;font-size:28px;pointer-events:none;animation:lvUp 2s ease-out forwards}
@keyframes lvUp{0%{transform:translate(0,0) scale(.6);opacity:1}100%{transform:translate(var(--dx),-340px) scale(1.2);opacity:0}}
#lv-ui .lv-empty{position:absolute;inset:0;z-index:1;display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 30px;gap:6px;background:#000}
#lv-ui .lv-empty b{font-size:17px}#lv-ui .lv-empty span{opacity:.7;font-size:14px}
#lv-ui .lv-empty button{margin-top:16px;border:0;border-radius:24px;background:#E11D48;color:#fff;font-weight:800;font-size:16px;padding:12px 26px}
#lv-ui.empty .lv-bar,#lv-ui.empty .lv-who,#lv-ui.empty .lv-cnt,#lv-ui.empty .lv-on,#lv-ui.empty .lv-title,#lv-ui.empty .lv-cms{visibility:hidden}
#lv-ui.empty .lv-empty{display:flex}
#lv-ui .lv-hint{position:absolute;z-index:3;left:50%;top:55%;transform:translateX(-50%);background:#0009;border-radius:14px;padding:6px 12px;font-weight:700;font-size:13px;transition:opacity .6s;white-space:nowrap}
#lv-sheet{position:fixed;inset:0;z-index:2147482100;background:#000a;display:flex;align-items:flex-end;justify-content:center}
#lv-sheet .card{width:100%;max-width:480px;margin:0;border-radius:20px 20px 0 0;padding:20px 18px calc(env(safe-area-inset-bottom,0px) + 18px);max-height:70vh;overflow:auto}
#lv-sheet h3{margin:0 0 6px}#lv-sheet p{margin:0 0 12px;opacity:.75;font-size:14px}
#lv-sheet input{width:100%;box-sizing:border-box;margin-bottom:12px}
#lv-sheet .row2{display:flex;gap:10px}#lv-sheet .row2 button{flex:1}
#lv-sheet .rq{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #0001}
#lv-sheet .rq b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#lv-sheet .rq button{border:0;border-radius:16px;padding:7px 12px;font-weight:700;color:#fff}
`;
    document.head.appendChild(s);
  }
  function sheet(html){
    css();
    const old = document.getElementById("lv-sheet"); if (old) old.remove();
    const w = document.createElement("div"); w.id = "lv-sheet";
    w.innerHTML = `<div class="card">${html}</div>`;
    w.addEventListener("click", e => { if (e.target === w) w.remove(); });
    document.body.appendChild(w);
    return w;
  }
  const closeSheet = () => { const w = document.getElementById("lv-sheet"); if (w) w.remove(); };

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
    try { const d = await api({ action: "list" }); lives = d.lives || []; } catch (e) { /* server not ready: just the buttons */ }
    drawStrip();
  }
  /* Home is redrawn by app.js: add the row whenever the feed box appears */
  let lastFeed = null;
  setInterval(() => {
    try {
      const f = document.getElementById("feed");
      if (f && f !== lastFeed){ lastFeed = f; drawStrip(); loadLives(); }
      if (!f) lastFeed = null;
    } catch (e) {}
  }, 400);
  setInterval(() => { if (!document.hidden && document.getElementById("feed") && !lv) loadLives(); }, 20000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !lv) loadLives(); });

  /* ---------- entry points ---------- */
  const busyCall = () => typeof call !== "undefined" && call;
  window.lvGoLive = function(){
    sheet(`<h3>Go Live</h3><p>Your friends get a message. Anyone on Circle can watch, comment, send hearts and ask to join.</p>
      <input id="lv-tt" maxlength="80" placeholder="What is your live about? (optional)">
      <div class="row2"><button class="btn" style="background:#888" onclick="document.getElementById('lv-sheet').remove()">Cancel</button><button class="btn" style="background:#E11D48" onclick="lvStartNow()">● Start live</button></div>`);
  };
  window.lvStartNow = function(){
    const t = (document.getElementById("lv-tt") || {}).value || "";
    closeSheet();
    if (native()){ if (!CircleNative.startLive(t)) alert("Finish the current call first"); return; }
    if (busyCall()) return alert("Finish the current call first");
    webHost(t.trim());
  };
  window.lvWatch = function(id){
    if (native() && CircleNative.watchLive){ if (!CircleNative.watchLive(id)) alert("Finish the current call first"); return; }
    if (busyCall()) return alert("Finish the current call first");
    webFeed(id);
  };
  window.lvFeed = function(){
    if (native() && CircleNative.liveFeed){ if (!CircleNative.liveFeed()) alert("Finish the current call first"); return; }
    if (busyCall()) return alert("Finish the current call first");
    webFeed(null);
  };

  /* ---------- the live screen ---------- */
  function newState(extra){
    return Object.assign({ host: false, feedMode: false, list: [], pos: 0, friends: false, id: null, after: 0, feed: [], started: false, t0: 0,
      viewers: 0, hearts: 0, peak: 0, title: "", hostP: null, stage: [], pulled: new Map(), owner: new Map(), streams: new Map(),
      stream: null, pc: null, myGuest: null, publishing: false, pubA: null, pubV: null, requests: [], seenReq: new Set(), q: Promise.resolve(),
      front: true, muted: false, maxGuests: 8, hb: 0 }, extra || {});
  }
  /* PeerConnection steps run one after another, never at the same time */
  function queue(fn){ const l = lv; if (!l) return Promise.resolve(); l.q = l.q.then(() => lv === l ? fn() : null).catch(e => console.warn("live", e)); return l.q; }
  const inStage = () => lv && (lv.publishing || ["requested", "accepted", "joined"].includes(lv.myGuest));

  function screen(feed){
    css();
    const u = document.createElement("div"); u.id = "lv-ui"; if (feed) u.className = "feed";
    const host = lv.host;
    u.innerHTML = `<div class="lv-stage"></div><div class="lv-wait">${host ? "Starting your live…" : feed ? "Loading…" : "Opening the live…"}</div>` +
      (feed ? `<div class="lv-empty"><div style="font-size:54px">📺</div><b class="lv-em"></b><span>Be the first one: go live now</span><button class="lv-go2">● Go Live</button></div><div class="lv-tabs"><button class="tf">Friends</button><button class="ta">All</button></div>` : "") +
      `<div class="lv-top"><div class="lv-who"><span class="lv-av"></span><div><b class="lv-nm"></b><small class="lv-tm"></small></div></div><span style="flex:1"></span>
      <span class="lv-pill red lv-on" style="display:none">LIVE</span><button class="lv-pill lv-cnt">👁 0</button><button class="lv-x" aria-label="Close">✕</button></div>
      <div class="lv-row2"><div class="lv-title" style="display:none"></div>${feed ? `<button class="lv-go">● Go Live</button>` : ""}</div>
      <div class="lv-bot"><div class="lv-cms"></div><div class="lv-bar"><input maxlength="200" placeholder="${host ? "Reply to your viewers…" : "Say something…"}" enterkeyhint="send">
      <button class="send" aria-label="Send">➤</button>${host ? `<button class="req" aria-label="Requests to join">🙋</button>` : `<button class="join" aria-label="Ask to join">🙋</button>`}
      <button class="flip" aria-label="Switch camera">⟳</button><button class="mic" aria-label="Mute">🎙</button>${host ? "" : `<button class="hrt" aria-label="Send a heart">❤</button>`}</div></div>`;
    document.body.appendChild(u);
    const q = s => u.querySelector(s);
    /* no pull-to-refresh / page bounce while the live is open */
    document.documentElement.style.overscrollBehavior = "none"; document.body.style.overscrollBehavior = "none";
    u.addEventListener("touchmove", e => { if (!e.target.closest("input")) e.preventDefault(); }, { passive: false });
    q(".lv-x").onclick = () => lvClose();
    if (feed){
      q(".tf").onclick = () => setTab(true); q(".ta").onclick = () => setTab(false);
      const go = () => { if (inStage()) return toast("Leave the live as a guest first"); lvClose(null, true); setTimeout(lvGoLive, 50); };
      q(".lv-go").onclick = go; q(".lv-go2").onclick = go;
      /* swipe up = next live, down = the one before (like TikTok) */
      let y0 = null, x0 = 0;
      u.addEventListener("touchstart", e => { if (e.target.closest(".lv-bar,.lv-top,.lv-tabs,button,input")) { y0 = null; return; } y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; }, { passive: true });
      u.addEventListener("touchend", e => {
        if (y0 == null) return;
        const t = e.changedTouches[0], dy = t.clientY - y0, dx = t.clientX - x0; y0 = null;
        if (Math.abs(dy) < 70 || Math.abs(dy) < Math.abs(dx)) return;
        if (dy < 0) next(); else prev();
      }, { passive: true });
      u.addEventListener("wheel", e => { if (Math.abs(e.deltaY) < 40 || (lv && lv.wheelT > Date.now())) return; if (lv) lv.wheelT = Date.now() + 700; if (e.deltaY > 0) next(); else prev(); }, { passive: true });
    }
    const inp = q(".lv-bar input");
    const send = () => { const t = inp.value.trim(); if (!t || !lv || !lv.id) return; inp.value = ""; api({ action: "comment", liveId: lv.id, text: t }).then(tick).catch(() => {}); };
    q(".send").onclick = send;
    inp.addEventListener("keydown", e => { if (e.key === "Enter") send(); });
    q(".mic").onclick = () => { if (!lv || !lv.stream) return; lv.muted = !lv.muted; lv.stream.getAudioTracks().forEach(t => t.enabled = !lv.muted); paint(); };
    q(".flip").onclick = flipCam;
    if (host){
      q(".lv-cnt").onclick = () => { if (lv && lv.viewerList) alert(lv.viewerList.length ? lv.viewerList.map(v => v.name).join("\n") : "Nobody yet"); };
      q(".req").onclick = showRequests;
    } else {
      q(".join").onclick = joinTapped;
      const hrt = () => { floatHeart(); if (!lv || !lv.id) return; lv.hb = (lv.hb || 0) + 1; clearTimeout(lv.hT); lv.hT = setTimeout(() => { const n = lv && lv.hb; if (!n) return; lv.hb = 0; api({ action: "heart", liveId: lv.id, count: n }).catch(() => {}); }, 700); };
      q(".hrt").onclick = hrt;
      q(".lv-stage").addEventListener("dblclick", hrt);
    }
    /* host: tap a guest's box to take them out */
    q(".lv-stage").addEventListener("click", e => {
      if (!lv || !lv.host) return;
      const t = e.target.closest(".lv-tile"); if (!t || t.dataset.uid === myId()) return;
      if (confirm("Take " + (t.dataset.name || "this guest") + " out of your live?")) hostAnswer(t.dataset.uid, "remove");
    });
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
  function toast(t){
    const u = document.getElementById("lv-ui"); if (!u) return alert(t);
    const h = document.createElement("div"); h.className = "lv-hint"; h.textContent = t; u.appendChild(h);
    setTimeout(() => { h.style.opacity = 0; setTimeout(() => h.remove(), 700); }, 2200);
  }
  function newPc(){
    const turn = (typeof CALL_ICE !== "undefined" && CALL_ICE.iceServers) ? CALL_ICE.iceServers.filter(s => [].concat(s.urls).some(x => /^turns?:/.test(x))) : [];
    const l = lv;
    const pc = new RTCPeerConnection({ iceServers: ICE.concat(turn), bundlePolicy: "max-bundle" });
    pc.ontrack = e => {
      if (lv !== l || l.pc !== pc) return;
      const uid = l.owner.get(e.transceiver.mid); if (!uid) return;
      let s = l.streams.get(uid); if (!s){ s = new MediaStream(); l.streams.set(uid, s); }
      s.getTracks().filter(t => t.kind === e.track.kind).forEach(t => s.removeTrack(t));
      s.addTrack(e.track);
      layoutTiles(true);
    };
    pc.oniceconnectionstatechange = () => {
      if (lv !== l || l.pc !== pc) return;
      const s = pc.iceConnectionState;
      if (s === "connected" || s === "completed"){ wait(null); if (l.feedMode && l.list.length > 1 && !l.hinted){ l.hinted = true; toast("⌃ Swipe up for the next live"); } }
      if (s === "failed") reconnect();
    };
    return pc;
  }
  async function getCam(){
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true },
      video: lv && lv.host ? { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } } : { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20 } } });
  }

  /* ---------- camera boxes ---------- */
  function people(){
    const out = [], seen = new Set(), meId = myId();
    (lv.stage || []).forEach(p => { if (!seen.has(p.id)){ seen.add(p.id); out.push({ id: p.id, name: p.name }); } });
    if (lv.host && !seen.has(meId)) out.unshift({ id: meId, name: "You" });
    if (!lv.host && lv.publishing && lv.stream && !seen.has(meId)) out.push({ id: meId, name: "You" });
    return out;
  }
  function layoutTiles(force){
    const u = document.getElementById("lv-ui"); if (!u || !lv) return;
    const st = u.querySelector(".lv-stage");
    const ps = lv.id || lv.host ? people() : [];
    const n = Math.max(1, ps.length);
    const cols = n <= 2 ? 1 : n <= 6 ? 2 : 3, rows = Math.ceil(n / cols);
    st.style.gridTemplateColumns = `repeat(${cols},1fr)`; st.style.gridTemplateRows = `repeat(${rows},1fr)`;
    const keep = new Set(ps.map(p => p.id));
    st.querySelectorAll(".lv-tile").forEach(t => { if (!keep.has(t.dataset.uid)) t.remove(); });
    const meId = myId();
    ps.forEach((p, i) => {
      let t = st.querySelector(`.lv-tile[data-uid="${CSS.escape(p.id)}"]`);
      if (!t){
        t = document.createElement("div"); t.className = "lv-tile"; t.dataset.uid = p.id;
        t.innerHTML = `<video autoplay playsinline poster="${NO_POSTER}"></video><span></span>`;
        force = true;
      }
      st.appendChild(t); /* keeps the order */
      t.classList.toggle("one", n === 1);
      t.dataset.name = p.name || "";
      t.querySelector("span").textContent = p.id === meId ? "You" : (p.name || "");
      /* the last row with fewer boxes is centred over the full width */
      const lastRowStart = (rows - 1) * cols, inLast = n - lastRowStart;
      t.style.gridColumn = (i >= lastRowStart && inLast < cols && cols > 1) ? (inLast === 1 ? "1 / -1" : "auto") : "auto";
      const v = t.querySelector("video");
      const mine = p.id === meId;
      const src = mine ? lv.stream : lv.streams.get(p.id) || null;
      v.muted = mine;
      v.classList.toggle("mir", mine && lv.front);
      if (v.srcObject !== src || force){ v.srcObject = src; if (src) v.play().catch(() => {}); }
    });
  }

  /* ---------- host ---------- */
  async function webHost(title){
    if (lv) return;
    lv = newState({ host: true, title });
    screen(false); paint();
    try {
      lv.stream = await getCam();
      layoutTiles(true);
      const d = await api({ action: "start", title });
      if (!lv) return;
      lv.id = d.liveId;
      await queue(hostPublish);
      lv.t0 = Date.now(); lv.started = true;
      wait(null); paint(); tick();
    } catch (e) { lvClose("Could not start the live: " + (e && e.message || e)); }
  }
  async function hostPublish(){
    const pc = lv.pc = newPc();
    const ta = pc.addTransceiver(lv.stream.getAudioTracks()[0], { direction: "sendonly" });
    const tv = pc.addTransceiver(lv.stream.getVideoTracks()[0], { direction: "sendonly", sendEncodings: [{ maxBitrate: 1500000 }] });
    await pc.setLocalDescription(await pc.createOffer());
    const r = await api({ action: "publish", liveId: lv.id, sdp: pc.localDescription.sdp, tracks: [{ mid: ta.mid, kind: "audio" }, { mid: tv.mid, kind: "video" }] });
    await pc.setRemoteDescription(r.sessionDescription);
  }
  async function flipCam(){
    if (!lv || !lv.stream) return;
    try {
      lv.front = !lv.front;
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: lv.front ? "user" : "environment" } });
      const nt = s.getVideoTracks()[0];
      const snd = lv.host ? (lv.pc && lv.pc.getSenders().find(x => x.track && x.track.kind === "video")) : (lv.pubV && lv.pubV.sender);
      if (snd) await snd.replaceTrack(nt);
      lv.stream.getVideoTracks().forEach(t => { t.stop(); lv.stream.removeTrack(t); });
      lv.stream.addTrack(nt);
      layoutTiles(true);
    } catch (e) {}
  }
  function reconnect(){
    if (!lv || !lv.id || (lv.re = (lv.re || 0) + 1) > 3) return lvClose("Connection lost");
    wait("Reconnecting…");
    if (lv.host){
      queue(async () => {
        try { lv.pc.close(); } catch (e) {}
        clearPulled();
        await api({ action: "restart", liveId: lv.id });
        await hostPublish();
      }).catch(() => lvClose("Connection lost"));
      return;
    }
    const wasGuest = lv.publishing || ["accepted", "joined"].includes(lv.myGuest);
    const id = lv.id;
    if (lv.publishing){ lv.publishing = false; lv.pubA = lv.pubV = null; stopCam(); }
    watch(id).then(() => { if (wasGuest && lv && lv.id === id){ lv.myGuest = "accepted"; guestPublish(); } });
  }

  /* ---------- the live feed page ---------- */
  async function webFeed(startId){
    if (lv) return;
    lv = newState({ feedMode: true, friends: !!startId });
    screen(true);
    paint(); wait("Loading…");
    await refreshList(startId);
    switchTo(lv ? lv.pos : 0);
    if (lv) lv.listT = setInterval(() => refreshList(null), 20000);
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
    if (inStage()) return toast("Leave the live as a guest first");
    lv.friends = friends; lv.list = []; lv.pos = 0;
    paint(); wait("Loading…");
    refreshList(null).then(() => switchTo(0));
  }
  function stopCam(){ try { if (lv && lv.stream) lv.stream.getTracks().forEach(t => t.stop()); } catch (e) {} if (lv) lv.stream = null; }
  function clearPulled(){ if (!lv) return; lv.pulled.clear(); lv.owner.clear(); lv.streams.clear(); layoutTiles(true); }
  function leaveCurrent(){
    if (!lv || !lv.id) return;
    const old = lv.id, hb = lv.hb || 0; lv.hb = 0; clearTimeout(lv.hT); clearTimeout(lv.tickT);
    if (hb) api({ action: "heart", liveId: old, count: hb }).catch(() => {});
    api({ action: "leave", liveId: old }).catch(() => {});
    try { if (lv.pc) lv.pc.close(); } catch (e) {}
    lv.pc = null; lv.publishing = false; lv.pubA = lv.pubV = null; stopCam();
  }
  function resetPerLive(){
    Object.assign(lv, { after: 0, feed: [], started: false, t0: 0, viewers: 0, hearts: 0, tries: 0, re: 0, stage: [], myGuest: null, requests: [], seenReq: new Set() });
    clearPulled();
  }
  function switchTo(pos){
    if (!lv) return;
    const u = document.getElementById("lv-ui");
    if (!lv.list.length){
      leaveCurrent(); lv.id = null; resetPerLive();
      if (u){ u.classList.add("empty"); const em = u.querySelector(".lv-em"); if (em) em.textContent = lv.friends ? "None of your friends are live right now" : "Nobody is live right now"; }
      wait(null); paint(); return;
    }
    if (u) u.classList.remove("empty");
    pos = Math.max(0, Math.min(pos, lv.list.length - 1));
    const it = lv.list[pos];
    if (it.liveId === lv.id && lv.started) return;
    leaveCurrent();
    lv.pos = pos; lv.id = it.liveId; resetPerLive();
    lv.hostP = it.host || null; lv.title = it.title || "";
    wait("Opening the live…"); paint();
    watch(it.liveId);
  }
  function next(){
    if (!lv || !lv.feedMode) return;
    if (inStage()) return toast("Leave the live as a guest first");
    if (lv.pos + 1 < lv.list.length){ switchTo(lv.pos + 1); if (lv.pos + 3 >= lv.list.length) refreshList(null); }
    else { refreshList(null); toast("No more lives right now"); }
  }
  function prev(){ if (!lv || !lv.feedMode) return; if (inStage()) return toast("Leave the live as a guest first"); if (lv.pos > 0) switchTo(lv.pos - 1); }
  /* a live could not be opened: in the feed go on to the next, otherwise close */
  function cantWatch(id, msg){
    if (!lv || lv.id !== id) return;
    if (lv.feedMode && !inStage()){ lv.list = lv.list.filter(x => x.liveId !== id); lv.id = null; toast(msg); switchTo(lv.pos); }
    else lvClose(msg);
  }

  /* ---------- viewer ---------- */
  function takePulled(r){
    const byName = new Map();
    (lv.stage || []).forEach(p => (p.tracks || []).forEach(tn => byName.set(tn, p)));
    (r.tracks || []).forEach(t => {
      const p = byName.get(t.trackName); if (!p || !t.mid) return;
      lv.pulled.set((t.sessionId || p.sessionId) + "/" + t.trackName, t.mid);
      lv.owner.set(t.mid, p.id);
    });
  }
  async function watch(id){
    const mine = () => lv && lv.id === id;
    try {
      try { const st = await api({ action: "state", liveId: id, after: 0 }); if (mine()) apply(st, false); } catch (e) {}
      if (!mine()) return;
      const r = await api({ action: "watch", liveId: id });
      if (!mine()) return;
      await queue(async () => {
        if (lv.pc) try { lv.pc.close(); } catch (e) {}
        lv.pulled.clear(); lv.owner.clear(); lv.streams.clear();
        const pc = lv.pc = newPc();
        takePulled(r);
        if (r.sessionDescription){
          await pc.setRemoteDescription(r.sessionDescription);
          await pc.setLocalDescription(await pc.createAnswer());
          await api({ action: "renegotiate", liveId: id, sdp: pc.localDescription.sdp });
        }
      });
      if (!mine()) return;
      const first = !lv.started;
      lv.started = true; if (!lv.t0) lv.t0 = Date.now();
      layoutTiles(true); paint();
      if (first) tick();
    } catch (e) {
      if (e && e.retry && mine() && (lv.tries = (lv.tries || 0) + 1) < 6) return setTimeout(() => mine() && watch(id), 1500);
      cantWatch(id, /ended/.test(e && e.message) ? "This live has ended" : (e && e.message) || "Could not open the live");
    }
  }
  /* compare the stage with what this phone receives: pull new cameras, close the ones that left */
  function syncStage(){
    return queue(async () => {
      if (!lv || !lv.pc || !lv.id) return;
      const meId = myId(), want = new Set(), ask = [];
      (lv.stage || []).forEach(p => {
        if (p.id === meId) return;
        (p.tracks || []).forEach(tn => { const k = p.sessionId + "/" + tn; want.add(k); if (!lv.pulled.has(k)) ask.push({ sessionId: p.sessionId, trackName: tn }); });
      });
      const gone = [];
      [...lv.pulled.keys()].forEach(k => {
        if (want.has(k)) return;
        const mid = lv.pulled.get(k); lv.pulled.delete(k); gone.push(mid);
        const uid = lv.owner.get(mid); lv.owner.delete(mid);
        if (uid && ![...lv.owner.values()].includes(uid)) lv.streams.delete(uid);
      });
      if (gone.length){ api({ action: "close", liveId: lv.id, mids: gone }).catch(() => {}); layoutTiles(); }
      if (!ask.length) return;
      const r = await api({ action: "pull", liveId: lv.id, tracks: ask });
      takePulled(r);
      if (r.sessionDescription && r.requiresImmediateRenegotiation !== false){
        await lv.pc.setRemoteDescription(r.sessionDescription);
        await lv.pc.setLocalDescription(await lv.pc.createAnswer());
        await api({ action: "renegotiate", liveId: lv.id, sdp: lv.pc.localDescription.sdp });
      }
      layoutTiles();
    });
  }

  /* ---------- guests ---------- */
  function joinTapped(){
    if (!lv || !lv.id) return;
    const g = lv.myGuest;
    if (lv.publishing || g === "joined" || g === "accepted"){
      if (confirm("Leave the stage? Your camera goes off. You keep watching the live.")) guestLeave();
    } else if (g === "requested"){
      if (confirm("Cancel your request to join?")){ lv.myGuest = null; paint(); api({ action: "cancel", liveId: lv.id }).catch(() => {}); }
    } else if (confirm("Ask to join this live? If the host lets you in, your camera and microphone go on in the live.")){
      api({ action: "request", liveId: lv.id }).then(r => { if (!lv) return; lv.myGuest = r.state || "requested"; paint(); toast("Request sent. Wait for the host to let you in"); })
        .catch(e => toast(e.message));
    }
  }
  function guestPublish(){
    if (!lv || lv.host || lv.publishing || lv.pubBusy) return;
    lv.pubBusy = true;
    const l = lv;
    queue(async () => {
      try {
        if (!l.stream) l.stream = await getCam();
        const pc = l.pc;
        l.pubA = pc.addTransceiver(l.stream.getAudioTracks()[0], { direction: "sendonly" });
        l.pubV = pc.addTransceiver(l.stream.getVideoTracks()[0], { direction: "sendonly", sendEncodings: [{ maxBitrate: 500000 }] });
        await pc.setLocalDescription(await pc.createOffer());
        const r = await api({ action: "guest_publish", liveId: l.id, sdp: pc.localDescription.sdp, tracks: [{ mid: l.pubA.mid, kind: "audio" }, { mid: l.pubV.mid, kind: "video" }] });
        await pc.setRemoteDescription(r.sessionDescription);
        l.publishing = true; l.myGuest = "joined"; l.muted = false;
        toast("You are in the live");
      } catch (e) {
        toast("Could not join: " + (e && e.message || e));
        guestStopMedia();
        api({ action: "guest_leave", liveId: l.id }).catch(() => {});
        l.myGuest = null;
      }
      l.pubBusy = false;
      layoutTiles(true); paint();
    });
  }
  function guestStopMedia(){
    if (!lv) return;
    [lv.pubA, lv.pubV].forEach(t => { try { if (t){ t.sender.replaceTrack(null); t.direction = "inactive"; } } catch (e) {} });
    lv.pubA = lv.pubV = null; lv.publishing = false;
    stopCam(); layoutTiles(true); paint();
  }
  function guestLeave(){
    if (!lv || lv.host) return;
    lv.myGuest = null;
    guestStopMedia();
    api({ action: "guest_leave", liveId: lv.id }).catch(() => {});
  }
  function hostAnswer(uid, action){
    if (!lv || !lv.host || !lv.id) return;
    api({ action, liveId: lv.id, userId: uid }).catch(e => toast(e.message)).then(() => { clearTimeout(lv && lv.tickT); tick(); });
  }
  window.lvAnswer = function(uid, action){ closeSheet(); hostAnswer(uid, action); };
  function showRequests(){
    if (!lv) return;
    const on = (lv.stage || []).filter(p => !p.host).length;
    if (!lv.requests.length) return toast("No requests right now · " + on + " of " + lv.maxGuests + " guests in the live");
    sheet(`<h3>Want to join</h3><p>${on} of ${lv.maxGuests} guests are in your live</p>` +
      lv.requests.map(r => `<div class="rq">${avHtml(r)}<b>${E(r.name)}</b><button style="background:#888" onclick="lvAnswer('${E(r.id)}','decline')">Decline</button><button style="background:#16A34A" onclick="lvAnswer('${E(r.id)}','accept')">Accept</button></div>`).join("") +
      `<div class="row2" style="margin-top:12px"><button class="btn" style="background:#888" onclick="document.getElementById('lv-sheet').remove()">Close</button></div>`);
  }

  /* ---------- every 2 seconds ---------- */
  async function tick(){
    if (!lv || !lv.id) return;
    clearTimeout(lv.tickT);
    const tid = lv.id;
    try {
      const st = await api({ action: "state", liveId: tid, after: lv.after });
      if (!lv || lv.id !== tid) return;
      apply(st, true);
      if (st.ended && !lv.host) return cantWatch(tid, "The live has ended");
      if (lv.started) await syncStage();
    } catch (e) {}
    if (lv && lv.id === tid) lv.tickT = setTimeout(tick, 2000);
  }
  function apply(st, live){
    if (!lv || !st) return;
    lv.viewers = st.viewers || 0; lv.peak = Math.max(lv.peak || 0, lv.viewers); lv.hearts = st.hearts || 0;
    lv.maxGuests = st.maxGuests || 8;
    lv.hostP = st.host || lv.hostP; if (!lv.title) lv.title = st.title || "";
    if (st.viewerList) lv.viewerList = st.viewerList;
    if (st.stage) lv.stage = st.stage;
    if (lv.host){
      lv.requests = st.requests || [];
      const fresh = lv.requests.filter(r => !lv.seenReq.has(r.id));
      fresh.forEach(r => lv.seenReq.add(r.id));
      if (fresh.length && live) toast(fresh[0].name + (fresh.length > 1 ? " and " + (fresh.length - 1) + " more" : "") + " want to join your live");
    } else if (live && !lv.pubBusy){
      const g = st.myGuest || null, was = lv.myGuest;
      if (g === "accepted" && !lv.publishing){ lv.myGuest = g; guestPublish(); }
      else if (!g && lv.publishing){ lv.myGuest = null; guestStopMedia(); toast("The host took you out of the live"); }
      else if (!g && was === "requested"){ lv.myGuest = null; toast("The host did not let you in this time"); }
      else if (g !== "accepted") lv.myGuest = g;
    }
    let nh = 0;
    (st.comments || []).forEach(c => {
      if (c.id <= lv.after) return; lv.after = c.id;
      if (c.kind === "heart"){ if (c.user.id !== myId()) nh += Math.min(5, Number(c.body) || 1); return; }
      lv.feed.push(c);
    });
    lv.feed = lv.feed.slice(-30);
    for (let i = 0; i < Math.min(nh, 12); i++) setTimeout(floatHeart, i * 140);
    layoutTiles(); paint();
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
    const myCam = lv.host || lv.publishing;
    q(".flip").style.display = myCam ? "" : "none";
    q(".mic").style.display = myCam ? "" : "none";
    q(".mic").classList.toggle("on", !!lv.muted);
    if (lv.host){
      const n = lv.requests.length, b = q(".req");
      b.textContent = n ? "🙋" + n : "🙋"; b.classList.toggle("blue", n > 0);
    } else {
      const b = q(".join"), g = lv.myGuest;
      b.classList.remove("on", "blue");
      if (lv.publishing || g === "joined" || g === "accepted"){ b.textContent = "⏏"; b.classList.add("on"); b.setAttribute("aria-label", "Leave the stage"); }
      else if (g === "requested"){ b.textContent = "⏳"; b.classList.add("blue"); b.setAttribute("aria-label", "Cancel request"); }
      else { b.textContent = "🙋"; b.setAttribute("aria-label", "Ask to join"); }
    }
    q(".lv-cms").innerHTML = lv.feed.slice(-7).map(c =>
      c.kind === "join" ? `<div class="j"><b>${E(c.user.name)}</b> joined</div>` :
      c.kind === "request" ? `<div class="g"><b>${E(c.user.name)}</b> wants to join 🙋</div>` :
      c.kind === "guest" ? `<div class="g"><b>${E(c.user.name)}</b> is now in the live 🎥</div>` :
      `<div><b>${E(c.user.name)}</b>  ${E(c.body)}</div>`).join("");
  }
  setInterval(() => {
    if (!lv || !lv.t0) return;
    const el = document.querySelector("#lv-ui .lv-tm"); if (!el) return;
    const s = Math.floor((Date.now() - lv.t0) / 1000);
    el.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + (lv.hearts ? "  ❤ " + lv.hearts : "");
  }, 1000);
  window.lvClose = function(msg, quiet){
    if (!lv) return;
    if (!msg && !quiet){
      if (lv.host && lv.started && !confirm("End your live?")) return;
      if (!lv.host && lv.publishing && !confirm("Leave this live? You are in it as a guest. Your camera goes off.")) return;
    }
    const l = lv; lv = null;
    clearTimeout(l.tickT); clearInterval(l.listT); clearTimeout(l.hT);
    if (l.hb && l.id && !l.host) api({ action: "heart", liveId: l.id, count: l.hb }).catch(() => {});
    if (l.id) api({ action: l.host ? "end" : "leave", liveId: l.id }).catch(() => {});
    try { if (l.pc) l.pc.close(); } catch (e) {}
    try { if (l.stream) l.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    const u = document.getElementById("lv-ui"); if (u) u.remove();
    closeSheet();
    document.documentElement.style.overscrollBehavior = ""; document.body.style.overscrollBehavior = "";
    if (msg) alert(msg);
    else if (l.host && l.started && !quiet) alert("Live ended · " + (l.peak || 0) + " watched at most · " + (l.hearts || 0) + " ❤");
    loadLives();
  };
})();
