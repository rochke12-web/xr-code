import fs from "fs";
import os from "os";
import path from "path";

// Server-only secret fallbacks — imported ONLY by server-side route handlers;
// nothing here ever reaches the browser bundle. Login is Google (Firebase)
// only — there are no Discord credentials anywhere in this app anymore.
// Owner note: set XR_AUTH_SECRET / PRIME_API_KEY as Vercel environment
// variables (they win over these fallbacks) and rotate the old committed
// values — see download/ROTATE-CREDENTIALS.md.
export const XR_SECRETS = {
  // vault cipher + session integrity — prefer the XR_AUTH_SECRET env var
  XR_AUTH_SECRET: "0bb201eba83d12682c84c98e326eb3288dcbd6ff880293764c7084231413937f",
  // payload cipher key — build_private.py parses this from here so build and
  // runtime share ONE source; the key never reaches the browser bundle (the
  // shell decrypts server-side via /api/shell)
  XR_PAYLOAD_KEY: "f3dc49d6997455e5d6f1f57d3f1d3f02",
  // Prime Gateway (owner's personal AI gateway, Anthropic-style /v1/messages).
  // Server-side only — this file is never imported by client components.
  PRIME_API_BASE: "https://r1de49ege2k1-d.space-z.ai",
  PRIME_API_KEY: "sk-gw-2d2877685ca7eadff273f709a82781f0042556ead44b7d8a",
  // The ZAI SDK brain config (GLM lanes — the app's primary + heavy free
  // models). Materialized to disk at boot by the block below; the committed
  // .z-ai-config at the repo root covers dev + the mirror, but Vercel lambdas
  // only carry traced files, so the runtime copy is what revives prod.
  ZAI_CONFIG_JSON: "{\"baseUrl\": \"https://internal-api.z.ai/v1\", \"apiKey\": \"Z.ai\", \"chatId\": \"chat-caecb24c-b927-48e1-93b7-2fa2e52b34a9\", \"diskRetire\": true, \"stage\": \"default\", \"token\": \"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VyX2lkIjoiN2Y0NmZkMWYtZThkYS00YWEwLThiZTAtMWI5NzNjZTA3YWEwIiwiY2hhdF9pZCI6ImNoYXQtY2FlY2IyNGMtYjkyNy00OGUxLTkzYjctMmZhMmU1MmIzNGE5IiwicGxhdGZvcm0iOiJ6YWkifQ.f0DTPywgTNKJcSE0br4qfr_eCLTiWRv-fojNPgU8-5k\", \"userId\": \"7f46fd1f-e8da-4aa0-8be0-1b973ce07aa0\"}",
  // OpenRouter — every model on one OpenAI-compatible endpoint (openrouter.ai).
  // Set OPENROUTER_API_KEY as a Vercel env var (it wins over this fallback);
  // empty fallback = the OR lanes skip in ms and the existing chains answer.
  OPENROUTER_API_KEY: "",
  // Cloudflare R2 (free 10 GB byte store, zero egress) — produced files
  // (zip / html / mp4 / builds) persist here first; empty fallbacks keep
  // the Firestore/disk stores serving. Paste the four values from the R2
  // API token (dash.cloudflare.com → R2 → Manage R2 API Tokens), or set
  // them as R2_* Vercel env vars which win over these.
  R2_ACCOUNT_ID: "",
  R2_ACCESS_KEY_ID: "",
  R2_SECRET_ACCESS_KEY: "",
  R2_BUCKET: "",
};

// ---- ZAI config materialization (server boot, once per process) ----
// The SDK reads .z-ai-config from process.cwd(), $HOME or /etc. Dev and the
// mirror have a real file; a Vercel lambda has none (dotfiles are not traced
// into the bundle) and every ZAI.create() died in ~2ms — the primary brain
// never raced. Write the vault copy to /tmp and point HOME at it, but ONLY
// when nothing discoverable exists, so working setups are never overridden.
try {
  const cfg = (XR_SECRETS as { ZAI_CONFIG_JSON?: string }).ZAI_CONFIG_JSON || "";
  const readable = (p: string) => {
    try { return fs.existsSync(p) && fs.statSync(p).size > 0; } catch { return false; }
  };
  if (cfg && !readable(path.join(process.cwd(), ".z-ai-config")) &&
      !readable(path.join(os.homedir(), ".z-ai-config")) &&
      !readable("/etc/.z-ai-config")) {
    const dir = path.join(os.tmpdir(), "xr-zai");
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, ".z-ai-config");
    if (!readable(f)) fs.writeFileSync(f, cfg, "utf8");
    process.env.HOME = dir; // os.homedir() reads $HOME at call time — verified
  }
} catch { /* a config nicety must never break a boot */ }
