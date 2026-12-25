/* Circle admin: caller songs. The admin picks a song and the part to use (5 to 30 seconds); people choose one of these in the app. */
const CS_SEC = 30, CS_MIN = 5, CS_RATE = 16000;
let csBuf = null, csAudio = null, csUrl = null, songs = [];
const csTime = s => { s = Math.floor(s); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const csMsg = t => { const m = $("cs-msg"); if (m) m.textContent = t; };
function csStop(){
  if (csAudio){ try { csAudio.pause(); } catch (e) {} csAudio = null; }
  if (csUrl){ URL.revokeObjectURL(csUrl); csUrl = null; }
  document.querySelectorAll(".cs-l-on").forEach(b => { b.classList.remove("cs-l-on"); b.textContent = "Listen"; });
}
let csA = 0, csB = 0; /* the chosen part, in seconds */
function csPart(){ return [csA, csB - csA]; }
function csRange(){
  const d = csBuf.duration, sel = $("cs-sel"); if (!sel) return;
  sel.style.left = csA / d * 100 + "%"; sel.style.width = (csB - csA) / d * 100 + "%";
  $("cs-at").textContent = csTime(csA) + " – " + csTime(csB); $("cs-lent").textContent = Math.round(csB - csA) + "s";
  [["cs-l", csA], ["cs-r", csB]].forEach(([id, v]) => { const h = $(id); h.setAttribute("aria-valuemin", 0); h.setAttribute("aria-valuemax", Math.round(d)); h.setAttribute("aria-valuenow", Math.round(v)); });
}
/* move one end (l / r) or the whole part (m). 5 to 30 seconds: past that the other end is pulled along */
function csMove(kind, v){
  const d = csBuf.duration, min = Math.min(CS_MIN, d), lim = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  if (kind === "m"){ const n = csB - csA; csA = lim(v, 0, d - n); csB = csA + n; }
  else if (kind === "l"){ csA = lim(v, 0, d - min); csB = lim(csB, csA + min, Math.min(d, csA + CS_SEC)); }
  else { csB = lim(v, min, d); csA = lim(csA, Math.max(0, csB - CS_SEC), csB - min); }
  csRange();
}
/* the song drawn as small bars, so the loud and quiet parts can be seen */
function csWave(){
  const cv = $("cs-wave"), w = cv.width = cv.clientWidth * 2, h = cv.height = cv.clientHeight * 2, g = cv.getContext("2d"), x = csBuf.getChannelData(0);
  const n = Math.floor(w / 6), step = Math.floor(x.length / n), pk = [];
  for (let i = 0; i < n; i++){ let m = 0; for (let j = i * step, e = j + step; j < e; j += 16) m = Math.max(m, Math.abs(x[j])); pk.push(m); }
  const top = Math.max(0.01, ...pk);
  g.fillStyle = "#8fa6e8";
  pk.forEach((m, i) => { const y = Math.max(4, m / top * h * .8); g.fillRect(i * 6 + 1, (h - y) / 2, 4, y); });
}
function csBarInit(){
  const bar = $("cs-bar"); let kind = null, off = 0;
  const at = e => { const b = bar.getBoundingClientRect(); return (e.clientX - b.left) / b.width * csBuf.duration; };
  bar.onpointerdown = e => {
    if (!csBuf || kind) return;
    e.preventDefault(); bar.setPointerCapture(e.pointerId); csStop();
    const id = e.target.id, t = at(e);
    kind = id === "cs-l" ? "l" : id === "cs-r" ? "r" : "m";
    if (kind === "m" && (t < csA || t > csB)) csMove("m", t - (csB - csA) / 2); /* a tap elsewhere brings the part there */
    off = t - (kind === "r" ? csB : csA);
  };
  bar.onpointermove = e => { if (kind) csMove(kind, at(e) - off); };
  bar.onpointerup = () => { if (kind){ kind = null; csStop(); csListen(); } }; /* finger lifted: the chosen part plays at once */
  bar.onpointercancel = () => { kind = null; };
  bar.onkeydown = e => {
    const k = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (!k || !csBuf) return;
    e.preventDefault(); csStop(); if (e.target.id === "cs-r") csMove("r", csB + k); else csMove("l", csA + k);
  };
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
function csPlay(src, btn){
  const a = csAudio = new Audio(src); a.loop = true;
  if (btn){ btn.classList.add("cs-l-on"); btn.textContent = "Stop"; }
  a.play().catch(() => { if (csAudio === a){ csStop(); toast("Could not play the song"); } });
  return a;
}
function csListen(){
  if (csAudio && $("cs-play").classList.contains("cs-l-on")) return csStop();
  csStop(); if (!csBuf) return;
  csUrl = URL.createObjectURL(csWav(csBuf, ...csPart()));
  const a = csPlay(csUrl, $("cs-play"));
  const line = () => { const u = $("cs-pos"); if (csAudio !== a || !u){ if (u) u.style.opacity = 0; return; } if (a.duration){ u.style.opacity = 1; u.style.left = a.currentTime / a.duration * 100 + "%"; } requestAnimationFrame(line); };
  line();
}
async function loadSongs(){
  tab = "songs"; userCtx = null; csStop(); csBuf = null;
  setBody(`<button class="btn ghost" onclick="showHome()">‹ Home</button>
    <div class="card" style="margin-top:12px"><div class="name">🎵 Add a caller song</div>
      <input id="cs-file" type="file" accept="audio/*" class="hidden" onchange="csPick(this)">
      <button class="btn ghost" onclick="$('cs-file').click()">Choose a song</button>
      <div id="cs-cut" class="hidden">
        <label for="cs-name">Name people will see</label><input id="cs-name" maxlength="80" autocomplete="off">
        <div id="cs-part"><div class="cs-top"><b id="cs-at"></b><b id="cs-lent"></b></div>
        <div id="cs-bar" class="cs-bar"><canvas id="cs-wave"></canvas><div id="cs-sel" class="cs-sel"><i id="cs-l" class="cs-h l" role="slider" tabindex="0" aria-label="Start"></i><i id="cs-r" class="cs-h r" role="slider" tabindex="0" aria-label="End"></i><u id="cs-pos"></u></div></div>
        <div class="meta">Drag the two ends to choose the part (5 to 30 seconds). It repeats until the call is answered.</div></div>
        <div class="row" style="margin-top:12px"><button class="btn ghost sm" id="cs-play" style="flex:1" onclick="csListen()">Listen</button><button class="btn sm" id="cs-save" style="flex:1" onclick="csSave()">Save</button></div>
      </div><div id="cs-msg" class="msg"></div></div>
    <div id="list"><div class="empty">Loading…</div></div>`);
  csBarInit(); drawSongs();
}
async function drawSongs(){
  const { data, error } = await sb.from("call_songs").select("*").order("created_at", { ascending: false });
  if (tab !== "songs" || !$("list")) return;
  if (error){ $("list").innerHTML = `<div class="msg">${esc(error.message)} (run migration-call-songs-v45.sql)</div>`; return; }
  songs = data || [];
  $("list").innerHTML = songs.length ? songs.map((s, i) => `<div class="card"><div class="name">${esc(s.name)}</div><div class="row" style="margin-top:10px"><button class="btn ghost sm" onclick="songListen(${i},this)">Listen</button><button class="btn sm del" onclick="songDelete(${i})">Delete</button></div></div>`).join("") : `<div class="empty">No songs yet.</div>`;
}
function songListen(i, b){ const was = b.classList.contains("cs-l-on"); csStop(); if (!was) csPlay(songs[i].url, b); }
async function csPick(input){
  const f = input.files && input.files[0]; input.value = ""; if (!f) return;
  csStop();
  if (f.size > 40 * 1048576) return csMsg("This file is too big. Choose a smaller song.");
  csMsg("Opening the song…");
  try {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const data = await f.arrayBuffer(), ctx = new OAC(1, CS_RATE, CS_RATE);
    const buf = await new Promise((ok, no) => { const p = ctx.decodeAudioData(data, ok, no); if (p && p.catch) p.catch(no); });
    if (!$("cs-cut")) return; /* left the page */
    if (buf.duration < 1) throw new Error("too short");
    csBuf = buf;
  } catch (e) { return csMsg("Could not open this song. Try another one."); }
  $("cs-name").value = f.name.replace(/\.[^.]+$/, "").slice(0, 80);
  $("cs-cut").classList.remove("hidden");
  csA = 0; csB = Math.min(CS_SEC, csBuf.duration);
  $("cs-part").classList.toggle("hidden", csBuf.duration <= CS_MIN);
  if (csBuf.duration > CS_MIN) csWave();
  csRange(); csMsg("");
}
async function songUpload(path, blob){
  const type = "audio/wav";
  try {
    const { data, error } = await sb.functions.invoke("r2-upload", { body: { key: path, contentType: type } });
    if (!error && data && data.uploadUrl){
      const r = await fetch(data.uploadUrl, { method: "PUT", headers: { "Content-Type": type }, body: blob });
      if (r.ok) return data.publicUrl;
    }
  } catch (e) {}
  const { error } = await sb.storage.from("post-images").upload(path, blob, { contentType: type });
  if (error) throw error;
  return sb.storage.from("post-images").getPublicUrl(path).data.publicUrl;
}
async function csSave(){
  const b = $("cs-save"), name = $("cs-name").value.trim(); if (!csBuf || b.disabled) return;
  if (!name) return csMsg("Write a name first.");
  csStop(); b.disabled = true; csMsg("Uploading…");
  try {
    const url = await songUpload("call-songs/" + Date.now() + ".wav", csWav(csBuf, ...csPart()));
    const { error } = await sb.from("call_songs").insert({ name, url }); if (error) throw error;
    toast("Song added"); if (tab === "songs") loadSongs();
  } catch (e) { b.disabled = false; csMsg("Error: " + (e.message || e)); }
}
async function songDelete(i){
  const s = songs[i], v = await modal({ title: "Delete this song?", text: s.name + ": people who use it go back to the normal tone.", ok: "Delete", danger: true, fields: [] }); if (!v) return;
  csStop();
  const { error } = await sb.from("call_songs").delete().eq("id", s.id);
  if (error) return toast("Error: " + error.message);
  /* free the space: the stored file is replaced by an empty one */
  const k = s.url.match(/call-songs\/\d+\.wav/); if (k) songUpload(k[0], new Blob([new Uint8Array(1)], { type: "audio/wav" })).catch(() => {});
  toast("Song deleted"); drawSongs();
}
