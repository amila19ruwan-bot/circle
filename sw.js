const CACHE = "circle-v144";
const CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";
/* everything the first screen needs, saved on the phone so the app opens without waiting for the network */
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png",
  "style.css?v=26", "style-v34.css?v=68", "reels.css?v=30",
  "i18n.js?v=11", "songbar.js?v=2", "offline.js?v=1", "app.js?v=100", "reels.js?v=36", "calls.js?v=100", "groupcall.js?v=7", "live.js?v=9", "native-push.js?v=28"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(
    SHELL.map(u => fetch(u, { cache: "reload" }).then(r => r.ok && c.put(u, r)).catch(() => {}))
      .concat(fetch(new Request(CDN, { mode: "no-cors" })).then(r => c.put(CDN, r)).catch(() => {}))
  )));
  self.skipWaiting();
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== "circle-data" /* saved pages, see offline.js */).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const u = new URL(req.url);
  const same = u.origin === location.origin;
  const cdn = u.hostname === "cdn.jsdelivr.net" || u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com";
  /* photos never change under the same address: the copy the phone already has is used, also without internet */
  if (!same && !cdn && req.destination === "image" && /^https:/.test(req.url)) { e.respondWith(fetch(req, { cache: "force-cache" })); return; }
  if (!same && !cdn) return;
  const page = req.mode === "navigate" || (same && (u.pathname === "/" || u.pathname.endsWith("/index.html")));
  if (page) {
    /* the page itself: fresh from the network when it answers fast, otherwise the saved copy (so a slow network never blocks opening) */
    /* network first so a new version shows at once; the saved copy only when the network fails or takes over 4 s */
    const net = fetch(req, { cache: "no-store" }).then(res => { if (res && res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(req, cp)); } return res; });
    const wait = new Promise(r => setTimeout(() => r(null), 4000));
    e.respondWith(Promise.race([net.catch(() => null), wait]).then(res => res || caches.match(req, { ignoreSearch: true }).then(hit => hit || net)));
    return;
  }
  /* scripts, styles, fonts, icons: saved copy at once, refreshed quietly in the background */
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(res => {
      if (res && (res.ok || res.type === "opaque")) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(req, cp)); }
      return res;
    }).catch(() => null);
    return hit || net.then(r => r || Response.error());
  }));
});

/* v30: Web Push. Shows a notification when a message arrives and the app is not open. Call web notifications are disabled. */
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) {}
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (wins.some(w => w.visibilityState === "visible")) return; /* app is on screen: in-app tone/ring handles it */
    const call = d.kind === "call";
    if (call) return; /* call web notification එක පෙන්නන්න එපා */
    await self.registration.showNotification(d.title || "Circle", {
      body: d.body || "",
      tag: d.tag || "circle",
      icon: "icon-192.png",
      badge: "icon-192.png",
      vibrate: call ? [400, 200, 400, 200, 400] : [150, 80, 150],
      renotify: true,
      requireInteraction: call,
      data: { url: d.url || "./" }
    });
  })());
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) { if ("focus" in w) return w.focus(); }
    return self.clients.openWindow(url);
  })());
});
