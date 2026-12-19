import "server-only";
import { AwsClient } from "aws4fetch";
import { XR_SECRETS } from "./xrsecrets";

// Cloudflare R2 — durable byte store for produced files (zip / html / mp4 /
// builds / spaces). Free tier: 10 GB storage, ZERO egress fees. This fixes
// the "snake.html Failed - No file" class of bugs on Vercel, where the
// Firestore chunk store was the only persistence and every failed batch
// commit silently degraded a download to a warm-instance /tmp 404.
//
// Activation is all-or-nothing: all four credentials must exist (R2_* env
// vars win over the XR_SECRETS fallbacks). Unconfigured = every call here
// returns null in ~0ms and asset-store keeps its Firestore/disk paths, so
// behavior is byte-identical until the owner pastes the R2 token.

type R2Config = { accountId: string; keyId: string; secret: string; bucket: string };

function r2Config(): R2Config | null {
  const s = XR_SECRETS as Record<string, string | undefined>;
  const accountId = process.env.R2_ACCOUNT_ID || s.R2_ACCOUNT_ID || "";
  const keyId = process.env.R2_ACCESS_KEY_ID || s.R2_ACCESS_KEY_ID || "";
  const secret = process.env.R2_SECRET_ACCESS_KEY || s.R2_SECRET_ACCESS_KEY || "";
  const bucket = process.env.R2_BUCKET || s.R2_BUCKET || "";
  if (!accountId || !keyId || !secret || !bucket) return null;
  return { accountId, keyId, secret, bucket };
}

const endpoint = (cfg: R2Config, key: string) =>
  `https://${cfg.accountId}.r2.cloudflarestorage.com/${cfg.bucket}/${encodeURIComponent(key)}`;

/** PUT bytes to R2. Returns the object key on success, null on ANY failure. */
export async function r2Put(key: string, buf: Buffer, mime: string): Promise<string | null> {
  const cfg = r2Config();
  if (!cfg) return null;
  try {
    const client = new AwsClient({ accessKeyId: cfg.keyId, secretAccessKey: cfg.secret });
    const res = await client.fetch(endpoint(cfg, key), {
      method: "PUT",
      body: new Uint8Array(buf),
      headers: { "Content-Type": mime },
    });
    if (!res.ok) throw new Error(`R2 PUT ${res.status}`);
    return key;
  } catch (e) {
    console.error("[r2] put failed:", String((e as Error)?.message || e).slice(0, 140));
    return null;
  }
}

/** GET bytes from R2. Returns null on ANY failure (caller falls through). */
export async function r2Get(key: string): Promise<{ buf: Buffer; mime: string } | null> {
  const cfg = r2Config();
  if (!cfg) return null;
  try {
    const client = new AwsClient({ accessKeyId: cfg.keyId, secretAccessKey: cfg.secret });
    const res = await client.fetch(endpoint(cfg, key), { method: "GET" });
    if (!res.ok) throw new Error(`R2 GET ${res.status}`);
    const mime = res.headers.get("content-type") || "application/octet-stream";
    return { buf: Buffer.from(await res.arrayBuffer()), mime };
  } catch (e) {
    console.error("[r2] get failed:", String((e as Error)?.message || e).slice(0, 140));
    return null;
  }
}
