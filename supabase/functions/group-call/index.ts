// group-call: group calls (up to 8 people) through the Cloudflare Realtime SFU.
// Secrets: CF_SFU_APP_ID, CF_SFU_APP_TOKEN (+ FIREBASE_SERVICE_ACCOUNT for the ring push)
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-user-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const MAX = 8;
// ring in the background: the caller gets the call id at once instead of waiting for every push to go out
const later = (p: Promise<unknown>) => {
  const rt = (globalThis as any).EdgeRuntime;
  if (rt && rt.waitUntil) rt.waitUntil(p.catch(() => {})); else return p;
};
const UUID = /^[0-9a-f-]{36}$/i;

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
    if (new URL(req.url).searchParams.get("diag")) {
      // phones report where a group call stopped (step names only)
      const t = await req.text();
      console.log("GCDIAG " + t.slice(0, 400));
      return json({ ok: true });
    }
    const jwt = req.headers.get("x-user-token") || (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: "not signed in" }, 401);
    const me = user.id;
    const b = await req.json();
    const act = String(b.action || "");
    const callId = String(b.callId || "");

    const friendsOf = async (ids: string[]) => {
      const { data: fr } = await admin.from("friendships").select("requester,addressee").eq("status", "accepted").or("requester.eq." + me + ",addressee.eq." + me);
      const ok = new Set((fr || []).map((f: any) => f.requester === me ? f.addressee : f.requester));
      const { data: bl } = await admin.from("blocks").select("blocker,blocked").or("blocker.eq." + me + ",blocked.eq." + me);
      (bl || []).forEach((x: any) => { ok.delete(x.blocker); ok.delete(x.blocked); });
      return ids.filter((i) => UUID.test(i) && i !== me && ok.has(i));
    };
    const ring = async (cid: string, ids: string[], kind: string) => {
      if (!ids.length) return;
      const { data: prof } = await admin.from("profiles").select("name,avatar_url").eq("id", me).maybeSingle();
      const name = (prof && prof.name) || "Circle";
      const payload = { type: "gc_invite", callId: cid, from: me, name, avatar: (prof && prof.avatar_url) || "", kind };
      // app open: the realtime channel; app closed: an FCM push
      try {
        await fetch(Deno.env.get("SUPABASE_URL") + "/realtime/v1/api/broadcast", {
          method: "POST",
          headers: { apikey: Deno.env.get("SUPABASE_ANON_KEY")!, Authorization: "Bearer " + Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), "Content-Type": "application/json" },
          body: JSON.stringify({ messages: ids.map((i) => ({ topic: "gc-u-" + i, event: "gc", private: false, payload })) }),
        });
      } catch (_e) { /* push below still rings */ }
      const saRaw = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
      if (!saRaw) return;
      const sa = JSON.parse(saRaw), access = await fcmAccess(sa);
      const { data: subs } = await admin.from("push_subscriptions").select("endpoint").in("user_id", ids);
      await Promise.all((subs || []).filter((s: any) => s.endpoint.startsWith("fcm:")).map((s: any) =>
        fetch("https://fcm.googleapis.com/v1/projects/" + sa.project_id + "/messages:send", {
          method: "POST", headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
          body: JSON.stringify({ message: { token: s.endpoint.slice(4), data: { type: "group_call", callId: cid, callerId: me, callerName: name, avatar: payload.avatar, callKind: kind }, android: { priority: "HIGH", ttl: "45s" } } }),
        }).catch(() => {})));
    };

    // tell the phones still in the call that someone left, so they update at once (a silent data push)
    const poke = async (cid: string, ids: string[]) => {
      const saRaw = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
      if (!saRaw || !ids.length) return;
      const sa = JSON.parse(saRaw), access = await fcmAccess(sa);
      const { data: subs } = await admin.from("push_subscriptions").select("endpoint").in("user_id", ids);
      await Promise.all((subs || []).filter((s: any) => s.endpoint.startsWith("fcm:")).map((s: any) =>
        fetch("https://fcm.googleapis.com/v1/projects/" + sa.project_id + "/messages:send", {
          method: "POST", headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
          body: JSON.stringify({ message: { token: s.endpoint.slice(4), data: { type: "gc_left", callId: cid }, android: { priority: "HIGH", ttl: "20s" } } }),
        }).catch(() => {})));
    };

    if (act === "create") {
      const kind = b.kind === "audio" ? "audio" : "video";
      const ids = (await friendsOf([...new Set((b.invite || []).map(String))] as string[])).slice(0, MAX - 1);
      if (!ids.length) return json({ error: "pick at least one friend" }, 400);
      const { data: c, error } = await admin.from("group_calls").insert({ host: me, kind }).select("id").single();
      if (error) throw error;
      await admin.from("group_call_members").insert([{ call_id: c.id, user_id: me, state: "joined", invited_by: me }, ...ids.map((i) => ({ call_id: c.id, user_id: i, state: "invited", invited_by: me }))]);
      await later(ring(c.id, ids, kind));
      return json({ callId: c.id, kind });
    }

    if (act === "pending") {
      const since = new Date(Date.now() - 45000).toISOString();
      const { data: inv } = await admin.from("group_call_members").select("call_id,invited_by").eq("user_id", me).eq("state", "invited").gte("updated_at", since).order("updated_at", { ascending: false }).limit(1);
      if (!inv || !inv.length) return json({ invite: null });
      const { data: c } = await admin.from("group_calls").select("id,kind,ended_at").eq("id", inv[0].call_id).maybeSingle();
      if (!c || c.ended_at) return json({ invite: null });
      const { data: p } = await admin.from("profiles").select("name,avatar_url").eq("id", inv[0].invited_by).maybeSingle();
      return json({ invite: { type: "gc_invite", callId: c.id, from: inv[0].invited_by, name: (p && p.name) || "A friend", avatar: (p && p.avatar_url) || "", kind: c.kind } });
    }

    if (act === "history") {
      // my recent group calls for the chat list: one row per group of people (the newest call of that group)
      const { data: mineRows } = await admin.from("group_call_members").select("call_id").eq("user_id", me).order("updated_at", { ascending: false }).limit(60);
      const cids = [...new Set((mineRows || []).map((r: any) => r.call_id))];
      if (!cids.length) return json({ groups: [] });
      const { data: calls } = await admin.from("group_calls").select("id,host,kind,created_at,ended_at").in("id", cids).order("created_at", { ascending: false });
      const { data: rows } = await admin.from("group_call_members").select("call_id,user_id,state").in("call_id", cids);
      const byCall: Record<string, any[]> = {}; (rows || []).forEach((r: any) => (byCall[r.call_id] = byCall[r.call_id] || []).push(r));
      const ok = new Set(await friendsOf([...new Set((rows || []).map((r: any) => r.user_id))] as string[]));
      const seen = new Set<string>(), out: any[] = [];
      for (const c of calls || []) {
        const ppl = (byCall[c.id] || []).map((r: any) => r.user_id).filter((i: string) => i !== me && ok.has(i)).sort();
        if (!ppl.length) continue;
        const k = ppl.join(","); if (seen.has(k)) continue; seen.add(k);
        const myRow = (byCall[c.id] || []).find((r: any) => r.user_id === me);
        // live: the call has not ended and somebody other than me is in it right now (I can join)
        const live = !c.ended_at && (byCall[c.id] || []).some((r: any) => r.user_id !== me && r.state === "joined");
        out.push({ callId: c.id, kind: c.kind, at: c.created_at, outgoing: c.host === me, live, inCall: !!myRow && myRow.state === "joined", missed: c.host !== me && myRow && (myRow.state === "invited" || myRow.state === "declined"), people: ppl });
        if (out.length >= 10) break;
      }
      const all = [...new Set(out.flatMap((g) => g.people))];
      const { data: ps } = all.length ? await admin.from("profiles").select("id,name,avatar_url").in("id", all) : { data: [] };
      const pm: Record<string, any> = {}; (ps || []).forEach((p: any) => (pm[p.id] = { id: p.id, name: p.name, avatar: p.avatar_url || "" }));
      return json({ groups: out.map((g) => ({ ...g, people: g.people.map((i: string) => pm[i]).filter(Boolean) })) });
    }

    if (!UUID.test(callId)) return json({ error: "bad call" }, 400);
    const { data: call } = await admin.from("group_calls").select("id,host,kind,ended_at").eq("id", callId).maybeSingle();
    if (!call) return json({ error: "no such call" }, 404);
    const { data: mine } = await admin.from("group_call_members").select("state,session_id").eq("call_id", callId).eq("user_id", me).maybeSingle();
    if (!mine) return json({ error: "not in this call" }, 403);
    const touch = (patch: Record<string, unknown>) => admin.from("group_call_members").update({ ...patch, updated_at: new Date().toISOString() }).eq("call_id", callId).eq("user_id", me);

    if (act === "state") {
      const { data: rows } = await admin.from("group_call_members").select("user_id,state,session_id,tracks,updated_at").eq("call_id", callId);
      const ids = (rows || []).map((r: any) => r.user_id);
      const { data: ps } = await admin.from("profiles").select("id,name,avatar_url").in("id", ids);
      const pm: Record<string, any> = {}; (ps || []).forEach((p: any) => (pm[p.id] = p));
      // an invite nobody answered for 60s counts as missed
      const now = Date.now();
      return json({
        callId, kind: call.kind, host: call.host, ended: !!call.ended_at,
        members: (rows || []).map((r: any) => ({
          id: r.user_id, name: pm[r.user_id]?.name || "Friend", avatar: pm[r.user_id]?.avatar_url || "",
          state: r.state === "invited" && now - Date.parse(r.updated_at) > 60000 ? "missed" : r.state,
          sessionId: r.state === "joined" ? r.session_id : null, tracks: r.state === "joined" ? r.tracks : [],
        })),
      });
    }
    if (call.ended_at) return json({ error: "call ended" }, 410);

    if (act === "decline") { if (mine.state === "invited") await touch({ state: "declined" }); return json({ ok: true }); }

    if (act === "invite") {
      const { data: rows } = await admin.from("group_call_members").select("user_id,state").eq("call_id", callId);
      const inCall = new Set((rows || []).filter((r: any) => r.state === "joined" || r.state === "invited").map((r: any) => r.user_id));
      const room = MAX - inCall.size;
      const ids = (await friendsOf([...new Set((b.invite || []).map(String))] as string[])).filter((i) => !inCall.has(i)).slice(0, Math.max(0, room));
      if (!ids.length) return json({ error: room <= 0 ? "the call is full (8)" : "nobody to add" }, 400);
      await admin.from("group_call_members").upsert(ids.map((i) => ({ call_id: callId, user_id: i, state: "invited", invited_by: me, session_id: null, tracks: [], updated_at: new Date().toISOString() })), { onConflict: "call_id,user_id" });
      await later(ring(callId, ids, call.kind));
      return json({ ok: true, added: ids.length });
    }

    if (act === "join") {
      const { count } = await admin.from("group_call_members").select("user_id", { count: "exact", head: true }).eq("call_id", callId).eq("state", "joined").neq("user_id", me);
      if ((count || 0) >= MAX) return json({ error: "the call is full (8)" }, 409);
      const s = await sfu("/sessions/new", "POST");
      await touch({ state: "joined", session_id: s.sessionId, tracks: [] });
      return json({ sessionId: s.sessionId });
    }

    // everything below works on my own SFU session only
    const sid = mine.session_id;
    if (!sid || mine.state !== "joined") return json({ error: "join first" }, 409);

    if (act === "publish") {
      const tracks = (b.tracks || []).slice(0, 3).map((t: any) => ({ location: "local", mid: String(t.mid), trackName: me + "-" + String(t.kind).replace(/[^a-z]/g, "") }));
      const d = await sfu("/sessions/" + sid + "/tracks/new", "POST", { sessionDescription: { type: "offer", sdp: String(b.sdp) }, tracks });
      await touch({ tracks: tracks.map((t: any) => ({ trackName: t.trackName, kind: t.trackName.split("-").pop() })) });
      return json(d);
    }
    if (act === "pull") {
      const { data: rows } = await admin.from("group_call_members").select("user_id,session_id,tracks").eq("call_id", callId).eq("state", "joined");
      const ok: Record<string, Set<string>> = {};
      (rows || []).forEach((r: any) => { if (r.session_id && r.user_id !== me) ok[r.session_id] = new Set((r.tracks || []).map((t: any) => t.trackName)); });
      const tracks = (b.tracks || []).filter((t: any) => ok[t.sessionId] && ok[t.sessionId].has(t.trackName)).map((t: any) => ({ location: "remote", sessionId: t.sessionId, trackName: t.trackName }));
      if (!tracks.length) return json({ tracks: [] });
      return json(await sfu("/sessions/" + sid + "/tracks/new", "POST", { tracks }));
    }
    if (act === "renegotiate") return json(await sfu("/sessions/" + sid + "/renegotiate", "PUT", { sessionDescription: { type: "answer", sdp: String(b.sdp) } }));
    if (act === "close") {
      const mids = (b.mids || []).map(String).slice(0, 40);
      if (!mids.length) return json({ ok: true });
      return json(await sfu("/sessions/" + sid + "/tracks/close", "PUT", { tracks: mids.map((m: string) => ({ mid: m })), force: true }));
    }
    if (act === "leave") {
      await touch({ state: "left", session_id: null, tracks: [] });
      const { data: still } = await admin.from("group_call_members").select("user_id").eq("call_id", callId).eq("state", "joined");
      if (!still || !still.length) await admin.from("group_calls").update({ ended_at: new Date().toISOString() }).eq("id", callId);
      else await later(poke(callId, still.map((r: any) => r.user_id)));
      return json({ ok: true });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
