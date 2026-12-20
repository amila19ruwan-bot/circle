// live: Circle Live. One person shows their camera (and mic) through the Cloudflare Realtime SFU,
// friends watch, comment and send hearts.
// Secrets (same as group-call): CF_SFU_APP_ID, CF_SFU_APP_TOKEN (+ FIREBASE_SERVICE_ACCOUNT for the "is live" push)
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-user-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f-]{36}$/i;
const MAX_VIEWERS = 100;
const HOST_STALE = 25000;   // host phone silent this long: the live is over
const VIEWER_STALE = 15000; // viewer phone silent this long: not counted
const GUEST_STALE = 25000;  // guest phone silent this long: out of the live
const MAX_GUESTS = 8;
const later = (p: Promise<unknown>) => {
  const rt = (globalThis as any).EdgeRuntime;
  if (rt && rt.waitUntil) rt.waitUntil(p.catch(() => {})); else return p;
};

let fcmTok = "", fcmExp = 0;
const b64u = (u: Uint8Array | string) => {
  const bin = typeof u === "string" ? new TextEncoder().encode(u) : u;
  let s = ""; bin.forEach((c) => (s += String.fromCharCode(c)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
async function fcmAccess(sa: { client_email: string; private_key: string }) {
  if (fcmTok && Date.now() < fcmExp) return fcmTok;
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head + "." + claim)));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: head + "." + claim + "." + b64u(sig) }) });
  const d = await r.json();
  if (!d.access_token) throw new Error("fcm auth failed");
  fcmTok = d.access_token; fcmExp = Date.now() + 50 * 60 * 1000;
  return fcmTok;
}

async function sfu(path: string, method: string, body?: unknown) {
  const app = Deno.env.get("CF_SFU_APP_ID"), tok = Deno.env.get("CF_SFU_APP_TOKEN");
  if (!app || !tok) throw new Error("sfu not configured");
  const r = await fetch("https://rtc.live.cloudflare.com/v1/apps/" + app + path, {
    method, headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  let d: any = {}; try { d = JSON.parse(t); } catch (_e) { d = { raw: t }; }
  if (!r.ok || d.errorCode) throw new Error("sfu " + r.status + " " + (d.errorDescription || d.errorCode || t.slice(0, 120)));
  return d;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const jwt = req.headers.get("x-user-token") || (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: "not signed in" }, 401);
    const me = user.id;
    const b = await req.json().catch(() => ({}));
    const act = String(b.action || "");
    const liveId = String(b.liveId || "");
    const now = () => new Date().toISOString();

    // my friends (accepted, not blocked either way)
    const myFriends = async () => {
      const { data: fr } = await admin.from("friendships").select("requester,addressee").eq("status", "accepted").or("requester.eq." + me + ",addressee.eq." + me);
      const ok = new Set((fr || []).map((f: any) => f.requester === me ? f.addressee : f.requester));
      const { data: bl } = await admin.from("blocks").select("blocker,blocked").or("blocker.eq." + me + ",blocked.eq." + me);
      (bl || []).forEach((x: any) => { ok.delete(x.blocker); ok.delete(x.blocked); });
      ok.delete(me);
      return ok;
    };
    // people I blocked or who blocked me
    const blockedSet = async () => {
      const { data: bl } = await admin.from("blocks").select("blocker,blocked").or("blocker.eq." + me + ",blocked.eq." + me);
      const out = new Set<string>();
      (bl || []).forEach((x: any) => { out.add(x.blocker); out.add(x.blocked); });
      out.delete(me);
      return out;
    };
    const profiles = async (ids: string[]) => {
      const pm: Record<string, any> = {};
      if (!ids.length) return pm;
      const { data } = await admin.from("profiles").select("id,name,avatar_url").in("id", [...new Set(ids)]);
      (data || []).forEach((p: any) => (pm[p.id] = { id: p.id, name: p.name || "Friend", avatar: p.avatar_url || "" }));
      return pm;
    };
    // a live whose host phone went quiet is closed here
    const alive = async (l: any) => {
      if (!l || l.ended_at) return false;
      if (Date.now() - Date.parse(l.seen_at) > HOST_STALE) {
        await admin.from("lives").update({ ended_at: now() }).eq("id", l.id).is("ended_at", null);
        return false;
      }
      return true;
    };
    const notifyFriends = async (lid: string, ids: string[]) => {
      const saRaw = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
      if (!saRaw || !ids.length) return;
      const pm = await profiles([me]);
      const name = (pm[me] && pm[me].name) || "A friend";
      const sa = JSON.parse(saRaw), access = await fcmAccess(sa);
      const { data: subs } = await admin.from("push_subscriptions").select("endpoint").in("user_id", ids);
      await Promise.all((subs || []).filter((s: any) => s.endpoint.startsWith("fcm:")).map((s: any) =>
        fetch("https://fcm.googleapis.com/v1/projects/" + sa.project_id + "/messages:send", {
          method: "POST", headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
          body: JSON.stringify({ message: {
            token: s.endpoint.slice(4),
            notification: { title: name + " is live now", body: "Tap to watch on Circle" },
            data: { type: "live", liveId: lid, hostId: me, name },
            android: { priority: "HIGH", ttl: "300s" },
          } }),
        }).catch(() => {})));
    };

    // ---------- no live id needed ----------
    if (act === "start") {
      // one live at a time: close any old one of mine
      await admin.from("lives").update({ ended_at: now() }).eq("host", me).is("ended_at", null);
      const s = await sfu("/sessions/new", "POST");
      const title = String(b.title || "").trim().slice(0, 80);
      const { data: l, error } = await admin.from("lives").insert({ host: me, title, session_id: s.sessionId }).select("id").single();
      if (error) throw error;
      return json({ liveId: l.id, sessionId: s.sessionId });
    }

    // every live going on now (anyone can watch, except blocked people): friends first, then the most watched
    if (act === "list") {
      const [friends, blocked] = await Promise.all([myFriends(), blockedSet()]);
      const { data: ls } = await admin.from("lives").select("id,host,title,started_at,seen_at,ended_at,tracks").is("ended_at", null).order("started_at", { ascending: false }).limit(80);
      const live: any[] = [];
      for (const l of ls || []) if (l.host !== me && !blocked.has(l.host) && (l.tracks || []).length && await alive(l)) live.push(l);
      const pm = await profiles(live.map((l) => l.host));
      const since = new Date(Date.now() - VIEWER_STALE).toISOString();
      const cnt: Record<string, number> = {};
      if (live.length) {
        const { data: vs } = await admin.from("live_viewers").select("live_id").in("live_id", live.map((l) => l.id)).is("left_at", null).gte("seen_at", since);
        (vs || []).forEach((v: any) => (cnt[v.live_id] = (cnt[v.live_id] || 0) + 1));
      }
      const out = live.map((l) => ({ liveId: l.id, title: l.title, startedAt: l.started_at, viewers: cnt[l.id] || 0, friend: friends.has(l.host), host: pm[l.host] || { id: l.host, name: "Circle user", avatar: "" } }));
      out.sort((x, y) => (Number(y.friend) - Number(x.friend)) || (y.viewers - x.viewers) || (Date.parse(y.startedAt) - Date.parse(x.startedAt)));
      return json({ lives: out.slice(0, 50) });
    }

    // ---------- one live ----------
    if (!UUID.test(liveId)) return json({ error: "bad live" }, 400);
    const { data: live } = await admin.from("lives").select("*").eq("id", liveId).maybeSingle();
    if (!live) return json({ error: "no such live" }, 404);
    const isHost = live.host === me;
    if (!isHost && (await blockedSet()).has(live.host)) return json({ error: "this live is not available" }, 403);

    // guests: people the host let into the live (their camera + mic show next to the host)
    const guestRows = async () => {
      const { data } = await admin.from("live_guests").select("user_id,state,session_id,tracks,created_at,updated_at").eq("live_id", liveId).in("state", ["requested", "accepted", "joined"]);
      const out: any[] = [];
      for (const g of data || []) {
        const age = Date.now() - Date.parse(g.updated_at);
        // a guest phone that went quiet has left; a request nobody answered for 2 minutes is dropped
        if ((g.state !== "requested" && age > GUEST_STALE) || (g.state === "requested" && age > 120000)) {
          await admin.from("live_guests").update({ state: g.state === "requested" ? "cancelled" : "left", tracks: [], updated_at: now() }).eq("live_id", liveId).eq("user_id", g.user_id);
          continue;
        }
        out.push(g);
      }
      return out;
    };
    // everybody whose camera is in the live: the host first, then guests in the order they joined
    const stageOf = (gs: any[]) => {
      const st: any[] = [];
      if (live.session_id && (live.tracks || []).length) st.push({ id: live.host, host: true, sessionId: live.session_id, tracks: live.tracks });
      gs.filter((g) => g.state === "joined" && g.session_id && (g.tracks || []).length)
        .sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at))
        .forEach((g) => st.push({ id: g.user_id, host: false, sessionId: g.session_id, tracks: g.tracks }));
      return st;
    };
    // my own SFU session in this live
    const mySession = async () => {
      if (isHost) return live.session_id;
      const { data: v } = await admin.from("live_viewers").select("session_id").eq("live_id", liveId).eq("user_id", me).maybeSingle();
      return v && v.session_id;
    };
    // pull the given cameras into my session (only cameras that are really in this live, never my own)
    const pullInto = async (sid: string, want: any[], stage: any[]) => {
      const ok: Record<string, Set<string>> = {};
      stage.forEach((p) => { if (p.sessionId !== sid) ok[p.sessionId] = new Set(p.tracks); });
      const tracks = (want || []).filter((t: any) => t && ok[t.sessionId] && ok[t.sessionId].has(t.trackName)).slice(0, 20)
        .map((t: any) => ({ location: "remote", sessionId: String(t.sessionId), trackName: String(t.trackName) }));
      if (!tracks.length) return { tracks: [] };
      return await sfu("/sessions/" + sid + "/tracks/new", "POST", { tracks });
    };

    if (act === "state") {
      if (isHost && !live.ended_at) await admin.from("lives").update({ seen_at: now() }).eq("id", liveId);
      else if (!isHost) {
        await admin.from("live_viewers").update({ seen_at: now() }).eq("live_id", liveId).eq("user_id", me).is("left_at", null);
        await admin.from("live_guests").update({ updated_at: now() }).eq("live_id", liveId).eq("user_id", me).in("state", ["accepted", "joined"]);
      }
      const ok = isHost ? !live.ended_at : await alive(live);
      const since = new Date(Date.now() - VIEWER_STALE).toISOString();
      const { data: vs } = await admin.from("live_viewers").select("user_id").eq("live_id", liveId).is("left_at", null).gte("seen_at", since).limit(MAX_VIEWERS);
      const viewers = (vs || []).map((v: any) => v.user_id);
      const after = Number(b.after) || 0;
      const { data: cs } = await admin.from("live_comments").select("id,user_id,kind,body,created_at").eq("live_id", liveId).gt("id", after).order("id", { ascending: false }).limit(40);
      const comments = (cs || []).reverse();
      const gs = await guestRows();
      const stage = stageOf(gs);
      const reqs = isHost ? gs.filter((g) => g.state === "requested").sort((x, y) => Date.parse(x.updated_at) - Date.parse(y.updated_at)) : [];
      const mine = gs.find((g) => g.user_id === me);
      const pm = await profiles([live.host, ...comments.map((c: any) => c.user_id), ...stage.map((p) => p.id), ...reqs.map((g) => g.user_id), ...(isHost ? viewers.slice(0, 30) : [])]);
      if (isHost && viewers.length > live.peak) await admin.from("lives").update({ peak: viewers.length }).eq("id", liveId);
      const who = (id: string) => pm[id] || { id, name: "Circle user", avatar: "" };
      return json({
        liveId, ended: !ok, title: live.title, startedAt: live.started_at, hearts: live.hearts,
        host: who(live.host),
        viewers: viewers.length,
        viewerList: isHost ? viewers.slice(0, 30).map((v: string) => pm[v]).filter(Boolean) : [],
        stage: stage.map((p) => ({ ...who(p.id), host: p.host, sessionId: p.sessionId, tracks: p.tracks })),
        guests: stage.length - (stage.length && stage[0].host ? 1 : 0), maxGuests: MAX_GUESTS,
        requests: reqs.map((g) => who(g.user_id)),
        myGuest: mine ? mine.state : null,
        comments: comments.map((c: any) => ({ id: c.id, kind: c.kind, body: c.body, at: c.created_at, user: who(c.user_id) })),
      });
    }

    if (isHost) {
      if (act === "publish") {
        if (live.ended_at) return json({ error: "live ended" }, 410);
        const tracks = (b.tracks || []).slice(0, 2).map((t: any) => ({ location: "local", mid: String(t.mid), trackName: "live-" + String(t.kind).replace(/[^a-z]/g, "") }));
        const d = await sfu("/sessions/" + live.session_id + "/tracks/new", "POST", { sessionDescription: { type: "offer", sdp: String(b.sdp) }, tracks });
        await admin.from("lives").update({ tracks: tracks.map((t: any) => t.trackName), seen_at: now() }).eq("id", liveId);
        // friends hear about it once the camera is really out (once per live)
        if (!live.notified) {
          await admin.from("lives").update({ notified: true }).eq("id", liveId);
          const fr = await myFriends();
          await later(notifyFriends(liveId, [...fr]));
        }
        return json(d);
      }
      // the host's connection broke: a new SFU session for the same live (everybody pulls the new one)
      if (act === "restart") {
        if (live.ended_at) return json({ error: "live ended" }, 410);
        const s = await sfu("/sessions/new", "POST");
        await admin.from("lives").update({ session_id: s.sessionId, tracks: [], seen_at: now() }).eq("id", liveId);
        return json({ sessionId: s.sessionId });
      }
      if (act === "end") {
        await admin.from("lives").update({ ended_at: now() }).eq("id", liveId).is("ended_at", null);
        await admin.from("live_guests").update({ state: "left", tracks: [], updated_at: now() }).eq("live_id", liveId).in("state", ["requested", "accepted", "joined"]);
        return json({ ok: true, peak: live.peak, hearts: live.hearts });
      }
      // answer a request to join, or take a guest out
      if (act === "accept" || act === "decline" || act === "remove") {
        const uid = String(b.userId || "");
        if (!UUID.test(uid)) return json({ error: "bad user" }, 400);
        const { data: g } = await admin.from("live_guests").select("state").eq("live_id", liveId).eq("user_id", uid).maybeSingle();
        if (!g) return json({ error: "no such request" }, 404);
        if (act === "accept") {
          if (g.state !== "requested") return json({ error: "this request is no longer open" }, 409);
          const gs = await guestRows();
          if (gs.filter((x) => x.state === "accepted" || x.state === "joined").length >= MAX_GUESTS) return json({ error: "the live already has " + MAX_GUESTS + " guests" }, 409);
          await admin.from("live_guests").update({ state: "accepted", updated_at: now() }).eq("live_id", liveId).eq("user_id", uid);
        } else {
          await admin.from("live_guests").update({ state: act === "decline" ? "declined" : "removed", tracks: [], updated_at: now() }).eq("live_id", liveId).eq("user_id", uid);
        }
        return json({ ok: true });
      }
    }

    if (!(await alive(live)) && !(isHost && !live.ended_at)) return json({ error: "this live has ended" }, 410);

    if (act === "watch" && !isHost) {
      if (!(live.tracks || []).length) return json({ error: "starting, try again", retry: true }, 409);
      const since = new Date(Date.now() - VIEWER_STALE).toISOString();
      const { count } = await admin.from("live_viewers").select("user_id", { count: "exact", head: true }).eq("live_id", liveId).is("left_at", null).gte("seen_at", since).neq("user_id", me);
      if ((count || 0) >= MAX_VIEWERS) return json({ error: "this live is full" }, 409);
      const s = await sfu("/sessions/new", "POST");
      const { data: before } = await admin.from("live_viewers").select("user_id").eq("live_id", liveId).eq("user_id", me).maybeSingle();
      await admin.from("live_viewers").upsert({ live_id: liveId, user_id: me, session_id: s.sessionId, seen_at: now(), left_at: null }, { onConflict: "live_id,user_id" });
      if (!before) await admin.from("live_comments").insert({ live_id: liveId, user_id: me, kind: "join", body: "" });
      // a guest who joins again (new connection) must publish again
      await admin.from("live_guests").update({ state: "accepted", session_id: null, tracks: [], updated_at: now() }).eq("live_id", liveId).eq("user_id", me).eq("state", "joined");
      const stage = stageOf(await guestRows());
      const want = stage.flatMap((p) => p.tracks.map((tn: string) => ({ sessionId: p.sessionId, trackName: tn })));
      const d = await pullInto(s.sessionId, want, stage);
      return json({ ...d, sessionId: s.sessionId });
    }

    // receive cameras that are new in the live (host or viewer; my own session)
    if (act === "pull") {
      const sid = await mySession();
      if (!sid) return json({ error: "watch first" }, 409);
      return json(await pullInto(sid, b.tracks || [], stageOf(await guestRows())));
    }
    if (act === "renegotiate") {
      const sid = await mySession();
      if (!sid) return json({ error: "watch first" }, 409);
      return json(await sfu("/sessions/" + sid + "/renegotiate", "PUT", { sessionDescription: { type: "answer", sdp: String(b.sdp) } }));
    }
    // stop receiving cameras that left
    if (act === "close") {
      const sid = await mySession();
      const mids = (b.mids || []).map(String).slice(0, 40);
      if (!sid || !mids.length) return json({ ok: true });
      try { return json(await sfu("/sessions/" + sid + "/tracks/close", "PUT", { tracks: mids.map((m: string) => ({ mid: m })), force: true })); }
      catch (_e) { return json({ ok: true }); }
    }

    if (!isHost) {
      // ask the host to join the live
      if (act === "request") {
        const { data: v } = await admin.from("live_viewers").select("user_id").eq("live_id", liveId).eq("user_id", me).maybeSingle();
        if (!v) return json({ error: "watch first" }, 409);
        const gs = await guestRows();
        if (gs.filter((x) => x.state === "accepted" || x.state === "joined").length >= MAX_GUESTS) return json({ error: "the live already has " + MAX_GUESTS + " guests" }, 409);
        const mine = gs.find((g) => g.user_id === me);
        if (mine) return json({ ok: true, state: mine.state });
        await admin.from("live_guests").upsert({ live_id: liveId, user_id: me, state: "requested", session_id: null, tracks: [], created_at: now(), updated_at: now() }, { onConflict: "live_id,user_id" });
        await admin.from("live_comments").insert({ live_id: liveId, user_id: me, kind: "request", body: "" });
        return json({ ok: true, state: "requested" });
      }
      if (act === "cancel") {
        await admin.from("live_guests").update({ state: "cancelled", updated_at: now() }).eq("live_id", liveId).eq("user_id", me).eq("state", "requested");
        return json({ ok: true });
      }
      // accepted guest: send my camera + mic on my viewer session
      if (act === "guest_publish") {
        const { data: g } = await admin.from("live_guests").select("state").eq("live_id", liveId).eq("user_id", me).maybeSingle();
        if (!g || (g.state !== "accepted" && g.state !== "joined")) return json({ error: "the host has not let you in" }, 403);
        const sid = await mySession();
        if (!sid) return json({ error: "watch first" }, 409);
        const tracks = (b.tracks || []).slice(0, 2).map((t: any) => ({ location: "local", mid: String(t.mid), trackName: "g" + me.replace(/-/g, "").slice(0, 12) + "-" + String(t.kind).replace(/[^a-z]/g, "") }));
        const d = await sfu("/sessions/" + sid + "/tracks/new", "POST", { sessionDescription: { type: "offer", sdp: String(b.sdp) }, tracks });
        const first = g.state !== "joined";
        await admin.from("live_guests").update({ state: "joined", session_id: sid, tracks: tracks.map((t: any) => t.trackName), updated_at: now() }).eq("live_id", liveId).eq("user_id", me);
        if (first) await admin.from("live_comments").insert({ live_id: liveId, user_id: me, kind: "guest", body: "" });
        return json(d);
      }
      if (act === "guest_leave") {
        await admin.from("live_guests").update({ state: "left", tracks: [], updated_at: now() }).eq("live_id", liveId).eq("user_id", me).in("state", ["requested", "accepted", "joined"]);
        return json({ ok: true });
      }
    }

    if (act === "comment") {
      const text = String(b.text || "").replace(/\s+/g, " ").trim().slice(0, 200);
      if (!text) return json({ error: "empty" }, 400);
      const { data: c } = await admin.from("live_comments").insert({ live_id: liveId, user_id: me, kind: "comment", body: text }).select("id").single();
      return json({ ok: true, id: c && c.id });
    }
    if (act === "heart") {
      const n = Math.max(1, Math.min(10, Number(b.count) || 1));
      const r = await admin.rpc("live_add_hearts", { lid: liveId, n });
      if (r.error) await admin.from("lives").update({ hearts: (live.hearts || 0) + n }).eq("id", liveId);
      await admin.from("live_comments").insert({ live_id: liveId, user_id: me, kind: "heart", body: String(n) });
      return json({ ok: true });
    }
    if (act === "leave" && !isHost) {
      await admin.from("live_viewers").update({ left_at: now() }).eq("live_id", liveId).eq("user_id", me);
      await admin.from("live_guests").update({ state: "left", tracks: [], updated_at: now() }).eq("live_id", liveId).eq("user_id", me).in("state", ["requested", "accepted", "joined"]);
      return json({ ok: true });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
