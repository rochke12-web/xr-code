// BYOK vault — "bring your own key". Users store an API key (Anthropic /
// OpenAI / Google / OpenRouter / Groq / DeepSeek / xAI / custom) for their
// Google account; the chat tries THEIR key first, the hosted brain stays as
// the backup lane. Storage is FIRESTORE (xrByokKeys/{uid}) — Vercel's
// filesystem is ephemeral, so the old file vault would have silently emptied
// on every deploy. Keys are encrypted at rest (AES-256-GCM, key derived from
// XR_AUTH_SECRET), never returned to the browser — only a masked hint — and
// never logged.
//
// Per-model routing (2026-12): the vault is no longer one blind lane. The
// chat's picked model decides WHICH saved key rides — a Claude pick rides the
// account's Anthropic key (native /v1/messages transport) or its OpenRouter
// key (catalog id), a GPT pick rides OpenAI, a Gemini pick rides Google — so
// "claude etc of the models" actually answer on the user's own quota instead
// of silently falling back to the hosted free brain.
import { firebaseDb } from "./firebase-server";
import { XR_SECRETS } from "./xrsecrets";
import { encryptSecret, decryptSecret, maskKey } from "./byok-cipher.mjs";

export type ByokTransport = "openai" | "anthropic";
export type ByokEntry = { enc: string; hint: string; baseUrl?: string; model?: string; at: number };
type Vault = { keys: Record<string, ByokEntry>; active?: string };
export type ByokLane = { provider: string; key: string; baseUrl: string; model: string; transport: ByokTransport };

const UID_RE = /^[A-Za-z0-9_-]{1,128}$/; // Firebase uid — no traversal

function vaultSecret(): string {
  return process.env.XR_AUTH_SECRET || XR_SECRETS.XR_AUTH_SECRET;
}

function vaultRef(uid: string) {
  if (!UID_RE.test(uid)) return null;
  return firebaseDb().collection("xrByokKeys").doc(uid);
}

async function readVault(uid: string): Promise<Vault> {
  const ref = vaultRef(uid);
  if (!ref) return { keys: {} };
  const snap = await ref.get();
  const data = snap.data() as { keys?: Record<string, ByokEntry>; active?: string } | undefined;
  return { keys: data?.keys || {}, active: data?.active };
}

async function writeVault(uid: string, v: Vault): Promise<void> {
  const ref = vaultRef(uid);
  if (!ref) throw new Error("bad uid");
  await ref.set({ keys: v.keys, active: v.active || null, updatedAt: Date.now() });
}

// provider → base URL, default model, wire transport. anthropic rides the
// NATIVE /v1/messages protocol (x-api-key + anthropic-version) — an OpenAI
// chat/completions POST against api.anthropic.com 404s, which is exactly why
// Claude keys "did nothing" in the old vault. google rides Google's official
// OpenAI-compatible endpoint, so it shares the openai transport.
export const PROVIDERS: Record<string, { base: string; model: string; label: string; transport?: ByokTransport }> = {
  openai: { base: "https://api.openai.com/v1", model: "gpt-4o-mini", label: "OpenAI" },
  anthropic: { base: "https://api.anthropic.com/v1", model: "claude-sonnet-4-5", label: "Anthropic (Claude)", transport: "anthropic" },
  google: { base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash", label: "Google (Gemini)" },
  openrouter: { base: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", label: "OpenRouter" },
  groq: { base: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", label: "Groq" },
  deepseek: { base: "https://api.deepseek.com/v1", model: "deepseek-chat", label: "DeepSeek" },
  xai: { base: "https://api.x.ai/v1", model: "grok-4-fast", label: "xAI (Grok)" },
  custom: { base: "", model: "", label: "Custom" },
};

export function laneTransport(provider: string): ByokTransport {
  return PROVIDERS[provider]?.transport || "openai";
}

// optional baseUrl override — any provider may point somewhere else (Azure
// gateways, OpenRouter-style proxies, LM Studio / Ollama on this machine).
// https always allowed; plain http ONLY for localhost runtimes.
function validBase(u: string): boolean {
  if (/^https:\/\/[A-Za-z0-9.-]+([/:A-Za-z0-9._-]*)?$/.test(u)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?([/:A-Za-z0-9._-]*)?$/i.test(u);
}

// POST /api/keys { provider, key, model?, baseUrl? } → save/replace (encrypted)
export async function putKey(uid: string, provider: string, key: string, model?: string, baseUrl?: string): Promise<{ ok: boolean; error?: string }> {
  if (!PROVIDERS[provider]) return { ok: false, error: "unknown provider" };
  const k = key.trim();
  if (k.length < 8 || k.length > 400) return { ok: false, error: "key looks invalid" };
  let base = PROVIDERS[provider].base;
  if (provider === "custom") {
    base = (baseUrl || "").trim().replace(/\/+$/, "");
    if (!validBase(base)) return { ok: false, error: "custom provider needs a valid base URL (https, or http://localhost for local runtimes)" };
  } else if ((baseUrl || "").trim()) {
    // optional override for hosted providers too — proxies / gateways
    const ob = (baseUrl || "").trim().replace(/\/+$/, "");
    if (!validBase(ob)) return { ok: false, error: "invalid base URL (https, or http://localhost for local runtimes)" };
    base = ob;
  }
  const v = await readVault(uid);
  v.keys[provider] = { enc: encryptSecret(k, vaultSecret()), hint: maskKey(k), baseUrl: base || undefined, model: (model || "").trim() || undefined, at: Date.now() };
  v.active = provider; // last saved key becomes the default lane
  await writeVault(uid, v);
  return { ok: true };
}

// DELETE /api/keys { provider } → remove
export async function delKey(uid: string, provider: string): Promise<boolean> {
  const v = await readVault(uid);
  if (!v.keys[provider]) return true;
  delete v.keys[provider];
  if (v.active === provider) v.active = Object.keys(v.keys)[0];
  await writeVault(uid, v);
  return true;
}

// GET /api/keys → masked listing (never the raw key)
export async function listKeys(uid: string): Promise<{ provider: string; hint: string; model?: string; at: number; active?: boolean }[]> {
  const v = await readVault(uid);
  return Object.entries(v.keys).map(([provider, e]) => ({ provider, hint: e.hint, model: e.model, at: e.at, active: v.active === provider }));
}

/* ---------- per-model lane routing ---------- */

// arena/search pick → OpenRouter catalog id (publisher/model). Mirrors the
// chat route's PL_RANKING so a pick like "claude-fable-5" rides the user's
// own OpenRouter key as its REAL catalog model.
const OR_CATALOG: Record<string, string> = {
  "gemini-4-carbon": "google/gemini-4-carbon",
  "gemini-4-neon": "google/gemini-4-neon",
  "gemini-4-argon": "google/gemini-4-argon",
  "gemini-4-hydrogen": "google/gemini-4-hydrogen", // the newest Gemini 4 tier (verified OR catalog 2026-12-18)
  "gemini-3.8-flash": "google/gemini-3.8-flash",
  "gemini-3.1-pro": "google/gemini-3.1-pro-preview",
  "gemini-3-flash": "google/gemini-3-flash-preview",
  "claude-fable-5": "anthropic/claude-fable-5.2",
  "claude-fable-5.1": "anthropic/claude-fable-5.1",
  "claude-opus-5.5": "anthropic/claude-opus-5.5",
  "claude-sonnet-5.5": "anthropic/claude-sonnet-5.5", // new Anthropic mid-tier
  "claude-opus-5": "anthropic/claude-opus-5",
  "claude-opus-4.7": "anthropic/claude-opus-4.7",
  "claude-opus-4.6": "anthropic/claude-opus-4.6",
  "claude-sonnet-5": "anthropic/claude-sonnet-5",
  "claude-sonnet-4.6": "anthropic/claude-sonnet-4.6",
  "gpt-6.3-astra": "openai/gpt-6.3-astra",           // newest OpenAI flagship
  "gpt-6-astra": "openai/gpt-6.2-astra",
  "gpt-6.2-astra": "openai/gpt-6.2-astra",
  "gpt-6.1-sol": "openai/gpt-6.1-sol",
  "gpt-6.1-terra": "openai/gpt-6.1-terra",
  "gpt-6.2-sol": "openai/gpt-6.2-sol",
  "gpt-6-sol": "openai/gpt-6-sol",
  "gpt-6-luna": "openai/gpt-6-luna",
  "gpt-5.6-sol": "openai/gpt-5.6-sol",
  "gpt-5.5": "openai/gpt-5.5",
  "muse-wonder": "meta/muse-wonder",
  "muse-ember": "meta/muse-ember",                   // new muse tier
  "muse-spark-1.2": "meta/muse-spark-1.2",
  "muse-spark-1.3": "meta/muse-spark-1.3",
  "kimi-k3.1-pro": "moonshotai/kimi-k3.1-pro",
  "kimi-k2": "moonshotai/kimi-k2.6",                 // kimi-k2 retired on OR → same-family successor (was a dead 404 lane)
  "glm-5.4": "z-ai/glm-5.4",                         // newest GLM flagship
  "glm-5.3": "z-ai/glm-5.3",
  "glm-5.3-flash": "z-ai/glm-5.3-flash",
  "glm-4.6": "z-ai/glm-4.6",
  "glm-4.5-flash": "z-ai/glm-4.5-flash",
  "grok-4.7": "x-ai/grok-4.7",
  "grok-4.6": "x-ai/grok-4.6",
  "grok-4.3": "x-ai/grok-4.3",
  "qwen3.8-max": "qwen/qwen3.8-max-0902",            // qwen3.8-max vanished from OR → the dated snapshot is the same-gen lane (was a dead 404)
  "qwen4-max": "qwen/qwen4-max",                     // newest qwen flagship
  "minimax-m4": "minimax/minimax-m4",                // newest minimax
  "deepseek-v4.1-flash": "deepseek/deepseek-v4.1-flash",
  "deepseek-v4.1-flash-1214": "deepseek/deepseek-v4.1-flash-1214",
  "minimax-m3.1": "minimax/minimax-m3.1-flash",
  "mimo-v2.6-pro": "xiaomi/mimo-v2.6-pro",
  "step-5": "stepfun/step-5",                        // new stepfun flagship
  "hy4-flash": "tencent/hy4-flash",                  // new tencent flash lane
  "inkling-2-small": "thinkingmachines/inkling-2-small",
  "mistral-5-flash": "mistralai/mistral-5-flash",
  "sonar": "perplexity/sonar",
  "auto": "openrouter/auto",
};

// the chat route's or: aliases — same ids so a BYOK or: pick resolves to the
// SAME catalog model the hosted chain would ride
Object.assign(OR_CATALOG, {
  "claude": "anthropic/claude-opus-5.5",
  "opus": "anthropic/claude-opus-5",
  "fable": "anthropic/claude-fable-5.1",
  "haiku": "anthropic/claude-haiku-5.5",
  "muse": "meta/muse-wonder",
  "kimi": "moonshotai/kimi-k3.1-pro",
  "deepseek": "deepseek/deepseek-v4.1-flash",
  "qwen": "qwen/qwen4-max",
  "gemini-pro": "google/gemini-4-carbon",
  "gemini-flash": "google/gemini-4-neon",
  "arena": "google/gemini-4-carbon",
  "glm": "z-ai/glm-5.3",
  "grok": "x-ai/grok-4.7",
  "gpt": "openai/gpt-5.6-luna",
  "gpt-mini": "openai/gpt-5.6-terra",
  "mistral": "mistralai/mistral-large-4-0",
  "llama": "meta-llama/llama-3.3-70b-instruct",
  "deepseek-r1": "deepseek/deepseek-r1-0528", // bare deepseek-r1 retired on OR → the dated snapshot (was a dead 404)
});

// the picked model decides which saved key rides, in preference order
const FAMILY_PREFS: [RegExp, string[]][] = [
  [/claude|anthropic/i, ["anthropic", "openrouter"]],
  [/\bgpt|^o[13]-|openai/i, ["openai", "openrouter"]],
  [/gemini|google/i, ["google", "openrouter"]],
  [/grok|x-ai\//i, ["xai", "openrouter"]],
  [/deepseek/i, ["deepseek", "openrouter"]],
  [/llama|meta\//i, ["openrouter", "groq"]],
];

// map a pick onto a lane's wire model. The vault's explicit model field wins
// only when the pick doesn't map onto this lane (the user picked a model —
// respect it; the saved default is for Auto).
function laneModel(provider: string, wanted: string, saved: string | undefined, def: string): string {
  let w = (wanted || "").trim();
  if (!w || w === "auto") return saved || def;
  if (provider === "openrouter") {
    if (w.startsWith("or:")) w = w.slice(3);
    if (OR_CATALOG[w]) return OR_CATALOG[w];
    if (/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9.:-]{1,80}$/i.test(w)) return w; // raw catalog id
    return saved || def;
  }
  const bare = w.includes("/") ? w.slice(w.indexOf("/") + 1) : w;
  if (provider === "anthropic") {
    if (/^claude/i.test(bare)) return bare.replace(/\./g, "-"); // native ids: claude-opus-5-5
    return saved || def;
  }
  if (provider === "google") {
    if (/^gemini/i.test(bare)) return bare;
    return saved || def;
  }
  if (provider === "openai") {
    if (/^gpt|^o\d/i.test(bare)) return bare;
    return saved || def;
  }
  if (provider === "xai") {
    if (/^grok/i.test(bare)) return bare;
    return saved || def;
  }
  // groq / deepseek / custom: the pick rarely maps — saved/default rules
  return saved || def;
}

// resolve the lane a pick rides: family-matched saved keys first, then every
// other saved key (a custom/proxy lane catches whatever remains), else null.
// An "or:*" pick is special: it wants the OpenRouter lane specifically — no
// OpenRouter key saved → NO BYOK interception, so the chat chain's orChat
// rides the user's OpenRouter key (or the server's) instead of a wrong-family
// lane swallowing the pick.
async function pickByokLane(uid: string, wantedRaw: string): Promise<ByokLane | null> {
  const v = await readVault(uid);
  const saved = Object.keys(v.keys);
  if (!saved.length) return null;
  let wanted = (wantedRaw || "").trim();
  const orPick = wanted.startsWith("or:");
  if (orPick) wanted = wanted.slice(3);
  const fam = orPick ? ["openrouter"] : FAMILY_PREFS.find(([re]) => re.test(wanted))?.[1] || [];
  const order = orPick
    ? fam.filter(p => saved.includes(p)) // or:* rides ONLY openrouter — else null, the chain's orChat answers
    : [
        ...fam.filter(p => saved.includes(p)),
        ...(v.active && saved.includes(v.active) ? [v.active] : []),
        ...saved.filter(p => !fam.includes(p) && p !== v.active),
      ];
  for (const p of order) {
    const e = v.keys[p];
    try {
      const key = decryptSecret(e.enc, vaultSecret());
      const base = e.baseUrl || PROVIDERS[p]?.base;
      const model = laneModel(p, wanted, e.model, PROVIDERS[p]?.model || "");
      if (key && base && model) return { provider: p, key, baseUrl: base, model, transport: laneTransport(p) };
    } catch {
      /* corrupted entry — skip */
    }
  }
  return null;
}

// legacy single-lane resolver (Auto) — the active lane rides
export async function loadByok(uid: string): Promise<ByokLane | null> {
  return pickByokLane(uid, "");
}

// the picked model's lane — the chat route calls THIS so "claude-opus-5.5"
// with an Anthropic/OpenRouter key saved actually rides Claude
export async function loadByokLane(uid: string, wanted: string): Promise<ByokLane | null> {
  return pickByokLane(uid, wanted);
}

// the account's raw OpenRouter key — the chat route falls back to it for
// "or:*" picks when the server has no OPENROUTER_API_KEY of its own
export async function byokOpenRouterKey(uid: string): Promise<string> {
  try {
    const v = await readVault(uid);
    const e = v.keys["openrouter"];
    if (!e) return "";
    return decryptSecret(e.enc, vaultSecret());
  } catch {
    return "";
  }
}

// one chat call on the user's key — two wire transports:
//  · "openai"    → POST {base}/chat/completions  (OpenAI / Google / OR / Groq / DeepSeek / xAI / custom)
//  · "anthropic" → POST {base}/messages          (native Claude: x-api-key + anthropic-version)
// null on any failure — the hosted chain takes over and the chat never goes
// dark. The raw key is used only inside this request scope: never logged,
// never echoed back. max_tokens is set explicitly (provider defaults are
// often 4k and would truncate the file-build JSON directives mid-object) and
// the caller picks the window: file-build jobs get minutes, chat answers
// stay snappy.
export async function byokChat(lane: ByokLane, sys: string, messages: { role: string; content: string }[], timeoutMs = 45000): Promise<string | null> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    let text = "";
    if (lane.transport === "anthropic") {
      // Anthropic messages must alternate roles and start with a user turn
      const clean: { role: string; content: string }[] = [];
      for (const m of messages) {
        const last = clean[clean.length - 1];
        if (last && last.role === m.role) last.content += "\n\n" + m.content;
        else clean.push({ role: m.role, content: m.content });
      }
      while (clean.length && clean[0].role !== "user") clean.shift();
      if (!clean.length) {
        clearTimeout(t);
        return null;
      }
      const res = await fetch(lane.baseUrl.replace(/\/+$/, "") + "/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": lane.key,
          "anthropic-version": "2023-06-01",
        },
        signal: ctl.signal,
        body: JSON.stringify({
          model: lane.model,
          max_tokens: 16384,
          system: sys,
          messages: clean,
        }),
      });
      clearTimeout(t);
      if (!res.ok) return null;
      const j = (await res.json()) as { content?: { type?: string; text?: string }[] } | null;
      text = (Array.isArray(j?.content) ? j.content : [])
        .filter(p => p?.type === "text")
        .map(p => String(p.text || ""))
        .join("")
        .trim();
    } else {
      const res = await fetch(lane.baseUrl.replace(/\/+$/, "") + "/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + lane.key },
        signal: ctl.signal,
        body: JSON.stringify({
          model: lane.model,
          messages: [{ role: "system", content: sys }, ...messages],
          max_tokens: 16384,
        }),
      });
      clearTimeout(t);
      if (!res.ok) return null;
      const j = (await res.json()) as { choices?: { message?: { content?: string } }[] } | null;
      text = (j?.choices?.[0]?.message?.content || "").trim();
    }
    return text.length > 1 ? text : null;
  } catch {
    return null;
  }
}
