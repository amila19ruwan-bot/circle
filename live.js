/* Circle Live (like imo Live): one person shows their camera, people watch, comment, like and send (free) gifts.
   The Live page is its own full screen (no app bars): live cards in two columns (9:16), only a Go Live button.
   Tap a card: watch only (your camera and mic stay off). Tap the live again: likes, comments, gifts, ask to join.
   Guests: a viewer asks and the host accepts, or the host invites and the viewer accepts. Up to 10 guests.
   A guest ALWAYS joins with camera and mic OFF and turns them on by hand.
   Inside the Android app the live itself runs on the native screen (CircleNative.startLive / watchLive);
   the Live page and the Live settings page are this file in both.
   In the browser (PWA) this file runs the live itself through the Cloudflare Realtime SFU.
   The server function "live" keeps the lists, viewers, guests, settings and comments. */
(function(){
  const LV_URL = SUPABASE_URL + "/functions/v1/live";
  const ICE = [{ urls: "stun:stun.cloudflare.com:3478" }];
  /* an empty picture, so the phone never draws its own big "play" sign on an empty video */
  const NO_POSTER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const E = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const native = () => window.CircleNative && CircleNative.startLive;
  const GIFTS = [["rose", "🌹", "Rose"], ["heart", "💖", "Heart"], ["party", "🎉", "Party"], ["crown", "👑", "Crown"], ["rocket", "🚀", "Rocket"], ["diamond", "💎", "Diamond"]];
  const GIFT = Object.fromEntries(GIFTS.map(g => [g[0], g]));
  const REACTS = ["👍", "😂", "😮", "😍", "👏", "🔥"];
  const PAGE = 10;
  let lives = [], lv = null, disc = null;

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

/* ---- the Live page (discovery) ---- */
#lv-disc,#lv-set{position:fixed;inset:0;z-index:2147481900;color:#fff;font-family:inherit;display:flex;flex-direction:column;
  background:radial-gradient(120% 60% at 0% 0%,#3B2BB8 0%,transparent 60%),radial-gradient(120% 70% at 100% 100%,#1D4ED8 0%,transparent 55%),linear-gradient(160deg,#0B1440,#1A1F6B 55%,#0E1A4F);
  animation:lvIn .22s ease-out;overscroll-behavior:none}
#lv-set{z-index:2147482050}
@keyframes lvIn{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
#lv-disc .dh,#lv-set .dh{display:flex;align-items:center;gap:10px;padding:calc(env(safe-area-inset-top,0px) + 10px) 14px 8px}
#lv-disc .dh h2,#lv-set .dh h2{margin:0;font-size:22px;font-weight:800;letter-spacing:.2px;flex:1}
#lv-disc .dh h2 i{font-style:normal;background:#E11D48;font-size:11px;padding:2px 7px;border-radius:6px;margin-left:8px;vertical-align:4px;letter-spacing:.6px}
#lv-disc .bk,#lv-set .bk{width:40px;height:40px;border-radius:50%;border:0;background:#ffffff1f;color:#fff;font-size:22px;line-height:1;padding:0;flex:0 0 auto}
#lv-disc .dl{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:4px 12px 110px}
#lv-disc .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:0 auto;max-width:min(560px,calc((100dvh - 190px) * 9 / 16 + 10px))}
#lv-disc .cardv{position:relative;aspect-ratio:9/16;border-radius:18px;overflow:hidden;border:0;padding:0;color:#fff;font:inherit;text-align:left;cursor:pointer;
  background:linear-gradient(160deg,#2457D6,#7A5CFF);box-shadow:0 8px 22px #0006;transform:translateZ(0);transition:transform .15s}
#lv-disc .cardv:active{transform:scale(.97)}
#lv-disc .cardv img.bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
#lv-disc .cardv .ini{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:64px;font-weight:800;opacity:.9}
#lv-disc .cardv::after{content:"";position:absolute;inset:0;background:linear-gradient(#0007,#0000 30%,#0000 55%,#000c)}
#lv-disc .cardv .tp{position:absolute;z-index:1;left:8px;right:8px;top:8px;display:flex;justify-content:space-between;align-items:center}
#lv-disc .bdg{background:#E11D48;font-size:11px;font-weight:800;letter-spacing:.6px;padding:3px 8px;border-radius:7px;box-shadow:0 2px 6px #0005}
#lv-disc .eye{background:#0008;font-size:12px;font-weight:700;padding:3px 8px;border-radius:12px}
#lv-disc .cardv .bt{position:absolute;z-index:1;left:8px;right:8px;bottom:9px;display:flex;align-items:center;gap:7px}
#lv-disc .cardv .bt .av{width:30px!important;height:30px!important;font-size:13px!important;flex:0 0 auto;border:2px solid #fff;box-sizing:border-box}
#lv-disc .cardv .bt b{display:block;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 3px #000}
#lv-disc .cardv .bt small{display:block;font-size:11px;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#lv-disc .cardv .lk{position:absolute;z-index:1;right:8px;bottom:44px;font-size:12px;background:#0008;border-radius:10px;padding:2px 7px}
#lv-disc .skel{aspect-ratio:9/16;border-radius:18px;background:linear-gradient(90deg,#ffffff12,#ffffff22,#ffffff12);background-size:200% 100%;animation:lvSk 1.2s infinite}
@keyframes lvSk{to{background-position:-200% 0}}
#lv-disc .none{text-align:center;padding:70px 26px 0;opacity:.9}
#lv-disc .none div{font-size:54px}#lv-disc .none b{display:block;font-size:18px;margin:8px 0 4px}#lv-disc .none span{opacity:.75;font-size:14px}
#lv-disc .more{display:block;margin:14px auto 0;background:#ffffff1f;border:0;color:#fff;border-radius:18px;padding:9px 18px;font-weight:700}
#lv-disc .gol{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 18px);transform:translateX(-50%);border:0;border-radius:30px;
  background:linear-gradient(135deg,#FF2D55,#E11D48);color:#fff;font-weight:800;font-size:18px;padding:15px 38px;box-shadow:0 10px 26px #E11D4877;display:flex;align-items:center;gap:10px;white-space:nowrap}
#lv-disc .gol span{font-size:16px;letter-spacing:-1px}

/* ---- Live settings ---- */
#lv-set .sb{flex:1;overflow-y:auto;padding:6px 16px calc(env(safe-area-inset-bottom,0px) + 100px)}
#lv-set .gp{background:#ffffff14;border-radius:16px;padding:12px 14px;margin-bottom:12px}
#lv-set .gp h4{margin:0 0 8px;font-size:13px;opacity:.75;font-weight:700;letter-spacing:.3px;text-transform:uppercase}
#lv-set input.tt{width:100%;box-sizing:border-box;height:46px;border-radius:12px;border:1px solid #ffffff33;background:#0003;color:#fff;padding:0 14px;font-size:15px;outline:none}
#lv-set .rw{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0}
#lv-set .rw+.rw{border-top:1px solid #ffffff1a}
#lv-set .rw label{font-size:15px;font-weight:600}#lv-set .rw small{display:block;font-size:12px;opacity:.65;font-weight:400}
#lv-set .sg{display:flex;background:#0004;border-radius:12px;padding:3px;flex:0 0 auto}
#lv-set .sg button{border:0;background:none;color:#fffb;font-weight:700;font-size:13px;padding:7px 10px;border-radius:9px}
#lv-set .sg button.on{background:#fff;color:#2457D6}
#lv-set select{background:#0004;color:#fff;border:1px solid #ffffff33;border-radius:10px;padding:7px 10px;font-size:14px}
#lv-set .ft{position:absolute;left:0;right:0;bottom:0;display:flex;gap:10px;padding:12px 16px calc(env(safe-area-inset-bottom,0px) + 14px);background:linear-gradient(#0000,#0B1440 40%)}
#lv-set .ft button{flex:1;height:50px;border:0;border-radius:25px;font-weight:800;font-size:16px;color:#fff}
#lv-set .ft .c{background:#ffffff26;flex:.6}#lv-set .ft .s{background:linear-gradient(135deg,#FF2D55,#E11D48);box-shadow:0 8px 20px #E11D4866}

/* ---- the live screen ---- */
#lv-ui{position:fixed;inset:0;z-index:2147482000;background:#000;color:#fff;display:flex;flex-direction:column;font-family:inherit;overscroll-behavior:none;touch-action:none;animation:lvIn .2s ease-out}
#lv-ui .lv-stage{position:absolute;inset:0;display:grid;background:#000;gap:2px}
#lv-ui .lv-tile{position:relative;overflow:hidden;background:#111827}
#lv-ui .lv-tile video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}
#lv-ui .lv-tile video.mir{transform:scaleX(-1)}
#lv-ui .lv-tile .nm{position:absolute;left:6px;bottom:6px;z-index:2;background:#0007;border-radius:8px;padding:3px 8px;font-size:12px;font-weight:700;max-width:80%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#lv-ui .lv-tile .nm i{font-style:normal;margin-left:4px}
#lv-ui .lv-tile .hb{position:absolute;left:6px;top:6px;z-index:2;background:#2457D6;border-radius:6px;padding:1px 6px;font-size:10px;font-weight:800}
#lv-ui .lv-tile .off{position:absolute;inset:0;z-index:1;display:none;flex-direction:column;align-items:center;justify-content:center;gap:6px;background:radial-gradient(#26305e,#0b1026);font-size:12px;opacity:.95}
#lv-ui .lv-tile .off .av{width:56px!important;height:56px!important;font-size:22px!important}
#lv-ui .lv-tile.camoff .off{display:flex}
#lv-ui .lv-tile.one .nm,#lv-ui .lv-tile.one .hb{display:none}
#lv-ui .lv-top{position:relative;z-index:3;display:flex;align-items:center;gap:6px;padding:calc(env(safe-area-inset-top,0px) + 10px) 12px 30px;background:linear-gradient(#0009,#0000)}
#lv-ui .lv-who{display:flex;align-items:center;gap:8px;background:#0006;border-radius:22px;padding:4px 12px 4px 4px;min-width:0}
#lv-ui .lv-who .av{width:36px!important;height:36px!important;font-size:15px!important;flex:0 0 auto}
#lv-ui .lv-who b{display:block;font-size:14px;max-width:140px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#lv-ui .lv-who small{font-size:11px;opacity:.8}
#lv-ui .lv-pill{font-size:12px;font-weight:800;padding:4px 10px;border-radius:6px;background:#0006;border:0;color:#fff}
#lv-ui .lv-pill.red{background:#E11D48}
#lv-ui .lv-x{margin-left:6px;width:36px;height:36px;border-radius:50%;border:0;background:#0006;color:#fff;font-size:16px;flex:0 0 auto}
#lv-ui .lv-row2{position:relative;z-index:3;display:flex;align-items:flex-start;gap:8px;margin:-18px 12px 0}
#lv-ui .lv-title{background:#0005;border-radius:10px;padding:4px 10px;font-weight:700;font-size:14px;max-width:70%}
#lv-ui .lv-wait{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:2;font-weight:700;font-size:16px;text-shadow:0 1px 3px #000;background:#000;pointer-events:none}
#lv-ui .lv-bot{position:absolute;left:0;right:0;bottom:0;z-index:3;padding:40px 10px calc(env(safe-area-inset-bottom,0px) + 10px);background:linear-gradient(#0000,#000b);pointer-events:none}
#lv-ui .lv-bot>*{pointer-events:auto}
#lv-ui .lv-cms{display:flex;flex-direction:column;gap:4px;max-width:290px;margin-bottom:10px;pointer-events:none!important}
#lv-ui .lv-cms div{align-self:flex-start;background:#0004;border-radius:12px;padding:5px 10px;font-size:14px;text-shadow:0 1px 2px #0009;word-break:break-word}
#lv-ui .lv-cms b{color:#FDE68A}#lv-ui .lv-cms .j b{color:#93C5FD}#lv-ui .lv-cms .g b{color:#86EFAC}#lv-ui .lv-cms .gf{background:linear-gradient(90deg,#E11D4899,#7A5CFF66)}#lv-ui .lv-cms .gf b{color:#fff}
#lv-ui .lv-say{display:flex;gap:8px;align-items:center;margin-bottom:8px}
#lv-ui .lv-say input{flex:1;min-width:0;height:42px;border-radius:21px;border:0;background:#0006;color:#fff;padding:0 16px;font-size:14px;outline:none}
#lv-ui .lv-say input::placeholder{color:#fffb}
#lv-ui .lv-say button{flex:0 0 42px;height:42px;border-radius:50%;border:0;background:#2468FF;color:#fff;font-size:17px;padding:0}
#lv-ui .lv-ctl{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;justify-content:space-between}
#lv-ui .lv-ctl::-webkit-scrollbar{display:none}
#lv-ui .lv-b{flex:1 0 50px;max-width:66px;display:flex;flex-direction:column;align-items:center;gap:3px;background:none;border:0;color:#fff;font:inherit;padding:0}
#lv-ui .lv-b i{font-style:normal;width:44px;height:44px;border-radius:50%;background:#ffffff26;display:flex;align-items:center;justify-content:center;font-size:19px;position:relative;backdrop-filter:blur(6px)}
#lv-ui .lv-b span{font-size:11px;font-weight:600;text-shadow:0 1px 2px #000;white-space:nowrap}
#lv-ui .lv-b.off i::after{content:"";position:absolute;width:30px;height:3px;background:#FF4D6D;border-radius:2px;transform:rotate(-45deg)}
#lv-ui .lv-b.on i{background:#16A34A}
#lv-ui .lv-b.red i{background:#E11D48}#lv-ui .lv-b.blue i{background:#2468FF}#lv-ui .lv-b.pink i{background:linear-gradient(135deg,#FF2D55,#FF8A00)}
#lv-ui .lv-b em{position:absolute;top:-3px;right:-3px;min-width:18px;height:18px;border-radius:9px;background:#E11D48;font-size:11px;font-style:normal;font-weight:800;display:flex;align-items:center;justify-content:center;padding:0 4px}
#lv-ui.calm .lv-say,#lv-ui.calm .lv-ctl{display:none}
#lv-ui .lv-tap{display:none;margin:0 auto 4px;background:#0008;border-radius:16px;padding:7px 14px;font-size:13px;font-weight:700;width:max-content;max-width:90%;text-align:center;pointer-events:none!important}
#lv-ui.calm .lv-tap{display:block}
#lv-ui .lv-h{position:absolute;right:26px;bottom:110px;z-index:4;font-size:28px;pointer-events:none;animation:lvUp 2s ease-out forwards}
@keyframes lvUp{0%{transform:translate(0,0) scale(.6);opacity:1}100%{transform:translate(var(--dx),-340px) scale(1.2);opacity:0}}
#lv-ui .lv-gift{position:absolute;left:50%;top:40%;z-index:5;transform:translate(-50%,-50%);text-align:center;pointer-events:none;animation:lvGift 2.6s ease-out forwards}
#lv-ui .lv-gift div{font-size:96px;filter:drop-shadow(0 6px 18px #0009)}#lv-ui .lv-gift b{display:block;font-size:15px;background:#0009;border-radius:14px;padding:5px 12px;margin-top:6px;white-space:nowrap}
@keyframes lvGift{0%{opacity:0;transform:translate(-50%,-30%) scale(.3)}15%{opacity:1;transform:translate(-50%,-50%) scale(1.15)}25%{transform:translate(-50%,-50%) scale(1)}80%{opacity:1}100%{opacity:0;transform:translate(-50%,-80%) scale(1)}}
#lv-ui .lv-empty{position:absolute;inset:0;z-index:2;display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 30px;gap:6px;background:#000}
#lv-ui .lv-empty b{font-size:17px}
#lv-ui .lv-empty button{margin-top:16px;border:0;border-radius:24px;background:#2468FF;color:#fff;font-weight:800;font-size:16px;padding:12px 26px}
#lv-ui.empty .lv-bot,#lv-ui.empty .lv-who,#lv-ui.empty .lv-cnt,#lv-ui.empty .lv-on,#lv-ui.empty .lv-title{visibility:hidden}
#lv-ui.empty .lv-empty{display:flex}
.lv-hint{position:absolute;z-index:6;left:50%;top:55%;transform:translateX(-50%);background:#000c;color:#fff;border-radius:14px;padding:7px 13px;font-weight:700;font-size:13px;transition:opacity .6s;max-width:86%;text-align:center}
#lv-disc .lv-hint,#lv-set .lv-hint{top:auto;bottom:100px}
#lv-sheet{position:fixed;inset:0;z-index:2147482100;background:#000a;display:flex;align-items:flex-end;justify-content:center;animation:lvIn .18s ease-out}
#lv-sheet .card{width:100%;max-width:480px;margin:0;border-radius:20px 20px 0 0;padding:20px 18px calc(env(safe-area-inset-bottom,0px) + 18px);max-height:72vh;overflow:auto}
#lv-sheet h3{margin:0 0 6px}#lv-sheet p{margin:0 0 12px;opacity:.75;font-size:14px}
#lv-sheet .row2{display:flex;gap:10px}#lv-sheet .row2 button{flex:1}
#lv-sheet .rq{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #0001}
#lv-sheet .rq b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#lv-sheet .rq button{border:0;border-radius:16px;padding:7px 12px;font-weight:700;color:#fff}
#lv-sheet .rq button[disabled]{opacity:.55}
#lv-sheet .gifts{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
#lv-sheet .gifts button,#lv-sheet .reacts button{border:0;border-radius:14px;background:var(--soft,#EEF1F6);padding:12px 4px;font:inherit;font-weight:700;color:inherit;display:flex;flex-direction:column;align-items:center;gap:4px}
#lv-sheet .gifts button span{font-size:38px}
#lv-sheet .reacts{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}#lv-sheet .reacts button{font-size:28px;padding:8px 0}
#lv-sheet select{width:100%}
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
  /* a short message on whichever Live screen is open */
  function hint(t){
    const host = document.getElementById("lv-ui") || document.getElementById("lv-set") || document.getElementById("lv-disc");
    if (!host) return alert(t);
    const h = document.createElement("div"); h.className = "lv-hint"; h.textContent = t;
    host.appendChild(h);
    setTimeout(() => { h.style.opacity = 0; setTimeout(() => h.remove(), 700); }, 2400);
  }
  const toast = hint;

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
  let lastFeed = null, linkDone = false;
  setInterval(() => {
    try {
      const f = document.getElementById("feed");
      if (f && f !== lastFeed){ lastFeed = f; drawStrip(); loadLives(); }
      if (!f) lastFeed = null;
      /* a shared live link: https://…/?live=<id> */
      if (!linkDone && typeof me !== "undefined" && me){
        linkDone = true;
        const u = new URL(location.href), id = u.searchParams.get("live");
        if (id && /^[0-9a-f-]{36}$/i.test(id)){ u.searchParams.delete("live"); history.replaceState(history.state, "", u.pathname + (u.search || "") + u.hash); setTimeout(() => lvWatch(id), 300); }
      }
    } catch (e) {}
  }, 400);
  setInterval(() => { if (!document.hidden && document.getElementById("feed") && !lv && !disc) loadLives(); }, 20000);
  document.addEventListener("visibilitychange", () => { if (document.hidden) return; if (disc && !lv) discLoad(true); else if (!lv) loadLives(); });

  /* ================= the Live page (discovery) ================= */
  function discOpen(){
    css();
    if (disc){ discLoad(true); return; }
    const d = document.createElement("div"); d.id = "lv-disc";
    d.innerHTML = `<div class="dh"><button class="bk" aria-label="Back">‹</button><h2>Live<i>LIVE</i></h2></div>
      <div class="dl"><div class="grid"></div><div class="none" style="display:none"><div>📺</div><b>Nobody is live right now</b><span>Be the first one: tap Go Live</span></div><button class="more" style="display:none">Show more lives</button></div>
      <button class="gol" aria-label="Go live"><span>((•))</span>Go Live</button>`;
    document.body.appendChild(d);
    document.documentElement.style.overscrollBehavior = "none";
    disc = { el: d, list: [], more: false, loading: false, t: 0 };
    d.querySelector(".bk").onclick = discClose;
    d.querySelector(".gol").onclick = () => lvGoLive();
    d.querySelector(".more").onclick = () => discLoad(false);
    const dl = d.querySelector(".dl");
    dl.addEventListener("scroll", () => { if (disc && disc.more && !disc.loading && dl.scrollTop + dl.clientHeight > dl.scrollHeight - 300) discLoad(false); }, { passive: true });
    d.querySelector(".grid").addEventListener("click", e => {
      const c = e.target.closest(".cardv"); if (!c) return;
      lvWatch(c.dataset.id);
    });
    d.querySelector(".grid").innerHTML = Array.from({ length: 4 }, () => `<div class="skel"></div>`).join("");
    discLoad(true);
    disc.t = setInterval(() => { if (!document.hidden && !lv && disc) discLoad(true); }, 20000);
  }
  function discClose(){
    if (!disc) return;
    clearInterval(disc.t);
    disc.el.remove(); disc = null;
    const s = document.getElementById("lv-set"); if (s) s.remove();
    if (!lv) document.documentElement.style.overscrollBehavior = "";
    loadLives();
  }
  /* fresh = load the first page again (keeps as many as already shown); else the next 10 */
  async function discLoad(fresh){
    if (!disc || disc.loading) return;
    const d = disc; d.loading = true;
    try {
      const off = fresh ? 0 : d.list.length, lim = fresh ? Math.max(PAGE, d.list.length) : PAGE;
      const r = await api({ action: "list", offset: off, limit: Math.min(50, lim) });
      if (disc !== d) return;
      const got = r.lives || [];
      if (fresh) d.list = got;
      else { const have = new Set(d.list.map(x => x.liveId)); got.forEach(x => { if (!have.has(x.liveId)) d.list.push(x); }); }
      d.more = !!r.more;
      discDraw();
    } catch (e) {
      if (disc === d && !d.list.length){ d.el.querySelector(".grid").innerHTML = ""; d.el.querySelector(".none").style.display = ""; }
    } finally { d.loading = false; }
  }
  const fmtN = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "") + "K" : String(n);
  function discDraw(){
    if (!disc) return;
    const g = disc.el.querySelector(".grid");
    g.innerHTML = disc.list.map(l => {
      const h = l.host || {}, nm = h.name || "Circle user";
      const bg = h.avatar ? `<img class="bg" src="${E(h.avatar)}" alt="" loading="lazy" onerror="this.remove()">` : `<div class="ini">${E(nm.slice(0, 1).toUpperCase())}</div>`;
      return `<button class="cardv" data-id="${E(l.liveId)}" aria-label="Watch ${E(nm)} live">${bg}
        <div class="tp"><span class="bdg">LIVE</span><span class="eye">👁 ${fmtN(l.viewers || 0)}</span></div>
        ${l.private ? `<span class="lk">🔒 Friends</span>` : ""}
        <div class="bt">${avHtml(h)}<div style="min-width:0"><b>${E(nm)}</b><small>${E(l.title || (l.friend ? "Your friend" : "Live now"))}</small></div></div></button>`;
    }).join("");
    disc.el.querySelector(".none").style.display = disc.list.length ? "none" : "";
    disc.el.querySelector(".more").style.display = disc.more ? "" : "none";
  }

  /* ================= Live settings ================= */
  const DEF = { watch: "everyone", requests: "everyone", maxGuests: 10, comments: "everyone", gifts: true, cam: true, mic: true };
  function seg(key, opts, val){
    return `<div class="sg" data-k="${key}">${opts.map(o => `<button data-v="${E(String(o[0]))}" class="${String(o[0]) === String(val) ? "on" : ""}">${E(o[1])}</button>`).join("")}</div>`;
  }
  function setOpen(onStart){
    css();
    const old = document.getElementById("lv-set"); if (old) old.remove();
    const s = document.createElement("div"); s.id = "lv-set";
    const draw = v => {
      s.innerHTML = `<div class="dh"><button class="bk" aria-label="Back">‹</button><h2>Live settings</h2></div><div class="sb">
        <div class="gp"><h4>Live title</h4><input class="tt" maxlength="80" placeholder="What is your live about? (optional)" value="${E(v.title || "")}"></div>
        <div class="gp"><h4>Who can watch</h4><div class="rw"><label>Live is<small>Public: anyone on Circle · Private: your friends only</small></label>${seg("watch", [["everyone", "Public"], ["friends", "Private"]], v.watch)}</div></div>
        <div class="gp"><h4>Guests</h4>
          <div class="rw"><label>Who can ask to join<small>You always accept or decline</small></label>${seg("requests", [["everyone", "Anyone"], ["friends", "Friends"], ["off", "Nobody"]], v.requests)}</div>
          <div class="rw"><label>Most guests<small>Not counting you</small></label><select data-k="maxGuests">${Array.from({ length: 10 }, (x, i) => `<option value="${i + 1}"${i + 1 === Number(v.maxGuests) ? " selected" : ""}>${i + 1}</option>`).join("")}</select></div></div>
        <div class="gp"><h4>Comments and gifts</h4>
          <div class="rw"><label>Comments</label>${seg("comments", [["everyone", "Anyone"], ["friends", "Friends"], ["off", "Off"]], v.comments)}</div>
          <div class="rw"><label>Gifts<small>Free gifts, no money</small></label>${seg("gifts", [[true, "On"], [false, "Off"]], v.gifts)}</div></div>
        <div class="gp"><h4>When my live starts</h4>
          <div class="rw"><label>My camera</label>${seg("cam", [[true, "On"], [false, "Off"]], v.cam)}</div>
          <div class="rw"><label>My microphone</label>${seg("mic", [[true, "On"], [false, "Off"]], v.mic)}</div>
          <div class="rw"><label style="font-weight:400;font-size:13px;opacity:.75">Guests always join with camera and microphone off.</label></div></div>
      </div><div class="ft"><button class="c">Cancel</button><button class="s">● Start live</button></div>`;
    };
    let v = Object.assign({}, DEF, { title: "" });
    draw(v);
    document.body.appendChild(s);
    const read = () => {
      const o = Object.assign({}, v);
      o.title = (s.querySelector(".tt") || {}).value || "";
      s.querySelectorAll(".sg").forEach(g => { const b = g.querySelector("button.on"); if (b){ const x = b.dataset.v; o[g.dataset.k] = x === "true" ? true : x === "false" ? false : x; } });
      const sel = s.querySelector("select[data-k=maxGuests]"); if (sel) o.maxGuests = Number(sel.value) || 10;
      return o;
    };
    let touched = false;
    s.addEventListener("input", () => { touched = true; });
    s.addEventListener("click", async e => {
      const b = e.target.closest(".sg button");
      if (b){ touched = true; b.parentNode.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); return; }
      if (e.target.closest(".bk") || e.target.closest(".ft .c")) return s.remove();
      const go = e.target.closest(".ft .s");
      if (go){
        if (go.disabled) return;
        go.disabled = true; go.textContent = "Starting…";
        const o = read(), title = o.title; delete o.title;
        /* saved on my account first: the phone app's live starts with these */
        try { await api({ action: "prefs", settings: o }); } catch (x) {}
        s.remove();
        onStart(title.trim(), o);
      }
    });
    /* fill in the last settings used (unless I already changed something) */
    api({ action: "prefs" }).then(r => {
      if (!document.body.contains(s) || !r.settings || touched) return;
      v = Object.assign({}, DEF, r.settings, { title: "" }); draw(v);
    }).catch(() => {});
  }

  /* ---------- entry points ---------- */
  const busyCall = () => typeof call !== "undefined" && call;
  window.lvGoLive = function(){
    if (lv && (lv.host || lv.publishing)) return hint("Leave the live first");
    setOpen((title, settings) => lvStartNow(title, settings));
  };
  window.lvStartNow = function(title, settings){
    const t = typeof title === "string" ? title : ((document.getElementById("lv-tt") || {}).value || "");
    closeSheet();
    if (native()){ if (!CircleNative.startLive(t)) hint("Finish the current call first"); return; }
    if (busyCall()) return hint("Finish the current call first");
    if (lv) lvClose(null, true);
    webHost(t.trim(), settings || DEF);
  };
  window.lvWatch = function(id){
    if (native() && CircleNative.watchLive){ if (!CircleNative.watchLive(id)) hint("Finish the current call first"); return; }
    if (busyCall()) return hint("Finish the current call first");
    if (lv) return;
    const list = disc ? disc.list.slice() : lives.slice();
    webFeed(id, list);
  };
  /* the Live page: the same in the browser and in the phone app (only the live itself is native there) */
  window.lvFeed = function(){ discOpen(); };

  /* ================= the live screen ================= */
  function newState(extra){
    return Object.assign({ host: false, feedMode: false, list: [], pos: 0, id: null, after: 0, feed: [], started: false, t0: 0,
      viewers: 0, hearts: 0, peak: 0, title: "", hostP: null, stage: [], pulled: new Map(), owner: new Map(), streams: new Map(),
      stream: null, pc: null, myGuest: null, publishing: false, pubA: null, pubV: null, hA: null, hV: null, requests: [], invites: [], seenReq: new Set(),
      q: Promise.resolve(), front: true, camOn: false, micOn: false, maxGuests: 10, hb: 0, settings: Object.assign({}, DEF),
      can: { comment: true, request: true, gift: true }, calm: true, viewerList: [] }, extra || {});
  }
  /* PeerConnection steps run one after another, never at the same time */
  function queue(fn){ const l = lv; if (!l) return Promise.resolve(); l.q = l.q.then(() => lv === l ? fn() : null).catch(e => console.warn("live", e)); return l.q; }
  const inStage = () => lv && (lv.publishing || ["requested", "accepted", "joined"].includes(lv.myGuest));

  function screen(feed){
    css();
    const u = document.createElement("div"); u.id = "lv-ui";
    const host = lv.host;
    if (!host) u.classList.add("calm");
    u.innerHTML = `<div class="lv-stage"></div><div class="lv-wait">${host ? "Starting your live…" : "Opening the live…"}</div>` +
      (feed ? `<div class="lv-empty"><div style="font-size:54px">📺</div><b>Nobody is live right now</b><button class="lv-back">Back to Live</button></div>` : "") +
      `<div class="lv-top"><div class="lv-who"><span class="lv-av"></span><div><b class="lv-nm"></b><small class="lv-tm"></small></div></div><span style="flex:1"></span>
      <span class="lv-pill red lv-on" style="display:none">LIVE</span><button class="lv-pill lv-cnt" aria-label="Viewers">👁 0</button><button class="lv-x" aria-label="Close">✕</button></div>
      <div class="lv-row2"><div class="lv-title" style="display:none"></div></div>
      <div class="lv-bot"><div class="lv-cms"></div><div class="lv-tap">Tap the screen to like, comment, send gifts or join</div>
      <div class="lv-say"><input maxlength="200" placeholder="${host ? "Reply to your viewers…" : "Add a comment…"}" enterkeyhint="send"><button class="send" aria-label="Send">➤</button></div>
      <div class="lv-ctl"></div></div>`;
    document.body.appendChild(u);
    const q = s => u.querySelector(s);
    /* no pull-to-refresh / page bounce while the live is open */
    document.documentElement.style.overscrollBehavior = "none"; document.body.style.overscrollBehavior = "none";
    u.addEventListener("touchmove", e => { if (!e.target.closest("input,.lv-ctl")) e.preventDefault(); }, { passive: false });
    q(".lv-x").onclick = () => lvClose();
    if (feed){
      q(".lv-back").onclick = () => lvClose(null, true);
      /* swipe up = next live, down = the one before (like TikTok) */
      let y0 = null, x0 = 0;
      u.addEventListener("touchstart", e => { if (e.target.closest(".lv-bot,.lv-top,button,input")) { y0 = null; return; } y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; }, { passive: true });
      u.addEventListener("touchend", e => {
        if (y0 == null) return;
        const t = e.changedTouches[0], dy = t.clientY - y0, dx = t.clientX - x0; y0 = null;
        if (Math.abs(dy) < 70 || Math.abs(dy) < Math.abs(dx)) return;
        if (dy < 0) next(); else prev();
      }, { passive: true });
      u.addEventListener("wheel", e => { if (Math.abs(e.deltaY) < 40 || (lv && lv.wheelT > Date.now())) return; if (lv) lv.wheelT = Date.now() + 700; if (e.deltaY > 0) next(); else prev(); }, { passive: true });
    }
    const inp = q(".lv-say input");
    const send = () => { const t = inp.value.trim(); if (!t || !lv || !lv.id) return; inp.value = ""; api({ action: "comment", liveId: lv.id, text: t }).then(tick).catch(e => hint(e.message)); };
    q(".send").onclick = send;
    inp.addEventListener("keydown", e => { if (e.key === "Enter") send(); });
    q(".lv-cnt").onclick = showViewers;
    /* the control buttons are redrawn by paint(); one listener for all of them */
    q(".lv-ctl").addEventListener("click", e => { const b = e.target.closest(".lv-b"); if (b && b.dataset.a) control(b.dataset.a); });
    /* first tap: watch only. Tap again: the controls (likes, comments, gifts, join) */
    q(".lv-stage").addEventListener("click", e => {
      if (!lv) return;
      if (u.classList.contains("calm")){ u.classList.remove("calm"); lv.calm = false; paint(); return; }
      if (lv.host){
        const t = e.target.closest(".lv-tile"); if (!t || t.dataset.uid === myId()) return;
        if (confirm("Take " + (t.dataset.name || "this guest") + " out of your live?")) hostAnswer(t.dataset.uid, "remove");
      }
    });
    q(".lv-stage").addEventListener("dblclick", () => { if (lv && !lv.host && !lv.calm) like(true); });
    return u;
  }
  function control(a){
    if (!lv) return;
    if (a === "mic") return setMic(!lv.micOn);
    if (a === "cam") return setCam(!lv.camOn);
    if (a === "flip") return flipCam();
    if (a === "invite") return showInvite();
    if (a === "req") return showRequests();
    if (a === "join" || a === "stage") return joinTapped();
    if (a === "like") return like(false);
    if (a === "react") return showReacts();
    if (a === "gift") return showGifts();
    if (a === "share") return share();
    if (a === "set") return showLiveSettings();
    if (a === "leave" || a === "end") return lvClose();
  }
  function floatHeart(ch){
    const u = document.getElementById("lv-ui"); if (!u) return;
    const h = document.createElement("div"); h.className = "lv-h";
    h.textContent = ch || "❤"; if (!ch) h.style.color = ["#FF4D6D", "#FF8FAB", "#F43F5E", "#FB7185", "#FFB703"][Math.floor(Math.random() * 5)];
    h.style.setProperty("--dx", ((Math.random() - .5) * 70) + "px"); h.style.right = (20 + Math.random() * 20) + "px";
    u.appendChild(h); setTimeout(() => h.remove(), 2100);
  }
  function bigGift(id, who){
    const u = document.getElementById("lv-ui"), g = GIFT[id]; if (!u || !g) return;
    const d = document.createElement("div"); d.className = "lv-gift";
    d.innerHTML = `<div>${g[1]}</div><b>${E(who)} sent ${E(g[2])}</b>`;
    u.appendChild(d); setTimeout(() => d.remove(), 2700);
  }
  function wait(t){ const w = document.querySelector("#lv-ui .lv-wait"); if (w){ w.textContent = t || ""; w.style.display = t ? "flex" : "none"; } }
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

  /* ---------- my camera and mic: each on its own, never on by itself for a guest ---------- */
  const camCfg = () => lv && lv.host ? { facingMode: lv.front ? "user" : "environment", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } }
    : { facingMode: lv && !lv.front ? "environment" : "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20 } };
  function myStream(){ if (!lv.stream) lv.stream = new MediaStream(); return lv.stream; }
  function sender(kind){
    if (!lv) return null;
    const t = lv.host ? (kind === "video" ? lv.hV : lv.hA) : (kind === "video" ? lv.pubV : lv.pubA);
    return t ? t.sender : null;
  }
  function tellMedia(){
    if (!lv || !lv.id) return;
    if (lv.host) api({ action: "media", liveId: lv.id, cam: !!lv.camOn, mic: !!lv.micOn }).catch(() => {});
    else if (lv.publishing) api({ action: "guest_media", liveId: lv.id, cam: !!lv.camOn, mic: !!lv.micOn }).catch(() => {});
  }
  async function setCam(on, quiet){
    if (!lv || lv.camBusy) return;
    if (!lv.host && !lv.publishing) return;
    const l = lv; l.camBusy = true;
    try {
      if (on){
        const s = await navigator.mediaDevices.getUserMedia({ video: camCfg() });
        if (lv !== l){ s.getTracks().forEach(t => t.stop()); return; }
        const nt = s.getVideoTracks()[0], st = myStream();
        st.getVideoTracks().forEach(t => { t.stop(); st.removeTrack(t); });
        st.addTrack(nt);
        const snd = sender("video"); if (snd) await snd.replaceTrack(nt);
        l.camOn = true;
      } else {
        const snd = sender("video"); if (snd) await snd.replaceTrack(null);
        if (l.stream) l.stream.getVideoTracks().forEach(t => { t.stop(); l.stream.removeTrack(t); });
        l.camOn = false;
      }
      if (!quiet) tellMedia();
    } catch (e) { toast(on ? "Allow the camera to turn it on" : "Could not turn the camera off"); }
    finally { l.camBusy = false; layoutTiles(true); paint(); }
  }
  async function setMic(on, quiet){
    if (!lv || lv.micBusy) return;
    if (!lv.host && !lv.publishing) return;
    const l = lv; l.micBusy = true;
    try {
      if (on){
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (lv !== l){ s.getTracks().forEach(t => t.stop()); return; }
        const nt = s.getAudioTracks()[0], st = myStream();
        st.getAudioTracks().forEach(t => { t.stop(); st.removeTrack(t); });
        st.addTrack(nt);
        const snd = sender("audio"); if (snd) await snd.replaceTrack(nt);
        l.micOn = true;
      } else {
        const snd = sender("audio"); if (snd) await snd.replaceTrack(null);
        if (l.stream) l.stream.getAudioTracks().forEach(t => { t.stop(); l.stream.removeTrack(t); });
        l.micOn = false;
      }
      if (!quiet) tellMedia();
    } catch (e) { toast(on ? "Allow the microphone to turn it on" : "Could not turn the microphone off"); }
    finally { l.micBusy = false; layoutTiles(); paint(); }
  }

  /* ---------- camera boxes ---------- */
  function people(){
    const out = [], seen = new Set(), meId = myId();
    (lv.stage || []).forEach(p => { if (!seen.has(p.id)){ seen.add(p.id); out.push(p); } });
    if (lv.host && !seen.has(meId)) out.unshift({ id: meId, name: "You", host: true });
    if (!lv.host && lv.publishing && !seen.has(meId)) out.push({ id: meId, name: "You" });
    return out;
  }
  function layoutTiles(force){
    const u = document.getElementById("lv-ui"); if (!u || !lv) return;
    const st = u.querySelector(".lv-stage");
    const ps = lv.id || lv.host ? people() : [];
    const n = Math.max(1, ps.length);
    /* host + up to 10 guests: 1 / 2 stacked / 2 columns / 3 columns */
    const cols = n <= 2 ? 1 : n <= 6 ? 2 : 3, rows = Math.ceil(n / cols);
    st.style.gridTemplateColumns = `repeat(${cols},1fr)`; st.style.gridTemplateRows = `repeat(${rows},1fr)`;
    const keep = new Set(ps.map(p => p.id));
    st.querySelectorAll(".lv-tile").forEach(t => { if (!keep.has(t.dataset.uid)) t.remove(); });
    const meId = myId();
    ps.forEach((p, i) => {
      let t = st.querySelector(`.lv-tile[data-uid="${CSS.escape(p.id)}"]`);
      if (!t){
        t = document.createElement("div"); t.className = "lv-tile"; t.dataset.uid = p.id;
        t.innerHTML = `<video autoplay playsinline poster="${NO_POSTER}"></video><div class="off"><span class="oa"></span><span class="ot">Camera off</span></div><span class="hb">HOST</span><span class="nm"></span>`;
        force = true;
      }
      st.appendChild(t); /* keeps the order */
      t.classList.toggle("one", n === 1);
      t.dataset.name = p.name || "";
      const mine = p.id === meId;
      const camOn = mine ? !!lv.camOn : p.cam !== false;
      const micOn = mine ? !!lv.micOn : p.mic !== false;
      const src = mine ? (lv.camOn ? lv.stream : null) : lv.streams.get(p.id) || null;
      const connecting = !mine && camOn && !(src && src.getVideoTracks().length);
      t.querySelector(".nm").innerHTML = E(mine ? "You" : (p.name || "")) + (micOn ? "" : "<i>🔇</i>");
      t.querySelector(".hb").style.display = p.host ? "" : "none";
      t.classList.toggle("camoff", !camOn || connecting);
      t.querySelector(".ot").textContent = connecting ? "Connecting…" : "Camera off";
      const ap = mine ? { name: me.name, avatar: me.avatar_url, id: meId } : p;
      const oa = t.querySelector(".oa"), k = (ap.avatar || "") + "|" + (ap.name || "");
      if (oa.dataset.k !== k){ oa.dataset.k = k; oa.innerHTML = avHtml(ap); }
      /* the last row with fewer boxes is centred over the full width */
      const lastRowStart = (rows - 1) * cols, inLast = n - lastRowStart;
      t.style.gridColumn = (i >= lastRowStart && inLast < cols && cols > 1) ? (inLast === 1 ? "1 / -1" : "auto") : "auto";
      const v = t.querySelector("video");
      v.muted = mine;
      v.classList.toggle("mir", mine && lv.front);
      if (v.srcObject !== src || force){ v.srcObject = src; if (src) v.play().catch(() => {}); }
    });
  }

  /* ---------- host ---------- */
  async function webHost(title, settings){
    if (lv) return;
    discHide(true);
    lv = newState({ host: true, title, calm: false, settings: Object.assign({}, DEF, settings || {}) });
    screen(false); paint();
    try {
      /* the camera / mic the host chose in Live settings */
      const want = lv.settings;
      if (want.cam || want.mic){
        const s = await navigator.mediaDevices.getUserMedia({ audio: want.mic ? { echoCancellation: true, noiseSuppression: true } : false, video: want.cam ? camCfg() : false });
        if (!lv) return s.getTracks().forEach(t => t.stop());
        lv.stream = s; lv.camOn = !!want.cam; lv.micOn = !!want.mic;
      }
      layoutTiles(true);
      const d = await api({ action: "start", title, settings: want });
      if (!lv) return;
      lv.id = d.liveId;
      if (d.settings) lv.settings = d.settings;
      await queue(hostPublish);
      lv.t0 = Date.now(); lv.started = true;
      wait(null); paint(); tick();
    } catch (e) { lvClose("Could not start the live: " + (e && e.message || e)); }
  }
  async function hostPublish(){
    const pc = lv.pc = newPc();
    const st = lv.stream, a = st && st.getAudioTracks()[0], v = st && st.getVideoTracks()[0];
    /* a slot for each, even when off: turning it on later needs no new connection */
    lv.hA = pc.addTransceiver(a || "audio", { direction: "sendonly" });
    lv.hV = pc.addTransceiver(v || "video", { direction: "sendonly", sendEncodings: [{ maxBitrate: 1500000 }] });
    await pc.setLocalDescription(await pc.createOffer());
    const r = await api({ action: "publish", liveId: lv.id, sdp: pc.localDescription.sdp, tracks: [{ mid: lv.hA.mid, kind: "audio" }, { mid: lv.hV.mid, kind: "video" }] });
    await pc.setRemoteDescription(r.sessionDescription);
    tellMedia();
  }
  async function flipCam(){
    if (!lv || !lv.camOn) return toast("Turn the camera on first");
    lv.front = !lv.front;
    await setCam(true, true); /* opens the other camera and swaps it in */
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
    const id = lv.id, keep = { cam: lv.camOn, mic: lv.micOn };
    if (lv.publishing){ lv.publishing = false; lv.pubA = lv.pubV = null; stopCam(); }
    /* a guest goes back on stage with the camera / mic as they were */
    watch(id).then(() => { if (wasGuest && lv && lv.id === id){ lv.myGuest = "accepted"; guestPublish(keep); } });
  }

  /* ---------- the live feed (swipe through the lives of the Live page) ---------- */
  function webFeed(startId, list){
    if (lv) return;
    discHide(true);
    lv = newState({ feedMode: true, list: (list || []).filter(x => x && x.liveId) });
    screen(true);
    paint(); wait("Opening the live…");
    let at = lv.list.findIndex(x => x.liveId === startId);
    if (at < 0){ lv.list.unshift({ liveId: startId }); at = 0; }
    switchTo(at);
    if (lv) lv.listT = setInterval(() => refreshList(), 20000);
  }
  async function refreshList(){
    if (!lv) return;
    try {
      const d = await api({ action: "list" });
      if (!lv) return;
      const have = new Set(lv.list.map(x => x.liveId));
      (d.lives || []).forEach(x => { if (!have.has(x.liveId)) lv.list.push(x); });
    } catch (e) {}
  }
  function stopCam(){ try { if (lv && lv.stream) lv.stream.getTracks().forEach(t => t.stop()); } catch (e) {} if (lv){ lv.stream = null; lv.camOn = false; lv.micOn = false; } }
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
    Object.assign(lv, { after: 0, feed: [], started: false, t0: 0, viewers: 0, hearts: 0, tries: 0, re: 0, stage: [], myGuest: null, requests: [], invites: [], seenReq: new Set(),
      settings: Object.assign({}, DEF), can: { comment: true, request: true, gift: true }, viewerList: [] });
    clearPulled();
  }
  function switchTo(pos){
    if (!lv) return;
    const u = document.getElementById("lv-ui");
    if (!lv.list.length){
      leaveCurrent(); lv.id = null; resetPerLive();
      if (u) u.classList.add("empty");
      wait(null); paint(); return;
    }
    if (u) u.classList.remove("empty");
    pos = Math.max(0, Math.min(pos, lv.list.length - 1));
    const it = lv.list[pos];
    if (it.liveId === lv.id && lv.started) return;
    leaveCurrent();
    lv.pos = pos; lv.id = it.liveId; resetPerLive();
    lv.hostP = it.host || null; lv.title = it.title || "";
    /* every live opens in watch-only mode */
    lv.calm = true; if (u) u.classList.add("calm");
    closeSheet();
    wait("Opening the live…"); paint();
    watch(it.liveId);
  }
  function next(){
    if (!lv || !lv.feedMode) return;
    if (inStage()) return toast("Leave the live as a guest first");
    if (lv.pos + 1 < lv.list.length){ switchTo(lv.pos + 1); if (lv.pos + 3 >= lv.list.length) refreshList(); }
    else { refreshList(); toast("No more lives right now"); }
  }
  function prev(){ if (!lv || !lv.feedMode) return; if (inStage()) return toast("Leave the live as a guest first"); if (lv.pos > 0) switchTo(lv.pos - 1); }
  /* a live could not be opened: in the feed go on to the next, otherwise close */
  function cantWatch(id, msg){
    if (!lv || lv.id !== id) return;
    if (lv.feedMode && !inStage() && lv.list.length > 1){ lv.list = lv.list.filter(x => x.liveId !== id); lv.id = null; toast(msg); switchTo(lv.pos); }
    else lvClose(msg);
  }

  /* ---------- viewer (watch only: this phone only receives, it never sends) ---------- */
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

  /* ---------- likes, reactions, gifts, share ---------- */
  function like(heart){
    floatHeart(heart ? null : "👍");
    if (!lv || !lv.id) return;
    if (!heart){ api({ action: "react", liveId: lv.id, emoji: "👍" }).catch(() => {}); return; }
    lv.hb = (lv.hb || 0) + 1; clearTimeout(lv.hT);
    const l = lv;
    l.hT = setTimeout(() => { const n = l.hb; if (!n || !l.id) return; l.hb = 0; api({ action: "heart", liveId: l.id, count: n }).catch(() => {}); }, 700);
  }
  window.lvReact = function(e){ closeSheet(); if (!lv || !lv.id || !REACTS.includes(e)) return; floatHeart(e); api({ action: "react", liveId: lv.id, emoji: e }).catch(() => {}); };
  function showReacts(){
    sheet(`<h3>React</h3><div class="reacts">${REACTS.map(e => `<button onclick="lvReact('${e}')">${e}</button>`).join("")}</div>`);
  }
  window.lvGift = function(id){
    closeSheet(); if (!lv || !lv.id || !GIFT[id]) return;
    bigGift(id, "You");
    api({ action: "gift", liveId: lv.id, gift: id }).catch(e => toast(e.message));
  };
  function showGifts(){
    if (!lv.can.gift) return toast("Gifts are off in this live");
    sheet(`<h3>Send a gift</h3><p>Free gifts. Everybody in the live sees them.</p><div class="gifts">${GIFTS.map(g => `<button onclick="lvGift('${g[0]}')"><span>${g[1]}</span>${E(g[2])}</button>`).join("")}</div>`);
  }
  async function share(){
    if (!lv || !lv.id) return;
    const url = location.origin + "/?live=" + lv.id;
    const name = lv.host ? "my" : ((lv.hostP && lv.hostP.name) ? lv.hostP.name + "'s" : "this");
    const text = "Watch " + name + " live on Circle";
    try { if (navigator.share){ await navigator.share({ title: "Circle Live", text, url }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
    try { await navigator.clipboard.writeText(text + ": " + url); toast("Link copied"); } catch (e) { prompt("Copy this link", url); }
  }

  /* ---------- guests ---------- */
  function joinTapped(){
    if (!lv || !lv.id) return;
    const g = lv.myGuest;
    if (lv.publishing || g === "joined" || g === "accepted"){
      if (confirm("Leave the stage? Your camera and microphone go off. You keep watching the live.")) guestLeave();
    } else if (g === "requested"){
      if (confirm("Cancel your request to join?")){ lv.myGuest = null; paint(); api({ action: "cancel", liveId: lv.id }).catch(() => {}); }
    } else if (g === "invited"){
      showInvitation();
    } else if (!lv.can.request){
      toast(lv.settings.requests === "off" ? "The host is not taking requests to join" : "Only the host's friends can ask to join");
    } else if (confirm("Ask to join this live?\n\nIf the host lets you in, you join with your camera and microphone OFF. You turn them on yourself.")){
      const l = lv;
      api({ action: "request", liveId: l.id }).then(r => { if (lv !== l) return; l.myGuest = r.state || "requested"; paint(); toast("Request sent. Wait for the host to let you in"); })
        .catch(e => toast(e.message));
    }
  }
  /* the host invited me */
  function showInvitation(){
    if (!lv || lv.myGuest !== "invited") return;
    const hn = (lv.hostP && lv.hostP.name) || "The host";
    sheet(`<h3>${E(hn)} invites you to join the live</h3><p>You join with your camera and microphone OFF. You can turn them on yourself.</p>
      <div class="row2"><button class="btn" style="background:#888" onclick="lvInvite(false)">Decline</button><button class="btn" style="background:#16A34A" onclick="lvInvite(true)">Accept</button></div>`);
  }
  window.lvInvite = function(yes){
    closeSheet(); if (!lv || !lv.id) return;
    const l = lv;
    api({ action: yes ? "invite_accept" : "invite_decline", liveId: l.id }).then(r => {
      if (lv !== l) return;
      l.myGuest = r.state || null;
      if (yes && r.state === "accepted") guestPublish(null);
      paint();
    }).catch(e => { toast(e.message); if (lv === l){ l.myGuest = null; paint(); } });
  };
  /* on the stage: a slot for camera + mic, but both stay OFF until I turn them on */
  function guestPublish(keep){
    if (!lv || lv.host || lv.publishing || lv.pubBusy || !lv.pc) return;
    lv.pubBusy = true;
    const l = lv;
    queue(async () => {
      try {
        const pc = l.pc;
        l.pubA = pc.addTransceiver("audio", { direction: "sendonly" });
        l.pubV = pc.addTransceiver("video", { direction: "sendonly", sendEncodings: [{ maxBitrate: 500000 }] });
        await pc.setLocalDescription(await pc.createOffer());
        const r = await api({ action: "guest_publish", liveId: l.id, sdp: pc.localDescription.sdp, media: { cam: false, mic: false },
          tracks: [{ mid: l.pubA.mid, kind: "audio" }, { mid: l.pubV.mid, kind: "video" }] });
        await pc.setRemoteDescription(r.sessionDescription);
        l.publishing = true; l.myGuest = "joined"; l.camOn = false; l.micOn = false;
        l.calm = false; const u = document.getElementById("lv-ui"); if (u) u.classList.remove("calm");
        if (!keep) toast("You are in the live. Your camera and microphone are off");
      } catch (e) {
        toast("Could not join: " + (e && e.message || e));
        guestStopMedia();
        api({ action: "guest_leave", liveId: l.id }).catch(() => {});
        l.myGuest = null;
      }
      l.pubBusy = false;
      layoutTiles(true); paint();
    }).then(async () => {
      /* after a reconnect: camera / mic back as they were (permission was already given) */
      if (!keep || lv !== l || !l.publishing) return;
      if (keep.cam) await setCam(true, true);
      if (keep.mic) await setMic(true, true);
      if (keep.cam || keep.mic) tellMedia();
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
    api({ action, liveId: lv.id, userId: uid }).then(r => { if (action === "invite") toast(r && r.state === "accepted" ? "They are joining your live" : "Invitation sent"); })
      .catch(e => toast(e.message)).then(() => { if (lv){ clearTimeout(lv.tickT); tick(); } });
  }
  window.lvAnswer = function(uid, action){ closeSheet(); hostAnswer(uid, action); };
  const guestsOn = () => (lv.stage || []).filter(p => !p.host).length;
  function showRequests(){
    if (!lv) return;
    const on = guestsOn();
    if (!lv.requests.length) return toast("No requests right now · " + on + " of " + lv.maxGuests + " guests in the live");
    sheet(`<h3>Want to join</h3><p>${on} of ${lv.maxGuests} guests are in your live. Guests join with camera and microphone off.</p>` +
      lv.requests.map(r => `<div class="rq">${avHtml(r)}<b>${E(r.name)}</b><button style="background:#888" onclick="lvAnswer('${E(r.id)}','decline')">Decline</button><button style="background:#16A34A" onclick="lvAnswer('${E(r.id)}','accept')">Accept</button></div>`).join("") +
      `<div class="row2" style="margin-top:12px"><button class="btn" style="background:#888" onclick="document.getElementById('lv-sheet').remove()">Close</button></div>`);
  }
  /* host: who is watching, with Invite / Remove */
  function showInvite(){
    if (!lv || !lv.host) return;
    const on = guestsOn(), list = (lv.viewerList || []).filter(v => v.id !== myId());
    if (!list.length) return toast("Nobody is watching yet");
    const state = v => v.guest === "invited" ? "Invited" : v.guest === "joined" || v.guest === "accepted" ? "In the live" : v.guest === "requested" ? "Accept" : "Invite";
    sheet(`<h3>${lv.viewers} watching</h3><p>${on} of ${lv.maxGuests} guests are in your live. Invited people join only if they accept, with camera and microphone off.</p>` +
      list.map(v => { const s = state(v), dis = s === "Invited"; return `<div class="rq">${avHtml(v)}<b>${E(v.name)}</b>` +
        (s === "In the live" ? `<button style="background:#E11D48" onclick="lvAnswer('${E(v.id)}','remove')">Remove</button>` :
         `<button style="background:${dis ? "#888" : "#2468FF"}"${dis ? " disabled" : ""} onclick="lvAnswer('${E(v.id)}','${s === "Accept" ? "accept" : "invite"}')">${s}</button>`) + `</div>`; }).join("") +
      `<div class="row2" style="margin-top:12px"><button class="btn" style="background:#888" onclick="document.getElementById('lv-sheet').remove()">Close</button></div>`);
  }
  function showViewers(){
    if (!lv) return;
    if (lv.host) return showInvite();
    toast(lv.viewers + " watching");
  }
  /* host: change settings during the live */
  function showLiveSettings(){
    if (!lv || !lv.host || !lv.id) return;
    const v = lv.settings;
    const w = sheet(`<h3>Live settings</h3>
      <p>Who can watch: <b>${v.watch === "friends" ? "Private (friends only)" : "Public"}</b>. This is set before the live starts.</p>
      <label style="display:block;margin:8px 0 4px;font-weight:700">Who can ask to join</label><select data-k="requests"><option value="everyone">Anyone</option><option value="friends">Friends</option><option value="off">Nobody</option></select>
      <label style="display:block;margin:10px 0 4px;font-weight:700">Comments</label><select data-k="comments"><option value="everyone">Anyone</option><option value="friends">Friends</option><option value="off">Off</option></select>
      <label style="display:block;margin:10px 0 4px;font-weight:700">Gifts</label><select data-k="gifts"><option value="true">On</option><option value="false">Off</option></select>
      <label style="display:block;margin:10px 0 4px;font-weight:700">Most guests</label><select data-k="maxGuests">${Array.from({ length: 10 }, (x, i) => `<option value="${i + 1}">${i + 1}</option>`).join("")}</select>
      <div class="row2" style="margin-top:16px"><button class="btn" style="background:#888" data-x>Cancel</button><button class="btn" data-ok>Save</button></div>`);
    w.querySelector("[data-k=requests]").value = v.requests; w.querySelector("[data-k=comments]").value = v.comments;
    w.querySelector("[data-k=gifts]").value = String(v.gifts !== false); w.querySelector("[data-k=maxGuests]").value = String(v.maxGuests || 10);
    w.querySelector("[data-x]").onclick = closeSheet;
    w.querySelector("[data-ok]").onclick = () => {
      const ns = { requests: w.querySelector("[data-k=requests]").value, comments: w.querySelector("[data-k=comments]").value,
        gifts: w.querySelector("[data-k=gifts]").value === "true", maxGuests: Number(w.querySelector("[data-k=maxGuests]").value) };
      closeSheet();
      if (!lv || !lv.id) return;
      const l = lv;
      api({ action: "settings", liveId: l.id, settings: ns }).then(r => { if (lv === l && r.settings){ l.settings = r.settings; l.maxGuests = r.settings.maxGuests; paint(); } toast("Saved"); }).catch(e => toast(e.message));
    };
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
    lv.maxGuests = st.maxGuests || 10;
    if (st.settings) lv.settings = st.settings;
    if (st.can) lv.can = st.can;
    lv.hostP = st.host || lv.hostP; if (!lv.title) lv.title = st.title || "";
    if (st.viewerList) lv.viewerList = st.viewerList;
    if (st.stage) lv.stage = st.stage;
    if (lv.host){
      lv.requests = st.requests || [];
      lv.invites = st.invites || [];
      const fresh = lv.requests.filter(r => !lv.seenReq.has(r.id));
      fresh.forEach(r => lv.seenReq.add(r.id));
      if (fresh.length && live) toast("🙋 " + fresh[0].name + (fresh.length > 1 ? " and " + (fresh.length - 1) + " more" : "") + " want to join your live");
    } else if (live && !lv.pubBusy){
      const g = st.myGuest || null, was = lv.myGuest;
      if (g === "accepted" && !lv.publishing){ lv.myGuest = g; guestPublish(null); }
      else if (!g && lv.publishing){ lv.myGuest = null; guestStopMedia(); toast("The host took you out of the live"); }
      else if (!g && was === "requested"){ lv.myGuest = null; toast("The host did not let you in this time"); }
      else if (g === "invited" && was !== "invited"){ lv.myGuest = g; showInvitation(); }
      else if (!g && was === "invited"){ lv.myGuest = null; closeSheet(); }
      else if (g !== "accepted") lv.myGuest = g;
    }
    let nh = 0;
    const meId = myId();
    (st.comments || []).forEach(c => {
      if (c.id <= lv.after) return; lv.after = c.id;
      if (c.kind === "heart"){ if (c.user.id !== meId) nh += Math.min(5, Number(c.body) || 1); return; }
      if (c.kind === "react"){ if (live && c.user.id !== meId && REACTS.includes(c.body)) setTimeout(() => floatHeart(c.body), Math.random() * 400); return; }
      if (c.kind === "gift" && live && c.user.id !== meId) bigGift(c.body, c.user.name);
      lv.feed.push(c);
    });
    lv.feed = lv.feed.slice(-30);
    for (let i = 0; i < Math.min(nh, 12); i++) setTimeout(() => floatHeart(), i * 140);
    layoutTiles(); paint();
  }
  function controls(){
    const g = lv.myGuest, guest = lv.publishing, mic = lv.micOn, cam = lv.camOn;
    const b = (a, cls, ic, label, aria) => `<button class="lv-b ${cls}" data-a="${a}" aria-label="${E(aria || label)}"><i>${ic}</i><span>${E(label)}</span></button>`;
    const media = b("mic", mic ? "on" : "off", "🎙", mic ? "Mic on" : "Mic off", mic ? "Turn microphone off" : "Turn microphone on") +
      b("cam", cam ? "on" : "off", "📷", cam ? "Cam on" : "Cam off", cam ? "Turn camera off" : "Turn camera on") +
      (cam ? b("flip", "", "🔄", "Flip", "Switch front / back camera") : "");
    if (lv.host){
      const n = lv.requests.length;
      return media + b("invite", "blue", "➕", "Invite", "Invite a guest") +
        b("req", n ? "blue" : "", "🙋" + (n ? `<em>${n}</em>` : ""), "Requests", "Requests to join") +
        b("share", "", "↗", "Share", "Share live") + b("set", "", "⚙", "Settings", "Live settings") + b("end", "red", "■", "End", "End live");
    }
    const join = guest || g === "joined" || g === "accepted" ? b("stage", "red", "⏏", "Leave stage", "Leave the stage")
      : g === "requested" ? b("join", "blue", "⏳", "Waiting", "Cancel request")
      : g === "invited" ? b("join", "blue", "✉", "Invited", "Answer the invitation")
      : lv.can.request ? b("join", "", "🙋", "Join", "Ask to join") : "";
    return (guest ? media : "") + join + b("like", "", "👍", "Like") + b("react", "", "😍", "React") +
      (lv.can.gift ? b("gift", "pink", "🎁", "Gift", "Send a gift") : "") + b("share", "", "↗", "Share", "Share live") + b("leave", "red", "✕", "Leave", "Leave live");
  }
  function paint(){
    const u = document.getElementById("lv-ui"); if (!u || !lv) return;
    const q = s => u.querySelector(s);
    const hp = lv.host ? { name: me.name, avatar: me.avatar_url, id: me.id } : (lv.hostP || { name: "Live" });
    q(".lv-nm").textContent = lv.host ? "You are live" : (hp.name || "Live");
    const key = hp.id + "|" + (hp.avatar || ""); if (q(".lv-av").dataset.k !== key){ q(".lv-av").dataset.k = key; q(".lv-av").innerHTML = avHtml(hp); }
    q(".lv-cnt").textContent = "👁 " + (lv.viewers || 0);
    q(".lv-on").style.display = lv.started ? "" : "none";
    const t = q(".lv-title"); t.textContent = lv.title || ""; t.style.display = lv.title ? "" : "none";
    const ctl = q(".lv-ctl"), html = controls();
    if (ctl.dataset.h !== html){ ctl.dataset.h = html; ctl.innerHTML = html; }
    const canSay = lv.host || lv.can.comment, inp = q(".lv-say input");
    q(".lv-say").style.visibility = canSay ? "" : "hidden";
    inp.disabled = !canSay;
    q(".lv-cms").innerHTML = lv.feed.slice(-7).map(c =>
      c.kind === "join" ? `<div class="j"><b>${E(c.user.name)}</b> joined</div>` :
      c.kind === "request" ? `<div class="g"><b>${E(c.user.name)}</b> wants to join 🙋</div>` :
      c.kind === "guest" ? `<div class="g"><b>${E(c.user.name)}</b> is now in the live 🎥</div>` :
      c.kind === "gift" ? `<div class="gf"><b>${E(c.user.name)}</b> sent ${E((GIFT[c.body] || ["", "🎁"])[1])} ${E((GIFT[c.body] || ["", "", "a gift"])[2])}</div>` :
      `<div><b>${E(c.user.name)}</b>  ${E(c.body)}</div>`).join("");
  }
  setInterval(() => {
    if (!lv || !lv.t0) return;
    const el = document.querySelector("#lv-ui .lv-tm"); if (!el) return;
    const s = Math.floor((Date.now() - lv.t0) / 1000);
    el.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + (lv.hearts ? "  ❤ " + lv.hearts : "");
  }, 1000);
  /* the Live page stays under the live screen (hidden) and shows again when the live closes */
  function discHide(on){ if (disc) disc.el.style.display = on ? "none" : ""; }
  window.lvClose = function(msg, quiet){
    if (!lv) return;
    if (!msg && !quiet){
      if (lv.host && lv.started && !confirm("End your live?")) return;
      if (!lv.host && lv.publishing && !confirm("Leave this live? You are in it as a guest. Your camera and microphone go off.")) return;
    }
    const l = lv; lv = null;
    clearTimeout(l.tickT); clearInterval(l.listT); clearTimeout(l.hT);
    if (l.hb && l.id && !l.host) api({ action: "heart", liveId: l.id, count: l.hb }).catch(() => {});
    if (l.id) api({ action: l.host ? "end" : "leave", liveId: l.id }).catch(() => {});
    try { if (l.pc) l.pc.close(); } catch (e) {}
    try { if (l.stream) l.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    const u = document.getElementById("lv-ui"); if (u) u.remove();
    closeSheet();
    document.body.style.overscrollBehavior = "";
    if (!disc) document.documentElement.style.overscrollBehavior = "";
    discHide(false);
    if (disc) discLoad(true);
    const m = msg || (l.host && l.started && !quiet ? "Live ended · " + (l.peak || 0) + " watched at most · " + (l.hearts || 0) + " ❤" : "");
    if (m) setTimeout(() => (disc ? hint(m) : alert(m)), 50);
    loadLives();
  };
})();
