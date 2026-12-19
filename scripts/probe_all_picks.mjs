#!/usr/bin/env node
// Full-roster fast-reply probe (2026-12-19): every chat pick on PROD, tiny
// prompt, 6-way parallel, 30s cap. Reports per pick: status, latency ms,
// engine used, via (mirror/direct), verdict. Quota-friendly (one-liner texts).
import crypto from "node:crypto";
import fs from "node:fs";

const BASE = "https://xr-code.vercel.app";
const SEC = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8").match(/XR_AUTH_SECRET:\s*"([^"]+)"/)[1];
const mint = (uid) => {
  const body = Buffer.from(JSON.stringify({ uid, email: uid + "@test.local", name: "Diag", ts: Date.now() })).toString("base64url");
  return body + "." + crypto.createHmac("sha256", SEC).update(body).digest("base64url");
};

const PICKS = process.argv[2] ? process.argv[2].split(",") : [
  "auto",
  "gemini-4-hydrogen", "gemini-4-carbon", "gemini-4-neon", "claude-fable-5",
  "gpt-6.3-astra", "gpt-6-astra", "claude-opus-5.5", "claude-sonnet-5.5",
  "glm-5.4", "muse-wonder", "kimi-k3.1-pro", "minimax-m4", "qwen4-max",
  "step-5", "glm-5.3-flash", "glm-5.3", "glm-4.6", "glm-4.5-flash",
  "grok-4.7", "grok-4.6", "prime-v1", "prime-v1-flash",
  "qwen3.8-max", "gpt-5.6-sol", "claude-opus-4.6", "gpt-5.5",
  "claude-opus-5", "claude-opus-4.7", "gpt-6.1-sol", "claude-sonnet-4.6",
  "gemini-3.1-pro", "gemini-3-flash", "sonar",
  // alias sample (15 or:* resolve server-side to shared lanes)
  "or:auto", "or:claude", "or:deepseek",
];

const OUTAGE = /warming up|unreachable|busy|try again/i;

async function probe(model) {
  const t = Date.now();
  try {
    const res = await fetch(BASE + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-xr-stamp": mint("xrprodtest1") },
      body: JSON.stringify({ model, mode: "chat", messages: [{ role: "user", content: "Say OK." }] }),
      signal: AbortSignal.timeout(Number(process.env.CAP_MS || 30000)),
    });
    const ms = Date.now() - t;
    const j = await res.json().catch(() => null);
    const text = (j && (j.text || j.reply || "")) || "";
    const engine = (j && (j.engine || j.viaEngine)) || "";
    const via = (j && j.via) || "";
    const outage = j && OUTAGE.test(JSON.stringify(j).slice(0, 400));
    const verdict = res.ok && text && !outage ? "PASS" : res.ok && outage ? "OUTAGE-BUBBLE" : "FAIL";
    return { model, status: res.status, ms, engine, via, verdict, text: text.replace(/\s+/g, " ").slice(0, 40) };
  } catch (e) {
    return { model, status: 0, ms: Date.now() - t, engine: "", via: "", verdict: "TIMEOUT/NET", text: String(e).slice(0, 40) };
  }
}

const results = [];
const queue = [...PICKS];
const workers = Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const m = queue.shift();
    const r = await probe(m);
    results.push(r);
    const mark = r.verdict === "PASS" ? "✅" : r.verdict === "FAIL" ? "❌" : r.verdict === "TIMEOUT/NET" ? "⏱" : "🫥";
    console.log(`${mark} ${r.model.padEnd(22)} ${String(r.status).padEnd(4)} ${String(r.ms).padStart(6)}ms  eng=${(r.engine || "-").padEnd(18)} via=${r.via || "-"}  "${r.text}"`);
  }
});
await Promise.all(workers);

const fs2 = await import("node:fs");
fs2.writeFileSync("/tmp/roster_probe.json", JSON.stringify(results, null, 2));
const pass = results.filter(r => r.verdict === "PASS");
const fail = results.filter(r => r.verdict !== "PASS");
const fast = pass.slice().sort((a, b) => a.ms - b.ms);
console.log(`\n===== SUMMARY: ${pass.length}/${results.length} PASS, ${fail.length} not-pass =====`);
if (fail.length) console.log("NOT PASSING: " + fail.map(r => `${r.model}(${r.verdict},${r.status})`).join(", "));
console.log("FASTEST: " + fast.slice(0, 5).map(r => `${r.model} ${r.ms}ms`).join(" | "));
console.log("SLOWEST: " + fast.slice(-3).map(r => `${r.model} ${r.ms}ms`).join(" | "));
