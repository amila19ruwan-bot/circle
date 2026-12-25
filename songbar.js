/* One bar with two ends to choose a part of a song. Used by the app (5 to 30 seconds) and by the admin page (no limit). */
(function () {
  const css = `.cs-top{display:flex;justify-content:space-between;margin:14px 0 8px}
.cs-bar{position:relative;height:64px;margin:0 16px 10px;background:rgba(47,107,255,.10);touch-action:none;user-select:none;-webkit-user-select:none;direction:ltr;cursor:pointer}
.cs-bar canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.cs-sel{position:absolute;top:-3px;bottom:-3px;background:rgba(236,72,153,.22);border-top:3px solid #ec4899;border-bottom:3px solid #ec4899;box-sizing:border-box;cursor:grab}
.cs-h{position:absolute;top:-3px;bottom:-3px;width:16px;background:#ec4899;cursor:ew-resize;touch-action:none}
.cs-h.l{right:100%;border-radius:8px 0 0 8px}.cs-h.r{left:100%;border-radius:0 8px 8px 0}
.cs-h:before{content:"";position:absolute;top:-8px;bottom:-8px;width:36px}.cs-h.l:before{right:0}.cs-h.r:before{left:0}
.cs-h:after{content:"";position:absolute;left:7px;top:50%;height:20px;margin-top:-10px;width:2px;background:#fff;border-radius:2px}
.cs-pos{position:absolute;top:0;bottom:0;width:2px;background:#1d2a8a;opacity:0;pointer-events:none}`;
  const time = s => { s = Math.floor(s + .05); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
  const lim = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  /* o = { dur, peaks, min, max, from, len, touch(), done() }: touch = the finger went down, done = it was lifted */
  window.makeSongBar = function (host, o) {
    if (!document.getElementById("cs-css")) { const st = document.createElement("style"); st.id = "cs-css"; st.textContent = css; document.head.appendChild(st); }
    const d = o.dur, min = Math.min(o.min || 5, d), max = Math.min(o.max || d, d);
    let b = lim(o.len || max, min, max), a = lim(o.from || 0, 0, d - b); b += a;
    host.innerHTML = `<div class="cs-top"><b class="cs-at"></b><b class="cs-lent"></b></div><div class="cs-bar"><canvas></canvas><div class="cs-sel"><i class="cs-h l" role="slider" tabindex="0" aria-label="Start"></i><i class="cs-h r" role="slider" tabindex="0" aria-label="End"></i><u class="cs-pos"></u></div></div>`;
    const q = s => host.querySelector(s), bar = q(".cs-bar"), sel = q(".cs-sel"), L = q(".cs-h.l"), R = q(".cs-h.r");
    const draw = () => {
      sel.style.left = a / d * 100 + "%"; sel.style.width = (b - a) / d * 100 + "%";
      q(".cs-at").textContent = time(a) + " – " + time(b); q(".cs-lent").textContent = b - a >= 60 ? time(b - a) : Math.round(b - a) + "s";
      [[L, a], [R, b]].forEach(([h, v]) => { h.setAttribute("aria-valuemin", 0); h.setAttribute("aria-valuemax", Math.round(d)); h.setAttribute("aria-valuenow", Math.round(v)); });
    };
    /* move one end (l / r) or the whole part (m); past the shortest or longest length the other end is pulled along */
    const move = (k, v) => {
      if (k === "m") { const n = b - a; a = lim(v, 0, d - n); b = a + n; }
      else if (k === "l") { a = lim(v, 0, d - min); b = lim(b, a + min, Math.min(d, a + max)); }
      else { b = lim(v, min, d); a = lim(a, Math.max(0, b - max), b - min); }
      draw();
    };
    let kind = null, off = 0;
    const at = e => { const r = bar.getBoundingClientRect(); return (e.clientX - r.left) / r.width * d; };
    bar.onpointerdown = e => {
      if (kind) return;
      e.preventDefault(); bar.setPointerCapture(e.pointerId); if (o.touch) o.touch();
      const t = at(e);
      kind = e.target === L ? "l" : e.target === R ? "r" : "m";
      if (kind === "m" && (t < a || t > b)) move("m", t - (b - a) / 2); /* a tap elsewhere brings the part there */
      off = t - (kind === "r" ? b : a);
    };
    bar.onpointermove = e => { if (kind) move(kind, at(e) - off); };
    bar.onpointerup = () => { if (kind) { kind = null; if (o.done) o.done(); } };
    bar.onpointercancel = () => { kind = null; };
    bar.onkeydown = e => {
      const k = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (!k) return;
      e.preventDefault(); if (o.touch) o.touch(); if (e.target === R) move("r", b + k); else move("l", a + k);
    };
    draw();
    const cv = q("canvas"), w = cv.width = cv.clientWidth * 2, h = cv.height = cv.clientHeight * 2, g = cv.getContext("2d"), n = Math.floor(w / 6), pk = o.peaks || [];
    g.fillStyle = "#8fa6e8";
    for (let i = 0; i < n; i++) { const y = Math.max(4, (pk.length ? pk[Math.floor(i * pk.length / n)] : 50) / 100 * h * .8); g.fillRect(i * 6 + 1, (h - y) / 2, 4, y); }
    return {
      get from() { return a; }, get len() { return b - a; },
      /* a line shows where the song is while it plays (0..1 of the part); null = hide */
      pos(x) { const u = q(".cs-pos"); if (u) { u.style.opacity = x == null ? 0 : 1; if (x != null) u.style.left = lim(x, 0, 1) * 100 + "%"; } }
    };
  };

  /* plays one part of a song again and again until pause() */
  window.playSongPart = function (url, from, len) {
    const a = new Audio(url); a.preload = "auto";
    const back = () => { try { a.currentTime = from; } catch (e) {} };
    a.addEventListener("loadedmetadata", back);
    a.addEventListener("ended", () => { back(); a.play().catch(() => {}); });
    const t = setInterval(() => { if (a.csOff) return clearInterval(t); if (!a.paused && a.currentTime >= from + len) back(); }, 60);
    const stop = a.pause.bind(a); a.pause = () => { a.csOff = true; clearInterval(t); stop(); };
    return a;
  };
})();

/* ---------- opening a song file on the phone / computer ---------- */
/* everything is stored as mono 16 kHz 16-bit WAV: the phones rely on that to fetch only the part they play */
const CS_RATE = 16000;
/* how loud the song is along its length (0..100), for drawing the bar */
function csPeaks(x, from, n, count){
  const step = n / count, pk = [];
  for (let i = 0; i < count; i++){ let m = 0; for (let j = Math.floor(from + i * step), e = Math.min(x.length, Math.floor(from + (i + 1) * step)); j < e; j += 16) m = Math.max(m, Math.abs(x[j])); pk.push(m); }
  const top = Math.max(0.01, ...pk);
  return pk.map(m => Math.round(m / top * 100));
}
/* the chosen part as one mono WAV, with a soft start and end */
function csWav(buf, from, sec){
  const r = buf.sampleRate, a = Math.floor(from * r), n = Math.min(buf.length - a, Math.floor(sec * r)), chs = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
  const mix = new Float32Array(n); let peak = 0.01;
  for (let i = 0; i < n; i++){ let x = 0; for (const c of chs) x += c[a + i]; x /= chs.length; mix[i] = x; peak = Math.max(peak, Math.abs(x)); }
  const gain = Math.min(4, 0.9 / peak), fade = Math.min(Math.floor(r * 0.3), n >> 1);
  const v = new DataView(new ArrayBuffer(44 + n * 2)), str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, r, true); v.setUint32(28, r * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++){
    const f = fade ? Math.min(1, i / fade, (n - 1 - i) / fade) : 1;
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mix[i] * gain * f)) * 32767, true);
  }
  return new Blob([v.buffer], { type: "audio/wav" });
}
/* returns { name, dur, peaks(from, len), wav(from, len) }; throws when the file is too big, too long or cannot be read */
async function openSongFile(f){
  if (f.size > 40 * 1048576) throw new Error("This file is too big. Choose a smaller song.");
  let buf;
  try {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const data = await f.arrayBuffer(), ctx = new OAC(1, CS_RATE, CS_RATE);
    buf = await new Promise((ok, no) => { const p = ctx.decodeAudioData(data, ok, no); if (p && p.catch) p.catch(no); });
  } catch (e) { buf = null; }
  if (!buf || buf.duration < 5 || buf.duration > 900) throw new Error("Could not open this song. Use a song of 5 seconds to 15 minutes.");
  const r = buf.sampleRate, x = buf.getChannelData(0);
  return { name: f.name.replace(/\.[^.]+$/, "").slice(0, 80), dur: buf.duration,
    peaks: (from, len) => csPeaks(x, Math.floor(from * r), Math.floor(len * r), 200), wav: (from, len) => csWav(buf, from, len) };
}
