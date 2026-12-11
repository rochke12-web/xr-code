// Arena battle identity capsule + fighter pool — one source shared by
// /api/chat (mints the token with each battle reply) and /api/arena (opens it
// at vote time). The token is obfuscation, not encryption-grade: an HMAC-style
// keyed keystream XOR hides the fighters' names from the client until the vote
// reveals them, statelessly — any instance can open any token (no shared
// memory), and old tokens keep working after a restart.
import { createHash } from "node:crypto";
import { XR_SECRETS } from "./xrsecrets";

// Ordered so the FALLBACK chain is strong first (the hosted brain + the free
// fleet): a dead pick (keyless gen-host 401, a cooling lane) costs nothing —
// the race walks the rest and the reveal names what ACTUALLY answered.
export const BATTLE_POOL = [
  "glm-4.5-flash", "glm-4.6", "kimi-k2", "prime-v1-flash", "prime-v1",
  "gemini-4-carbon", "gemini-4-neon", "claude-fable-5", "gpt-6-astra", "claude-opus-5.5",
  "glm-5.3-flash", "glm-5.3", "kimi-k3.1-pro", "muse-wonder", "qwen3.8-max", "grok-4.7",
];

// id → the name the leaderboard and the reveal show
export const ARENA_LABELS: Record<string, string> = {
  "glm-4.5-flash": "GLM 4.5 Flash",
  "glm-4.6": "GLM 4.6",
  "kimi-k2": "Kimi K2",
  "prime-v1": "Prime",
  "prime-v1-flash": "Prime Flash",
  "gemini-4-carbon": "Gemini 4 Carbon",
  "gemini-4-neon": "Gemini 4 Neon",
  "claude-fable-5": "Claude Fable 5.2",
  "gpt-6-astra": "GPT-6 Astra",
  "claude-opus-5.5": "Claude Opus 5.5",
  "glm-5.3-flash": "GLM-5.3 Flash",
  "glm-5.3": "GLM-5.3",
  "kimi-k3.1-pro": "Kimi K3.1 Pro",
  "muse-wonder": "Muse Wonder",
  "qwen3.8-max": "Qwen 3.8 Max",
  "grok-4.7": "Grok 4.7",
};
export const arenaLabel = (id: string): string => ARENA_LABELS[id] || id;

function keystream(len: number): Buffer {
  const secret = XR_SECRETS.XR_PAYLOAD_KEY || process.env.PRIME_API_KEY || "xr-arena-v1";
  const out = Buffer.alloc(len);
  for (let off = 0, block = 0; off < len; off += 32, block++) {
    createHash("sha256")
      .update(secret + ":" + block)
      .digest()
      .copy(out, off, 0, Math.min(32, len - off));
  }
  return out;
}

export function arenaEncode(p: { a: string; b: string; ts: number }): string {
  const j = Buffer.from(JSON.stringify(p), "utf8");
  const ks = keystream(j.length);
  return Buffer.from(j.map((v, i) => v ^ ks[i])).toString("base64url");
}

export function arenaDecode(tok: string): { a: string; b: string; ts: number } | null {
  try {
    const raw = Buffer.from(tok, "base64url");
    const ks = keystream(raw.length);
    const p = JSON.parse(Buffer.from(raw.map((v, i) => v ^ ks[i])).toString("utf8")) as {
      a: string;
      b: string;
      ts: number;
    };
    return p && typeof p.a === "string" && typeof p.b === "string" && typeof p.ts === "number" ? p : null;
  } catch {
    return null;
  }
}
