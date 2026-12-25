/* Circle helpers. Parts 1-4 only run inside the Android APK; part 0 (call screen look) runs everywhere.
   1) Back button: remembers in-app page changes so Android Back goes to the previous page.
   2) Pull-to-refresh: tells the APK whether the scrolled area is at its top.
   3) Push: gets the Firebase (FCM) token and saves it in Supabase.
   7) Self-view box can be dragged anywhere on the call screen (this page only). */

/* ---------- 0: call screen look (web app + APK) and "caller cancelled" push ---------- */
(function () {
  /* style: big avatar ring, Decline/Accept buttons, own camera full-screen while ringing */
  const css = `
#call-ui .cl-title{font-size:22px;font-weight:600;margin-bottom:18px;letter-spacing:.3px}
#call-ui.cl-on .cl-title{display:none}
#call-ui .cl-mid .av{width:176px;height:176px;font-size:60px;box-shadow:0 0 0 5px rgba(96,140,255,.95),0 0 0 11px rgba(120,110,255,.28),0 0 44px 12px rgba(110,100,255,.55)}
#call-ui .cl-name{font-size:34px}
#call-ui .cl-st{font-size:18px;opacity:.85}
#call-ui .cl-w{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:15px}
#call-ui.cl-in .cl-btns{justify-content:space-between;padding:0 44px 64px}
#call-ui.cl-in .cl-b{width:78px;height:78px}
#call-ui.cl-in .cl-b.red{box-shadow:0 0 26px rgba(229,51,75,.6)}
#call-ui.cl-in .cl-b.grn{box-shadow:0 0 26px rgba(31,180,90,.65)}
#call-ui.cl-vid:not(.cl-on):not(.cl-in) .cl-lv{inset:0;right:0;top:0;width:100%;height:100%;border-radius:0;border:0}
#call-ui.cl-vid:not(.cl-on):not(.cl-in) .cl-mid{z-index:4;justify-content:flex-start;flex:0;align-self:flex-start;align-items:flex-start;text-align:left;padding-top:calc(env(safe-area-inset-top,0px) + 20px)}
#call-ui.cl-vid:not(.cl-on):not(.cl-in) .cl-mid .av{display:none}
#call-ui.cl-vid:not(.cl-on):not(.cl-in) .cl-btns{z-index:5}
#call-ui:not(.cl-vid){background:#0d0d12!important}
#call-ui:not(.cl-vid)::after{content:"";position:absolute;left:0;right:0;bottom:0;height:200px;pointer-events:none;z-index:0;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 200' preserveAspectRatio='none'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' x2='1'%3E%3Cstop offset='0' stop-color='%2335D4FF'/%3E%3Cstop offset='1' stop-color='%23B04DFF'/%3E%3C/linearGradient%3E%3ClinearGradient id='f' x1='0' y1='0' x2='0' y2='1'%3E%3Cstop offset='0' stop-color='%233B3BFF' stop-opacity='0'/%3E%3Cstop offset='1' stop-color='%233B3BFF' stop-opacity='.35'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M0 120 C100 30 180 190 280 110 C340 60 380 70 400 44 L400 200 L0 200Z' fill='url(%23f)'/%3E%3Cpath d='M0 120 C100 30 180 190 280 110 C340 60 380 70 400 44' fill='none' stroke='url(%23g)' stroke-width='3'/%3E%3Cpath d='M0 144 C120 60 220 200 310 124 C360 82 390 96 400 80' fill='none' stroke='url(%23g)' stroke-opacity='.5' stroke-width='2'/%3E%3C/svg%3E") bottom/100% 100% no-repeat}
#call-ui .cl-mid,#call-ui .cl-btns{position:relative;z-index:2}
#call-ui .cl-btns{position:absolute!important;z-index:3}
#call-ui:not(.cl-in):not(.cl-vid) .cl-btns{flex-wrap:wrap;row-gap:18px;padding-bottom:46px!important}
#call-ui:not(.cl-in):not(.cl-vid) .cl-btns .cl-w:last-child{flex:0 0 100%}
#call-ui:not(.cl-in):not(.cl-vid) .cl-btns .cl-w:last-child .cl-b{width:80px!important;height:80px!important;box-shadow:0 0 28px rgba(229,51,75,.65)!important}
#call-ui:not(.cl-in):not(.cl-vid) .cl-btns .cl-w:last-child .cl-b svg{width:34px;height:34px}
#call-ui .cl-title{text-align:center;font-size:26px;font-weight:500;margin-bottom:18px}
`;
  try {
    const st = document.createElement("style");
    st.id = "cl-style2";
    st.textContent = css;
    document.head.appendChild(st);
  } catch (e) {}

  /* after the call screen is drawn: mark incoming, add the "Incoming Call" title */
  if (typeof window.drawCall === "function") {
    const origDraw = window.drawCall;
    window.drawCall = function () {
      const r = origDraw.apply(this, arguments);
      try {
        const ui = document.getElementById("call-ui");
        if (ui && typeof call !== "undefined" && call && call.state === "calling" && !ui.classList.contains("cl-vid")) {
          const mid0 = ui.querySelector(".cl-mid");
          if (mid0 && !mid0.querySelector(".cl-title")) {
            const t0 = document.createElement("div");
            t0.className = "cl-title";
            t0.textContent = "📞 Calling…";
            mid0.insertBefore(t0, mid0.firstChild);
          }
        }
        if (ui && typeof call !== "undefined" && call && call.state === "incoming") {
          ui.classList.add("cl-in");
          const mid = ui.querySelector(".cl-mid");
          if (mid && !mid.querySelector(".cl-title")) {
            const t = document.createElement("div");
            t.className = "cl-title";
            t.textContent = "🔔 Incoming Call";
            mid.insertBefore(t, mid.firstChild);
          }
        }
      } catch (e) {}
      return r;
    };
  }

  /* when the caller gives up (or nobody answers), tell the other phone to stop ringing */
  if (typeof window.endCall === "function") {
    const origEnd = window.endCall;
    window.endCall = function (why, fromRemote) {
      let c = null;
      try { c = (typeof call !== "undefined") ? call : null; } catch (e) {}
      const wasCalling = !!(c && !c.ended && c.caller && c.state === "calling" && !fromRemote);
      const wasNat = !!(c && c.nat);
      /* answered from outside the app: cover the home page, finish the call, then leave straight away */
      let cov = null;
      if (wasNat) {
        try {
          cov = document.createElement("div");
          cov.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:linear-gradient(180deg,#0e3fd6,#2c2bc9 40%,#140f6b)";
          document.body.appendChild(cov);
        } catch (e) {}
      }
      const r = origEnd.apply(this, arguments);
      try { if (window.CircleNative && window.CircleNative.resetAudio) window.CircleNative.resetAudio(); } catch (e) {}
      if (wasNat) {
        try { if (window.CircleNative && window.CircleNative.toBackground) window.CircleNative.toBackground(); } catch (e) {}
        setTimeout(function () { try { if (cov) cov.remove(); } catch (e) {} }, 1500);
      }
      return r;
    };
  }
})();

/* ---------- 1 + 2: back button and scroll position ---------- */
(function () {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;

  /* Back button: every go(...) call adds a browser-history entry */
  if (false) { /* switched off: app.js keeps its own history now (navTo); this old copy sent every Back to Home */
    const origGo = window.go;
    let last = JSON.stringify(["home"]);
    let popping = false;
    try { history.replaceState({ g: ["home"] }, ""); } catch (e) {}

    window.go = function () {
      const args = Array.prototype.slice.call(arguments);
      const r = origGo.apply(this, args);
      if (!popping) {
        const k = JSON.stringify(args);
        if (k !== last) {
          last = k;
          try { history.pushState({ g: args }, ""); } catch (e) {}
        }
      }
      return r;
    };

    window.addEventListener("popstate", function (e) {
      const g = (e.state && e.state.g) || ["home"];
      popping = true;
      last = JSON.stringify(g);
      try { origGo.apply(null, g); } catch (err) {}
      popping = false;
    });
  }

  /* Pull-to-refresh: report if the area under the finger is scrolled down */
  let target = null;
  function atTop(el) {
    /* the live screen fills the whole screen: swiping down there means "the live before", never a refresh */
    if (document.getElementById("lv-ui")) return false;
    /* dragging the caller-song bar is never a refresh */
    if (el && el.closest && el.closest(".cs-bar")) return false;
    /* the touched post or row may have been redrawn (feed / live row refresh) and is no longer on the page:
       then its scrolled parents cannot be found, so also check the main page box itself */
    if (el && !el.isConnected) el = null;
    for (; el && el !== document.documentElement; el = el.parentElement) {
      if (el.scrollTop > 0) return false;
    }
    const m = document.getElementById("main");
    if (m && m.scrollTop > 0) return false;
    const se = document.scrollingElement;
    return !(se && se.scrollTop > 0);
  }
  /* a drag that STARTED scrolled down never counts as "at the top", even when the page reaches the top mid-drag:
     otherwise pulling the feed back up and then pulling a bit more starts a refresh */
  let startTop = true, touching = false;
  function report() {
    try { if (window.CircleNative) window.CircleNative.setTop(touching ? (startTop && atTop(target)) : atTop(target)); } catch (e) {}
  }
  document.addEventListener("touchstart", function (e) { target = e.target; touching = true; startTop = atTop(target); report(); }, { passive: true, capture: true });
  document.addEventListener("touchend", function () { touching = false; }, { passive: true, capture: true });
  document.addEventListener("touchcancel", function () { touching = false; }, { passive: true, capture: true });
  document.addEventListener("scroll", report, { passive: true, capture: true });
})();

/* ---------- 3: push notifications ---------- */
(function () {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;
  const PN = cap.Plugins && cap.Plugins.PushNotifications;
  if (!PN) return;

  let started = false, token = null, saved = "", fails = 0;

  function warn(msg) {
        try { console.warn(msg); } catch (e) {}
  }

  async function saveToken() {
    if (!token || typeof me === "undefined" || !me) return;
    const key = me.id + ":" + token;
    if (saved === key) return;
    const { error } = await sb.rpc("save_push_sub", { p_endpoint: "fcm:" + token, p_p256dh: "fcm", p_auth: "fcm" });
    if (error) return warn("Notification setup failed: " + error.message);
    saved = key;
  }

  function onTap(action) {
    try {
      const d = (action && action.notification && action.notification.data) || {};
      const f = d.sender || d.from;
      if (f && typeof openChat === "function") openChat(f);
    } catch (e) {}
  }

  async function start() {
    if (started || typeof me === "undefined" || !me) return;
    started = true;
    try {
      try {
        await PN.createChannel({ id: "messages", name: "Messages", description: "New messages", importance: 4, visibility: 1, vibration: true });
        await PN.createChannel({ id: "calls", name: "Calls", description: "Incoming calls", importance: 5, visibility: 1, vibration: true });
      } catch (e) {}
      let p = await PN.checkPermissions();
      if (p.receive === "prompt" || p.receive === "prompt-with-rationale") p = await PN.requestPermissions();
      if (p.receive !== "granted") return;
      await PN.addListener("registration", t => { token = t.value; saveToken(); });
      await PN.addListener("registrationError", e => warn("Notification registration failed"));
      await PN.addListener("pushNotificationActionPerformed", onTap);
      await PN.register();
    } catch (e) {
      if (++fails < 3){ started = false; }
      warn("Notification setup error");
    }
  }

  /* wait until the user is logged in, then set up; also re-save if the account changes */
  setInterval(() => { start(); saveToken(); }, 3000);
})();

/* ---------- 4: answer a call from the native full-screen ringing screen ---------- */
(function () {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;
  let cfg = "", pending = "", coverAt = 0, booted = "";
  let tickN = 0, lastContacts = "", lastTok = "";

  /* Build the incoming call straight from the push data (caller id, name, photo) instead of waiting for the
     caller's next "ring" signal, wait until our own channel is joined, then accept. */
  async function bootFromPush(pid) {
    booted = pid;
    return; /* the web call screen is not used in the Android app: native call engine only */
    const N = window.CircleNative;
    let info = {};
    try { info = JSON.parse(N.getPendingInfo()); } catch (e) { return; }
    if (!info.callerId || info.callId !== pid) return;           /* old push without caller data: the ring signal path below handles it */
    if (typeof call !== "undefined" && call) return;             /* the ring signal already built it */
    seenCalls.add(pid);
    let nm = info.name, av = info.avatar || "";
    if (!nm || nm === "Circle") {                                /* the push had no name: use the saved profile */
      const pc = (window.profCache || {})[info.callerId];
      if (pc && pc.name) { nm = pc.name; av = av || pc.avatar_url || ""; }
    }
    call = newCall(info.callerId, { id: info.callerId, name: nm || "Circle", avatar_url: av },
      info.kind === "video" ? "video" : "audio", false, pid);
    call.nat = true;
    ensureIce();
    peerChannel(info.callerId);
    sendSig(info.callerId, { type: "ringing", callId: pid, pre: true });   /* tell the caller now, so it builds its offer while we open mic/camera */
    drawCall();
    if (!nm || nm === "Circle") {
      try {
        sb.from("profiles").select("id,name,avatar_url").eq("id", info.callerId).maybeSingle().then(function (r) {
          if (r && r.data && call && call.id === pid) {
            call.u = r.data;
            const el = document.querySelector("#call-ui .cl-name");
            if (el) el.textContent = r.data.name;
          }
        }, function () {});
      } catch (x) {}
    }
    if (!call || call.id !== pid) return;                        /* caller cancelled meanwhile */
    try { N.clearPendingAccept(); } catch (e) {}
    acceptCall();
  }

  setInterval(function () {
    try {
      const N = window.CircleNative;
      if (!N) return;
      /* give the app what it needs to say "declined" from the ringing screen */
      if (typeof me !== "undefined" && me && typeof sb !== "undefined" && sb && sb.supabaseUrl && sb.supabaseKey) {
        const k = me.id + "|" + sb.supabaseKey;
        if (k !== cfg) { cfg = k; N.saveConfig(sb.supabaseUrl, sb.supabaseKey, me.id); }
      }
      if (typeof me !== "undefined" && me && typeof callCh !== "undefined" && !callCh && typeof callsInit === "function") callsInit();
      /* every ~3s: hand the phone the names/photos it needs and a fresh login token (so it can show the caller's name) */
      if (tickN++ % 20 === 0 && typeof me !== "undefined" && me) {
        if (N.saveContacts && window.profCache) {
          const pc = window.profCache, m = {};
          Object.keys(pc).forEach(function (id) { const p = pc[id]; if (p && p.name && p.name !== "…") m[id] = { n: p.name, a: p.avatar_url || "" }; });
          const js = JSON.stringify(m);
          if (js !== lastContacts) { lastContacts = js; N.saveContacts(js); }
        }
        if (N.saveToken && typeof sb !== "undefined" && sb) {
          sb.auth.getSession().then(function (r) {
            const t = r && r.data && r.data.session && r.data.session.access_token;
            if (t && t !== lastTok) { lastTok = t; N.saveToken(t); try { if (N.setSession) N.setSession(JSON.stringify(r.data.session)); } catch (e) {} }
          }, function () {});
        }
      }
      /* declined / cancelled on the native ringing screen while the page was asleep: drop the leftover in-app call */
      if (typeof call !== "undefined" && call && !call.caller && !call.nat && call.state === "incoming" && N.isCallDone && N.isCallDone(call.id)) {
        endCall("remote", true);
      }
      if (!N.getPendingAccept) return;
      const pid = N.getPendingAccept();
      /* answered on the lock screen: the APK already shows a "Connecting" cover; remove it once the call screen is up */
      if (pid) { pending = pid; coverAt = coverAt || Date.now(); }
      if (pid && booted !== pid && N.getPendingInfo && typeof me !== "undefined" && me && typeof callCh !== "undefined" && callCh) bootFromPush(pid);
      if (pid) { try { N.clearPendingAccept(); } catch (e) {} } /* no web call answer inside the app */
      if (pending) {
        /* hide the native "Connecting…" cover as soon as Accept is handled (the call screen shows its own connecting state, with the self-view) */
        const up = typeof call !== "undefined" && call && call.id === pending && (call.state !== "incoming" || call.accepting);
        if (up) { setTimeout(function () { try { N.callUp(); } catch (e) {} }, 120); pending = ""; coverAt = 0; }   /* let the call screen paint first */
        else if (Date.now() - coverAt > 25000) { try { N.callUp(); } catch (e) {} pending = ""; coverAt = 0; }
      }
    } catch (e) {}
  }, 100);
})();

/* ---------- 5: one-time "allow the call screen" setup (Redmi / Xiaomi and Android 14+ block it by default) ---------- */
(function () {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;
  const LS = "circle_callperm_v1";
  let shown = false;

  function perms() {
    try { return JSON.parse(window.CircleNative.callPerms()); } catch (e) { return null; }
  }
  function ls(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {}
    return null;
  }
  function steps(p) {
    const s = [];
    if (!p.fs) s.push(["fullscreen", "Full-screen notifications", "Lets the call screen open over the lock screen."]);
    if (!p.ov) s.push(["overlay", "Display over other apps", "Lets the call screen pop up when the app is closed."]);
    if (p.mi) s.push(["xiaomi", "Redmi / Xiaomi permissions", "Turn ON: Show on lock screen, and Display pop-up windows while running in the background."]);
    if (!p.bat) s.push(["battery", "Allow background activity", "Stops the phone from killing Circle, so calls always ring."]);
    return s;
  }

  function close() {
    const d = document.getElementById("cp-dlg");
    if (d) d.remove();
    shown = false;
  }

  function render() {
    const p = perms();
    if (!p) return;
    const list = steps(p);
    let d = document.getElementById("cp-dlg");
    if (!list.length) { if (d) close(); return; }
    if (!d) {
      d = document.createElement("div");
      d.id = "cp-dlg";
      d.style.cssText = "position:fixed;inset:0;z-index:99999;background:rgba(10,14,40,.72);display:flex;align-items:center;justify-content:center;padding:20px;font-family:inherit";
      document.body.appendChild(d);
    }
    d.innerHTML = '<div style="background:#fff;color:#111;border-radius:20px;max-width:420px;width:100%;padding:20px;max-height:90vh;overflow:auto">' +
      '<div style="font-size:20px;font-weight:700;margin-bottom:6px">Turn on the call screen</div>' +
      '<div style="font-size:14px;opacity:.75;margin-bottom:14px">So calls ring like WhatsApp, even when the phone is locked. Tap each button and switch the permission ON, then come back.</div>' +
      list.map(function (x) {
        return '<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid #eee">' +
          '<div style="flex:1"><div style="font-weight:600;font-size:15px">' + x[1] + '</div><div style="font-size:12.5px;opacity:.7">' + x[2] + '</div></div>' +
          '<button data-cp="' + x[0] + '" style="background:#0B3DD8;color:#fff;border:0;border-radius:12px;padding:10px 14px;font-weight:600">Open</button></div>';
      }).join("") +
      '<div style="display:flex;gap:10px;margin-top:14px"><button id="cp-later" style="flex:1;background:#eef;border:0;border-radius:12px;padding:12px;font-weight:600">Later</button>' +
      '<button id="cp-done" style="flex:1;background:#1FB45A;color:#fff;border:0;border-radius:12px;padding:12px;font-weight:600">Done</button></div></div>';
    d.querySelectorAll("[data-cp]").forEach(function (b) {
      b.onclick = function () { try { window.CircleNative.openCallSetting(b.getAttribute("data-cp")); } catch (e) {} };
    });
    d.querySelector("#cp-later").onclick = function () { ls(LS, "later:" + Date.now()); close(); };
    d.querySelector("#cp-done").onclick = function () { ls(LS, "done"); close(); };
  }

  /* open it by hand any time from the console / a settings button: openCallSetup() */
  window.openCallSetup = function () { shown = true; render(); };

  setInterval(function () {
    try {
      if (typeof me === "undefined" || !me || !window.CircleNative || !window.CircleNative.callPerms) return;
      if (shown) { render(); return; }  /* refresh after the user comes back from Settings */
      const v = ls(LS) || "";
      /* "Done" only counts while the permissions really are on: if one is still off, ask again (at most once a day) */
      if (v === "done") {
        const p = perms();
        if (!p || (p.fs && p.ov && p.bat)) return;
        ls(LS, "later:" + Date.now());
        shown = true; render(); return;
      }
      if (v.indexOf("later:") === 0 && Date.now() - Number(v.slice(6)) < 86400000) return;
      if (typeof call !== "undefined" && call) return;
      if (window.CircleNative.getPendingAccept()) return;
      shown = true;
      render();
    } catch (e) {}
  }, 2500);
})();

/* ---------- 6: cold start: tell the APK the page is up, so it can remove its launch cover ---------- */
(function () {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return;
  let done = false;
  function ready() {
    if (done) return;
    done = true;
    try { window.CircleNative && window.CircleNative.appReady && window.CircleNative.appReady(); } catch (e) {}
  }
  const t = setInterval(function () {
    const a = document.getElementById("app"), l = document.getElementById("auth");
    if ((a && !a.classList.contains("hidden")) || (l && !l.classList.contains("hidden"))) { clearInterval(t); setTimeout(ready, 80); }
  }, 60);
  setTimeout(function () { clearInterval(t); ready(); }, 5000);
})();

/* ---------- v16: eye button on every password box (web app + APK) ---------- */
(function () {
  const OPEN = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const SHUT = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>';
  const eyes = [];
  function place(e) {
    const inp = e.inp, b = e.btn;
    if (!document.body.contains(inp)) { b.remove(); return false; }
    if (!inp.offsetParent || inp.offsetWidth === 0) { b.style.display = "none"; return true; }
    b.style.display = "flex";
    b.style.top = Math.round(inp.offsetTop + (inp.offsetHeight - 36) / 2) + "px";
    b.style.left = Math.round(inp.offsetLeft + inp.offsetWidth - 42) + "px";
    return true;
  }
  function wire(inp) {
    if (inp.dataset.eye) return;
    const par = inp.parentElement;
    if (!par) return;
    inp.dataset.eye = "1";
    if (getComputedStyle(par).position === "static") par.style.position = "relative";
    inp.style.paddingRight = "46px";
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", "Show or hide password");
    b.style.cssText = "position:absolute;width:36px;height:36px;display:flex;align-items:center;justify-content:center;padding:0;margin:0;border:0;background:transparent;color:#8a90a8;cursor:pointer;z-index:5;-webkit-tap-highlight-color:transparent";
    b.innerHTML = OPEN;
    b.addEventListener("mousedown", ev => ev.preventDefault());
    b.addEventListener("click", () => {
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      b.innerHTML = show ? SHUT : OPEN;
      try { inp.focus(); const n = inp.value.length; inp.setSelectionRange(n, n); } catch (x) {}
    });
    par.appendChild(b);
    const e = { inp, btn: b };
    eyes.push(e);
    place(e);
  }
  function scan() { document.querySelectorAll('input[type="password"]').forEach(wire); }
  function sync() {
    for (let i = eyes.length - 1; i >= 0; i--) if (!place(eyes[i])) eyes.splice(i, 1);
  }
  scan();
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(sync, 400);
  window.addEventListener("resize", sync);
})();

/* ---------- v16: APK update prompt (asks Circle's own site for the newest version; GitHub only as a backup) ---------- */
(function () {
  const REPO = "amila19ruwan-bot/circle";
  const SITE = "https://circle-indol-tau.vercel.app/api/version";
  let lastOk = 0, tries = 0, timer = null;
  /* the banner stays until the app is actually updated (no "Later"); Update downloads and installs inside the app */
  function banner(latest, url) {
    const N = window.CircleNative;
    if (document.getElementById("upd-bar")) return;
    const d = document.createElement("div");
    d.id = "upd-bar";
    d.style.cssText = "position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 92px);z-index:99998;display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:16px;background:#1d2a8f;color:#fff;box-shadow:0 8px 28px rgba(20,30,120,.45);font:500 15px system-ui,sans-serif";
    d.innerHTML = '<span id="upd-txt" style="flex:1">A new version of Circle is available</span>' +
      '<button id="upd-go" style="border:0;border-radius:12px;padding:9px 16px;background:#fff;color:#1d2a8f;font:600 14px system-ui,sans-serif">Update</button>' +
      '<button id="upd-x" aria-label="Close" style="border:0;background:transparent;color:#fff;font:700 20px system-ui,sans-serif;padding:0 4px">×</button>';
    document.body.appendChild(d);
    /* close: this version stays hidden for 6 hours; a newer one shows at once */
    document.getElementById("upd-x").onclick = () => {
      try { localStorage.setItem("circle_upd_hide", JSON.stringify({ v: latest, until: Date.now() + 6 * 3600000 })); } catch (e) {}
      d.remove();
    };
    document.getElementById("upd-go").onclick = async () => {
      const b = document.getElementById("upd-go"), t = document.getElementById("upd-txt");
      try {
        if (N && N.installUpdate) {
          /* start one download only; the button stays disabled until the download has finished */
          let busy = false; try { busy = !!(N.isUpdating && N.isUpdating()); } catch (e) {}
          b.disabled = true; b.textContent = "Please wait…";
          t.textContent = "Please wait… the update is getting ready";
          /* the bar may have been on the screen for a while: always install the newest one there is now */
          if (!busy) { try { url = (await newest()).url; } catch (e) {} N.installUpdate(url); }
          const poll = setInterval(() => {
            let on = false; try { on = !!(N.isUpdating && N.isUpdating()); } catch (e) {}
            if (on || !document.getElementById("upd-go")) return;
            clearInterval(poll);
            b.disabled = false; b.textContent = "Update";
            t.textContent = "A new version of Circle is available";
          }, 1500);
        } else if (N && N.openUrl) {
          N.openUrl(url);
        }
      } catch (e) {}
    };
  }
  function installed() { const N = window.CircleNative; try { return N && N.getVersionCode && N.openUrl ? Number(N.getVersionCode()) || 0 : 0; } catch (e) { return 0; } }
  async function ask(url, opt) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 10000);
    try { const r = await fetch(url, Object.assign({ signal: c.signal }, opt)); if (!r.ok) throw new Error("answer " + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  /* { version, url } of the newest app; throws when neither place answers */
  async function newest() {
    try { const j = await ask(SITE); if (Number(j.version) > 0 && /^https:\/\/github\.com\//.test(j.url)) return { version: Number(j.version), url: j.url }; } catch (e) {}
    const j = await ask("https://api.github.com/repos/" + REPO + "/releases/latest", { headers: { Accept: "application/vnd.github+json" } });
    const m = /^apk-(\d+)$/.exec(j.tag_name || "");
    if (!m) throw new Error("no release");
    return { version: Number(m[1]), url: "https://github.com/" + REPO + "/releases/download/" + j.tag_name + "/Circle.apk" };
  }
  function hidden(v) { try { const h = JSON.parse(localStorage.getItem("circle_upd_hide") || "null"); return !!h && h.v >= v && Date.now() < h.until; } catch (e) { return false; } }
  async function check() {
    const cur = installed();
    if (!cur || document.hidden || Date.now() - lastOk < 15 * 60000) return;
    clearTimeout(timer);
    try {
      const n = await newest();
      lastOk = Date.now(); tries = 0;
      if (n.version > cur && !hidden(n.version)) banner(n.version, n.url);
    } catch (e) { if (++tries <= 10) timer = setTimeout(check, 60000); } /* no answer: again in a minute */
  }
  /* Settings > Check for a new version */
  window.circleInstalled = installed;
  window.circleCheckUpdate = async function () {
    const cur = installed(), n = await newest();
    lastOk = Date.now();
    if (n.version > cur) { try { localStorage.removeItem("circle_upd_hide"); } catch (e) {} banner(n.version, n.url); }
    return { cur, latest: n.version };
  };
  setTimeout(check, 4000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { tries = 0; setTimeout(check, 1500); } });
})();

/* ---------- 7: self-view box can be dragged anywhere on the call screen (this page only) ---------- */
(function () {
  let drag = null;
  let saved = null;               /* {x, y} remembered for the current call only */

  function ui() { return document.getElementById("call-ui"); }
  function selfBox() { const u = ui(); return u ? u.querySelector(".cl-lv") : null; }
  function connected(u) { return !!(u && u.classList.contains("cl-on")); }

  function place(el, x, y) {
    const u = ui();
    if (!u) return;
    const W = u.clientWidth, H = u.clientHeight;
    const w = el.offsetWidth, h = el.offsetHeight;
    x = Math.max(4, Math.min(x, W - w - 4));
    y = Math.max(4, Math.min(y, H - h - 4));
    el.style.position = "absolute";
    el.style.left = x + "px";
    el.style.top = y + "px";
    el.style.right = "auto";
    el.style.bottom = "auto";
    el.style.margin = "0";
    el.style.touchAction = "none";
    el.style.zIndex = "6";
  }

  document.addEventListener("pointerdown", function (e) {
    const u = ui();
    const el = e.target && e.target.closest ? e.target.closest("#call-ui .cl-lv") : null;
    if (!el || !connected(u)) return;
    /* tell the APK "not at top", so the pull-to-refresh does not start while the box is dragged */
    try { if (window.CircleNative && window.CircleNative.setTop) window.CircleNative.setTop(false); } catch (x) {}
    const r = el.getBoundingClientRect();
    const ur = u.getBoundingClientRect();
    drag = { el: el, dx: e.clientX - r.left, dy: e.clientY - r.top, ux: ur.left, uy: ur.top };
    try { el.setPointerCapture(e.pointerId); } catch (x) {}
    e.preventDefault();
  }, { passive: false });

  document.addEventListener("pointermove", function (e) {
    if (!drag) return;
    const x = e.clientX - drag.dx - drag.ux;
    const y = e.clientY - drag.dy - drag.uy;
    place(drag.el, x, y);
    saved = { x: parseFloat(drag.el.style.left), y: parseFloat(drag.el.style.top) };
  });

  function endDrag() { drag = null; }
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);

  /* keep the box where the user left it while the call is connected; forget it when the call ends */
  setInterval(function () {
    const u = ui(), el = selfBox();
    if (!u || !el) return;
    if (!connected(u)) { saved = null; return; }
    if (saved && !drag) place(el, saved.x, saved.y);
  }, 300);
})();
