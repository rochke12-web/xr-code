#!/usr/bin/env node
// Local A/B for the prime breaker: pick × 2 (expect slow-then-fast under 429)
// plus a glm regression probe. Usage: node scripts/local_ab.mjs <pick> <runs>
import crypto from "node:crypto";
import fs from "node:fs";

const BASE = process.env.BASE || "http://localhost:3000";
const SEC = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8").match(/XR_AUTH_SECRET:\s*"([^"]+)"/)[1];
const mint = (uid) => {
  const body = Buffer.from(JSON.stringify({ uid, email: uid + "@test.local", name: "Diag", ts: Date.now() })).toString("base64url");
  return body + "." + crypto.createHmac("sha256", SEC).update(body).digest("base64url");
};
const pick = process.argv[2] || "prime-v1-flash";
const runs = Number(process.argv[3] || 2);
for (let i = 1; i <= runs; i++) {
  const t = Date.now();
  try {
    const res = await fetch(BASE + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-xr-stamp": mint("xrprodtest1") },
      body: JSON.stringify({ model: pick, mode: "chat", messages: [{ role: "user", content: "Say OK." }] }),
      signal: AbortSignal.timeout(95000),
    });
    const j = await res.json().catch(() => null);
    const text = (j && j.text) || "";
    const bubble = /warming up/i.test(text);
    console.log(`run${i} ${pick} HTTP ${res.status} ${Date.now() - t}ms engine=${j?.engine} via=${j?.via || "-"} ${bubble ? "OUTAGE-BUBBLE" : `"${text.slice(0, 30)}"`}`);
  } catch (e) {
    console.log(`run${i} ${pick} THROW ${Date.now() - t}ms ${String(e).slice(0, 60)}`);
  }
}
