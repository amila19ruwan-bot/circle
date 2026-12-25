/* the number of the newest Circle phone app, for the Update button.
   The phones used to ask api.github.com themselves; GitHub allows only 60 questions an hour per network, so on a shared
   Wi-Fi or mobile network many phones got no answer. Now Circle's own site asks once and keeps the answer for a minute. */
const REPO = "amila19ruwan-bot/circle";
module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  try {
    /* the "latest" page only forwards to the newest release: its address holds the number (no API limit) */
    const r = await fetch("https://github.com/" + REPO + "/releases/latest", { redirect: "manual" });
    const m = /\/releases\/tag\/apk-(\d+)$/.exec(r.headers.get("location") || "");
    if (!m) throw new Error("no release");
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=600");
    res.status(200).json({ version: Number(m[1]), url: "https://github.com/" + REPO + "/releases/download/apk-" + m[1] + "/Circle.apk" });
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: "try again" });
  }
};
