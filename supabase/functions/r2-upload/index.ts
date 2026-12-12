// Circle: hands the app a short-lived presigned PUT URL for Cloudflare R2.
// The phone uploads the file straight to R2; the database stores the public URL.
//
// Secrets (supabase secrets set ...):
//   R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_URL
// R2_PUBLIC_URL is the public base of the bucket, e.g. https://media.example.com (no trailing slash).
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "video/mp4", "video/webm", "video/quicktime",
  "audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/wav",
]);
const EXPIRES = 300; // seconds the upload URL stays valid

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function sha256Hex(s: string) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}
async function hmac(key: ArrayBuffer | Uint8Array, msg: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(msg));
}
// RFC 3986 encoding (S3 SigV4 rules: everything except unreserved characters, '/' kept for paths)
const rfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

async function presignPut(key: string, contentType: string): Promise<string> {
  const accountId = Deno.env.get("R2_ACCOUNT_ID")!;
  const bucket = Deno.env.get("R2_BUCKET")!;
  const accessKey = Deno.env.get("R2_ACCESS_KEY_ID")!;
  const secret = Deno.env.get("R2_SECRET_ACCESS_KEY")!;
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = "auto", service = "s3";

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ""); // YYYYMMDDTHHMMSSZ
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${region}/${service}/aws4_request`;

  const canonicalUri = "/" + bucket + "/" + key.split("/").map(rfc3986).join("/");
  const params: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${accessKey}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(EXPIRES)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const canonicalQuery = params
    .map(([k, v]) => [rfc3986(k), rfc3986(v)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const canonicalRequest = ["PUT", canonicalUri, canonicalQuery, `host:${host}`, "", "host", "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonicalRequest)].join("\n");

  const kDate = await hmac(enc.encode("AWS4" + secret), date);
  const kRegion = await hmac(kDate, region);
  const kService = await hmac(kRegion, service);
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await hmac(kSigning, stringToSign));

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const auth = req.headers.get("Authorization") || "";
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // who is calling?
  const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } } });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) return json({ error: "sign in first" }, 401);
  const uid = userData.user.id;

  let body: { key?: string; contentType?: string };
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const key = String(body.key || "");
  const contentType = String(body.contentType || "");

  if (!/^[A-Za-z0-9_\-\/.]{1,200}$/.test(key) || key.includes("..") || key.startsWith("/")) {
    return json({ error: "bad file name" }, 400);
  }
  if (!ALLOWED_TYPES.has(contentType)) return json({ error: "file type not allowed" }, 400);

  // a user may only write under their own folder; admins may write anywhere (profile pictures)
  const admin = createClient(url, service);
  const { data: adminRow } = await admin.from("admins").select("user_id").eq("user_id", uid).maybeSingle();
  const folder = key.split("/")[0];
  if (!adminRow && folder !== uid) return json({ error: "not your folder" }, 403);

  try {
    const uploadUrl = await presignPut(key, contentType);
    const base = (Deno.env.get("R2_PUBLIC_URL") || "").replace(/\/+$/, "");
    const publicUrl = `${base}/${key.split("/").map(rfc3986).join("/")}`;
    return json({ uploadUrl, publicUrl, contentType });
  } catch (e) {
    return json({ error: "storage not configured" }, 500);
  }
});
