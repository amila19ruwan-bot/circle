/* Circle helpers. Parts 1-4 only run inside the Android APK; part 0 (call screen look) runs everywhere.
   1) Back button: remembers in-app page changes so Android Back goes to the previous page.
   2) Pull-to-refresh: tells the APK whether the scrolled area is at its top.
   3) Push: gets the Firebase (FCM) token and saves it in Supabase. */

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
      const r = origEnd.apply(this, arguments);
      if (wasCalling) {
        try { if (typeof pushNotify === "function") pushNotify(c.peer, { kind: "cancel", callId: c.id }); } catch (e) {}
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
  if (typeof window.go === "function") {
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
    for (; el && el !== document.documentElement; el = el.parentElement) {
      if (el.scrollTop > 0) return false;
    }
    const se = document.scrollingElement;
    return !(se && se.scrollTop > 0);
  }
  function report() {
    try { if (window.CircleNative) window.CircleNative.setTop(atTop(target)); } catch (e) {}
  }
  document.addEventListener("touchstart", function (e) { target = e.target; report(); }, { passive: true, capture: true });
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
    try { if (typeof soon === "function") soon(msg); } catch (e) {}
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
  let cfg = "";
  setInterval(function () {
    try {
      const N = window.CircleNative;
      if (!N) return;
      /* give the app what it needs to say "declined" from the ringing screen */
      if (typeof me !== "undefined" && me && typeof sb !== "undefined" && sb && sb.supabaseUrl && sb.supabaseKey) {
        const k = me.id + "|" + sb.supabaseKey;
        if (k !== cfg) { cfg = k; N.saveConfig(sb.supabaseUrl, sb.supabaseKey, me.id); }
      }
      if (!N.getPendingAccept) return;
      const pid = N.getPendingAccept();
      if (pid && typeof call !== "undefined" && call && call.id === pid && call.state === "incoming") {
        N.clearPendingAccept();
        acceptCall();
      }
    } catch (e) {}
  }, 400);
})();
