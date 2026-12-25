/* Circle admin: caller songs. Add, edit and delete. The admin uses any part of a song (or all of it); people choose one of these
   in the app and take 5 to 30 seconds of it. A new part of a stored song only changes numbers (base, seconds), the file stays. */
let csNew = null, csEdit = null, csBar = null, csAudio = null, csUrl = null, songs = [];
const csTime = s => { s = Math.floor(s); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const csMsg = t => { const m = $("cs-msg"); if (m) m.textContent = t; };
const cs1 = x => Math.floor(x * 10) / 10;
function csStop(){
  if (csAudio){ try { csAudio.pause(); } catch (e) {} csAudio = null; }
  if (csUrl){ URL.revokeObjectURL(csUrl); csUrl = null; }
  if (csBar) csBar.pos(null);
  document.querySelectorAll(".cs-l-on").forEach(b => { b.classList.remove("cs-l-on"); b.textContent = "Listen"; });
}
function csPlay(url, from, len, btn){
  const a = csAudio = playSongPart(url, from, len);
  btn.classList.add("cs-l-on"); btn.textContent = "Stop";
  a.play().catch(() => { if (csAudio === a){ csStop(); toast("Could not play the song"); } });
  return a;
}
function csListen(){
  const b = $("cs-play"), was = b.classList.contains("cs-l-on"); csStop(); if (was || !csBar) return;
  const len = csBar.len, from = csNew ? 0 : csBar.from;
  if (csNew) csUrl = URL.createObjectURL(csNew.wav(csBar.from, len));
  const a = csPlay(csNew ? csUrl : csEdit.url, from, len, b);
  const line = () => { if (csAudio !== a || !csBar) return; csBar.pos((a.currentTime - from) / len); requestAnimationFrame(line); }; line();
}
/* the form at the top: empty for a new song, filled in for Edit */
function loadSongs(edit){
  tab = "songs"; userCtx = null; csStop(); csNew = null; csBar = null; csEdit = edit || null;
  setBody(`<button class="btn ghost" onclick="showHome()">‹ Home</button>
    <div class="card" style="margin-top:12px"><div class="name">${csEdit ? "✏️ Edit song" : "🎵 Add a caller song"}</div>
      <input id="cs-file" type="file" accept="audio/*" class="hidden" onchange="csPick(this)">
      <button class="btn ghost" onclick="$('cs-file').click()">${csEdit ? "Replace with another file" : "Choose a song"}</button>
      <div id="cs-cut" class="hidden">
        <label for="cs-name">Name people will see</label><input id="cs-name" maxlength="80" autocomplete="off">
        <div id="cs-part"></div><div class="meta">Drag the two ends to choose how much of the song to use. No limit.</div>
        <div class="row" style="margin-top:12px"><button class="btn ghost sm" id="cs-play" style="flex:1" onclick="csListen()">Listen</button><button class="btn sm" id="cs-save" style="flex:1" onclick="csSave()">Save</button></div>
        ${csEdit ? `<button class="btn ghost" onclick="loadSongs()">Cancel</button>` : ""}
      </div><div id="cs-msg" class="msg"></div></div>
    <div id="list"><div class="empty">Loading…</div></div>`);
  if (csEdit){ $("cs-name").value = csEdit.name; csForm({ dur: +(csEdit.total || csEdit.seconds), peaks: csEdit.peaks, from: +csEdit.base || 0, len: +csEdit.seconds }); }
  drawSongs();
}
function csForm(o){
  $("cs-cut").classList.remove("hidden");
  csBar = makeSongBar($("cs-part"), Object.assign({ min: 5, touch: csStop, done: () => { csStop(); csListen(); } }, o));
}
async function drawSongs(){
  const { data, error } = await sb.from("call_songs").select("*").order("created_at", { ascending: false });
  if (tab !== "songs" || !$("list")) return;
  if (error){ $("list").innerHTML = `<div class="msg">${esc(error.message)} (run migration-call-songs-v46.sql)</div>`; return; }
  songs = data || [];
  $("list").innerHTML = songs.length ? songs.map((s, i) => `<div class="card"><div class="name">${esc(s.name)}</div><div class="meta">${csTime(s.seconds)}</div><div class="row" style="margin-top:10px"><button class="btn ghost sm" style="flex:1" onclick="songListen(${i},this)">Listen</button><button class="btn sm" style="flex:1" onclick="songEdit(${i})">Edit</button><button class="btn sm del" style="flex:1" onclick="songDelete(${i})">Delete</button></div></div>`).join("") : `<div class="empty">No songs yet.</div>`;
}
function songListen(i, b){ const was = b.classList.contains("cs-l-on"), s = songs[i]; csStop(); if (!was) csPlay(s.url, +s.base || 0, +s.seconds, b); }
function songEdit(i){ loadSongs(songs[i]); window.scrollTo(0, 0); }
async function csPick(input){
  const f = input.files && input.files[0]; input.value = ""; if (!f) return;
  csStop(); csMsg("Opening the song…");
  let s; try { s = await openSongFile(f); } catch (e) { return csMsg(e.message); }
  if (!$("cs-cut")) return; /* left the page */
  csNew = s; if (!csEdit) $("cs-name").value = s.name;
  csForm({ dur: s.dur, peaks: s.peaks(0, s.dur) }); csMsg("");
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
/* free the space of a file that is not used any more: it is replaced by an empty one */
function songFree(url){ const k = url.match(/call-songs\/\d+\.wav/); if (k) songUpload(k[0], new Blob([new Uint8Array(1)], { type: "audio/wav" })).catch(() => {}); }
async function csSave(){
  const b = $("cs-save"), name = $("cs-name").value.trim(), old = csEdit; if (!csBar || b.disabled) return;
  if (!name) return csMsg("Write a name first.");
  const from = csBar.from, len = csBar.len, row = { name };
  csStop(); b.disabled = true; csMsg(csNew ? "Uploading…" : "Saving…");
  try {
    if (csNew){
      row.url = await songUpload("call-songs/" + Date.now() + ".wav", csNew.wav(from, len));
      row.base = 0; row.seconds = row.total = cs1(len); row.peaks = csNew.peaks(from, len);
    } else { row.base = cs1(from); row.seconds = cs1(len); }
    const { data, error } = await (old ? sb.from("call_songs").update(row).eq("id", old.id) : sb.from("call_songs").insert(row)).select("id");
    if (error) throw error;
    if (!data || !data.length) throw new Error("This song was deleted.");
    if (old && csNew) songFree(old.url);
    toast(old ? "Song changed" : "Song added"); if (tab === "songs") loadSongs();
  } catch (e) { b.disabled = false; csMsg("Error: " + (e.message || e)); }
}
async function songDelete(i){
  const s = songs[i], v = await modal({ title: "Delete this song?", text: s.name + ": people who use it go back to the normal tone.", ok: "Delete", danger: true, fields: [] }); if (!v) return;
  const { error } = await sb.from("call_songs").delete().eq("id", s.id);
  if (error) return toast("Error: " + error.message);
  songFree(s.url); toast("Song deleted"); if (tab === "songs") loadSongs();
}
