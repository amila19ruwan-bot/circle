/* Circle admin: caller songs. The admin picks a song and any part of it (or all of it); people choose one of these in the app
   and take 5 to 30 seconds of it. The stored file is always mono 16 kHz 16-bit WAV: the phones rely on that to fetch only their part. */
const CS_RATE = 16000;
let csBuf = null, csBar = null, csAudio = null, csUrl = null, songs = [];
const csTime = s => { s = Math.floor(s); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const csMsg = t => { const m = $("cs-msg"); if (m) m.textContent = t; };
function csStop(){
  if (csAudio){ try { csAudio.pause(); } catch (e) {} csAudio = null; }
  if (csUrl){ URL.revokeObjectURL(csUrl); csUrl = null; }
  document.querySelectorAll(".cs-l-on").forEach(b => { b.classList.remove("cs-l-on"); b.textContent = "Listen"; });
}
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
function csPlay(src, btn){
  const a = csAudio = new Audio(src); a.loop = true;
  if (btn){ btn.classList.add("cs-l-on"); btn.textContent = "Stop"; }
  a.play().catch(() => { if (csAudio === a){ csStop(); toast("Could not play the song"); } });
  return a;
}
function csListen(){
  if (csAudio && $("cs-play").classList.contains("cs-l-on")) return csStop();
  csStop(); if (!csBuf) return;
  csUrl = URL.createObjectURL(csWav(csBuf, csBar.from, csBar.len));
  const a = csPlay(csUrl, $("cs-play"));
  const line = () => { if (csAudio !== a || !csBar) return csBar && csBar.pos(null); if (a.duration) csBar.pos(a.currentTime / a.duration); requestAnimationFrame(line); };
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
        <div id="cs-part"></div><div class="meta">Drag the two ends to choose how much of the song to use. No limit.</div>
        <div class="row" style="margin-top:12px"><button class="btn ghost sm" id="cs-play" style="flex:1" onclick="csListen()">Listen</button><button class="btn sm" id="cs-save" style="flex:1" onclick="csSave()">Save</button></div>
      </div><div id="cs-msg" class="msg"></div></div>
    <div id="list"><div class="empty">Loading…</div></div>`);
  drawSongs();
}
async function drawSongs(){
  const { data, error } = await sb.from("call_songs").select("*").order("created_at", { ascending: false });
  if (tab !== "songs" || !$("list")) return;
  if (error){ $("list").innerHTML = `<div class="msg">${esc(error.message)} (run migration-call-songs-v45.sql)</div>`; return; }
  songs = data || [];
  $("list").innerHTML = songs.length ? songs.map((s, i) => `<div class="card"><div class="name">${esc(s.name)}</div><div class="meta">${csTime(s.seconds)}</div><div class="row" style="margin-top:10px"><button class="btn ghost sm" onclick="songListen(${i},this)">Listen</button><button class="btn sm del" onclick="songDelete(${i})">Delete</button></div></div>`).join("") : `<div class="empty">No songs yet.</div>`;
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
    if (buf.duration < 5 || buf.duration > 900) throw new Error("too short");
    csBuf = buf;
  } catch (e) { return csMsg("Could not open this song. Use a song of 5 seconds to 15 minutes."); }
  $("cs-name").value = f.name.replace(/\.[^.]+$/, "").slice(0, 80);
  $("cs-cut").classList.remove("hidden");
  csBar = makeSongBar($("cs-part"), { dur: csBuf.duration, peaks: csPeaks(csBuf.getChannelData(0), 0, csBuf.length, 200), min: 5, touch: csStop, done: () => { csStop(); csListen(); } });
  csMsg("");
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
    const from = csBar.from, len = csBar.len, r = csBuf.sampleRate;
    const url = await songUpload("call-songs/" + Date.now() + ".wav", csWav(csBuf, from, len));
    const { error } = await sb.from("call_songs").insert({ name, url, seconds: Math.floor(len * 10) / 10, peaks: csPeaks(csBuf.getChannelData(0), Math.floor(from * r), Math.floor(len * r), 200) }); if (error) throw error;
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
