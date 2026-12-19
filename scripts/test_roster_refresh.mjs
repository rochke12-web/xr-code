#!/usr/bin/env node
// Model-roster refresh verification (2026-12-18):
//  1. OFFLINE: every NEW pick id in the frontend rosters must resolve to a
//     catalog id that EXISTS in the live gen-host catalog and (for BYOK) the
//     live OpenRouter catalog. Zero gateway quota burned.
//  2. LIVE: ONE production chat POST on a NEW pick (glm-5.4) — the reply chain
//     (BYOK lane 0 → own-lane → race → heavy fleet) must answer with a REAL
//     engine label, never the outage bubble.
import crypto from "node:crypto";
import fs from "node:fs";

const gen = JSON.parse(fs.readFileSync("/tmp/pl-catalog.json", "utf8")).data.map(m => m.id);
const or = JSON.parse(fs.readFileSync("/tmp/or-catalog.json", "utf8")).data.map(m => m.id);
const genSet = new Set(gen), orSet = new Set(or);

let fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  | " + extra : ""));
  if (!cond) fail++;
};

// ---- the new ids this refresh added (UI id → gen-host catalog id) ----
const NEW_TEXT = [
  ["gemini-4-hydrogen", "google/gemini-4-hydrogen"],
  ["gpt-6.3-astra", "openai/gpt-6.3-astra"],
  ["claude-sonnet-5.5", "anthropic/claude-sonnet-5.5"],
  ["glm-5.4", "z-ai/glm-5.4"],
  ["glm-5.3-flashx", "z-ai/glm-5.3-flashx"],
  ["minimax-m4", "minimax/minimax-m4"],
  ["qwen4-max", "qwen/qwen4-max"],
  ["kimi-k3.1-pro-highspeed", "moonshotai/kimi-k3.1-pro-highspeed"],
  ["deepseek-v4.1-flash-1214", "deepseek/deepseek-v4.1-flash-1214"],
  ["grok-4.6", "x-ai/grok-4.6"],
  ["step-5", "stepfun/step-5"],
  ["hy4-flash", "tencent/hy4-flash"],
  ["mistral-5-flash", "mistralai/mistral-5-flash"],
  ["inkling-2-small", "thinkingmachines/inkling-2-small"],
  ["mercury-3", "inception/mercury-3"],
  ["gpt-6.1-terra", "openai/gpt-6.1-terra"],
  ["muse-ember", "meta/muse-ember"],
];
for (const [ui, cat] of NEW_TEXT) check("GEN  " + ui, genSet.has(cat), cat);

// BYOK lane ids must exist on OpenRouter (mercury-3 is gen-host exclusive → excluded)
const NEW_OR = NEW_TEXT.filter(([ui]) => !["mercury-3", "kimi-k3.1-pro-highspeed"].includes(ui)).map(([, c]) => c);
for (const c of NEW_OR) check("OR   " + c, orSet.has(c), c);

// fixed dead lanes now resolve
check("FIX qwen3.8-max-0902 on OR", orSet.has("qwen/qwen3.8-max-0902"));
check("FIX kimi-k2.6 on OR", orSet.has("moonshotai/kimi-k2.6"));
check("FIX deepseek-r1-0528 on OR", orSet.has("deepseek/deepseek-r1-0528"));

// new video engines exist on the gen host
const NEW_VIDEO = [
  ["kling-v4-flash", "kwaivgi/kling-v4.0-flash"],
  ["seedance-2.5-flash", "bytedance/seedance-2.5-flash"],
  ["flux-3.1-video", "black-forest-labs/flux-3.1-video"],
  ["muse-video-2", "meta/muse-video-2"],
  ["happywan", "alibaba/happywan"],
  ["grok-imagine-1.5-lite", "x-ai/grok-imagine-video-1.5-lite"],
];
for (const [ui, cat] of NEW_VIDEO) check("VID  " + ui, genSet.has(cat), cat);

// frontend rosters carry the new ids (shell served by the dev mirror)
const shell = fs.existsSync("/tmp/shell.html") ? fs.readFileSync("/tmp/shell.html", "utf8") : "";
if (shell) {
  for (const id of ["gemini-4-hydrogen", "gpt-6.3-astra", "glm-5.4", "claude-sonnet-5.5", "minimax-m4", "qwen4-max", "kling-v4-flash", "muse-video-2", "happywan"])
    check("UI   " + id, shell.includes(id));
}

// ---- LIVE: one production reply on a new pick ----
const SEC = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8").match(/XR_AUTH_SECRET:\s*"([^"]+)"/)[1];
const UID = "xrprodtest1";
const mint = () => {
  const body = Buffer.from(JSON.stringify({ uid: UID, email: UID + "@test.local", name: "Prod Test", ts: Date.now() })).toString("base64url");
  return body + "." + crypto.createHmac("sha256", SEC).update(body).digest("base64url");
};
const OUTAGE = /warming up|unreachable/i;
const REAL = ["glm-5.3", "glm-4.6", "kimi-k2", "glm-4.5-flash", "dpsk-4.1", "pl-retry", "prime-v1", "prime-v1-flash", "prime-nolimit", "glm-5.4", "pl:z-ai/glm-5.4"];
const t = Date.now();
const res = await fetch("https://xr-code.vercel.app/api/chat", {
  method: "POST",
  headers: { "content-type": "application/json", "x-xr-stamp": mint() },
  body: JSON.stringify({ model: "glm-5.4", mode: "chat", messages: [{ role: "user", content: "In one short sentence, say hello." }] }),
  signal: AbortSignal.timeout(75000),
});
const j = await res.json().catch(() => null);
const ms = Date.now() - t;
check("PROD glm-5.4 pick answered", res.status === 200 && j?.ok && j?.text && !OUTAGE.test(j?.text || ""), `engine=${j?.engine} ms=${ms} text=${String(j?.text || "").slice(0, 60)}`);
check("PROD reply rode a REAL lane", REAL.includes(j?.engine), j?.engine);

console.log(fail ? "\n" + fail + " FAILURES" : "\nALL GREEN");
process.exit(fail ? 1 : 0);
