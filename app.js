window.__t0 = Date.now();
/* inside the Android app? True even when the phone part (CircleNative) was not ready yet as this page loaded */
window.inCircleApp = () => { try { return !!window.CircleNative || !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); } catch (e) { return !!window.CircleNative; } };
/* it only becomes visible to a page that loads after it: load once more, otherwise calls would not work until the next start */
try {
  if (window.CircleNative) sessionStorage.removeItem("circle_nat_reload");
  else if (window.inCircleApp() && !sessionStorage.getItem("circle_nat_reload")){ sessionStorage.setItem("circle_nat_reload", "1"); location.reload(); }
} catch (e) {}
/* the app was opened or came back to the screen less than 5 seconds ago: what arrived meanwhile makes no sound */
let shownAt = window.__t0;
document.addEventListener("visibilitychange", () => { if (!document.hidden) shownAt = Date.now(); });
const justOpened = () => Date.now() - shownAt < 5000;
const SUPABASE_URL = "https://ggdhjgolamlkcubqvwrw.supabase.co";
const SUPABASE_KEY = "sb_publishable_FI4NgKFzyvp1WM_CVHtUjQ_nYHt7hzg";
let recovering = /type=recovery/.test(location.hash);
/* invite link: circle-app.../?inv=<friend id>. Remember who invited this person; the friend request is sent once they are signed in */
(function(){
  try {
    const u = new URL(location.href), inv = u.searchParams.get("inv");
    if (inv && /^[0-9a-f-]{36}$/i.test(inv)) localStorage.setItem("circle_inv", inv.toLowerCase());
    if (u.searchParams.has("inv")){ u.searchParams.delete("inv"); history.replaceState(history.state, "", u.pathname + (u.search || "") + u.hash); }
  } catch (e) {}
})();
const REM_KEY = "circle_remember";
/* "Remember me" ticked = stay logged in on this phone; unticked = log out when the app is closed */
const authStore = {
  getItem: k => { try { return localStorage.getItem(k) ?? sessionStorage.getItem(k); } catch (e) { return null; } },
  /* the login always stays on the phone (no auto log-out when the app closes or updates) */
  setItem: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
  removeItem: k => { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) {} }
};
/* APK: the phone may have refreshed the login while the app was closed (to receive calls).
   Use that newer login, so the page never sends an old, already-used refresh token (which signs the user out). */
(function(){
  try {
    if (!window.CircleNative || !window.CircleNative.getSession) return;
    const ns = window.CircleNative.getSession(); if (!ns) return;
    const n = JSON.parse(ns); if (!n || !n.refresh_token || !n.user) return;
    const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x)) || ("sb-" + new URL(SUPABASE_URL).hostname.split(".")[0] + "-auth-token");
    const w = JSON.parse(localStorage.getItem(k) || "null");
    if (!w) return; /* logged out on purpose: do not log back in */
    if (w.user && w.user.id === n.user.id && (n.expires_at || 0) > (w.expires_at || 0)) localStorage.setItem(k, JSON.stringify(n));
  } catch (e) {}
})();
/* backend moved: drop saved logins that belong to another Supabase project (they can never work here) */
(function(){ try { const mine = "sb-" + new URL(SUPABASE_URL).hostname.split(".")[0] + "-auth-token"; [localStorage, sessionStorage].forEach(st => Object.keys(st).forEach(k => { if (/^sb-.*-auth-token$/.test(k) && k !== mine) st.removeItem(k); })); } catch (e) {} })();
/* APK: the page and the phone each keep a copy of the login. If the page's copy is refused (its refresh token was
   already used by the phone, e.g. around an app update), try the phone's copy before giving up, instead of logging out. */
/* one refresh per refresh token: when several parts of the app ask at the same moment, they all share the same answer.
   (Many refreshes at once made the server say "too many" or "already used", and that logged the user out.) */
const refreshShared = new Map();
function asResponse(o){ return new Response(o.body, { status: o.status, headers: { "Content-Type": "application/json" } }); }
/* "too many requests" or no internet while refreshing is not a real log-out: answer "try again later" so the login is kept */
function retryLater(){ return new Response(JSON.stringify({ error: "retry later" }), { status: 503, headers: { "Content-Type": "application/json" } }); }
async function loginFetch(input, init){
  const url0 = typeof input === "string" ? input : (input && input.url) || "";
  if (!/\/auth\/v1\/token\?grant_type=refresh_token/.test(url0)) return Net.read(input, init);
  let rt = ""; try { rt = JSON.parse((init && init.body) || "{}").refresh_token || ""; } catch (e) {}
  let job = refreshShared.get(rt);
  if (!job){
    if (Net.isBad()) return keepLogin(rt);
    job = refreshOnce(input, init).then(async r => ({ status: r.status, body: await r.text() }));
    refreshShared.set(rt, job);
    const drop = () => { if (refreshShared.get(rt) === job) refreshShared.delete(rt); };
    /* a good answer is kept longer: if it came late, the next question gets it (the old token cannot be used twice) */
    job.then(o => setTimeout(drop, o.status < 300 ? 600000 : 15000), drop);
  }
  let o;
  try { o = await Promise.race([job, Net.wait(Net.isBad() ? 0 : 3000)]); } catch (e) { Net.setBad(); return keepLogin(rt); }
  if (o.late){ Net.slow(); Net.probe(); job.then(() => sb.auth.getSession(), () => {}); return keepLogin(rt); }
  if (o.status === 429 || o.status >= 500) return retryLater();
  return asResponse(o);
}
/* no internet: the login library would otherwise try for half a minute and hold up every page. It gets the same login back,
   already marked as nearly over, so the server is asked again at the next step; nothing new is made up and nobody is logged out */
function keepLogin(rt){
  const s = offlineSession();
  if (!s || s.refresh_token !== rt) return retryLater();
  return new Response(JSON.stringify({ access_token: s.access_token, token_type: "bearer", expires_in: 5, refresh_token: rt, user: s.user, circle_offline: true }), { status: 200, headers: { "Content-Type": "application/json" } });
}
async function refreshOnce(input, init){
  let r;
  r = await fetch(input, init); /* no internet: loginFetch keeps the saved login */
  try {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    if (r.ok || !/\/auth\/v1\/token\?grant_type=refresh_token/.test(url)) return r;
    if (!window.CircleNative || !window.CircleNative.getSession) return r;
    const n = JSON.parse(window.CircleNative.getSession() || "null");
    if (!n || !n.refresh_token || !n.user) return r;
    const sent = JSON.parse((init && init.body) || "{}").refresh_token;
    if (n.refresh_token === sent) return r;
    const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x));
    const w = k ? JSON.parse(localStorage.getItem(k) || "null") : null;
    if (!w || !w.user || w.user.id !== n.user.id) return r; /* only the same person, and never after a deliberate log-out */
    const r2 = await fetch(input, Object.assign({}, init, { body: JSON.stringify({ refresh_token: n.refresh_token }) }));
    return r2.ok ? r2 : r;
  } catch (e) { return r; }
}
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storage: authStore, persistSession: true, autoRefreshToken: true }, global: { fetch: loginFetch } });
/* APK: every time the page gets a new login, give the phone the same one at once (not a minute later),
   so the phone never keeps an old, already-used refresh token */
sb.auth.onAuthStateChange((ev, s) => {
  if (ev === "SIGNED_OUT" && me && !leaving) return location.reload(); /* the login is really over: show the login page */
  if (!s || s.circle_offline || (ev !== "TOKEN_REFRESHED" && ev !== "SIGNED_IN")) return;
  try { if (window.CircleNative && window.CircleNative.setSession) window.CircleNative.setSession(JSON.stringify(s)); } catch (e) {}
});
/* deliberate log-out: the phone forgets its copy of the login too (otherwise an old copy could come back later) */
function nativeForget(){ try { if (window.CircleNative && window.CircleNative.clearSession) window.CircleNative.clearSession(); } catch (e) {} }
let leaving = false; /* logging out on purpose */
const RECENT_KEY = "circle_recent";
/* the saved login from storage, used only when the server cannot be reached (e.g. no internet) */
function offlineSession(){
  try {
    const key = Object.keys(localStorage).find(k => /^sb-.*-auth-token$/.test(k));
    if (!key) return null;
    const raw = localStorage.getItem(key) || sessionStorage.getItem(key);
    const s = raw ? JSON.parse(raw) : null;
    return s && s.user ? s : null;
  } catch (e) { return null; }
}
function recentMap(){ try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "{}") || {}; } catch (e) { return {}; } }
function touchRecent(id){ try { const r = recentMap(); r[id] = Date.now(); localStorage.setItem(RECENT_KEY, JSON.stringify(r)); } catch (e) {} }
const BUCKET = "post-images";
/* photos, voice notes and videos go to Cloudflare R2 (through the r2-upload function).
   If R2 is not set up yet, the file goes to Supabase storage as before, so uploads never break. */
async function uploadMedia(bucket, path, blob, contentType){
  try {
    const { data, error } = await sb.functions.invoke("r2-upload", { body: { key: path, contentType } });
    if (!error && data && data.uploadUrl){
      const r = await fetch(data.uploadUrl, { method: "PUT", headers: { "Content-Type": contentType }, body: blob });
      if (r.ok) return data.publicUrl;
    }
  } catch (e) { /* fall back below */ }
  const { error: ue } = await sb.storage.from(bucket).upload(path, blob, { contentType, cacheControl: "31536000" });
  if (ue) throw ue;
  return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

let me = null, tab = "home", signup = false;
const TABS = ["home","friends","reels","market","me"];
const VERIFIED = ["circle"]; /* names that get the blue tick */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const COLORS = ["radial-gradient(circle at 30% 25%,#4C8DFF,#1747D9 75%)","radial-gradient(circle at 30% 25%,#8E7BFF,#4A35D8 75%)","radial-gradient(circle at 30% 25%,#38BDF8,#1B6BEA 75%)","radial-gradient(circle at 30% 25%,#B26BFF,#6A3AE0 75%)","radial-gradient(circle at 30% 25%,#5B9BFF,#2A4FD6 75%)","radial-gradient(circle at 30% 25%,#7A8CFF,#3B3FD0 75%)"];
function avatar(name, big, url, uid){
  const n = name || "?";
  const cls = "av " + (big === "xl" ? "xl" : big ? "lg" : "") + (uid ? " lnk" : "");
  const click = uid ? ` onclick="openProfile('${uid}')"` : "";
  if (url) return `<img class="${cls}" src="${esc(url)}" alt="${esc(n)}"${click}>`;
  let h = 0; for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) % 997;
  const ini = n.trim().split(/\s+/).slice(0,2).map(w => w[0]).join("").toUpperCase();
  return `<div class="${cls}" style="background:${COLORS[h % COLORS.length]}"${click}>${esc(ini)}</div>`;
}
function ago(t){
  const s = (Date.now() - new Date(t)) / 1000;
  if (s < 60) return "Just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  return Math.floor(s / 86400) + " d ago";
}

/* ---------- auth ---------- */
function setAuthMode(s){
  signup = s;
  $("a-name").classList.toggle("hidden", !signup);
  $("a-go").textContent = signup ? "Create account" : "Log in";
  $("a-switch").textContent = signup ? "Have an account? Log in" : "New here? Create an account";
  $("auth-sub").textContent = signup ? "Make an account to join your friends." : "Log in to see what your friends are up to.";
  $("auth-title").textContent = signup ? "Create your account" : "Welcome back";
  $("msg").textContent = "";
}
function toggleAuth(){ setAuthMode(!signup); }
function openAuth(s){
  setAuthMode(s);
  $("auth").classList.add("form-open");
  $("auth-welcome").classList.add("hidden");
  $("auth-form").classList.remove("hidden");
  window.scrollTo(0, 0);
}
function closeAuth(){
  $("auth").classList.remove("form-open");
  $("auth-form").classList.add("hidden");
  $("auth-welcome").classList.remove("hidden");
  window.scrollTo(0, 0);
}
function say(t, ok){ $("msg").textContent = t; $("msg").className = ok ? "ok" : ""; }
async function submitAuth(){
  const email = $("a-email").value.trim(), password = $("a-pass").value, name = $("a-name").value.trim();
  if (!email || !password) return say("Enter your email and password.");
  if (signup && !name) return say("Enter your name.");
  try {
    const rem = $("a-rem") ? $("a-rem").checked : true;
    localStorage.setItem(REM_KEY, rem ? "1" : "0");
    if (rem) localStorage.setItem("circle_email", email); else localStorage.removeItem("circle_email");
  } catch (e) {}
  say("Please wait…", true);
  if (signup){
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name } } });
    if (error) return say(error.message);
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) return say("This email already has an account. Log in, or tap Forgot password.");
    if (!data.session) return showOtp(email, "We sent a code to " + email + ". Enter it to finish creating your account.");
    boot(data.user);
  } else {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error){
      if (/not confirmed/i.test(error.message)){
        const r = await sb.auth.resend({ type: "signup", email });
        if (r.error) return say(r.error.message);
        return showOtp(email, "Your email isn't confirmed yet. We sent a new code to " + email + ".");
      }
      return say(error.message);
    }
    boot(data.user);
  }
}
/* ---------- email OTP ---------- */
let otpEmail = "", otpType = "signup";
function otpSay(t, ok){ const m = $("otp-msg"); m.textContent = t; m.style.cssText = "min-height:20px;font-size:14px;margin:6px 0;color:" + (ok ? "#067647" : "#B42318"); }
function showOtp(email, text, type){
  otpEmail = email; otpType = type || "signup";
  ["a-name","a-email","a-pass","a-remrow","msg","a-go","a-switch","a-forgot"].forEach(id => $(id).classList.add("hidden"));
  $("auth-title").classList.add("hidden"); $("auth-sub").classList.add("hidden");
  $("otp-box").classList.remove("hidden");
  $("otp-sub").textContent = text;
  $("a-otp").value = ""; otpSay("");
  $("a-otp").focus();
}
function cancelOtp(){
  otpEmail = ""; otpType = "signup";
  $("otp-box").classList.add("hidden");
  ["a-email","a-pass","a-remrow","msg","a-go","a-switch","a-forgot"].forEach(id => $(id).classList.remove("hidden"));
  $("auth-title").classList.remove("hidden"); $("auth-sub").classList.remove("hidden");
  setAuthMode(signup);
}
async function verifyOtp(){
  const token = $("a-otp").value.replace(/\s+/g, "");
  if (!/^\d{6,8}$/.test(token)) return otpSay("Enter the code from your email.");
  otpSay("Checking…", true);
  const { data, error } = await sb.auth.verifyOtp({ email: otpEmail, token, type: otpType });
  if (error) return otpSay(/expired|invalid/i.test(error.message) ? "That code is wrong or expired. Tap Resend code." : error.message);
  if (otpType === "recovery"){
    recovering = true;
    cancelOtp();
    $("auth").classList.add("hidden"); $("app").classList.add("hidden"); $("reset").classList.remove("hidden");
    $("r-pass").focus();
    return;
  }
  if (!data.session) return otpSay("Verified. Please log in.", true);
  cancelOtp();
  boot(data.user);
}
async function resendOtp(){
  if (!otpEmail) return;
  const b = $("otp-resend"); b.disabled = true;
  otpSay("Sending…", true);
  const { error } = otpType === "recovery" ? await sendResetCode(otpEmail) : await sb.auth.resend({ type: "signup", email: otpEmail });
  if (error){
    const rate = /rate|limit|too many|seconds|after \d+/i.test(error.message || "");
    setTimeout(() => { b.disabled = false; }, 30000);
    return otpSay(rate ? "Too many emails sent. Please wait a few minutes and try again." : error.message);
  }
  otpSay("New code sent. Check your inbox and spam.", true);
  setTimeout(() => { b.disabled = false; }, 30000);
}
async function forgotPass(){
  const email = $("a-email").value.trim();
  if (!email) return say("Type your email above first, then tap Forgot password.");
  say("Please wait…", true);
  const { error } = await sendResetCode(email);
  if (error) return say(/rate|limit|too many|seconds/i.test(error.message || "") ? "Too many emails sent. Please wait a few minutes and try again." : error.message);
  showOtp(email, "We sent a code to " + email + ". Enter it to set a new password.", "recovery");
}
function sendResetCode(email){
  return sb.auth.resetPasswordForEmail(email, { redirectTo: (location.hostname === "localhost" ? "https://circle-indol-tau.vercel.app" : location.origin) + "/" });
}
async function saveNewPass(){
  const password = $("r-pass").value;
  if (password.length < 6) { $("rmsg").textContent = "Use 6 or more characters."; return; }
  const { error } = await sb.auth.updateUser({ password });
  if (error) { $("rmsg").textContent = error.message; return; }
  history.replaceState(null, "", location.pathname);
  location.reload();
}
async function deleteAccount(){
  if (!confirm("Delete your account? Your profile, posts, photos, videos, messages, friends and comments will be permanently deleted. This cannot be undone.")) return;
  const typed = prompt('Type DELETE to confirm');
  if (typed !== "DELETE") return;
  $("main").innerHTML = `<div class="empty">Deleting your account…</div>`;
  try {
    const { data, error } = await sb.functions.invoke("delete-account", { body: {} });
    if (error || !data || !data.ok) { alert("Could not delete the account: " + ((error && error.message) || (data && data.error) || "unknown error")); return location.reload(); }
  } catch (e) { alert("Could not delete the account. Check your internet and try again."); return location.reload(); }
  leaving = true;
  try { sessionStorage.removeItem("circle_view"); } catch (e) {}
  await Net.forget(); nativeForget();
  try { await sb.auth.signOut(); } catch (e) {}
  alert("Your account has been deleted.");
  location.reload();
}
async function logout(){ leaving = true; try { sessionStorage.removeItem("circle_view"); } catch (e) {} try { const reg = await navigator.serviceWorker.ready; const s = await reg.pushManager.getSubscription(); if (s){ await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint); await s.unsubscribe(); } } catch (e) {} await Net.forget(); nativeForget(); await sb.auth.signOut(); try { history.replaceState(null, ""); } catch (e) {} location.reload(); }

/* ---------- boot ---------- */
/* the profile saved on this phone, when it belongs to this login */
function savedMe(user){ try { const m = JSON.parse(localStorage.getItem("circle_me") || "null"); return m && m.id === user.id ? m : null; } catch (e) { return null; } }
async function boot(user, quick){
  if (quick){
    /* open at once with what is on the phone; the server is asked behind the open page */
    me = quick;
    const msg = statusBlockMsg(me); if (msg){ forceLogout(msg); return; }
    openApp();
    const { data } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (!data) return;
    me = data; try { localStorage.setItem("circle_me", JSON.stringify(data)); } catch (e) {}
    const now = statusBlockMsg(me); if (now){ forceLogout(now); return; }
    updateHeader();
    return;
  }
  const { data: p, error: pErr } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const fallbackName = (user.user_metadata && user.user_metadata.name) || (user.email || "").split("@")[0] || "User";
  if (p){ me = p; try { localStorage.setItem("circle_me", JSON.stringify(p)); } catch (e) {} }
  else if (pErr){
    /* no internet / server unreachable: open with the saved profile, never send the user to the login page */
    me = savedMe(user) || { id: user.id, name: fallbackName };
  }
  else {
    const { data, error } = await sb.from("profiles").insert({ id: user.id, name: fallbackName }).select().single();
    if (error){ $("auth").classList.remove("hidden"); return say(error.message); }
    me = data;
  }
  const blockMsg = statusBlockMsg(me);
  if (blockMsg){ forceLogout(blockMsg); return; }
  openApp();
}
function openApp(){
  $("auth").classList.add("hidden");
  $("app").classList.remove("hidden");
  updateHeader();
  setTimeout(checkNotices, 1200);
  startRealtime();
  enablePush(false).catch(() => {});
  startPresence();
  blocksP = loadBlocks(); beat();
  handleInvite().catch(() => {});
  let st = history.state && history.state.t ? history.state : null;
  let restore = null;
  if (!st){ try { const sv = JSON.parse(sessionStorage.getItem("circle_view") || "null"); if (sv && sv.t && sv.t !== "home") restore = sv; } catch (e) {} }
  if (!st){ /* fresh start: bottom "guard" entry + home entry above it, so Back on Home never exits by accident */
    st = { t: "home", n: 0 };
    try { history.replaceState({ t: "home", n: 0, guard: 1 }, ""); history.pushState(st, ""); } catch (e) {}
    /* the page was reloaded (pull to refresh) and the browser lost its place: go back to the page we were on */
    if (restore){ restore.n = 1; st = restore; try { history.pushState(st, ""); } catch (e) {} }
  } else if (st.guard){
    st = { t: "home", n: 0 };
    try { history.pushState(st, ""); } catch (e) {}
  } else { try { history.replaceState(st, ""); } catch (e) {} }
  show(st);
}
function updateHeader(){ $("h-av").innerHTML = avatar(me.name, false, me.avatar_url, me.id); }
function frKey(){ return "circle_fr_seen_" + (me ? me.id : ""); }
function frSeen(){ try { return new Set(JSON.parse(localStorage.getItem(frKey()) || "[]")); } catch (e) { return new Set(); } }
function frMarkSeen(ids){ try { localStorage.setItem(frKey(), JSON.stringify(ids)); } catch (e) {} document.querySelectorAll(".frb").forEach(b => b.classList.add("hidden")); }
async function refreshBell(){
  /* the Friends badge counts only NEW requests: ones not yet seen on the Friends page */
  const { data: pend } = await sb.from("friendships").select("id").eq("addressee", me.id).eq("status", "pending");
  const pids = (pend || []).map(r => r.id);
  if (cur && cur.t === "friends") frMarkSeen(pids);
  const sn = frSeen(), count = pids.filter(i => !sn.has(i)).length;
  document.querySelectorAll(".frb").forEach(b => { b.textContent = count > 9 ? "9+" : count; b.classList.toggle("hidden", !count); });
  const { count: mc, error: me2 } = await sb.from("messages").select("id", { count: "exact", head: true }).eq("receiver", me.id).is("read_at", null);
  const mb = $("mbadge"), mn = me2 ? 0 : (mc || 0);
  if (mb){ mb.textContent = mn > 9 ? "9+" : mn; mb.classList.toggle("hidden", !mn); }
  if (!me2){
    /* first check after opening the app only remembers the count: old unread messages are not "new", so no sound */
    if (lastUnread >= 0 && !justOpened() && mn > lastUnread && !rtOk && !(cur && cur.t === "chat")) tone("in");
    lastUnread = mn;
    if (mn) sb.from("messages").update({ delivered_at: new Date().toISOString() }).eq("receiver", me.id).is("delivered_at", null).then(() => {}, () => {});
  }
}
let lastUnread = -1, rtOk = false;
/* ---------- navigation (with phone Back button support) ---------- */
let cur = null;
const TITLES = { pfmenu: "Menu", album: "Album", home: "Circle", friends: "Friends", reels: "Reels", market: "Marketplace", me: "My profile", profile: "Profile", edit: "Edit profile", callsong: "My caller song", saved: "Saved", post: "Post", search: "Search", inbox: "Messages", groups: "Groups", chat: "Chat", settings: "Settings", compose: "New post", reelnew: "New reel" };
function show(v, keep){
  cur = v; tab = v.t;
  try { sessionStorage.setItem("circle_view", JSON.stringify(v)); } catch (e) {}
  lbRaw();
  if (typeof stopReels === "function") stopReels();
  if (v.t !== "chat") stopChatPoll();
  if (v.t !== "callsong") csStop(); /* the song must not go on after leaving its page */
  $("app").classList.toggle("chatmode", v.t === "chat");
  $("app").dataset.view = v.t;
  const hl = v.t === "edit" || v.t === "pfmenu" || v.t === "album" ? "me" : v.t === "compose" ? "home" : v.t === "reelnew" ? "reels" : v.t;
  TABS.forEach(x => $("t-" + x).classList.toggle("on", x === hl));
  { const hs = $("hb-share"); if (hs){ if (!hs.firstChild) hs.innerHTML = ic("share"); hs.classList.toggle("hidden", !(v.t === "me" || v.t === "profile")); } }
  $("title").textContent = TITLES[v.t] || "Circle";
  $("title").classList.toggle("long", ($("title").textContent || "").length > 8);
  if (!keep) $("main").scrollTop = 0;
  refreshBell();
  if (v.t === "profile"){ viewId = v.id; renderProfile(v.id); }
  else if (v.t === "me") renderProfile(me.id);
  else if (v.t === "pfmenu") renderPfMenu(v.id);
  else if (v.t === "album") renderAlbum(v.id, v.k);
  else if (v.t === "edit") renderEdit();
  else if (v.t === "callsong") renderCallSong();
  else if (v.t === "saved") renderSaved();
  else if (v.t === "post") renderPost(v.id);
  else if (v.t === "settings") renderSettings();
  else if (v.t === "compose") renderCompose();
  else if (v.t === "reelnew") renderReelNew();
  else if (v.t === "inbox") { renderInbox(); csHint(); }
  else if (v.t === "groups") renderGroups();
  else if (v.t === "chat") renderChat(v.id);
  else ({ home: renderHome, friends: renderFriends, reels: renderReels, market: () => renderSoon(v.t), search: renderSearch })[v.t]();
}
/* ---- overlays (photo viewer, sheets, menus) get their own history entry so Back closes them first ---- */
const ovStack = []; let ovPending = 0, ovQueue = [];
function ovFlush(force){ if (force) ovPending = 0; const q = ovQueue.splice(0); q.forEach(f => { try { f(); } catch (e) {} }); }
function ovOpen(key, rawClose){
  if (ovPending > 0){ ovQueue.push(() => ovOpen(key, rawClose)); return; }
  if (ovStack.some(o => o.key === key)) return;
  ovStack.push({ key, rawClose });
  try { history.pushState(Object.assign({}, history.state, { ov: ovStack.length }), ""); } catch (e) {}
}
function ovDrop(key){ const i = ovStack.findIndex(o => o.key === key); if (i > -1) ovStack.splice(i, 1); }
function ovClose(key, cb){
  const i = ovStack.findIndex(o => o.key === key);
  if (i < 0) return false;
  const top = i === ovStack.length - 1;
  const o = ovStack.splice(i, 1)[0];
  try { o.rawClose(); } catch (e) {}
  if (top){
    ovPending++; if (cb) ovQueue.push(cb);
    try { history.back(); } catch (e) { ovFlush(true); }
    setTimeout(() => { if (ovPending > 0) ovFlush(true); }, 500);
  } else if (cb) cb();
  return true;
}
function navTo(v, replace){
  if (ovPending > 0){ ovQueue.push(() => navTo(v, replace)); return; }
  const had = ovStack.length;
  if (had) ovStack.splice(0).forEach(o => { try { o.rawClose(); } catch (e) {} });
  const n0 = (history.state && history.state.n) || 0;
  v.n = replace ? n0 : n0 + 1;
  try { history[(replace || had) ? "replaceState" : "pushState"](v, ""); } catch (e) {}
  show(v);
}
function go(t){ navTo({ t }, !!(cur && cur.t === t)); }
function openProfile(id){ if (id === me.id) return go("me"); navTo({ t: "profile", id }, !!(cur && cur.t === "profile" && cur.id === id)); }
function openSaved(){ navTo({ t: "saved" }); }
function openEdit(){ navTo({ t: "edit" }); }
function openPost(id){ navTo({ t: "post", id }); }
function openChat(id){ navTo({ t: "chat", id }, !!(cur && cur.t === "chat" && cur.id === id)); }
function goBack(){ if (history.state && history.state.n > 0) history.back(); else navTo({ t: "home" }, true); }
function rerender(){ if (cur) show(cur, true); }
/* asked by the APK on every phone Back press: if this page has nothing below it in the history, go up one level
   inside the app instead of letting Back close the app */
window.__appBack = function(){
  try {
    if (!me || !cur) return false;
    if (ovStack.length || ovPending > 0) return false;            /* photo viewer / menus use the normal history */
    if (typeof call !== "undefined" && call) return false;        /* a running call has its own back steps */
    if (cur.t === "home"){
      /* Home: 1st Back = to the top of the feed, 2nd = "press back again", 3rd (within 2 s) = leave the app */
      if (backHold()) return true;
      if (Date.now() - (window.__exitArm || 0) < 2200) return "exit";
      window.__exitArm = Date.now(); soon("Press back again to exit");
      return true;
    }
    if (backHold()) return true;                                  /* scrolled down: first Back goes to the top of the page */
    if (history.state && history.state.n > 0) return false;       /* there is a page below: normal Back */
    navTo({ t: cur.t === "chat" ? "inbox" : "home" }, true);
    return true;
  } catch (e) { return false; }
};
/* pull-to-refresh from the APK: refresh the page you are on instead of reloading the whole app */
window.__softRefresh = function(){
  try {
    if (!me || !cur) return false;
    if (typeof call !== "undefined" && call) return true;
    show(cur, true);
    return true;
  } catch (e) { return false; }
};
/* Back on the Home feed: 1) close the keyboard / stop typing, 2) scroll the feed back to the top, 3) then really go back */
function backHold(){
  if (!cur || cur.t === "chat" || cur.t === "reels") return false;
  const a = document.activeElement;
  if (a && /^(TEXTAREA|INPUT)$/.test(a.tagName)){ a.blur(); return true; }
  /* the page may scroll inside <main> or as a whole (window): go to the top of whichever one is scrolled down */
  const sc = [$("main"), document.scrollingElement, document.documentElement, document.body, $("app")].filter(Boolean);
  let down = false;
  sc.forEach(el => { if (el.scrollTop > 200){ down = true; try { el.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { el.scrollTop = 0; } } });
  return down;
}
window.addEventListener("popstate", e => {
  if (ovPending > 0){ ovPending--; e.stopImmediatePropagation(); if (!ovPending) ovFlush(); return; }
  const st = e.state, d = (st && st.ov) || 0;
  if (ovStack.length && d < ovStack.length){ e.stopImmediatePropagation(); const o = ovStack.pop(); try { o.rawClose(); } catch (x) {} return; }
  if (d > ovStack.length){ e.stopImmediatePropagation(); try { history.back(); } catch (x) {} return; }
  const inCall = typeof call !== "undefined" && call;
  if (me && cur && !inCall){
    if (backHold()){ e.stopImmediatePropagation(); try { history.pushState(Object.assign({}, cur), ""); } catch (x) {} return; }
    if (st && st.guard){
      e.stopImmediatePropagation();
      if (cur.t !== "home"){ const h = { t: "home", n: 0 }; try { history.pushState(h, ""); } catch (x) {} show(h); return; }
      soon("Press back again to exit");
      setTimeout(() => { if (history.state && history.state.guard){ try { history.pushState({ t: "home", n: 0 }, ""); } catch (x) {} } }, 2200);
      return;
    }
  }
  if (me) show(st && st.t ? st : { t: "home", n: 0 });
});
function openPhoto(url){
  $("lb-img").src = url; $("lb").classList.remove("hidden"); ovOpen("lb", lbRaw);
  if (!$("lb-sh")) $("lb").insertAdjacentHTML("beforeend", `<button id="lb-sh" class="lb-sh" onclick="event.stopPropagation();sharePhoto()" aria-label="Share">${ICON_SHARE}<span>Share</span></button>`);
}
function lbRaw(){ const l = $("lb"); if (l) l.classList.add("hidden"); ovDrop("lb"); }
function closeLb(){ if (!ovClose("lb")) lbRaw(); }
let viewId = null;

/* ---------- home ---------- */
const ICON_THUMB = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM7 11l4-8a2.5 2.5 0 0 1 2.5 2.5V9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.8 20H7"/></svg>`;
const ICON_CHAT = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.5 7.2L3 21l1.8-5.5A8 8 0 1 1 21 12z"/></svg>`;
const ICON_SHARE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4l7 6-7 6v-4c-6 0-9 2-11 6 1-7 4-11 11-12z"/></svg>`;
const ICON_SAVE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"/></svg>`;
const ICON_HEART = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.800-8 11-8 11z"/></svg>`;
const ICON_VERIFIED = `<svg class="vf" viewBox="0 0 24 24" aria-label="Verified"><path fill="#2F6BFF" d="M12 1.8l2.6 1.9 3.200-.1 1 3 2.600 1.900-.9 3.100.9 3.100-2.600 1.900-1 3-3.200-.1L12 22.200l-2.600-1.900-3.200.1-1-3L2.600 15.500l.9-3.100-.9-3.100 2.600-1.900 1-3 3.200.1z"/><path d="M8 12.200l2.800 2.800 5.200-5.600" fill="none" stroke="#fff" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_GLOBE = `<svg class="globe" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>`;
let saved = new Set();
try { saved = new Set(JSON.parse(localStorage.getItem("circle_saved") || "[]")); } catch (e) {}
let noReact = false, feed = [], openCm = new Set(), cmts = {}, pickedFile = null, previewUrl = null;

async function renderHome(){
  pickedFile = null;
  $("main").innerHTML = `<div class="card comp"><div class="row"><span class="avwrap">${avatar(me.name, false, me.avatar_url)}<i class="dot"></i></span><textarea id="p-body" rows="1" maxlength="1000" placeholder="What is on your mind?" aria-label="New post" oninput="this.style.height='auto';this.style.height=Math.max(40,this.scrollHeight)+'px'" onfocus="this.closest('.comp').classList.add('typing')" onblur="if(!this.value)this.closest('.comp').classList.remove('typing')" style="flex:1"></textarea>
  <div class="cbar">
   <button onclick="openCompose()"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" fill="currentColor"/><circle cx="12" cy="13.5" r="3.5" fill="#fff"/></svg>Photo</button>
   <button onclick="go('reels')"><svg viewBox="0 0 24 24"><rect x="3" y="9" width="18" height="11" rx="2.5" fill="currentColor"/><path d="M3.5 9L5 4.5l4.5 1L8 9M10.5 9L12 5.5l4.5 1L15 9M17 9l1.5-3.5L21 6" fill="currentColor"/><path d="M10.3 12.5v4.2l3.8-2.1z" fill="#fff" stroke="none"/></svg>Reels</button>
   <button id="p-go" onclick="addPost()"><svg viewBox="0 0 24 24"><path d="M4 20l1-4L16 5l3 3L8 19z" fill="currentColor"/><path d="M14 7l3 3" stroke="#fff"/></svg>Post</button>
  </div></div><div id="prev"></div><input id="p-file" type="file" accept="image/*" class="hidden" onchange="pickPhoto(this)"></div><div id="feed"><div class="empty">Loading…</div></div>`;
  /* the posts from last time show at once; new ones take their place when they arrive */
  const old = savedFeed();
  if (old){ feed = old; openCm = new Set(); cmts = {}; drawFeed(); }
  loadFeed(null);
}
function noNetText(e){ return Net.isBad() || /fetch|internet|network/i.test(e.message || "") ? "No internet. This page was not opened before, so there is nothing saved to show." : "Could not load posts: " + esc(e.message); }
function savedFeed(){ try { const f = JSON.parse(localStorage.getItem("circle_feed") || "null"); return f && f.length ? f : null; } catch (e) { return null; } }
async function loadFeed(userId, ids){
  let q = sb.from("posts")
    .select("id,user_id,body,image_url,created_at,profiles!user_id(name,avatar_url),likes(user_id" + (noReact ? "" : ",reaction") + "),comments(id)")
    .order("created_at", { ascending: false }).limit(50);
  if (userId) q = q.eq("user_id", userId);
  if (ids){ if (!ids.length){ feed = []; $("feed").innerHTML = `<div class="empty">Nothing saved yet. Tap Save on a post.</div>`; return; } q = q.in("id", ids); }
  const { data, error } = await q;
  if (error && !noReact && /reaction/i.test(error.message)){ noReact = true; return loadFeed(userId, ids); }
  if (!$("feed")) return;
  const homeFeed = !userId && !ids;
  if (error) {
    /* no internet: show the last home feed saved on this phone */
    const cached = homeFeed && savedFeed();
    if (cached){ feed = cached; openCm = new Set(); cmts = {}; drawFeed(); return; }
    $("feed").innerHTML = `<div class="empty">${noNetText(error)}</div>`; return;
  }
  if (homeFeed){
    const txt = JSON.stringify(data); let same = false;
    try { same = localStorage.getItem("circle_feed") === txt && feed.length > 0 && !!$("feed").querySelector(".acts"); localStorage.setItem("circle_feed", txt); } catch (e) {}
    /* nothing new: the page stays as it is (no jump while reading) */
    if (same){ if (typeof loadHomeReels === "function") loadHomeReels().then(() => { if ($("feed") && tab === "home" && homeReelsNew()) drawFeed(); }).catch(() => {}); return; }
  }
  /* posts show at once; the reels row is loaded in the background and added when it arrives */
  feed = data; openCm = new Set(); cmts = {};
  drawFeed();
  if (!userId && !ids && typeof loadHomeReels === "function"){
    loadHomeReels().then(() => { if ($("feed") && tab === "home") drawFeed(); }).catch(() => {});
  }
  if (userId && $("st-likes")) $("st-likes").textContent = feed.reduce((a, p) => a + p.likes.length, 0);
}
let pfTab = "photos";
let pfReels = [];
async function loadPfReels(id){
  try {
    const { data, error } = await fetchReels(30, id);
    if (error) return;
    pfReels = data || [];
    if ((tab === "me" || tab === "profile") && $("feed") && feed) drawFeed();
  } catch (e) {}
}
/* the three small boxes: Photos, Videos, Posts (each shows only its own kind) */
const PV_N = 8;
function drawPv(){
  const posts = feed || [];
  const set = (k, items, empty) => { const b = $("pv-" + k); if (b) b.innerHTML = items.length ? `<div class="pgrid sm">${items.join("")}</div>` : `<div class="empty">${empty}</div>`; };
  set("photos", posts.filter(p => p.image_url).slice(0, PV_N).map(p => `<img src="${esc(p.image_url)}" alt="Photo" loading="lazy">`), "No photos yet.");
  set("videos", pfReels.slice(0, PV_N).map(r => `<div class="pvt"><video src="${esc(r.video_url)}#t=0.1"${r.thumb_url ? ` poster="${esc(r.thumb_url)}"` : ""} muted playsinline preload="metadata"></video><span class="pvp">▶</span></div>`), "No videos yet.");
  set("posts", posts.filter(p => p.body && p.body.trim()).slice(0, PV_N).map(p => `<div class="ptxt"><span>${esc(p.body)}</span></div>`), "No posts yet.");
}
function openAlbum(k, id){ navTo({ t: "album", id, k }); }
/* a full album of everything one person posted: all photos, all videos, or all posts */
async function renderAlbum(id, k){
  const title = k === "photos" ? "Photos" : k === "videos" ? "Videos" : "Posts";
  $("main").innerHTML = `<button class="back" onclick="goBack()">‹ Back</button><div class="card"><div class="pbt">${title}</div><div id="alb"><div class="empty">Loading…</div></div></div>`;
  let items = [], miss = null;
  if (k === "videos"){
    const { data, error } = await fetchReels(200, id); miss = error; pfReels = data || [];
    items = pfReels.map(r => `<div class="pvt" onclick="openReelFull(${r.id})"><video src="${esc(r.video_url)}#t=0.1"${r.thumb_url ? ` poster="${esc(r.thumb_url)}"` : ""} muted playsinline preload="metadata"></video><span class="pvp">▶</span></div>`);
  } else {
    const { data, error } = await sb.from("posts").select("id,body,image_url,created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(300);
    miss = error;
    const list = data || [];
    items = k === "photos"
      ? list.filter(p => p.image_url).map(p => `<img src="${esc(p.image_url)}" alt="Photo" loading="lazy" onclick="openPhoto(this.src)">`)
      : list.filter(p => p.body && p.body.trim()).map(p => `<div class="ptxt" onclick="openPost(${p.id})"><span>${esc(p.body)}</span></div>`);
  }
  if (!(cur && cur.t === "album") || !$("alb")) return;
  if (miss){ $("alb").innerHTML = `<div class="empty">${noNetText(miss)}</div>`; return; }
  $("alb").innerHTML = items.length ? `<div class="pgrid">${items.join("")}</div>` : `<div class="empty">${k === "photos" ? "No photos yet." : k === "videos" ? "No videos yet." : "No posts yet."}</div>`;
}
/* the ☰ menu: a full page in the app's own style */
function openPfMenu(id){ navTo({ t: "pfmenu", id }); }
function menuRow(fn, e, bg, t, sub, red){ return `<div class="card sg setrow" onclick="${fn}">${setHead(e, bg, t, sub)}<span class="chev"${red ? ' style="color:#c0392b"' : ""}>›</span></div>`; }
function renderPfMenu(id){
  const mine = id === me.id;
  const body = mine
    ? menuRow("openEdit()", "✏️", "linear-gradient(135deg,#60a5fa,#1d4ed8)", "Edit profile", "Name, bio and details")
      + menuRow("openLang()", "🌐", "linear-gradient(135deg,#06b6d4,#0e7490)", "Language", "")
      + menuRow("openSaved()", "🔖", "linear-gradient(135deg,#fb923c,#f59e0b)", "Saved posts (" + saved.size + ")", "")
      + menuRow("logout()", "🚪", "linear-gradient(135deg,#a855f7,#7c3aed)", "Log out", "")
      + menuRow("deleteAccount()", "🗑️", "linear-gradient(135deg,#ef4444,#b91c1c)", "Delete account", "", true)
    : menuRow(`reportIt('user','${id}','${id}')`, "🚩", "linear-gradient(135deg,#ef4444,#b91c1c)", "Report", "")
      + menuRow(`${blockSet.has(id) ? "unblockUser" : "blockUser"}('${id}')`, "🚫", "linear-gradient(135deg,#334155,#0f172a)", blockSet.has(id) ? "Unblock" : "Block", "");
  $("main").innerHTML = `<button class="back" onclick="goBack()">‹ Back</button>` + body;
}
function shareFromHeader(){ if (!cur) return; if (cur.t === "me") shareProfile(); else shareProfile((nameCache[cur.id] || "Circle")); }
function drawFeed(){
  if (tab === "me" || tab === "profile"){
    drawPv();
    const all = (feed || []).map(p => ({ t: new Date(p.created_at).getTime(), h: () => postHtml(p) }))
      .concat(pfReels.map(r => ({ t: new Date(r.created_at).getTime(), h: () => typeof homeReelHtml === "function" ? homeReelHtml(r) : "" })));
    all.sort((x, y) => y.t - x.t);
    $("feed").innerHTML = all.length ? all.map(x => x.h()).join("") : `<div class="empty">No posts here yet.</div>`;
    setTimeout(() => { if (typeof initHomeVideos === "function") initHomeVideos(); }, 0);
    return;
  }
  const mixed = tab === "home" && typeof feedHtml === "function" ? feedHtml(feed) : null;
  $("feed").innerHTML = mixed ? mixed : !feed.length ? `<div class="empty">No posts here yet.</div>`
    : feed.map(postHtml).join("");
}
function drawPost(id){
  const p = feed.find(x => x.id === id), el = $("post-" + id);
  if (p && el) el.outerHTML = postHtml(p);
}
function postHtml(p){
  const name = p.profiles && p.profiles.name, pav = p.profiles && p.profiles.avatar_url;
  const mineL = p.likes.find(l => l.user_id === me.id), liked = !!mineL, mk = mineL ? rkey(mineL) : "like", n = p.likes.length;
  const count = cmts[p.id] ? cmts[p.id].length : p.comments.length;
  let h = `<div class="card" id="post-${p.id}"><div class="row"><div class="ring${p.user_id === me.id ? " me" : ""}">${avatar(name, false, pav, p.user_id)}</div><div style="flex:1;min-width:0"><div class="name lnk" onclick="openProfile('${p.user_id}')">${esc(name)}${VERIFIED.includes(String(name || "").toLowerCase()) ? ICON_VERIFIED : ""}</div><div class="meta">${ago(p.created_at)} · ${ICON_GLOBE}</div></div><button class="del" onclick="postMenu(${p.id})" aria-label="More options" style="font-size:22px;letter-spacing:1px;line-height:1">•••</button></div>`;
  if (p.body) h += `<p class="body">${esc(p.body)}</p>`;
  if (p.image_url) h += `<img class="post-img" src="${esc(p.image_url)}" alt="Photo" loading="lazy" onclick="openPhoto(this.src)">`;
  if (n || count) h += `<div class="react"><span>${n ? `${topRx(p.likes)}${n}` : ""}</span><span class="lnk" onclick="toggleCm(${p.id})">${count ? count + (count > 1 ? " comments" : " comment") : ""}</span></div>`;
  h += `<div class="acts"><button class="act like${liked ? " on rx-" + mk : ""}" onpointerdown="rxDown(event,${p.id})" onpointerup="rxUp(event,${p.id})" onpointerleave="rxCancel()" onpointercancel="rxCancel()" oncontextmenu="return false" aria-label="Like (hold for reactions)">${liked ? `<b class="rxe">${REACTS[mk][0]}</b><span>${REACTS[mk][1]}</span>` : `${ICON_THUMB}<span>Like</span>`}</button><button class="act" onclick="toggleCm(${p.id})" aria-label="Comment">${ICON_CHAT}<span>Comment</span></button><button class="act" onclick="sharePost(${p.id})" aria-label="Share">${ICON_SHARE}<span>Share</span></button><button class="act ${saved.has(p.id) ? "sv" : ""}" onclick="toggleSave(${p.id})" aria-label="Save">${ICON_SAVE}<span>Save</span></button></div>`;
  if (openCm.has(p.id)){
    const list = cmts[p.id];
    h += list ? list.map(c => `<div class="cm">${avatar(c.profiles && c.profiles.name, false, c.profiles && c.profiles.avatar_url, c.user_id)}<div style="flex:1;min-width:0"><div class="bub"><div class="name lnk" onclick="openProfile('${c.user_id}')">${esc(c.profiles && c.profiles.name)}</div>${esc(c.body)}</div><div class="meta" style="margin:2px 0 0 12px">${ago(c.created_at)}${c.user_id === me.id ? ` · <button class="link" style="min-height:32px;font-size:13px" onclick="delCm(${p.id},${c.id})">Delete</button>` : ` · <button class="link" style="min-height:32px;font-size:13px" onclick="reportIt('comment','c:${c.id}','${c.user_id}')">Report</button>`}</div></div></div>`).join("") : `<div class="meta" style="margin-top:10px">Loading…</div>`;
    h += `<div class="cm-form"><input id="c-${p.id}" maxlength="500" placeholder="Write a comment…" aria-label="Write a comment" onkeydown="if(event.key==='Enter')addCm(${p.id})"><button class="btn alt" style="flex:none;padding:0 12px" onmousedown="event.preventDefault()" onclick="toggleEmo('ce-${p.id}')" aria-label="Emoji">😊</button><button class="btn" onclick="addCm(${p.id})">Send</button></div>${emoTray("ce-" + p.id, "c-" + p.id)}`;
  }
  return h + `</div>`;
}
function postMenu(id){
  const p = feed.find(x => x.id === id); if (!p) return;
  sheet([p.user_id === me.id
    ? { label: "🗑️ Delete post", cls: "red", fn: () => delPost(id) }
    : { label: "🚩 Report post", cls: "red", fn: () => reportIt("post", String(id), p.user_id) }]);
}
function toggleSave(id){
  saved.has(id) ? saved.delete(id) : saved.add(id);
  try { localStorage.setItem("circle_saved", JSON.stringify([...saved])); } catch (e) {}
  drawPost(id);
}
/* share anything: Android share sheet in the APK, the browser share sheet, or copy the link */
const APP_URL = "https://circle-indol-tau.vercel.app/";
async function shareIt(data){
  const text = [data.text, data.url].filter(Boolean).join("\n");
  /* a photo or voice message goes out as the real file, not a link */
  if (data.file){
    try { if (window.CircleNative && CircleNative.shareFile){ CircleNative.shareFile(data.title || "Circle", data.text || "", data.file, data.mime || ""); return; } } catch (e) {}
    try {
      const r = await fetch(data.file), b = await r.blob();
      const ext = (b.type.split("/")[1] || "bin").split(";")[0].replace("mpeg", "mp3");
      const f = new File([b], (data.name || "circle") + "." + ext, { type: b.type || data.mime || "" });
      if (navigator.canShare && navigator.canShare({ files: [f] })){ await navigator.share({ files: [f], text: data.text || "" }); return; }
    } catch (e) { if (e && e.name === "AbortError") return; }
  }
  try { if (window.CircleNative && CircleNative.shareText){ CircleNative.shareText(data.title || "Circle", text); return; } } catch (e) {}
  try { if (navigator.share){ await navigator.share({ title: data.title || "Circle", text: data.text || "", url: data.url || undefined }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(text); soon("Link copied"); } catch (e) { prompt("Copy this:", text); }
}
async function sharePost(id){
  const p = feed.find(x => x.id === id); if (!p) return;
  /* the real photo goes out (with the caption), not a web address */
  if (p.image_url) shareIt({ text: (p.body || "").slice(0, 200), file: p.image_url, mime: "image/jpeg", name: "Circle-photo", noLink: true });
  else shareIt({ text: (p.body || "").slice(0, 200) || "Circle", noLink: true });
}
function sharePhoto(){ const s = $("lb-img") && $("lb-img").src; if (s && !s.startsWith("blob:")) shareIt({ url: s, file: s, mime: "image/jpeg", name: "Circle-photo" }); }
function shareApp(){ shareIt({ text: "Join me on Circle, a private app for friends and family:", url: APP_URL + (me ? "?inv=" + me.id : "") }); }
const REACTS = { like: ["👍", "Like"], love: ["❤️", "Love"], haha: ["😂", "Haha"], wow: ["😮", "Wow"], sad: ["😢", "Sad"], angry: ["😡", "Angry"] };
const rkey = l => REACTS[l.reaction] ? l.reaction : "like";
function topRx(likes){
  const c = {}; likes.forEach(l => { const k = rkey(l); c[k] = (c[k] || 0) + 1; });
  return `<span class="rxs2">${Object.keys(c).sort((a, b) => c[b] - c[a]).slice(0, 3).map(k => `<i>${REACTS[k][0]}</i>`).join("")}</span>`;
}
async function insertLike(id, key){
  let { error } = await sb.from("likes").insert({ post_id: id, user_id: me.id, reaction: key });
  if (error && /reaction/i.test(error.message)){
    if (key !== "like") return "Run migration-reactions-v20.sql in Supabase first.";
    ({ error } = await sb.from("likes").insert({ post_id: id, user_id: me.id }));
  }
  return error ? error.message : null;
}
async function toggleLike(id){
  const p = feed.find(x => x.id === id); if (!p) return;
  if (p.likes.some(l => l.user_id === me.id)){
    const { error } = await sb.from("likes").delete().eq("post_id", id).eq("user_id", me.id);
    if (error) return alert(error.message);
    p.likes = p.likes.filter(l => l.user_id !== me.id);
  } else {
    const err = await insertLike(id, "like");
    if (err) return alert(err);
    p.likes = [...p.likes, { user_id: me.id, reaction: "like" }];
  }
  drawPost(id);
}
async function setReaction(id, key){
  const p = feed.find(x => x.id === id); if (!p) return;
  const mine = p.likes.find(l => l.user_id === me.id);
  if (mine && rkey(mine) === key) return;
  if (mine){
    const { error: de } = await sb.from("likes").delete().eq("post_id", id).eq("user_id", me.id);
    if (de) return alert(de.message);
    p.likes = p.likes.filter(l => l.user_id !== me.id);
  }
  const err = await insertLike(id, key);
  if (err){ drawPost(id); return alert(err); }
  p.likes = [...p.likes, { user_id: me.id, reaction: key }];
  drawPost(id);
}
document.addEventListener("contextmenu", e => { if (!/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault(); });
/* tap = Like / unlike, hold = reaction bar (Love, Haha, Wow, Sad, Angry) */
let rxT = null;
function rxDown(e, id){
  clearTimeout(rxT); const el = e.currentTarget;
  rxT = setTimeout(() => { rxT = null; try { navigator.vibrate && navigator.vibrate(25); } catch (x) {} showRx(id, el); }, 380);
}
function rxUp(e, id){ if (rxT){ clearTimeout(rxT); rxT = null; toggleLike(id); } }
function rxCancel(){ if (rxT){ clearTimeout(rxT); rxT = null; } }
function closeRxRaw(){ const d = $("rxov"); if (d) d.remove(); ovDrop("rx"); }
function closeRx(){ if (!ovClose("rx")) closeRxRaw(); }
function showRx(id, el){
  const old = $("rxov"); if (old) old.remove();
  const r = el.getBoundingClientRect(), d = document.createElement("div");
  d.id = "rxov"; d.className = "rxov"; d.onclick = closeRx;
  d.innerHTML = `<div class="rxbar" style="bottom:${Math.round(innerHeight - r.top + 8)}px">${Object.entries(REACTS).map(([k, v]) => `<button data-k="${k}" aria-label="${v[1]}">${v[0]}</button>`).join("")}</div>`;
  d.querySelectorAll("button").forEach(b => b.onclick = ev => { ev.stopPropagation(); closeRx(); setReaction(id, b.dataset.k); });
  document.body.appendChild(d);
  ovOpen("rx", closeRxRaw);
}
async function toggleCm(id){
  if (openCm.has(id)){ openCm.delete(id); return drawPost(id); }
  openCm.add(id); drawPost(id);
  if (!cmts[id]) await loadCm(id);
}
async function loadCm(id){
  const { data, error } = await sb.from("comments").select("id,user_id,body,created_at,profiles(name,avatar_url)").eq("post_id", id).order("created_at");
  if (error) return alert(error.message);
  cmts[id] = data; drawPost(id);
}
async function addCm(id){
  const el = $("c-" + id), body = el && el.value.trim();
  if (!body) return;
  if (!canAct()) return;
  const { error } = await sb.from("comments").insert({ post_id: id, user_id: me.id, body });
  if (error) return alert(error.message);
  await loadCm(id);
  const n = $("c-" + id); if (n) n.focus();
}
async function delCm(pid, id){
  if (!confirm("Delete this comment?")) return;
  const { error } = await sb.from("comments").delete().eq("id", id);
  if (error) return alert(error.message);
  cmts[pid] = (cmts[pid] || []).filter(c => c.id !== id); drawPost(pid);
}
async function delPost(id){
  const p = feed.find(x => x.id === id); if (!p) return;
  if (!confirm("Delete this post?")) return;
  const { error } = await sb.from("posts").delete().eq("id", id);
  if (error) return alert(error.message);
  if (p.image_url){
    const i = p.image_url.indexOf("/" + BUCKET + "/");
    if (i > -1) sb.storage.from(BUCKET).remove([decodeURIComponent(p.image_url.slice(i + BUCKET.length + 2))]);
  }
  feed = feed.filter(x => x.id !== id); drawFeed();
  if (tab === "post") goBack();
}
function pickPhoto(input){
  const f = input.files && input.files[0];
  if (!f) return;
  pickedFile = f;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(f);
  $("prev").innerHTML = `<div class="prev"><img src="${previewUrl}" alt="Selected photo"><button onclick="clearPhoto()" aria-label="Remove photo">✕</button></div>`;
}
function clearPhoto(){ pickedFile = null; $("prev").innerHTML = ""; $("p-file").value = ""; }
async function shrink(file, max = 1280){
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.82));
    return blob || file;
  } catch (e) { return file; }
}
async function addPost(){
  const body = $("p-body").value.trim();
  if (!body && !pickedFile) return;
  if (!canAct()) return;
  const btn = $("p-go"); btn.disabled = true;
  let image_url = null;
  if (pickedFile){
    const blob = await shrink(pickedFile);
    const path = `${me.id}/${Date.now()}.jpg`;
    try { image_url = await uploadMedia(BUCKET, path, blob, "image/jpeg"); }
    catch (ue){ btn.disabled = false; return alert("Photo upload failed: " + ue.message); }
  }
  const { error } = await sb.from("posts").insert({ user_id: me.id, body, image_url });
  if (error){ btn.disabled = false; return alert(error.message); }
  renderHome();
}

/* ---------- reels / marketplace (coming soon) ---------- */
function renderSoon(t){
  const reels = t === "reels";
  const icon = reels ? '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l5 3.5-5 3.5z"/>' : '<path d="M4 9l1.5-5h13L20 9"/><path d="M4 9c0 1.7 1.3 3 2.7 3S9.3 10.7 9.3 9c0 1.7 1.3 3 2.7 3s2.7-1.3 2.7-3c0 1.7 1.3 3 2.7 3S20 10.7 20 9"/><path d="M5 12v8h14v-8"/><path d="M10 20v-4h4v4"/>';
  $("main").innerHTML = `<div class="card soon"><div class="big"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></div><h3>${reels ? "Reels" : "Marketplace"}</h3><p>${reels ? "Short videos are coming soon." : "Buy and sell with your friends. Coming soon."}</p></div>`;
}

/* ---------- friends ---------- */
async function renderFriends(){
  $("main").innerHTML = `<div class="empty">Loading…</div>`;
  sb.from("friendships").select("id").eq("addressee", me.id).eq("status", "pending").then(r => frMarkSeen((r.data || []).map(x => x.id)), () => {});
  const [{ data: people }, { data: fr }, { data: rmsgs }] = await Promise.all([
    sb.from("profiles").select("id,name,bio,avatar_url").neq("id", me.id).order("name"),
    sb.from("friendships").select("id,requester,addressee,status")
      .or(`requester.eq.${me.id},addressee.eq.${me.id}`),
    sb.from("messages").select("sender,receiver,created_at").or(`sender.eq.${me.id},receiver.eq.${me.id}`).order("created_at", { ascending: false }).limit(300)
  ]);
  const byId = {}; (people || []).forEach(p => { byId[p.id] = p; nameCache[p.id] = p.name; });
  const rel = {}; (fr || []).forEach(f => rel[f.requester === me.id ? f.addressee : f.requester] = f);
  const incoming = (fr || []).filter(f => f.addressee === me.id && f.status === "pending");
  const friends = (fr || []).filter(f => f.status === "accepted");
  const lastAt = {};
  (rmsgs || []).forEach(m => { const o = m.sender === me.id ? m.receiver : m.sender; const t = Date.parse(m.created_at) || 0; if (!lastAt[o] || t > lastAt[o]) lastAt[o] = t; });
  const rcm = recentMap(); Object.keys(rcm).forEach(k => { if (!lastAt[k] || rcm[k] > lastAt[k]) lastAt[k] = rcm[k]; });
  friends.sort((a, b) => (lastAt[b.requester === me.id ? b.addressee : b.requester] || 0) - (lastAt[a.requester === me.id ? a.addressee : a.requester] || 0));
  const others = (people || []).filter(p => !rel[p.id]);
  const person = (p, extra) => `<div class="card row">${avatar(p.name, true, p.avatar_url, p.id)}<div style="flex:1"><div class="name lnk" onclick="openProfile('${p.id}')">${esc(p.name)}</div>${p.bio ? `<div class="meta">${esc(p.bio)}</div>` : ""}${extra}</div></div>`;
  let h = "";
  if (incoming.length){
    h += `<h2 class="h2">Friend requests</h2>` + incoming.map(f => byId[f.requester] ? person(byId[f.requester], `<div class="btns"><button class="btn" onclick="answer(${f.id},'accepted')">Confirm</button><button class="btn alt" onclick="answer(${f.id},'declined')">Delete</button></div>`) : "").join("");
  }
  h += `<h2 class="h2">Your friends</h2>` + (friends.length
    ? friends.map(f => { const o = byId[f.requester === me.id ? f.addressee : f.requester]; return o ? person(o, `<div class="btns"><button class="btn soft" onclick="openChat('${o.id}')">Message</button><button class="btn alt" onclick="unfriend(${f.id},'${o.id}')">Unfriend</button></div>`) : ""; }).join("")
    : `<div class="empty">No friends yet. Add someone below.</div>`);
  h += `<h2 class="h2">People you may know</h2>` + (others.length
    ? others.map(p => person(p, `<div class="btns"><button class="btn soft" onclick="addFriend('${p.id}')">Add friend</button></div>`)).join("")
    : `<div class="empty">No one else has joined yet. Share the link with a friend.</div>`);
  const sent = (fr || []).filter(f => f.requester === me.id && f.status === "pending");
  if (sent.length) h += `<h2 class="h2">Requests you sent</h2>` + sent.map(f => byId[f.addressee] ? person(byId[f.addressee], `<div class="meta">Waiting for a reply</div>`) : "").join("");
  $("main").innerHTML = h;
}
async function addFriend(id){
  const { error } = await sb.from("friendships").insert({ requester: me.id, addressee: id });
  if (error) alert(error.message);
  tab === "profile" ? renderProfile(viewId) : renderFriends();
}
const nameCache = {};
async function unfriend(fid, uid){
  const n = nameCache[uid] || "this person";
  if (!confirm("Unfriend " + n + "?")) return;
  const { data, error } = await sb.from("friendships").delete().eq("id", fid).select("id");
  if (error) return alert(error.message);
  if (!data || !data.length) return alert("Could not unfriend. Run migration-5.sql in Supabase first.");
  tab === "profile" ? renderProfile(viewId) : renderFriends();
}
async function answer(id, status){
  const { error } = await sb.from("friendships").update({ status }).eq("id", id);
  if (error) alert(error.message);
  tab === "profile" ? renderProfile(viewId) : renderFriends();
  refreshBell();
}

/* ---------- profile ---------- */
const ICON_BACK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8"/></svg>`;
const COVER_WAVES = `<svg class="cw" viewBox="0 0 400 160" preserveAspectRatio="none" aria-hidden="true"><path d="M215 0C235 62 330 78 400 38V0z" fill="rgba(90,165,255,.42)"/><path d="M0 120C90 88 170 150 260 112S370 86 400 100V160H0z" fill="rgba(255,255,255,.09)"/><path d="M300 0C300 40 350 60 400 62V0z" fill="rgba(255,255,255,.1)"/><circle cx="60" cy="40" r="46" fill="rgba(255,255,255,.06)"/></svg>`;
const IC = {
  cam: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  pen: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
  share: '<path d="M14 4l7 6-7 6v-4c-6 0-9 2-11 6 1-7 4-11 11-12z"/>',
  doc: '<path d="M6 3h8l4 4v14H6z" fill="currentColor"/><path d="M9 12h6M9 16h6" stroke="#fff"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6"/><circle cx="17" cy="9" r="2.5"/><path d="M18 14c2.5.4 4 2.2 4 5"/>',
  thumb: '<path d="M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM7 11l4-8a2.5 2.5 0 0 1 2.5 2.5V9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.8 20H7"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.5-6 8-6s8 2 8 6"/>',
  cal: '<rect x="4" y="5" width="16" height="16" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  img: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-9 9"/>',
  vid: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5l5 2.5-5 2.5z"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.800 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  brief: '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.5 7.2L3 21l1.8-5.5A8 8 0 1 1 21 12z"/>',
  userx: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6"/><path d="M16 10h6"/>',
  cap: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11.500V16c0 1.500 3 3 6 3s6-1.500 6-3v-4.500"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.600 0l3-3a4 4 0 0 0-5.600-5.600l-1 1"/><path d="M14 10a4 4 0 0 0-5.600 0l-3 3a4 4 0 0 0 5.600 5.600l1-1"/>'
};
const ic = (n, c) => `<svg class="ic ${c || ""}" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;
function siteUrl(w){ return /^https?:\/\//i.test(w) ? w : "https://" + w; }
function joinedOn(u){ if (!u.created_at) return ""; const d = new Date(u.created_at); return d.getFullYear() + "/" + String(d.getMonth() + 1).padStart(2, "0"); }
function introRows(u){
  const r = [];
  if (u.location) r.push(["pin", "Lives in <b>" + esc(u.location) + "</b>"]);
  if (u.work) r.push(["brief", "Works at <b>" + esc(u.work) + "</b>"]);
  if (u.education) r.push(["cap", "Studied at <b>" + esc(u.education) + "</b>"]);
  if (u.website) r.push(["link", `<a href="${esc(siteUrl(u.website))}" target="_blank" rel="noopener noreferrer">${esc(u.website)}</a>`]);
  if (joinedOn(u)) r.push(["cal", "Joined <b>" + joinedOn(u) + "</b>"]);
  return r;
}
async function renderProfile(id){
  const mine = id === me.id;
  pfTab = "photos"; pfReels = [];
  $("main").innerHTML = `<div class="empty">Loading…</div>`;
  let u = me, fr = null, fcount = 0, fppl = [];
  const pc = sb.from("posts").select("id", { count: "exact", head: true }).eq("user_id", id);
  if (!mine){
    const [{ data: pr, error }, { data: f }, { count: pcount }] = await Promise.all([
      sb.from("profiles").select("*").eq("id", id).maybeSingle(),
      sb.from("friendships").select("id,requester,addressee,status")
        .or(`and(requester.eq.${me.id},addressee.eq.${id}),and(requester.eq.${id},addressee.eq.${me.id})`).maybeSingle(),
      pc
    ]);
    if (!(cur && cur.t === "profile" && cur.id === id)) return;
    if (!pr) { $("main").innerHTML = `<button class="back" onclick="goBack()">‹ Back</button><div class="empty">${error ? esc(error.message) : "Profile not found."}</div>`; return; }
    u = pr; fr = f; u._posts = pcount || 0; nameCache[id] = pr.name;
  } else {
    const { count: pcount } = await pc;
    if (!(cur && cur.t === "me")) return;
    u = Object.assign({}, me, { _posts: pcount || 0 });
  }
  /* friends of whoever's profile this is (shown for everyone) */
  try {
    const { data: pf } = await sb.rpc("profile_friends", { p_user: id });
    fppl = pf || []; fcount = fppl.length ? Number(fppl[0].total) : 0;
  } catch (e) {}
  if (!(cur && (cur.t === "me" || (cur.t === "profile" && cur.id === id)))) return;
  const verified = VERIFIED.includes(String(u.name || "").toLowerCase()) ? ICON_VERIFIED : "";
  const cover = u.cover_url ? `<img src="${esc(u.cover_url)}" alt="Cover photo" onclick="openPhoto(this.src)">` : COVER_WAVES;
  const topBtn = mine ? `<button class="cvcam" onclick="$('cv-file').click()">${ic("cam")}Cover</button>` : `<button class="cvb" onclick="goBack()" aria-label="Back">${ICON_BACK}</button>`;
  const avAct = mine ? `<button class="cam" onclick="$('av-file').click()" aria-label="Change photo">${ic("cam")}</button>` : "";
  const avImg = u.avatar_url ? avatar(u.name, "xl", u.avatar_url).replace("<img ", `<img onclick="openPhoto('${esc(u.avatar_url)}')" `) : avatar(u.name, "xl");
  const tag = u.bio ? `<div class="pbio${u.bio.length <= 40 && !/\n/.test(u.bio) ? " ln" : ""}"><span>${esc(u.bio)}</span></div>` : "";
  let h = `<div class="pcvr">${cover}${topBtn}</div><div class="card pinfo"><div class="pavw">${avImg}${avAct}</div><div class="nm">${esc(u.name)}${verified}</div>${tag}`;
  if (mine) h += `<input id="av-file" type="file" accept="image/*" class="hidden" onchange="setAvatar(this)"><input id="cv-file" type="file" accept="image/*" class="hidden" onchange="setCover(this)"><div id="av-msg" class="meta"></div>`;
  h += `<button class="pfmb" onclick="openPfMenu('${id}')" aria-label="Menu"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button><div class="pflk" aria-label="Likes">${ic("thumb", "fill")}<b id="st-likes">–</b></div>${mine ? "" : `<div class="pbtns">`}`;
  if (!mine){
    if (!fr) h += `<button class="btn" onclick="addFriend('${id}')">${ic("plus")}Add friend</button>`;
    else if (fr.status === "accepted") h += `<button class="btn" onclick="openChat('${id}')">${ic("chat")}Message</button><button class="btn alt" onclick="unfriend(${fr.id},'${id}')">${ic("userx")}Unfriend</button>`;
    else if (fr.status === "pending" && fr.requester === me.id) h += `<div class="meta">Request sent · waiting for a reply</div>`;
    else if (fr.status === "pending") h += `<button class="btn" onclick="answer(${fr.id},'accepted')">Confirm</button><button class="btn alt" onclick="answer(${fr.id},'declined')">Delete</button>`;
  }
  if (!mine) h += `</div>`;
  h += `</div>`;
  const rows = introRows(u);
  if (rows.length || mine){
    h += `<div class="card intro"><svg class="swoosh" viewBox="0 0 120 74" aria-hidden="true"><path d="M30 0C80 4 112 30 120 74V0z" fill="rgba(90,140,255,.22)"/><path d="M62 0C98 6 116 26 120 52V0z" fill="#2F6BFF"/></svg><div class="ihead"><i>${ic("user")}</i>Intro</div>${rows.map(r => `<div class="irow"><span class="ico">${ic(r[0])}</span><span>${r[1]}</span></div>`).join("")}`;
    h += `</div>`;
  }
  if (fppl.length){
    h += `<div class="card fcard"><div class="ctitle${mine ? " lnk" : ""}"${mine ? ` onclick="go('friends')"` : ""}>See all friends <small>${fcount}</small></div><div class="fgrid sm">${fppl.map(p => `<div class="f">${avatar(p.name, false, p.avatar_url, p.id)}<div class="nmx">${esc(p.name)}</div></div>`).join("")}</div></div>`;
  }
  h += ["photos", "videos", "posts"].map(k => `<div class="card pbox" onclick="openAlbum('${k}','${id}')"><div class="pbt">${k === "photos" ? "Photos" : k === "videos" ? "Videos" : "Posts"}</div><div id="pv-${k}"><div class="empty">Loading…</div></div></div>`).join("") + `<div id="feed"><div class="empty">Loading…</div></div>`;
  $("main").innerHTML = h;
  if (mine) updateHeader();
  loadFeed(id);
  loadPfReels(id);
}
async function handleInvite(){
  let inv = null; try { inv = localStorage.getItem("circle_inv"); } catch (e) {}
  if (!inv) return;
  try { localStorage.removeItem("circle_inv"); } catch (e) {}
  if (!me || inv === me.id) return;
  const { data: ex } = await sb.from("friendships").select("id").or(`and(requester.eq.${me.id},addressee.eq.${inv}),and(requester.eq.${inv},addressee.eq.${me.id})`).limit(1);
  if (ex && ex.length) return;
  const { data: p } = await sb.from("profiles").select("name").eq("id", inv).maybeSingle();
  if (!p) return; /* the person who invited you is not found (or blocked you) */
  const { error } = await sb.from("friendships").insert({ requester: me.id, addressee: inv });
  if (!error) alert("Friend request sent to " + p.name + " (they invited you to Circle).");
}
async function shareProfile(name){
  const base = (location.hostname === "localhost" ? "https://circle-indol-tau.vercel.app" : location.origin) + "/";
  /* my own profile: an invite link, so whoever opens it and signs up sends me a friend request */
  const data = name ? { title: "Circle", text: name + " on Circle", url: base }
    : { title: "Circle", text: "Add me on Circle, a private app for friends and family:", url: base + "?inv=" + me.id };
  shareIt(data);
}
function renderEdit(){
  const f = (id, label, val, ph, max) => `<label class="fld" for="${id}">${label}</label><input id="${id}" maxlength="${max || 80}" value="${esc(val || "")}" placeholder="${ph || ""}">`;
  $("main").innerHTML = `<button class="back" onclick="goBack()">‹ Back</button><div class="card"><div class="name" style="font-size:20px">Edit profile</div>
    ${f("m-name", "Name", me.name, "", 60)}
    <label class="fld" for="m-bio">About you</label><textarea id="m-bio" maxlength="200" placeholder="A short bio (optional)">${esc(me.bio || "")}</textarea>
    ${f("m-loc", "Lives in", me.location, "City, Country")}
    ${f("m-work", "Works at", me.work, "Job or company")}
    ${f("m-edu", "Studied at", me.education, "School or university")}
    ${f("m-web", "Website", me.website, "example.com", 120)}
    <div id="m-msg" class="meta" style="min-height:20px;margin-top:8px"></div>
    <div class="btns"><button class="btn alt" onclick="goBack()">Cancel</button><button class="btn" onclick="saveProfile()">Save</button></div>
    <div class="meta" style="margin-top:12px">Change your profile photo or cover from your profile page (tap the 📷).</div></div>`;
}
async function saveProfile(){
  const v = id => $(id).value.trim();
  const name = v("m-name"), bio = v("m-bio");
  if (!name){ $("m-msg").textContent = "Name cannot be empty."; return; }
  const extra = { location: v("m-loc") || null, work: v("m-work") || null, education: v("m-edu") || null, website: v("m-web") || null };
  let { data, error } = await sb.from("profiles").update({ name, bio, ...extra }).eq("id", me.id).select("*").single();
  if (error && /column|schema cache/i.test(error.message)){
    ({ data, error } = await sb.from("profiles").update({ name, bio }).eq("id", me.id).select("*").single());
    if (!error){ me = data; syncMe(); updateHeader(); $("m-msg").textContent = "Name and bio saved. To save the other details, run migration-4.sql in Supabase first."; return; }
  }
  if (error){ $("m-msg").textContent = error.message; return; }
  me = data; syncMe(); updateHeader(); goBack();
}
/* keep every cached copy of my name/photo in step after a save, so friends, chats, posts and calls show the new one */
function syncMe(){
  if (!me) return;
  nameCache[me.id] = me.name;
  window.profCache = Object.assign(window.profCache || {}, { [me.id]: { id: me.id, name: me.name, avatar_url: me.avatar_url } });
}
async function cropTo(file, w, h){
  try {
    const bmp = await createImageBitmap(file);
    const ar = w / h; let sw = bmp.width, sh = sw / ar;
    if (sh > bmp.height){ sh = bmp.height; sw = sh * ar; }
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, w, h);
    return await new Promise(r => c.toBlob(r, "image/jpeg", 0.85)) || file;
  } catch (e) { return file; }
}
function dropOld(url){ if (!url) return; const i = url.indexOf("/" + BUCKET + "/"); if (i > -1) sb.storage.from(BUCKET).remove([decodeURIComponent(url.slice(i + BUCKET.length + 2))]); }
async function setImage(input, kind){
  const f = input.files && input.files[0]; if (!f) return;
  const msg = $("av-msg"); msg.textContent = "Uploading…";
  const blob = kind === "avatar" ? await cropTo(f, 480, 480) : await cropTo(f, 1280, 540);
  const path = `${me.id}/${kind}-${Date.now()}.jpg`;
  let url;
  try { url = await uploadMedia(BUCKET, path, blob, "image/jpeg"); }
  catch (ue){ msg.textContent = "Upload failed: " + ue.message; return; }
  const col = kind === "avatar" ? "avatar_url" : "cover_url", old = me[col];
  const { data, error } = await sb.from("profiles").update({ [col]: url }).eq("id", me.id).select("*").single();
  if (error){
    sb.storage.from(BUCKET).remove([path]);
    msg.textContent = /column|schema cache/i.test(error.message) ? "Cover photos need migration-4.sql to be run in Supabase first." : error.message;
    return;
  }
  me = data; syncMe(); dropOld(old); rerender();
}
const setAvatar = input => setImage(input, "avatar");
const setCover = input => setImage(input, "cover");

/* ---------- my caller song: whoever calls me hears it until I answer ---------- */
/* a song from the admins' list (call_songs) or one from the person's own phone ("own"), and 5 to 30 seconds of it */
let csAudio = null, csList = [], csOpen = "", csBar = null, csBusy = false, csFile = null, csUrl = null;
function openCallSong(){ navTo({ t: "callsong" }); }
function csStop(){
  if (csAudio){ try { csAudio.pause(); } catch (e) {} csAudio = null; }
  if (csUrl){ URL.revokeObjectURL(csUrl); csUrl = null; }
  if (csBar) csBar.pos(null);
  const b = $("cs-play"); if (b) b.textContent = "Listen";
}
async function renderCallSong(){
  csStop(); csBar = null; csOpen = ""; csFile = null;
  $("main").innerHTML = `<button class="back" onclick="goBack()">‹ Back</button><div class="card sg">${setHead("🎵", "linear-gradient(135deg,#ec4899,#be185d)", "My caller song", "Friends hear it until you answer")}<div id="cs-list" role="radiogroup" aria-label="My caller song"><div class="empty">Loading…</div></div></div>`;
  const { data, error } = await sb.from("call_songs").select("*").order("created_at", { ascending: false });
  if (!$("cs-list")) return;
  if (error){ $("cs-list").innerHTML = `<div class="empty">${esc(error.message)}</div>`; return; }
  csList = data || []; csDraw();
}
function csMine(){ const c = me.settings && me.settings.call_song; return c && (c.own || csList.some(s => s.id === c.id)) ? c : null; }
function csOwn(){ return me.settings && me.settings.my_song || null; } /* my own song stays here, so it can be picked again after trying another */
function csDraw(){
  const el = $("cs-list"); if (!el) return;
  csStop(); csBar = null;
  const mine = csMine(), on = mine ? (mine.own ? "own" : mine.id) : "", own = csOwn();
  const acts = `<button class="btn alt" id="cs-play" onclick="csListen()">Listen</button><button class="btn" id="cs-save" onclick="csSave()">Save</button>`;
  const bar = `<div id="cs-cut"></div><div class="meta">Drag the two ends to choose the part (5 to 30 seconds)</div>`;
  const row = (id, name, icon, body) => `<div class="cs-row${on === id ? " on" : ""}"><button class="cs-pick" role="radio" aria-checked="${on === id}" onclick="csTap('${esc(id)}')"><span>${icon}</span><b>${esc(name)}</b><i></i></button>${id && csOpen === id ? body : ""}</div>`;
  el.innerHTML = row("", "Normal tone", "🔔")
    + row("own", csFile ? csFile.name : own ? own.name : "A song from my phone", "📱", (csFile ? bar : "") + `<div class="btns">${csFile || own ? acts : ""}</div><div class="btns"><button class="btn alt" onclick="$('cs-file').click()">Choose another song</button></div>`)
    + csList.map(s => row(s.id, s.name, "🎵", bar + `<div class="btns">${acts}</div>`)).join("")
    + `<input id="cs-file" type="file" accept="audio/*" class="hidden" onchange="csPick(this)"><div id="cs-msg" class="meta" style="min-height:20px"></div>`;
  const again = { min: 5, max: 30, touch: csStop, done: () => { csStop(); csListen(); } };
  if (csOpen === "own"){ if (csFile) csBar = makeSongBar($("cs-cut"), Object.assign({ dur: csFile.dur, peaks: csFile.peaks(0, csFile.dur) }, again)); return; }
  const s = csList.find(x => x.id === csOpen); if (!s) return;
  /* the admin may use only a part of the stored file: base .. base + seconds */
  const pk = s.peaks || [], t = +(s.total || s.seconds), b0 = +s.base || 0, cutPk = pk.slice(Math.floor(b0 / t * pk.length), Math.ceil((b0 + +s.seconds) / t * pk.length));
  csBar = makeSongBar($("cs-cut"), Object.assign({ dur: +s.seconds, peaks: cutPk, from: on === s.id ? mine.from : 0, len: on === s.id ? mine.len : 30 }, again));
}
async function csPick(input){
  const f = input.files && input.files[0]; input.value = ""; if (!f) return;
  csStop(); const msg = t => { const m = $("cs-msg"); if (m) m.textContent = t; }; msg("Opening the song…");
  let s; try { s = await openSongFile(f); } catch (e) { return msg(e.message); }
  if (!$("cs-list")) return; /* left the page */
  csFile = s; csOpen = "own"; csDraw();
}
/* a song opens its bar and starts playing; "Normal tone" is saved at once */
function csTap(id){
  if (!id) return csStore({ id: "" }); /* chosen on purpose: the "pick a song" note is not shown any more */
  if (id === "own" && !csFile && !csOwn()) return $("cs-file").click();
  if (csOpen === id){ csOpen = ""; return csDraw(); }
  csOpen = id; csDraw(); csListen();
}
function csListen(){
  if (csAudio) return csStop();
  let url, from = 0, len;
  if (csOpen === "own"){
    if (csFile){ len = csBar.len; url = csUrl = URL.createObjectURL(csFile.wav(csBar.from, len)); }
    else if (csOwn()){ url = csOwn().url; len = csOwn().len; }
  } else { const s = csList.find(x => x.id === csOpen); if (s && csBar){ url = s.url; from = (+s.base || 0) + csBar.from; len = csBar.len; } }
  if (!url) return;
  const a = csAudio = playSongPart(url, from, len);
  $("cs-play").textContent = "Stop";
  a.play().catch(() => { if (csAudio === a){ csStop(); soon("Could not play the song."); } });
  const line = () => { if (csAudio !== a || !csBar) return; csBar.pos((a.currentTime - from) / len); requestAnimationFrame(line); }; line();
}
async function csSave(){
  const r = x => Math.round(x * 10) / 10;
  if (csOpen !== "own"){
    if (csBar && csOpen) csStore({ id: csOpen, name: (csList.find(x => x.id === csOpen) || {}).name, from: r(csBar.from), len: r(csBar.len) });
    return;
  }
  if (!csFile) return csOwn() && csStore(csOwn());
  const b = $("cs-save"), f = csFile, len = csBar.len; if (b.disabled) return;
  const blob = f.wav(csBar.from, len), path = me.id + "/my-song.wav"; /* one file per person: a new song replaces the old one */
  csStop(); b.disabled = true; $("cs-msg").textContent = "Uploading…";
  try {
    try { await sb.storage.from(BUCKET).remove([path]); } catch (e) {} /* only matters when the backup storage was used */
    const url = await uploadMedia(BUCKET, path, blob, "audio/wav");
    if (csFile === f) csFile = null;
    await csStore({ own: true, name: f.name, url: url + "?v=" + Date.now(), from: 0, len: Math.floor(len * 10) / 10 }); /* ?v= : phones fetch the new song, not the old copy */
  } catch (e) { b.disabled = false; const m = $("cs-msg"); if (m) m.textContent = "Upload failed: " + (e && e.message || ""); }
}
/* opening Messages without a caller song: a note that says where to pick one. "Later" hides it until the next day */
async function csHint(){
  const c = me && me.settings && me.settings.call_song, day = new Date().toDateString();
  if (!me || (c && (c.id === "" || c.own))) return;
  try { if (localStorage.getItem("circle_cs_later") === day) return; } catch (e) {}
  const { data } = await sb.from("call_songs").select("id");
  if (!data || data.some(s => c && s.id === c.id)) return; /* already picked */
  if (!(cur && cur.t === "inbox") || $("cs-hint") || $("sheet") || (typeof call !== "undefined" && call)) return;
  const d = document.createElement("div"); d.id = "cs-hint"; d.className = "cs-hint"; d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true");
  d.innerHTML = `<div class="cs-hc"><div class="cs-hi">🎵</div><b>Set your caller song</b><p>When friends call you, they hear the song you choose until you answer.</p><p class="cs-where">Messages › ☰ › Settings › My caller song</p><button class="btn" id="cs-go">Choose a song</button><button class="btn alt" id="cs-later">Later</button></div>`;
  const later = () => { try { localStorage.setItem("circle_cs_later", day); } catch (e) {} };
  d.querySelector("#cs-later").onclick = () => { later(); ovClose("cshint") || d.remove(); };
  d.querySelector("#cs-go").onclick = () => { if (!ovClose("cshint", openCallSong)){ d.remove(); openCallSong(); } };
  document.body.appendChild(d);
  ovOpen("cshint", () => { later(); d.remove(); }); /* the phone's Back button closes it too */
}
/* settings holds other things too: read the newest copy and change only the song */
async function csStore(song){
  if (csBusy) return; csBusy = true;
  try {
    const { data: p, error: e1 } = await sb.from("profiles").select("settings").eq("id", me.id).single();
    if (e1) throw e1;
    const st = Object.assign({}, p.settings); st.call_song = song; if (song.own) st.my_song = song;
    const { error } = await sb.from("profiles").update({ settings: st }).eq("id", me.id);
    if (error) throw error;
    me.settings = st; csOpen = ""; csDraw(); soon("Saved");
  } catch (e) { soon(e && e.message || "Failed"); }
  csBusy = false;
}

/* ---------- search + saved ---------- */
function renderSearch(){
  $("main").innerHTML = `<div class="card"><input id="s-q" placeholder="Search people by name…" oninput="searchSoon()" aria-label="Search people" autocomplete="off"></div><div id="s-res"><div class="empty">Type a name to find people.</div></div>`;
  $("s-q").focus();
}
let searchT;
function searchSoon(){ clearTimeout(searchT); searchT = setTimeout(doSearch, 250); }
async function doSearch(){
  const box = $("s-q"); if (!box) return;
  const q = box.value.trim().replace(/[%_,()]/g, "");
  if (!q){ $("s-res").innerHTML = `<div class="empty">Type a name to find people.</div>`; return; }
  const { data, error } = await sb.from("profiles").select("id,name,bio,avatar_url").ilike("name", "%" + q + "%").limit(20);
  if (!$("s-res") || tab !== "search") return;
  $("s-res").innerHTML = error ? `<div class="empty">${esc(error.message)}</div>`
    : !data.length ? `<div class="empty">No one found.</div>`
    : data.map(u => `<div class="card row lnk" style="margin-bottom:10px" onclick="openProfile('${u.id}')">${avatar(u.name, true, u.avatar_url)}<div><div class="name">${esc(u.name)}</div>${u.bio ? `<div class="meta">${esc(u.bio)}</div>` : ""}</div></div>`).join("");
}
function renderPost(id){
  $("main").innerHTML = `<button class="back" onclick="goBack()">‹ Back</button><div id="feed"><div class="empty">Loading…</div></div>`;
  loadFeed(null, [id]);
}
function renderSaved(){
  $("main").innerHTML = `<button class="back" onclick="goBack()">‹ Back</button><div id="feed"><div class="empty">Loading…</div></div>`;
  loadFeed(null, [...saved]);
}


/* ---------- sound ---------- */
let audioCtx = null;
function unlockAudio(){
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === "suspended") audioCtx.resume(); } catch (e) {}
}
["click", "touchstart", "keydown"].forEach(ev => document.addEventListener(ev, unlockAudio, { passive: true }));
function tone(kind){
  const k = kind === "in" ? "in" : "out";
  try {
    const t = TONES[cfg[k + "Tone"]] || TONES.chime, vol = (VOLS[cfg.vol] || VOLS.high)[1] * (k === "in" ? 1 : .75) * .8;
    const play = () => t[1].forEach(([f, d, len]) => {
      const now = audioCtx.currentTime, o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = "triangle"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + d);
      g.gain.exponentialRampToValueAtTime(vol, now + d + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + d + len + 0.1);
      o.connect(g); g.connect(audioCtx.destination); o.start(now + d); o.stop(now + d + len + 0.15);
    });
    if (!audioCtx) unlockAudio();
    if (audioCtx && t[1].length){ if (audioCtx.state === "running") play(); else { const asked = Date.now(); audioCtx.resume().then(() => { if (Date.now() - asked < 1000) play(); /* a sound that waited while the app was closed is dropped */ }).catch(() => {}); } }
  } catch (e) {}
  try { const v = VIBS[cfg[k + "Vib"]]; if (v && v[1].length && navigator.vibrate) navigator.vibrate(v[1]); } catch (e) {}
}

/* ---------- realtime (instant messages) ---------- */
let rt = null;
function startRealtime(){
  if (rt || !me) return;
  try {
    rt = sb.channel("msgs-" + me.id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "receiver=eq." + me.id }, p => onIncoming(p.new))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages", filter: "sender=eq." + me.id }, p => {
        if (cur && cur.t === "chat" && p.new && cur.id === p.new.receiver) loadChat(false);
        else listRefresh();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "sender=eq." + me.id }, p => {
        /* a message I sent (from this phone or another): the chat goes to the top at once */
        if (p.new) touchRecent(p.new.receiver);
        listRefresh();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages", filter: "receiver=eq." + me.id }, () => listRefresh())

      .subscribe(st => { rtOk = st === "SUBSCRIBED"; });
  } catch (e) {}
  /* calls get their own channel, so a problem here can never stop the message channel */
  try {
    sb.channel("calls-" + me.id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "call_log", filter: "callee=eq." + me.id }, p => { if (p.new) touchRecent(p.new.caller); listRefresh(); })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "call_log", filter: "caller=eq." + me.id }, p => { if (p.new) touchRecent(p.new.callee); listRefresh(); })
      .subscribe();
  } catch (e) {}
}
function onIncoming(m){
  if (!m || blockSet.has(m.sender)) return;
  sb.from("messages").update({ delivered_at: new Date().toISOString() }).eq("id", m.id).is("delivered_at", null).then(() => {}, () => {});
  const inThis = cur && cur.t === "chat" && cur.id === m.sender;
  /* only a fresh message makes a sound (nothing when the app is just being opened) */
  if (Date.now() - new Date(m.created_at || Date.now()).getTime() < 15000 && !justOpened()) tone("in");
  touchRecent(m.sender);
  if (inThis) loadChat(false);
  else { refreshBell(); listRefresh(); }
}
/* the chat list refreshes by itself (no loading flash) when something arrives, is sent, or a call happens */
let listT = null;
function listRefresh(){
  if (!(cur && cur.t === "inbox")) return;
  clearTimeout(listT);
  listT = setTimeout(() => { if (cur && cur.t === "inbox") renderInbox(true); }, 250);
}
setInterval(() => { if (!document.hidden && me && cur && cur.t === "inbox") renderInbox(true); }, 10000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) listRefresh(); });

/* ---------- online status: Realtime presence + last_seen heartbeat ---------- */
let pres = null, onlineIds = new Set(), presOk = false, seenAt = {}, seenOk = false;
const isOn = id => onlineIds.has(id) || (seenAt[id] && Date.now() - seenAt[id] < 80000);
function startPresence(){
  if (!me) return;
  if (pres){ try { sb.removeChannel(pres); } catch (e) {} pres = null; }
  try {
    pres = sb.channel("online-users", { config: { presence: { key: me.id } } });
    pres.on("presence", { event: "sync" }, () => {
      onlineIds = new Set(Object.keys(pres.presenceState()));
      presOk = true; paintPresence();
    }).subscribe(st => { if (st === "SUBSCRIBED" && cfg.online && !document.hidden) { try { pres.track({ at: Date.now() }); } catch (e) {} } });
  } catch (e) {}
}
function setPresence(){
  if (!pres) return;
  try { (cfg.online && !document.hidden) ? pres.track({ at: Date.now() }) : pres.untrack(); } catch (e) {}
}
async function refreshSeen(){
  if (!me) return;
  const ids = new Set([...document.querySelectorAll(".avwrap[data-uid]")].map(e => e.dataset.uid));
  if (cur && cur.t === "chat" && chatId) ids.add(chatId);
  ids.delete(me.id);
  if (!ids.size) return;
  const { data, error } = await sb.from("profiles").select("id,last_seen").in("id", [...ids]);
  if (error || !data) return;
  seenOk = true;
  data.forEach(p => { seenAt[p.id] = p.last_seen ? new Date(p.last_seen).getTime() : 0; });
  paintPresence();
}
async function beat(){
  if (!me || document.hidden) return;
  if (cfg.online) sb.from("profiles").update({ last_seen: new Date().toISOString() }).eq("id", me.id).then(() => {}, () => {});
  setPresence();
  await refreshSeen();
}
document.addEventListener("visibilitychange", () => {
  if (!me) return;
  if (document.hidden) return setPresence();
  if (pres && pres.state !== "joined") startPresence();
  beat();
  if (cur && cur.t === "chat") loadChat(false);
});
window.addEventListener("online", () => { if (me){ startPresence(); beat(); } });
setInterval(beat, 25000);
function paintChatStatus(){
  const w = $("chat-avw"), s = $("chat-sub"); if (!w || !s) return;
  const on = !!isOn(chatId);
  w.classList.toggle("on", on);
  s.textContent = (presOk || seenOk) ? (on ? "Online" : "Offline") : "";
}
function paintPresence(){
  if (cur && cur.t === "chat") paintChatStatus();
  document.querySelectorAll(".avwrap[data-uid]").forEach(el => el.classList.toggle("on", !!isOn(el.dataset.uid)));
}

/* ---------- small helpers for the chat look ---------- */
function soon(t){
  let el = $("toast");
  if (!el){ el = document.createElement("div"); el.id = "toast"; el.className = "toast"; document.body.appendChild(el); }
  el.textContent = t; el.classList.remove("hidden");
  clearTimeout(soon.t); soon.t = setTimeout(() => el.classList.add("hidden"), 2200);
}
const EMOJIS = ["😊","😂","😍","🥰","😘","😉","😎","🤗","🙂","😢","😭","😕","😮","😡","🤔","😴","👍","🙏","❤️","💙","🔥","🎉","✨","🌹"];
function toggleEmo(id){ const t = $(id || "emo"); if (t) t.classList.toggle("hidden"); }
const POST_EMOJIS = ["😊","😂","🤣","😍","🥰","😘","😉","😎","🤗","🙂","😢","😭","😮","😡","🤔","😴","🥳","😇","🤩","😋","😅","🙈","💪","👍","👏","🙏","❤️","💙","💜","💔","🔥","🎉","✨","🌹","🌞","🌈","🎂","🎁","📸","🇱🇰"];
const emoTray = (id, target) => `<div id="${id}" class="emo-tray hidden">${POST_EMOJIS.map(e => `<button onmousedown="event.preventDefault()" onclick="addEmo('${e}','${target}')" aria-label="${e}">${e}</button>`).join("")}</div>`;
function addEmo(e, tid){
  const el = $(tid || "chat-in"); if (!el) return;
  const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
  el.value = el.value.slice(0, a) + e + el.value.slice(b);
  el.selectionStart = el.selectionEnd = a + e.length;
  el.dispatchEvent(new Event("input"));
}
function emojiOnly(s){
  try { return /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍|️|\s)+$/u.test(s) && s.trim().length <= 24; } catch (e) { return false; }
}
const ICON_SMILE = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><circle cx="9" cy="10" r=".6" fill="currentColor"/><circle cx="15" cy="10" r=".6" fill="currentColor"/><path d="M8 14.5c1 1.5 2.2 2.2 4 2.2s3-.7 4-2.2"/></svg>`;
const ICON_CLIP = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.5l-8 8a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.700 3.700 0 0 1 5.200 5.200l-8.500 8.500a1.900 1.900 0 0 1-2.600-2.600l7.800-7.800"/></svg>`;
const ICON_MIC = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`;
const ICON_PHONE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" fill="currentColor"/></svg>`;
const ICON_VIDEO = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="13" height="12" rx="3" fill="currentColor"/><path d="M16 10.500l5-3v9l-5-3z" fill="currentColor"/></svg>`;
const ICON_INFO = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11v6" stroke-width="2.800"/><circle cx="12" cy="7.200" r="1" fill="currentColor"/></svg>`;

/* ---------- messages ---------- */
let chatId = null, chatKey = "", chatPoll = null, chatServer = [], chatPending = [];
function stopChatPoll(){ if (chatPoll){ clearInterval(chatPoll); chatPoll = null; } }
const ICON_MORE = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="19" r="1.8" fill="currentColor"/></svg>`;
const ICON_SEND = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg>`;
function msgErr(m){
  if (/image_url|hide_seen|blocks/i.test(m)) return "Run migration-chat-v17.sql in Supabase first.";
  if (/row-level security/i.test(m)) return "You can't message this person.";
  return /relation|schema cache|does not exist|permission denied/i.test(m) ? "Messages need migration-5.sql to be run in Supabase first." : m;
}
function clock(t){ return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
function dayLabel(t){
  const d = new Date(t), n = new Date(), y = new Date(); y.setDate(n.getDate() - 1);
  if (d.toDateString() === n.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en", { month: "short", day: "numeric", year: d.getFullYear() === n.getFullYear() ? undefined : "numeric" });
}
/* status of my message: sending / sent / delivered / seen */
function msgState(m){ return m.pending ? "sending" : (m.read_at && !m.hide_seen) ? "seen" : (m.delivered_at || m.read_at) ? "delivered" : "sent"; }
const TICK1 = `<svg class="tk" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 5"/></svg>`;
const TICK2 = `<svg class="tk tk2" viewBox="0 0 22 16" aria-hidden="true"><path d="M2 8.5l3.2 3.2L12 5"/><path d="M9 11.5l.7.7L18 5"/></svg>`;
const TICKW = `<svg class="tk" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2 1.3"/></svg>`;
const TICKD = `<svg class="tk tkm" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="16" fill="none" stroke="#E11D2E" stroke-width="5.5" stroke-linecap="round" stroke-dasharray="80 20.5" transform="rotate(120 20 20)"/><circle cx="20" cy="20" r="6" fill="#2457D6" stroke="none"/></svg>`; /* seen = the Circle logo mark (ring + dot) */
/* red: one tick = sent, two ticks = delivered, the Circle logo mark = seen */
function tickHtml(s){ return s === "sending" ? TICKW : s === "sent" ? TICK1 : s === "delivered" ? TICK2 : TICKD; }

/* avatar with a green dot that shows only while that person is online */
function avOn(p){ return `<span class="avwrap${isOn(p.id) ? " on" : ""}" data-uid="${p.id}">${avatar(p.name, true, p.avatar_url)}<i class="dot"></i></span>`; }
function newChat(){ const s = $("start-chat"); if (s) s.scrollIntoView({ behavior: "smooth", block: "start" }); else go("friends"); }
async function renderInbox(quiet){
  if (quiet !== true) $("main").innerHTML = `<div class="empty">Loading…</div>`;
  const scr = [$("main").scrollTop, window.scrollY];
  const [{ data, error }, { data: fa }, cl] = await Promise.all([
    sb.from("messages").select("*").or(`sender.eq.${me.id},receiver.eq.${me.id}`).order("created_at", { ascending: false }).limit(300),
    sb.from("friendships").select("requester,addressee").eq("status", "accepted")
      .or(`requester.eq.${me.id},addressee.eq.${me.id}`),
    sb.from("call_log").select("caller,callee,kind,created_at").or(`caller.eq.${me.id},callee.eq.${me.id}`).order("created_at", { ascending: false }).limit(100).then(r => r, () => ({ data: [] }))
  ]);
  if (!(cur && cur.t === "inbox")) return;
  if (error){ $("main").innerHTML = `<div class="empty">${esc(msgErr(error.message))}</div>`; return; }
  const conv = new Map();
  data.forEach(m => {
    const o = m.sender === me.id ? m.receiver : m.sender;
    let c = conv.get(o); if (!c){ c = { id: o, last: m, unread: 0 }; conv.set(o, c); }
    if (m.receiver === me.id && !m.read_at) c.unread++;
  });
  /* calls (answered or not) also count: a call newer than the last message shows as the last line and moves the chat up */
  ((cl && cl.data) || []).forEach(r => {
    const o = r.caller === me.id ? r.callee : r.caller, t = Date.parse(r.created_at) || 0;
    let c = conv.get(o); if (!c){ c = { id: o, last: null, unread: 0 }; conv.set(o, c); }
    if (!c.call || t > c.call.t) c.call = { t, kind: r.kind, out: r.caller === me.id };
  });
  pins.forEach(pid => { if (!conv.has(pid)) conv.set(pid, { id: pid, last: null, unread: 0 }); });
  const rc0 = recentMap();
  const fids = (fa || []).map(f => f.requester === me.id ? f.addressee : f.requester).filter(i => !conv.has(i)).sort((a, b) => (rc0[b] || 0) - (rc0[a] || 0));
  const ids = [...new Set([...conv.keys(), ...fids])];
  let ppl = {};
  if (ids.length){ const { data: pp } = await sb.from("profiles").select("id,name,avatar_url").in("id", ids); (pp || []).forEach(p => ppl[p.id] = p); window.profCache = Object.assign(window.profCache || {}, ppl); }
  if (!(cur && cur.t === "inbox")) return;
  let h = `<div class="gbar"><button class="gbtn" onclick="go('groups')"><span aria-hidden="true">👥</span>Groups</button></div>`;
  if (conv.size){
    const rc = recentMap(), ts = c => Math.max(c.last ? Date.parse(c.last.created_at) || 0 : 0, c.call ? c.call.t : 0, rc[c.id] || 0);
    const list = [...conv.values()].sort((a, b) => { const x = pins.indexOf(a.id), y = pins.indexOf(b.id); return x > -1 && y > -1 ? x - y : x > -1 ? -1 : y > -1 ? 1 : ts(b) - ts(a); });
    h += list.map(c => {
      const p = ppl[c.id]; if (!p) return "";
      const pinned = pins.includes(c.id), L = c.last, mine = L && L.sender === me.id;
      const callNew = c.call && (!L || c.call.t > (Date.parse(L.created_at) || 0));
      const missed = L && /^(📹|📞) Missed (video|voice) call$/.test(L.body || "");
      const lastHtml = callNew ? `<span class="clast cok">${c.call.out ? "↗" : "↙"} ${c.call.kind === "video" ? "📹 Video call" : "📞 Voice call"}</span>` : L ? (mine && cfg.ticks ? `<span class="tkl s-${msgState(L)}">${tickHtml(msgState(L))}</span>` : "") + (missed ? `<span class="clast cmiss">${esc(L.body)}</span>` : esc(L.body)) : "Tap to send a message";
      const lastAt = callNew ? c.call.t : L ? L.created_at : 0;
      return `<div class="card crow${c.unread ? " un" : ""}" onclick="openChat('${c.id}')">${avOn(p)}<div class="mid"><div class="top"><span class="name">${esc(p.name)}</span><span class="tr"><span class="meta">${lastAt ? ago(lastAt) : ""}</span><button class="pinb${pinned ? " on" : ""}" onclick="event.stopPropagation();togglePin('${c.id}')" aria-label="Pin chat">📌</button></span></div><div class="last">${lastHtml}</div></div><div class="qcalls"><button class="qb grn" onclick="event.stopPropagation();callFromList('${c.id}','audio')" aria-label="Voice call">${ICON_PHONE}</button><button class="qb blu" onclick="event.stopPropagation();callFromList('${c.id}','video')" aria-label="Video call">${ICON_VIDEO}</button></div>${c.unread ? `<span class="ubadge">${c.unread > 9 ? "9+" : c.unread}</span>` : ""}</div>`;
    }).join("");
  } else {
    h += `<div class="empty">No messages yet. Pick a friend below to start chatting.</div>`;
  }
  const fl = fids.map(i => ppl[i]).filter(Boolean);
  if (fl.length){
    h += `<h2 class="h2" id="start-chat">Start a chat</h2>` + fl.map(p => `<div class="card crow" onclick="openChat('${p.id}')">${avOn(p)}<div class="mid"><div class="name">${esc(p.name)}</div><div class="meta">Tap to send a message</div></div>${qcalls(p.id)}</div>`).join("");
  } else if (!conv.size){
    h += `<div class="empty">Add some friends first, then you can message them.</div>`;
  }
  $("main").innerHTML = h; refreshSeen();
  if (quiet === true){ try { $("main").scrollTop = scr[0]; window.scrollTo(0, scr[1]); } catch (e) {} }
}
/* Groups page: start a new group call, and the groups you called before (live ones can be joined) */
function renderGroups(){
  $("main").innerHTML = `<div class="card crow" onclick="openGroupPicker()"><span class="av gcav" aria-hidden="true">👥</span><div class="mid"><div class="name">New group call</div><div class="meta">Voice or video with up to 8 people</div></div></div><div id="gc-hist"><div class="meta" style="padding:18px 22px">Loading…</div></div>`;
  if (window.gcHistory) gcHistory();
}
async function renderChat(id){
  stopChatPoll();
  if (vr) cancelVoice();
  chatId = id; chatKey = ""; chatServer = []; chatPending = [];
  $("main").innerHTML = `<div class="chat"><div class="chat-top"><button class="bk" onclick="goBack()" aria-label="Back">${ICON_BACK}</button><div id="chat-who" class="chat-who"></div><div class="chat-act"><button class="hb" onclick="startCall('audio')" aria-label="Voice call">${ICON_PHONE}</button><button class="hb" onclick="startCall('video')" aria-label="Video call">${ICON_VIDEO}</button><button class="hb" onclick="chatMenu()" aria-label="More">${ICON_MORE}</button></div></div><div id="chat-list" class="chat-list"><div class="empty">Loading…</div></div><div id="chat-foot"></div></div>`;
  const [{ data: u }, { data: f }] = await Promise.all([
    sb.from("profiles").select("id,name,avatar_url").eq("id", id).maybeSingle(),
    sb.from("friendships").select("id").eq("status", "accepted")
      .or(`and(requester.eq.${me.id},addressee.eq.${id}),and(requester.eq.${id},addressee.eq.${me.id})`).maybeSingle()
  ]);
  if (!(cur && cur.t === "chat" && cur.id === id)) return;
  if (!u){ $("chat-list").innerHTML = `<div class="empty">Person not found.</div>`; return; }
  $("chat-who").innerHTML = `<span class="avw" id="chat-avw">${avatar(u.name, false, u.avatar_url)}<i class="odot"></i></span><span class="wtx"><b>${esc(u.name)}</b><small id="chat-sub"></small></span>`;
  $("chat-who").onclick = () => openProfile(id);
  paintChatStatus(); refreshSeen();
  $("chat-foot").innerHTML = f
    ? `<div id="emo" class="emo-tray hidden">${EMOJIS.map(e => `<button onmousedown="event.preventDefault()" onclick="addEmo('${e}')" aria-label="${e}">${e}</button>`).join("")}</div><div class="chat-bar"><div class="cb-field"><button class="cb-ico" onmousedown="event.preventDefault()" onclick="toggleEmo()" aria-label="Emoji">${ICON_SMILE}</button><textarea id="chat-in" rows="1" maxlength="1000" placeholder="Message…" aria-label="Message" oninput="this.style.height='auto';this.style.height=Math.min(120,Math.max(46,this.scrollHeight))+'px'" onfocus="setTimeout(chatBottom,350)"></textarea><button class="cb-ico" id="chat-mic" onclick="startVoice()" aria-label="Voice message">${ICON_MIC}</button><button class="cb-ico" onclick="$('chat-file').click()" aria-label="Attach">${ICON_CLIP}</button><input id="chat-file" type="file" accept="image/*" multiple class="hidden" onchange="pickChatPhotos(this)"></div><button class="btn send" id="chat-send" onclick="sendChat()" aria-label="Send">${ICON_SEND}</button></div>`
    : `<div class="chat-note">You can only message people who are your friends.</div>`;
  await blocksP;
  if (f && blockSet.has(id)) $("chat-foot").innerHTML = `<div class="chat-note">You blocked this person. <button class="lnk" onclick="unblockUser('${id}')">Unblock</button></div>`;
  else if (f && blockedBy.has(id)) $("chat-foot").innerHTML = `<div class="chat-note">You can't message this person.</div>`;
  await loadChat(true);
  chatPoll = setInterval(() => { if (!document.hidden) loadChat(false); }, rtOk ? 6000 : 2500);
}
function chatBottom(){ const l = $("chat-list"); if (l) l.scrollTop = l.scrollHeight; }
function drawChat(first){
  const list = $("chat-list"); if (!list) return;
  const msgs = [...chatServer, ...chatPending];
  const key = msgs.map(m => m.id + ":" + msgState(m.sender === me.id ? m : {})).join(",");
  if (!first && key === chatKey) return;
  chatKey = key;
  const near = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
  let html = "", lastDay = "";
  if (!msgs.length) html = `<div class="empty" style="margin:auto">Say hi 👋</div>`;
  msgs.forEach(m => {
    const d = dayLabel(m.created_at);
    if (d !== lastDay){ html += `<div class="dsep">${esc(d)}</div>`; lastDay = d; }
    const mine = m.sender === me.id, st = mine && cfg.ticks ? msgState(m) : "";
    const voice = !!(m.image_url && m.body === "🎤 Voice message");
    const cap = m.image_url && (voice || m.body === "📷 Photo") ? "" : esc(m.body);
    html += `<div data-mid="${esc(String(m.id))}" class="msg ${mine ? "me" : "them"}${!m.image_url && emojiOnly(m.body) ? " emo" : ""}${m.image_url ? (voice ? " voice" : " img") : ""}">${m.image_url ? (voice ? `<audio controls preload="metadata" src="${esc(m.image_url)}"></audio>` : `<img class="mimg" src="${esc(m.image_url)}" alt="Photo" onclick="openPhoto(this.src)">`) : ""}${cap}<i>${clock(m.created_at)}</i>${m.pending ? "" : `<button class="fwd" onclick="event.stopPropagation();msgMenu('${esc(String(m.id))}')" aria-label="Share or forward"><svg viewBox="0 0 24 24"><path d="M14 5l7 7-7 7v-4.2c-5 0-8.5 1.6-11 5.2 1-5 4-10 11-11z"/></svg></button>`}</div>${st ? `<div class="tkrow s-${st}">${tickHtml(st)}</div>` : ""}`;
  });
  const last = msgs[msgs.length - 1];
  if (cfg.ticks && last && last.sender === me.id){
    const st = msgState(last);
    html += `<div class="seen s-${st}">${st === "sending" ? "Sending…" : st === "sent" ? "Sent" : st === "delivered" ? "Delivered" : "Seen"}</div>`;
  }
  list.innerHTML = html;
  if (first || near || (last && last.sender === me.id)) chatBottom();
}
async function loadChat(first){
  const id = chatId;
  const { data, error } = await sb.from("messages").select("*")
    .or(`and(sender.eq.${me.id},receiver.eq.${id}),and(sender.eq.${id},receiver.eq.${me.id})`)
    .order("created_at", { ascending: false }).limit(100);
  if (!(cur && cur.t === "chat" && cur.id === id)) return;
  const list = $("chat-list"); if (!list) return;
  if (error){ if (first) list.innerHTML = `<div class="empty">${esc(msgErr(error.message))}</div>`; return; }
  chatServer = data.slice().reverse();
  drawChat(first);
  if (!document.hidden && chatServer.some(m => m.sender === id && !m.read_at)){
    const now = new Date().toISOString(), upd = { read_at: now, delivered_at: now };
    if (!cfg.rr) upd.hide_seen = true;
    await sb.from("messages").update(upd).eq("sender", id).eq("receiver", me.id).is("read_at", null);
    refreshBell();
  }
}
async function sendChat(){
  const el = $("chat-in"), body = el && el.value.trim();
  if (!body) return;
  unlockAudio();
  enablePush(true).catch(() => {}); /* ask for notification permission on the first message */
  const tmp = { id: "t" + Date.now(), sender: me.id, receiver: chatId, body, created_at: new Date().toISOString(), pending: true };
  chatPending.push(tmp); el.value = ""; el.style.height = "46px"; drawChat(true); el.focus();
  const tray = $("emo"); if (tray) tray.classList.add("hidden");
  const { data, error } = await sb.from("messages").insert({ sender: me.id, receiver: chatId, body }).select("*").single();
  chatPending = chatPending.filter(m => m !== tmp);
  if (error){ drawChat(true); el.value = body; return alert(msgErr(error.message)); }
  chatServer.push(data); drawChat(true); tone("out");
  pushNotify(chatId, { kind: "message", text: body });
}

/* ---------- settings (tones, vibration, seen), stored on this phone ---------- */
const TONES = {
  chime: ["Chime", [[880, 0, .28], [1175, .13, .3]]], bell: ["Bell", [[1318, 0, .5], [1760, .02, .4]]],
  drop: ["Drop", [[900, 0, .12], [500, .08, .2]]], pop: ["Pop", [[620, 0, .1], [820, .07, .14]]],
  marimba: ["Marimba", [[523, 0, .18], [659, .1, .18], [784, .2, .25]]], beep: ["Beep", [[1000, 0, .12], [1000, .18, .12]]],
  off: ["Off", []]
};
const VIBS = {
  short: ["Short", [60]], double: ["Double", [70, 70, 70]], long: ["Long", [220]],
  triple: ["Triple", [60, 50, 60, 50, 60]], pulse: ["Pulse", [80, 60, 160]], off: ["Off", []]
};
const VOLS = { low: ["Low", .35], medium: ["Medium", .6], high: ["High", .9], max: ["Max", 1] };
let cfg = { inTone: "chime", outTone: "pop", inVib: "double", outVib: "short", vol: "high", ticks: true, rr: true, online: true };
try { Object.assign(cfg, JSON.parse(localStorage.getItem("circle_cfg") || "{}")); } catch (e) {}
function saveCfg(){ try { localStorage.setItem("circle_cfg", JSON.stringify(cfg)); } catch (e) {} }
function pickCfg(key, val, kind){ cfg[key] = val; saveCfg(); unlockAudio(); tone(kind); drawSettings(); }
function flipCfg(key){
  cfg[key] = !cfg[key]; saveCfg(); drawSettings();
  if (key === "online"){
    if (!cfg.online) sb.from("profiles").update({ last_seen: null }).eq("id", me.id).then(() => {}, () => {});
    setPresence(); if (cfg.online) beat();
  }
}
/* Messages page: the three lines at the top right */
function openInboxMenu(){
  const n = document.querySelector("#hb-menu .frb"), c = n && !n.classList.contains("hidden") ? n.textContent : "";
  sheet([
    { label: `<span>🔔</span> <span>Friend requests</span>${c ? ` <b class="mcount">${esc(c)}</b>` : ""}`, fn: () => go("friends") },
    { label: `<span>⚙️</span> <span>Settings</span>`, fn: openSettings }
  ]);
}
function openSettings(){ navTo({ t: "settings" }); }
function chips(key, map, kind){ return `<div class="chips">${Object.entries(map).map(([k, v]) => `<button class="chip${cfg[key] === k ? " on" : ""}" onclick="pickCfg('${key}','${k}','${kind}')">${v[0]}</button>`).join("")}</div>`; }
function swRow(key, label, sub){ return `<div class="swrow" onclick="flipCfg('${key}')"><div><b>${label}</b><small>${sub}</small></div><span class="sw${cfg[key] ? " on" : ""}"><i></i></span></div>`; }
let blkPpl = [];
function renderSettings(){ drawSettings(); fillBlocked(); }
function setHead(e, bg, t, sub){ return `<div class="sh"><span class="si" style="background:${bg}">${e}</span><div><b>${t}</b>${sub ? `<small>${sub}</small>` : ""}</div></div>`; }
function setRow(k, e, bg, t, sub){ return `<div class="card sg setrow" onclick="openSetSub('${k}')">${setHead(e, bg, t, sub)}<span class="chev">›</span></div>`; }
const SET_SEC = {
  sound: () => `<div class="card sg">${setHead("🔊", "linear-gradient(135deg,#60a5fa,#1d4ed8)", "Vibration & Sound", "Manage vibration and sound settings")}
    <div class="meta">Sound volume</div>${chips("vol", VOLS, "in")}
    <div class="meta">Incoming message tone</div>${chips("inTone", TONES, "in")}
    <div class="meta">Incoming vibration</div>${chips("inVib", VIBS, "in")}
    <div class="meta">Sent message tone</div>${chips("outTone", TONES, "out")}
    <div class="meta">Sent vibration</div>${chips("outVib", VIBS, "out")}</div>`,
  status: () => `<div class="card sg">${setHead("💬", "linear-gradient(135deg,#22c55e,#15803d)", "Message Status", "Control sent, delivered and seen options")}
    ${swRow("ticks", "Show Sent / Delivered / Seen", "Ticks and the status text under my messages")}${swRow("rr", "Let others see when I read", "If off, people see Delivered but never Seen")}</div>`,
  quality: () => `<div class="card sg">${setHead("🎥", "linear-gradient(135deg,#a855f7,#7c3aed)", "Video Call Quality", "Set video call quality")}
    <div class="vqwrap">${typeof vqChips === "function" ? vqChips() : ""}</div></div>`,
  privacy: () => `<div class="card sg">${setHead("🛡️", "linear-gradient(135deg,#2563eb,#1e3a8a)", "Privacy", "Manage your privacy settings")}
    ${swRow("online", "Show my Online status", "If off, nobody sees you as Online")}</div>`,
  notif: () => `<div class="card sg">${setHead("🔔", "linear-gradient(135deg,#fb923c,#f59e0b)", "Notifications", "Customize notifications for messages and calls")}
    <div class="meta" id="push-st">Checking…</div><button class="btn" style="width:100%;margin-top:10px" onclick="pushOn()">🔔 Turn on notifications</button>${window.openCallSetup ? `<button class="btn soft" style="width:100%;margin-top:10px" onclick="openCallSetup()">📞 Lock screen call setup</button>` : ""}</div>`,
  install: () => `<div class="card sg">${setHead("📲", "linear-gradient(135deg,#06b6d4,#0e7490)", "Install app", "Add Circle to your home screen")}
    <button class="btn" style="width:100%" onclick="doInstall()">📲 Install Circle</button></div>`,
  blocked: () => `<div class="card sg">${setHead("⛔", "linear-gradient(135deg,#334155,#0f172a)", "Blocked People", "")}<div id="blk-list"></div></div>`
};
/* phone app only: ask now if there is a newer app; the Update bar appears when there is one */
let updBusy = false;
async function checkUpdate(){
  if (updBusy) return; updBusy = true;
  const say = t => { const e = document.querySelector("#set-upd small"); if (e) e.textContent = t; };
  say("Checking…");
  try { const r = await circleCheckUpdate(); say(r.latest > r.cur ? "A new version of Circle is available" : "You have the newest version"); }
  catch (e) { say("Could not check. Check your internet and try again."); }
  updBusy = false;
}
function openSetSub(k){ navTo({ t: "settings", s: k }); }
function drawSettings(){
  const m = $("main"), y = m.scrollTop, sec = cur && cur.s;
  const back = `<button class="back" onclick="goBack()">‹ Back</button>`;
  if (sec && SET_SEC[sec]) m.innerHTML = back + SET_SEC[sec]();
  else m.innerHTML = back +
    `<div class="card sg setrow" onclick="shareApp()">${setHead("📤", "linear-gradient(135deg,#f59e0b,#ea580c)", "Share Circle", "Invite friends and family")}<span class="chev">›</span></div>` +
    `<div class="card sg setrow" onclick="openCallSong()">${setHead("🎵", "linear-gradient(135deg,#ec4899,#be185d)", "My caller song", "Friends hear it until you answer")}<span class="chev">›</span></div>` +
    setRow("sound", "🔊", "linear-gradient(135deg,#60a5fa,#1d4ed8)", "Vibration & Sound", "Tones, volume and vibration") +
    setRow("status", "💬", "linear-gradient(135deg,#22c55e,#15803d)", "Message Status", "Control sent, delivered and seen options") +
    setRow("quality", "🎥", "linear-gradient(135deg,#a855f7,#7c3aed)", "Video Call Quality", "Low, Medium or High") +
    setRow("privacy", "🛡️", "linear-gradient(135deg,#2563eb,#1e3a8a)", "Privacy", "Online status and more") +
    setRow("notif", "🔔", "linear-gradient(135deg,#fb923c,#f59e0b)", "Notifications", "Messages and calls") +
    (window.openCallSetup ? `<div class="card sg setrow" onclick="openCallSetup()">${setHead("📞", "linear-gradient(135deg,#10b981,#047857)", "Lock screen calls", "Show calls on the lock screen when the app is closed")}<span class="chev">›</span></div>` : "") +
    (installEv ? setRow("install", "📲", "linear-gradient(135deg,#06b6d4,#0e7490)", "Install app", "Add Circle to your home screen") : "") +
    setRow("blocked", "⛔", "linear-gradient(135deg,#334155,#0f172a)", "Blocked People", "Unblock people you blocked") +
    (window.circleInstalled && circleInstalled() ? `<div class="card sg setrow" id="set-upd" onclick="checkUpdate()">${setHead("🔄", "linear-gradient(135deg,#0ea5e9,#0369a1)", "Check for a new version", "Circle 1." + circleInstalled())}<span class="chev">›</span></div>` : "");
  m.scrollTop = y; paintBlocked(); paintPushSt();
}
async function fillBlocked(){
  const ids = [...blockSet];
  blkPpl = [];
  if (ids.length){ const { data } = await sb.rpc("my_blocked_profiles"); blkPpl = data || []; }
  paintBlocked();
}
function paintBlocked(){
  const el = $("blk-list"); if (!el) return;
  el.innerHTML = blkPpl.length ? blkPpl.filter(p => blockSet.has(p.id)).map(p => `<div class="crow2">${avatar(p.name, false, p.avatar_url)}<b>${esc(p.name)}</b><button class="btn alt" onclick="unblockUser('${p.id}')">Unblock</button></div>`).join("") : `<div class="meta">No blocked people.</div>`;
}

/* ---------- block / unblock ---------- */
let blockSet = new Set(), blockedBy = new Set(), blocksP = Promise.resolve();
async function loadBlocks(){
  const { data, error } = await sb.from("blocks").select("blocker,blocked");
  if (error || !data) return;
  blockSet = new Set(data.filter(b => b.blocker === me.id).map(b => b.blocked));
  blockedBy = new Set(data.filter(b => b.blocked === me.id).map(b => b.blocker));
}
async function blockUser(id){
  if (!confirm("Block this person? You will not be able to message each other.")) return;
  const { error } = await sb.from("blocks").insert({ blocker: me.id, blocked: id });
  if (error) return alert(/relation|schema cache|does not exist|permission/i.test(error.message) ? "Run migration-chat-v17.sql in Supabase first." : error.message);
  blockSet.add(id); soon("Blocked"); if (cur && cur.t !== "settings") rerender(); else fillBlocked();
}
async function unblockUser(id){
  const { error } = await sb.from("blocks").delete().eq("blocker", me.id).eq("blocked", id);
  if (error) return alert(error.message);
  blockSet.delete(id); soon("Unblocked"); if (cur && cur.t === "settings") fillBlocked(); else rerender();
}

/* ---------- pin up to 3 chats (kept on this phone) ---------- */
let pins = [];
try { pins = JSON.parse(localStorage.getItem("circle_pins") || "[]").slice(0, 3); } catch (e) {}
function togglePin(id){
  if (pins.includes(id)) pins = pins.filter(x => x !== id);
  else if (pins.length >= 3) return soon("You can pin up to 3 chats");
  else pins.push(id);
  try { localStorage.setItem("circle_pins", JSON.stringify(pins)); } catch (e) {}
  soon(pins.includes(id) ? "Pinned to top" : "Unpinned");
  if (cur && cur.t === "inbox") renderInbox();
}

/* ---------- bottom sheet + chat menu ---------- */
function closeSheetRaw(){ const d = $("sheet"); if (d) d.remove(); ovDrop("sheet"); }
function closeSheet(){ if (!ovClose("sheet")) closeSheetRaw(); }
function sheet(items){
  const old = $("sheet"); if (old) old.remove();
  const d = document.createElement("div"); d.id = "sheet"; d.className = "sheet";
  d.onclick = e => { if (e.target === d) closeSheet(); };
  d.innerHTML = `<div class="sheet-in">${items.map((it, i) => `<button class="${it.cls || ""}" data-i="${i}">${it.label}</button>`).join("")}<button class="cancel" data-i="-1">Cancel</button></div>`;
  d.querySelectorAll("button").forEach(b => b.onclick = () => { const i = +b.dataset.i; const fn = i >= 0 ? items[i].fn : null; if (!ovClose("sheet", fn)){ closeSheetRaw(); if (fn) fn(); } });
  document.body.appendChild(d);
  ovOpen("sheet", closeSheetRaw);
}
/* hold a message (sent or received) for: Share, Forward to a friend, Copy */
let msgHoldT = null, msgHoldXY = null;
document.addEventListener("pointerdown", e => {
  const b = e.target.closest && e.target.closest("#chat-list .msg[data-mid]"); if (!b) return;
  if (e.target.closest("audio")) return;
  msgHoldXY = [e.clientX, e.clientY]; clearTimeout(msgHoldT);
  msgHoldT = setTimeout(() => { msgHoldT = null; try { navigator.vibrate && navigator.vibrate(25); } catch (x) {} msgMenu(b.dataset.mid); }, 500);
}, true);
["pointerup", "pointercancel"].forEach(ev => document.addEventListener(ev, () => { clearTimeout(msgHoldT); msgHoldT = null; }, true));
document.addEventListener("pointermove", e => { if (msgHoldT && msgHoldXY && Math.hypot(e.clientX - msgHoldXY[0], e.clientY - msgHoldXY[1]) > 10){ clearTimeout(msgHoldT); msgHoldT = null; } }, true);
document.addEventListener("contextmenu", e => { if (e.target.closest && e.target.closest("#chat-list .msg[data-mid]")) e.preventDefault(); }, true);
function msgFind(mid){ return chatServer.concat(chatPending).find(m => String(m.id) === String(mid)); }
function msgMenu(mid){
  const m = msgFind(mid); if (!m || m.pending) return;
  const voice = !!(m.image_url && m.body === "🎤 Voice message"), photo = !!(m.image_url && !voice);
  const txt = m.image_url ? (photo && m.body !== "📷 Photo" ? m.body : "") : m.body;
  const items = [
    { label: "📤 Share", fn: () => m.image_url
      ? shareIt({ text: txt, url: m.image_url, file: m.image_url, mime: voice ? "audio/mp4" : "image/jpeg", name: voice ? "Circle-voice" : "Circle-photo" })
      : shareIt({ text: txt }) },
    { label: "↪️ Forward to a friend", fn: () => forwardMsg(m) }
  ];
  if (txt) items.push({ label: "📋 Copy text", fn: async () => { try { await navigator.clipboard.writeText(txt); soon("Copied"); } catch (e) { prompt("Copy this:", txt); } } });
  sheet(items);
}
async function forwardMsg(m){
  const { data: fr } = await sb.from("friendships").select("requester,addressee").eq("status", "accepted").or(`requester.eq.${me.id},addressee.eq.${me.id}`);
  const ids = (fr || []).map(f => f.requester === me.id ? f.addressee : f.requester).filter(x => !blockSet.has(x));
  if (!ids.length) return soon("No friends to forward to");
  const { data: ps } = await sb.from("profiles").select("id,name").in("id", ids).order("name");
  sheet((ps || []).map(p => ({ label: "👤 " + esc(p.name), fn: async () => {
    const { error } = await sb.from("messages").insert({ sender: me.id, receiver: p.id, body: m.body, image_url: m.image_url || null });
    if (error) return alert(msgErr(error.message));
    pushNotify(p.id, { kind: "message", text: m.image_url ? m.body : m.body.slice(0, 100) });
    soon("Forwarded to " + p.name);
  } })));
}
function chatMenu(){
  const id = chatId;
  sheet([
    { label: pins.includes(id) ? "📌 Unpin chat" : "📌 Pin chat to top", fn: () => togglePin(id) },
    { label: "⚙️ Tones & seen settings", fn: openSettings },
    { label: "👤 View profile", fn: () => openProfile(id) },
    { label: "📤 Share profile", fn: async () => { const { data: u } = await sb.from("profiles").select("name").eq("id", id).maybeSingle(); shareIt({ text: ((u && u.name) || "A friend") + " on Circle", url: APP_URL }); } },
    blockSet.has(id) ? { label: "✅ Unblock", fn: () => unblockUser(id) } : { label: "🚫 Block", cls: "red", fn: () => blockUser(id) }
  ]);
}

/* ---------- photos in chat ---------- */
/* chosen photos wait in a tray above the message bar: tap to mark / unmark, + adds more, Send sends the marked ones */
let photoTray = [];
function pickChatPhotos(input){
  const fs = [...(input.files || [])].filter(f => /^image\//.test(f.type)); input.value = "";
  if (!fs.length || !chatId) return;
  fs.forEach(f => photoTray.push({ f, url: URL.createObjectURL(f), on: true }));
  if (photoTray.length > 20){ photoTray.slice(20).forEach(x => URL.revokeObjectURL(x.url)); photoTray = photoTray.slice(0, 20); soon("Up to 20 photos at a time"); }
  drawTray();
}
function drawTray(){
  let t = $("ptray");
  if (!photoTray.length){ if (t) t.remove(); return; }
  const foot = $("chat-foot"); if (!foot) return;
  if (!t){ foot.insertAdjacentHTML("afterbegin", `<div id="ptray" class="ptray"></div>`); t = $("ptray"); }
  const n = photoTray.filter(x => x.on).length;
  t.innerHTML = `<div class="pt-row">${photoTray.map((x, i) => `<button class="pt-it${x.on ? " on" : ""}" onclick="trayToggle(${i})" aria-label="Photo ${i + 1}"><img src="${x.url}" alt=""><i>${x.on ? "✓" : ""}</i></button>`).join("")}<button class="pt-add" onclick="$('chat-file').click()" aria-label="Add photos">+</button></div>
    <div class="pt-bar"><button class="pt-x" onclick="clearTray()">Cancel</button><span>${n} selected</span><button class="btn pt-go" onclick="sendTray()" ${n ? "" : "disabled"}>Send${n > 1 ? " (" + n + ")" : ""}</button></div>`;
}
function trayToggle(i){ if (photoTray[i]){ photoTray[i].on = !photoTray[i].on; drawTray(); } }
function clearTray(){ photoTray.forEach(x => URL.revokeObjectURL(x.url)); photoTray = []; drawTray(); }
async function sendTray(){
  const list = photoTray.filter(x => x.on).map(x => x.f);
  photoTray.forEach(x => URL.revokeObjectURL(x.url)); photoTray = []; drawTray();
  const el = $("chat-in"), cap = el ? el.value.trim() : "";
  if (el){ el.value = ""; el.style.height = "46px"; }
  for (let i = 0; i < list.length; i++) await sendChatPhoto(list[i], i === 0 ? cap : "");
}
async function sendChatPhoto(f, caption){
  if (!f || !chatId || blockSet.has(chatId)) return;
  unlockAudio();
  const el = null, cap = caption || "📷 Photo";
  const url = URL.createObjectURL(f);
  const tmp = { id: "t" + Date.now(), sender: me.id, receiver: chatId, body: cap, image_url: url, created_at: new Date().toISOString(), pending: true };
  chatPending.push(tmp); drawChat(true);
  const fail = msg => { chatPending = chatPending.filter(m => m !== tmp); drawChat(true); alert(msg); };
  const blob = await shrink(f), path = `${me.id}/chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
  let image_url;
  try { image_url = await uploadMedia(BUCKET, path, blob, "image/jpeg"); }
  catch (ue) { return fail("Photo upload failed: " + ue.message); }
  const { data, error } = await sb.from("messages").insert({ sender: me.id, receiver: chatId, body: cap, image_url }).select("*").single();
  chatPending = chatPending.filter(m => m !== tmp);
  if (error) return fail(msgErr(error.message));
  chatServer.push(data); drawChat(true); tone("out");
  pushNotify(chatId, { kind: "message", text: cap });
}

/* ---------- voice messages ---------- */
let vr = null; /* the recording in progress */
const VOICE_MAX = 300; /* seconds */
function voiceMime(){
  try { for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m; } catch (e) {}
  return "";
}
function vrPaint(){
  const t = $("vrec-t"); if (!t || !vr) return;
  const s = Math.floor((Date.now() - vr.t0) / 1000);
  t.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  if (s >= VOICE_MAX) sendVoice();
}
async function startVoice(){
  if (vr || !chatId || blockSet.has(chatId)) return;
  if (typeof call !== "undefined" && call) return soon("Finish the call first");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) return alert("Voice messages are not supported on this device");
  unlockAudio();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { return alert("Allow the microphone to record a voice message"); }
  const mime = voiceMime();
  let rec;
  try { rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); }
  catch (e) { stream.getTracks().forEach(t => t.stop()); return alert("Voice recording is not supported on this device"); }
  const v = vr = { rec, stream, chunks: [], mime: rec.mimeType || mime || "audio/webm", t0: Date.now(), cancelled: false, to: chatId };
  rec.ondataavailable = e => { if (e.data && e.data.size) v.chunks.push(e.data); };
  rec.onstop = () => {
    try { v.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    clearInterval(v.tick);
    const f = $("chat-foot"); if (f) f.classList.remove("rec");
    const bar = $("vrec"); if (bar) bar.remove();
    if (vr === v) vr = null;
    if (v.cancelled) return;
    if (v.preview) voicePreview(v); else uploadVoice(v);
  };
  const foot = $("chat-foot");
  if (foot){
    foot.classList.add("rec");
    foot.insertAdjacentHTML("beforeend", `<div id="vrec" class="vrec"><button class="vx" onclick="cancelVoice()" aria-label="Cancel">✕</button><div class="vbox"><i class="vdot"></i><span id="vrec-t">0:00</span><small>Recording…</small></div><button class="vx vst" onclick="stopVoice()" aria-label="Stop and listen">■</button><button class="btn send" onclick="sendVoice()" aria-label="Send voice message">${ICON_SEND}</button></div>`);
  }
  rec.start(1000);
  v.tick = setInterval(vrPaint, 500);
}
function cancelVoice(){ if (!vr) return; vr.cancelled = true; try { vr.rec.stop(); } catch (e) {} }
/* stop recording and listen to it before sending */
function stopVoice(){
  if (!vr) return;
  if (Date.now() - vr.t0 < 800) return cancelVoice();
  vr.preview = true; try { vr.rec.stop(); } catch (e) {}
}
let vPrev = null;
function voicePreview(v){
  const foot = $("chat-foot"); if (!foot) return;
  const blob = new Blob(v.chunks, { type: v.mime });
  if (blob.size < 500) return;
  vPrev = v; v.purl = URL.createObjectURL(blob);
  foot.classList.add("rec");
  foot.insertAdjacentHTML("beforeend", `<div id="vprev" class="vrec"><button class="vx" onclick="dropVoice()" aria-label="Delete">🗑</button><div class="vbox vpbox"><audio controls src="${v.purl}"></audio></div><button class="btn send" onclick="sendPrev()" aria-label="Send voice message">${ICON_SEND}</button></div>`);
}
function closePrev(){ const b = $("vprev"); if (b) b.remove(); const f = $("chat-foot"); if (f) f.classList.remove("rec"); }
function dropVoice(){ if (vPrev && vPrev.purl) URL.revokeObjectURL(vPrev.purl); vPrev = null; closePrev(); }
function sendPrev(){ const v = vPrev; vPrev = null; closePrev(); if (v) uploadVoice(v); }
function sendVoice(){
  if (!vr) return;
  if (Date.now() - vr.t0 < 800) return cancelVoice(); /* too short: a tap by mistake */
  try { vr.rec.stop(); } catch (e) {}
}
async function uploadVoice(v){
  const blob = new Blob(v.chunks, { type: v.mime });
  if (blob.size < 500) return;
  const to = v.to, label = "🎤 Voice message";
  const ext = /mp4/.test(v.mime) ? "m4a" : /ogg/.test(v.mime) ? "ogg" : "webm";
  const tmp = { id: "t" + Date.now(), sender: me.id, receiver: to, body: label, image_url: URL.createObjectURL(blob), created_at: new Date().toISOString(), pending: true };
  const here = () => cur && cur.t === "chat" && cur.id === to;
  if (here()){ chatPending.push(tmp); drawChat(true); }
  const fail = msg => { chatPending = chatPending.filter(m => m !== tmp); if (here()) drawChat(true); alert(msg); };
  const path = `${me.id}/voice-${Date.now()}.${ext}`;
  let url;
  try { url = await uploadMedia(BUCKET, path, blob, v.mime.split(";")[0]); }
  catch (ue) { return fail("Voice upload failed: " + ue.message); }
  const { data, error } = await sb.from("messages").insert({ sender: me.id, receiver: to, body: label, image_url: url }).select("*").single();
  chatPending = chatPending.filter(m => m !== tmp);
  if (error) return fail(msgErr(error.message));
  if (here()){ chatServer.push(data); drawChat(true); }
  tone("out");
  pushNotify(to, { kind: "message", text: label });
}

/* ---------- new post page (opens from the Photo icon) ---------- */
let composeFile = null, composeDraft = "";
function openCompose(){ const b = $("p-body"); composeDraft = b ? b.value : ""; navTo({ t: "compose" }); }
function renderCompose(){
  composeFile = null;
  $("main").innerHTML = `<div class="card comp2"><div class="who">${avatar(me.name, false, me.avatar_url)}<b>${esc(me.name)}</b></div><textarea id="c-body" rows="5" maxlength="1000" placeholder="What is on your mind?" aria-label="New post"></textarea><div id="c-prev"></div><div class="copts"><button onclick="$('c-gal').click()">🖼️ Gallery</button><button onclick="$('c-cam').click()">📷 Camera</button><button onmousedown="event.preventDefault()" onclick="toggleEmo('c-emo')">😊 Emoji</button></div>${emoTray("c-emo", "c-body")}<input id="c-gal" type="file" accept="image/*" class="hidden" onchange="pickCompose(this)"><input id="c-cam" type="file" accept="image/*" capture="environment" class="hidden" onchange="pickCompose(this)"><button class="btn" id="c-go" style="width:100%;margin-top:12px" onclick="submitCompose()">Post</button></div>`;
  $("c-body").value = composeDraft; composeDraft = "";
}
function pickCompose(input){
  const f = input.files && input.files[0]; input.value = "";
  if (!f) return;
  composeFile = f;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(f);
  $("c-prev").innerHTML = `<div class="prev"><img src="${previewUrl}" alt="Selected photo"><button onclick="composeFile=null;$('c-prev').innerHTML=''" aria-label="Remove photo">✕</button></div>`;
}
async function submitCompose(){
  const body = $("c-body").value.trim();
  if (!body && !composeFile) return;
  if (!canAct()) return;
  const btn = $("c-go"); btn.disabled = true; btn.textContent = "Posting…";
  let image_url = null;
  if (composeFile){
    const blob = await shrink(composeFile), path = `${me.id}/${Date.now()}.jpg`;
    try { image_url = await uploadMedia(BUCKET, path, blob, "image/jpeg"); }
    catch (ue){ btn.disabled = false; btn.textContent = "Post"; return alert("Photo upload failed: " + ue.message); }
  }
  const { error } = await sb.from("posts").insert({ user_id: me.id, body, image_url });
  if (error){ btn.disabled = false; btn.textContent = "Post"; return alert(error.message); }
  goBack();
}

/* ---------- install popup (Chrome "Install app") ---------- */
let installEv = null;
const isInstalled = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEv = e; showInstall(); });
window.addEventListener("appinstalled", () => { installEv = null; hideInstall(); });
function showInstall(){
  if (isInstalled() || !installEv || $("inst")) return;
  try { if (Date.now() - (+localStorage.getItem("circle_inst_no") || 0) < 3 * 864e5) return; } catch (e) {}
  const d = document.createElement("div"); d.id = "inst"; d.className = "inst";
  d.innerHTML = `<img src="icon-192.png" alt=""><div class="it"><b>Install Circle</b><small>Add it to your home screen like an app</small></div><button class="btn" onclick="doInstall()">Install</button><button class="x" onclick="dismissInstall()" aria-label="Close">✕</button>`;
  document.body.appendChild(d);
}
function hideInstall(){ const d = $("inst"); if (d) d.remove(); }
function dismissInstall(){ try { localStorage.setItem("circle_inst_no", String(Date.now())); } catch (e) {} hideInstall(); }
async function doInstall(){
  const ev = installEv; if (!ev) return;
  hideInstall(); ev.prompt();
  const r = await ev.userChoice.catch(() => ({}));
  installEv = null;
  if (r.outcome === "dismissed") dismissInstall();
  if (cur && cur.t === "settings") drawSettings();
}

/* ---------- start ---------- */
(async () => {
  sb.auth.onAuthStateChange(ev => { if (ev === "PASSWORD_RECOVERY") { recovering = true; $("auth").classList.add("hidden"); $("app").classList.add("hidden"); $("reset").classList.remove("hidden"); } });
  const kept = offlineSession(), quick = kept && !recovering && savedMe(kept.user);
  if (quick){
    /* the other pages (reels, calls) are in files that come after this one */
    if (document.readyState === "loading") await new Promise(r => document.addEventListener("DOMContentLoaded", r, { once: true }));
    return boot(kept.user, quick);
  }
  let { data: { session } } = await sb.auth.getSession();
  /* no internet: the saved login is still valid on this phone, so open the app with it (the server is checked when online) */
  if (!session) session = offlineSession();
  if (recovering) { $("reset").classList.remove("hidden"); return; }
  if (session) boot(session.user); else { $("auth").classList.remove("hidden"); try { const m = sessionStorage.getItem("circle_block_msg"); if (m){ sessionStorage.removeItem("circle_block_msg"); say(m); } } catch (e) {} }
})();
setInterval(() => { if (me && !document.hidden){ refreshBell(); checkStatus(); checkNotices(); } }, 10000);
if ("serviceWorker" in navigator){
  const hadSW = !!navigator.serviceWorker.controller;
  let swReloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadSW && !swReloaded){ swReloaded = true; location.reload(); } });
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(r => { try { r.update(); } catch (e) {} }).catch(() => {});
}


/* ---------- web push: notifications even when the app is closed (v30) ---------- */
const VAPID_PUBLIC = "BA18Gi8u-hIuKPv-d3VlPz2L2xDXmsJk7uTAvIPM0WTrq1sPr_Qj04g7AxN4qvviS9jxqPfXJVtt6OyDyR7QhIo";
const PUSH_URL = SUPABASE_URL + "/functions/v1/send-push";
function b64ToU8(s){ const p = "=".repeat((4 - s.length % 4) % 4); const b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, c => c.charCodeAt(0)); }
function pushSupported(){ return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window; }
async function enablePush(ask){
  if (!pushSupported() || !me) return "unsupported";
  if (ask && Notification.permission === "default") await Notification.requestPermission();
  if (Notification.permission !== "granted") return Notification.permission;
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(VAPID_PUBLIC) });
  const j = sub.toJSON();
  const { error } = await sb.rpc("save_push_sub", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
  if (error) throw error;
  paintPushSt();
  return "granted";
}
async function pushOn(){
  try {
    const r = await enablePush(true);
    soon(r === "granted" ? "Notifications on" : "Notifications are blocked. Allow them in phone settings");
  } catch (e) { soon("Could not turn on notifications"); }
  paintPushSt();
}
function paintPushSt(){
  const el = $("push-st"); if (!el) return;
  el.textContent = !pushSupported() ? "Not supported in this browser. Install the app first."
    : Notification.permission === "granted" ? "On. You get a notification for messages and calls, even when the app is closed."
    : Notification.permission === "denied" ? "Blocked. Allow notifications for Circle in phone settings."
    : "Off. Tap the button to turn on.";
}
/* Tell the server about a new message or call so it can send a push to the other person. Best effort. */
async function pushNotify(to, payload){
  try {
    if (!me || !to) return false;
    if (payload && (payload.kind === "message" || payload.kind === "call")) touchRecent(to);
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return false;
    /* login token goes in its own header; the Authorization header carries only the public key */
    const r = await fetch(PUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": SUPABASE_KEY, "Authorization": "Bearer " + SUPABASE_KEY, "x-user-token": session.access_token },
      body: JSON.stringify({ to, ...payload })
    });
    const t = await r.text();
    if (!r.ok){ console.warn("push " + r.status, t.slice(0, 120)); return false; }
    return true;
  } catch (e) { console.warn("push error", e); return false; }
}

/* list call buttons: set the chat, then reuse the normal call flow */
function callFromList(id, kind){ if (!me) return; chatId = id; startCall(kind); }

/* green phone + blue video buttons, used on every chat row */
function qcalls(id){
  return `<div class="qcalls"><button class="qb grn" onclick="event.stopPropagation();callFromList('${id}','audio')" aria-label="Voice call">${ICON_PHONE}</button><button class="qb blu" onclick="event.stopPropagation();callFromList('${id}','video')" aria-label="Video call">${ICON_VIDEO}</button></div>`;
}


/* ---------- Report (posts, reels, users) -> admin panel "Reports" ---------- */
async function reportIt(type, id, userId){
  if (!me || userId === me.id) return;
  const reason = prompt("Why are you reporting this " + type + "? (spam, abuse, nudity, fake account, other)");
  if (!reason || !reason.trim()) return;
  const { error } = await sb.from("reports").insert({ reporter_id: me.id, target_type: type, target_id: String(id), target_user: userId, reason: reason.trim().slice(0, 500) });
  alert(error ? "Could not send the report. Please try again later." : "Thanks, your report was sent to the admins.");
}


/* ---------- admin enforcement + notices (v3) ---------- */
/* Account status comes from the admin panel. Blocked, banned, disabled or still-suspended users are signed out.
   Restricted users can read but not post, comment or message. The database also enforces this (migration-admin-v3.sql). */
function effStatus(p){
  const s = (p && p.status) || "active";
  if (s === "suspended" && p.suspended_until && new Date(p.suspended_until) < new Date()) return "active";
  return s;
}
function statusBlockMsg(p){
  const s = effStatus(p), why = p && p.status_reason ? " Reason: " + p.status_reason : "";
  if (s === "blocked") return "Your account has been blocked by an admin." + why;
  if (s === "banned") return "Your account has been permanently banned." + why;
  if (s === "disabled") return "Your account has been disabled." + why;
  if (s === "suspended") return "Your account is suspended until " + new Date(p.suspended_until).toLocaleString() + "." + why;
  return null;
}
async function forceLogout(msg){
  leaving = true;
  try { sessionStorage.setItem("circle_block_msg", msg); } catch (e) {}
  await Net.forget(); nativeForget();
  try { await sb.auth.signOut(); } catch (e) {}
  try { history.replaceState(null, ""); } catch (e) {}
  location.reload();
}
async function checkStatus(){
  if (!me) return;
  const { data, error } = await sb.from("profiles").select("status,suspended_until,status_reason").eq("id", me.id).maybeSingle();
  if (error || !data) return;
  me.status = data.status; me.suspended_until = data.suspended_until; me.status_reason = data.status_reason;
  const m = statusBlockMsg(me);
  if (m) forceLogout(m);
}
function canAct(){
  if (me && effStatus(me) === "restricted"){ alert("Your account is restricted by an admin. You can browse, but you cannot post, comment or send messages." + (me.status_reason ? "\nReason: " + me.status_reason : "")); return false; }
  return true;
}
let noticeOpen = false;
async function checkNotices(){
  if (!me || noticeOpen) return;
  const { data, error } = await sb.from("admin_notices").select("id,kind,message,created_at").eq("user_id", me.id).eq("read", false).order("created_at").limit(1);
  if (error || !data || !data.length) return;
  const n = data[0]; noticeOpen = true;
  const d = document.createElement("div"); d.className = "sheet"; d.id = "notice-box"; d.style.alignItems = "center"; d.style.justifyContent = "center";
  const title = n.kind === "warning" ? "⚠️ Warning from admin" : n.kind === "status" ? "🔔 Account update" : "📢 Message from admin";
  d.innerHTML = `<div class="sheet-in" style="border-radius:26px;max-width:420px;margin:0 16px"><b style="font-size:19px">${title}</b><div style="white-space:pre-wrap;word-break:break-word;font-size:16px;line-height:1.45">${esc(n.message)}</div><small style="color:var(--mute)">${esc(new Date(n.created_at).toLocaleString())}</small><button id="notice-ok" style="text-align:center;background:linear-gradient(135deg,#1F5CF0,#7C4DFF);color:#fff">OK</button></div>`;
  document.body.appendChild(d);
  $("notice-ok").onclick = async () => {
    await sb.from("admin_notices").update({ read: true }).eq("id", n.id);
    d.remove(); noticeOpen = false; setTimeout(checkNotices, 300);
  };
}

/* login form: fill in the saved email and the "Remember me" tick */
try {
  const se = localStorage.getItem("circle_email"), sr = localStorage.getItem(REM_KEY);
  if (se && $("a-email") && !$("a-email").value) $("a-email").value = se;
  if ($("a-rem")) $("a-rem").checked = sr !== "0";
} catch (e) {}

/* ---------- network banner: "Offline" while there is no internet, "Back online" when it returns ---------- */
(function netBanner(){
  let bar = null, hideT = null;
  function show(text, color){
    if (!bar){
      bar = document.createElement("div");
      bar.setAttribute("role", "status");
      bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:9999;padding:calc(8px + var(--sat)) 14px 8px;text-align:center;font:600 14px/1.3 system-ui,sans-serif;color:#fff;transition:transform .3s;transform:translateY(-100%)";
      document.body.appendChild(bar);
    }
    clearTimeout(hideT);
    bar.textContent = text;
    bar.style.background = color;
    requestAnimationFrame(() => { bar.style.transform = "translateY(0)"; });
  }
  function hide(){ if (bar) bar.style.transform = "translateY(-100%)"; }
  const off = () => { show("You are offline. Showing saved content.", "#b45309"); hideT = setTimeout(hide, 4000); };
  const typing = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !!a.value; };
  /* draw the open page again with the new things, but never while someone writes, watches or is in a call */
  function again(all){
    if (!me || !cur || typing() || ovStack.length || (typeof call !== "undefined" && call)) return;
    if (cur.t === "home") loadFeed(null).catch(() => {});
    else if (cur.t === "inbox") renderInbox(true);
    else if (cur.t === "friends" || (all && !["reels", "reelnew", "compose", "edit", "chat", "callsong"].includes(cur.t))) rerender();
  }
  window.addEventListener("circle-offline", off);
  window.addEventListener("circle-online", e => { show("Back online", "#15803d"); hideT = setTimeout(hide, 2000); again(e.detail && e.detail.missed); });
  window.addEventListener("circle-fresh", () => again(false));
  if (!navigator.onLine) Net.setBad();
})();
