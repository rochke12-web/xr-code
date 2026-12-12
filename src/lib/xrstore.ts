// XR-Code per-account stores — server-side only.
// Cloud chats + daily token usage, keyed by the verified Google account id (the
// Firebase uid inside the signed __Host-xr_google session cookie). Files live in
// the stable db/ dir — same
// policy as asset-dir.ts: hosted standalone cwd is .next/standalone → ../../db;
// local dev cwd is the project root → ./db; XR_DATA_DIR always wins.
import fs from "fs";
import os from "os";
import path from "path";

export const DAILY_TOKEN_LIMIT = 1_000_000; // user directive (2026-12): 1M tokens/day per account

/* ---------- XR-FLAGSHIP Router — one flagship per Google account ----------
 * "Auto" is no longer a single global default: every signed-in account gets
 * its OWN flagship fighter, picked by a stable hash of the account id — same
 * login → same flagship, every day, on every device. The roster is the arena
 * leaderboard's top bracket (ids resolve through PL_RANKING → the gen-host
 * lanes; keyless they fail fast and the free fleet answers — never dark).
 * The router lives in the store so /api/me and the chat route see the SAME
 * assignment for an account.
 */
const FLAGSHIP_ROSTER = [
  { model: "gemini-4-carbon", name: "Gemini 4 Carbon", rank: 1 },
  { model: "gemini-4-neon", name: "Gemini 4 Neon", rank: 2 },
  { model: "claude-fable-5", name: "Claude Fable 5.2", rank: 3 },
  { model: "gpt-6-astra", name: "GPT-6 Astra", rank: 4 },
  { model: "claude-opus-5.5", name: "Claude Opus 5.5", rank: 5 },
  { model: "glm-5.3", name: "GLM-5.3", rank: 6 },
  { model: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", rank: 7 },
  { model: "qwen3.8-max", name: "Qwen 3.8 Max", rank: 8 },
  { model: "grok-4.7", name: "Grok 4.7", rank: 9 },
  { model: "muse-wonder", name: "Muse Wonder", rank: 10 },
];
export type Flagship = { model: string; name: string; rank: number };
export function flagshipFor(uid: string): Flagship {
  // FNV-1a over the uid — stable, evenly spread, zero state to store
  let h = 0x811c9dc5;
  const s = uid || "";
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return FLAGSHIP_ROSTER[h % FLAGSHIP_ROSTER.length];
}

function baseDir(): string {
  if (process.env.XR_DATA_DIR) return process.env.XR_DATA_DIR;
  // The standalone server chdirs into .next/standalone at boot — data must
  // live OUTSIDE .next (rebuilds regenerate that tree) → project-root db/.
  const cwd = process.cwd();
  if (cwd.includes(`${path.sep}.next`)) {
    const up = path.resolve(cwd, "../../db");
    if (fs.existsSync(path.dirname(up))) return up;
  }
  const root = path.resolve(cwd, "db");
  if (fs.existsSync(root)) return root;
  return path.resolve(cwd, "../../db");
}

export function subdir(name: string): string {
  const dir = path.join(baseDir(), name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    // read-only platform FS (Aliyun FC / serverless) — degrade to /tmp so a
    // store touch answers instead of raw-500-ing the whole route (every 500
    // rendered as endless "busy · retrying…" in the client). Usage/chats reset
    // on cold starts there; a working degraded store beats a dead app.
    const alt = path.join(os.tmpdir(), "xr-data", name);
    try { fs.mkdirSync(alt, { recursive: true }); } catch {}
    return alt;
  }
}

// uid is strictly whitelisted — nothing else can ever become
// a file name here (no path traversal, no junk files).
function safeUid(uid: string): string | null {
  return /^[A-Za-z0-9_-]{1,128}$/.test(uid) ? uid : null;
}

// rough token estimate when an engine reply carries no usage block (~4 chars/token)
export function estTokens(s: string): number {
  return Math.ceil((s || "").length / 4);
}

export function today(): string {
  return new Date().toISOString().slice(0, 10); // UTC day — the bucket resets at 00:00 UTC
}

export type Usage = { day: string; tokens: number; updated: number };

function usagePath(uid: string): string | null {
  const id = safeUid(uid);
  return id ? path.join(subdir("usage"), id + ".json") : null;
}

export function getUsage(uid: string): Usage {
  const p = usagePath(uid);
  const t = today();
  if (!p) return { day: t, tokens: 0, updated: 0 };
  try {
    const u = JSON.parse(fs.readFileSync(p, "utf8")) as Usage;
    if (u && u.day === t && typeof u.tokens === "number" && u.tokens >= 0)
      return { day: t, tokens: Math.floor(u.tokens), updated: u.updated || 0 };
  } catch {
    /* first use / corrupt file — fresh bucket */
  }
  return { day: t, tokens: 0, updated: 0 };
}

// best-effort accounting — a failed write must never break a chat reply
export function addUsage(uid: string, n: number): Usage {
  const cur = getUsage(uid);
  if (!(n > 0)) return cur;
  const next: Usage = { day: cur.day, tokens: cur.tokens + Math.floor(n), updated: Date.now() };
  const p = usagePath(uid);
  if (p) {
    try {
      const tmp = p + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(next));
      fs.renameSync(tmp, p);
    } catch {
      /* skip — next request recounts from the last good file */
    }
  }
  return next;
}

export function overLimit(uid: string): { over: boolean; used: number; day: string } {
  const u = getUsage(uid);
  return { over: u.tokens >= DAILY_TOKEN_LIMIT, used: u.tokens, day: u.day };
}

/* ---------- per-account media counters (videos / images) ----------
 * Separate from the token bucket: a free-tier hard cap on generated media per
 * Google account per UTC day. Stored in FIRESTORE (xrMediaQuota/{uid}) —
 * Vercel's filesystem is ephemeral and read-only, so a file bucket would
 * throw on write and silently reset on every deploy. Mirrors the BYOK vault
 * pattern in xrkeys.ts. All functions are async + best-effort: a Firestore
 * outage opens the gate (never blocks a paid feature from answering).
 */
export const DAILY_VIDEO_LIMIT = 3;   // user directive: 3 videos/day per account
export const DAILY_IMAGE_LIMIT = 10;  // user directive: 10 images/day per account

export type MediaUsage = { day: string; videos: number; images: number; updated: number };

const MEDIA_UID_RE = /^[A-Za-z0-9_-]{1,128}$/; // Firebase uid — no traversal

async function mediaRef(uid: string) {
  if (!MEDIA_UID_RE.test(uid)) return null;
  const { firebaseDb } = await import("./firebase-server");
  return firebaseDb().collection("xrMediaQuota").doc(uid);
}

export async function getMediaUsage(uid: string): Promise<MediaUsage> {
  const t = today();
  try {
    const ref = await mediaRef(uid);
    if (!ref) return { day: t, videos: 0, images: 0, updated: 0 };
    const snap = await ref.get();
    const m = snap.data() as MediaUsage | undefined;
    if (m && m.day === t) {
      return {
        day: t,
        videos: Math.max(0, Math.floor(m.videos) || 0),
        images: Math.max(0, Math.floor(m.images) || 0),
        updated: m.updated || 0,
      };
    }
  } catch {
    /* Firestore down / not configured — open the gate, don't block the user */
  }
  return { day: t, videos: 0, images: 0, updated: 0 };
}

// increment a media counter; returns the updated record. kind = 'videos' | 'images'.
export async function addMedia(uid: string, kind: "videos" | "images", n = 1): Promise<MediaUsage> {
  const cur = await getMediaUsage(uid);
  const next: MediaUsage = {
    day: cur.day,
    videos: kind === "videos" ? cur.videos + n : cur.videos,
    images: kind === "images" ? cur.images + n : cur.images,
    updated: Date.now(),
  };
  try {
    const ref = await mediaRef(uid);
    if (ref) await ref.set(next, { merge: true });
  } catch {
    /* skip — next request recounts from Firestore's last good write */
  }
  return next;
}

// pre-flight quota probe; kind = 'video' | 'image'. NEVER throws.
// `limit` overrides the tier default — every painter is a signed-in member
// keeping 10/day (see the imagine route).
export async function mediaOverLimit(uid: string, kind: "video" | "image", limit?: number): Promise<{ over: boolean; used: number; limit: number; day: string }> {
  const m = await getMediaUsage(uid);
  if (kind === "video") return { over: m.videos >= DAILY_VIDEO_LIMIT, used: m.videos, limit: DAILY_VIDEO_LIMIT, day: m.day };
  const cap = typeof limit === "number" && Number.isSafeInteger(limit) && limit > 0 ? limit : DAILY_IMAGE_LIMIT;
  return { over: m.images >= cap, used: m.images, limit: cap, day: m.day };
}

/* ---------- cloud chat store ---------- */

const CHAT_CAPS = {
  chats: 200,        // chats per account
  messages: 800,     // messages per chat (oldest trimmed)
  parts: 16,         // attachment entries per message
  str: 20_000,       // any normal string field
  preview: 300_000,  // 'd' — attachment preview data URLs (client caps ~110KB,
                     // 300KB just guarantees the bound without corrupting them)
  bytes: 32_000_000, // total file size (was 4MB — real chats with several
                     // image attachments blew past it and syncs 400'd 'too big')
};

// deep size cap for one stored message: strings trimmed, arrays trimmed, plain
// objects walked. 'd' keys (image previews) get the bigger budget — the client
// already caps them at ~110 KB, this just guarantees the bound server-side.
function capValue(v: unknown, key: string): unknown {
  const max = key === "d" ? CHAT_CAPS.preview : CHAT_CAPS.str;
  if (typeof v === "string") return v.slice(0, max);
  if (Array.isArray(v)) return v.slice(0, CHAT_CAPS.parts).map(x => capValue(x, key));
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) o[k] = capValue(val, k);
    return o;
  }
  return v;
}

export function sanitizeChats(input: unknown): unknown[] {
  const list = Array.isArray(input) ? input.slice(0, CHAT_CAPS.chats) : [];
  const out: unknown[] = [];
  for (const c of list) {
    if (!c || typeof c !== "object") continue;
    const chat = { ...(c as Record<string, unknown>) };
    chat.id = typeof chat.id === "string" && chat.id.length <= 64 ? chat.id : String(Date.now()) + Math.floor(Math.random() * 1e6);
    chat.title = typeof chat.title === "string" ? chat.title.slice(0, 120) : "New chat";
    chat.ts = typeof chat.ts === "number" && chat.ts > 0 ? Math.floor(chat.ts) : Date.now();
    const msgs = Array.isArray(chat.messages) ? chat.messages.slice(-CHAT_CAPS.messages) : [];
    chat.messages = msgs
      .filter(m => m && typeof m === "object")
      .map(m => {
        const msg: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(m as Record<string, unknown>)) msg[k] = capValue(v, k);
        return msg;
      });
    out.push(chat);
  }
  return out;
}

function chatsPath(uid: string): string | null {
  const id = safeUid(uid);
  return id ? path.join(subdir("chats"), id + ".json") : null;
}

export function readChats(uid: string): unknown[] {
  const p = chatsPath(uid);
  if (!p) return [];
  try {
    const d = JSON.parse(fs.readFileSync(p, "utf8")) as { chats?: unknown };
    return Array.isArray(d?.chats) ? d.chats : [];
  } catch {
    return [];
  }
}

// does this account have cloud chats stored on this server? (read-only probe
// for the admin panel — never touches the file)
export function hasLocalChats(uid: string): boolean {
  const p = chatsPath(uid);
  if (!p) return false;
  try { return fs.existsSync(p) && fs.statSync(p).size > 2; } catch { return false; }
}

// store metadata for the admin chat console — when the account last synced
// its chats to this server and how big the store file is (read-only)
export function chatsMeta(uid: string): { savedAt: number | null; bytes: number } {
  const p = chatsPath(uid);
  if (!p || !fs.existsSync(p)) return { savedAt: null, bytes: 0 };
  try {
    const st = fs.statSync(p);
    const d = JSON.parse(fs.readFileSync(p, "utf8")) as { savedAt?: unknown };
    return { savedAt: typeof d?.savedAt === "number" ? d.savedAt : null, bytes: st.size };
  } catch {
    return { savedAt: null, bytes: 0 };
  }
}

export function writeChats(uid: string, chats: unknown): { ok: boolean; savedAt?: number; error?: string } {
  const p = chatsPath(uid);
  if (!p) return { ok: false, error: "bad uid" };
  const clean = sanitizeChats(chats);
  const body = JSON.stringify({ chats: clean, savedAt: Date.now() });
  if (body.length > CHAT_CAPS.bytes) return { ok: false, error: "too big" };
  try {
    const tmp = p + ".tmp";
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, p);
    return { ok: true, savedAt: Date.now() };
  } catch {
    return { ok: false, error: "write" };
  }
}
