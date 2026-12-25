/* Works without internet, like Facebook: every page shows what it showed last time, and the new things come in when the internet is back.
   Every read from the database is kept on the phone (cache "circle-data", per account). No answer from the network = the kept copy.
   navigator.onLine is not enough: with a VPN, or Wi-Fi without internet, the phone says "online" and requests never come back. */
const Net = (function () {
  const STORE = "circle-data", KEEP = 150;
  const READ_RPC = /\/rest\/v1\/rpc\/(profile_friends|my_blocked_profiles)\b/;
  let bad = false, probing = null, timer = null, missed = false, freshT = null;
  let gone = false, slowTill = 0; /* one answer took too long: for ten seconds the next ones do not hold up the page either */
  const fresh = new Map(); /* answers that came late: used once by the redraw that follows */
  const wait = ms => new Promise(r => setTimeout(() => r({ late: true }), ms));
  const say = (name, d) => window.dispatchEvent(new CustomEvent(name, { detail: d }));

  function setBad() {
    if (!bad) { bad = true; say("circle-offline"); }
    clearTimeout(timer); timer = setTimeout(probe, 6000);
  }
  function setGood() {
    clearTimeout(timer);
    if (bad) { bad = false; const m = missed; missed = false; say("circle-online", { missed: m }); }
  }
  /* one small question to the server: is there really internet? */
  function probe() {
    if (probing) return probing;
    probing = Promise.race([
      fetch(SUPABASE_URL + "/auth/v1/health?t=" + Date.now(), { headers: { apikey: SUPABASE_KEY }, cache: "no-store" }).then(() => true, () => false),
      wait(5000).then(() => false)
    ]).then(ok => { probing = null; ok ? setGood() : setBad(); return ok; });
    return probing;
  }
  window.addEventListener("offline", setBad);
  window.addEventListener("online", probe);

  const urlOf = i => typeof i === "string" ? i : (i && i.url) || String(i);
  function isRead(url, init) {
    const m = ((init && init.method) || "GET").toUpperCase();
    if (!url.includes("/rest/v1/") || url.includes("/call_cancels")) return false;
    return m === "GET" || m === "HEAD" ? !url.includes("/rpc/") : m === "POST" && READ_RPC.test(url);
  }
  function keyOf(url, init) {
    const s = offlineSession(), h = new Headers((init && init.headers) || {});
    if (!s) return null;
    return "https://kept.circle/" + s.user.id + "/" + encodeURIComponent([init && init.method, url, h.get("accept"), h.get("range"), h.get("prefer"), typeof (init && init.body) === "string" ? init.body : ""].join("|"));
  }
  const build = r => new Response(r.head ? null : r.body, { status: r.status, headers: r.headers });
  async function load(k) {
    try { const c = await caches.open(STORE), r = await c.match(k); return r ? build(await r.json()) : null; } catch (e) { return null; }
  }
  async function keep(k, rec) {
    if (gone) return;
    try { const c = await caches.open(STORE); await c.delete(k); await c.put(k, new Response(JSON.stringify(rec))); } catch (e) {}
  }
  async function trim() {
    try { const c = await caches.open(STORE), ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - KEEP))) await c.delete(k); } catch (e) {}
  }
  setTimeout(trim, 20000);

  async function read(input, init) {
    const url = urlOf(input), k = isRead(url, init) ? keyOf(url, init) : null;
    if (!k) return fetch(input, init);
    const f = fresh.get(k); if (f) { fresh.delete(k); if (Date.now() - f.at < 8000) return build(f.rec); }
    if (bad) { const c = await load(k); if (c) return c; }
    const net = fetch(input, init).then(async r => {
      if (!r.ok) return r;
      const h = {}; ["content-type", "content-range"].forEach(n => { const v = r.headers.get(n); if (v) h[n] = v; });
      const rec = { status: r.status, headers: h, head: ((init && init.method) || "").toUpperCase() === "HEAD" || r.status === 204 };
      if (!rec.head) rec.body = await r.text();
      if (bad) setGood();
      await keep(k, rec);
      const out = build(rec); out.rec = rec; return out;
    });
    const got = await Promise.race([net.then(r => ({ r }), e => ({ e })), wait(Date.now() < slowTill ? 400 : 3000)]);
    if (got.r) {
      if (got.r.status >= 500 || got.r.status === 401) { const c = await load(k); if (c) return c; }
      return got.r;
    }
    if (got.e && got.e.name === "AbortError") throw got.e;
    if (got.late) slowTill = Date.now() + 10000;
    got.e ? setBad() : probe();
    const c = await load(k);
    if (c) {
      /* only slow: when the answer does come, draw the page once more with it */
      if (got.late) net.then(r => { if (r.rec) { fresh.set(k, { at: Date.now(), rec: r.rec }); clearTimeout(freshT); freshT = setTimeout(() => say("circle-fresh"), 600); } }, () => {});
      return c;
    }
    missed = true;
    if (got.e) throw got.e;
    const end = await Promise.race([net.then(r => ({ r }), e => ({ e })), wait(12000)]);
    if (end.r) return end.r;
    throw end.e || new TypeError("No internet");
  }
  /* log-out: nothing of this account stays on the phone */
  async function forget() {
    gone = true; /* answers still on their way are not kept either */
    try { localStorage.removeItem("circle_me"); localStorage.removeItem("circle_feed"); } catch (e) {}
    try { await caches.delete(STORE); } catch (e) {}
  }
  return { read, probe, forget, wait, setBad, isBad: () => bad, slow: () => { slowTill = Date.now() + 10000; } };
})();
