#!/usr/bin/env node
// "not giving reply" diagnosis: prod POST per typical pick, status + engine +
// first bytes of the reply, so the failing lane chain is visible. Small texts
// only — quota-friendly.
import crypto from "node:crypto";
import fs from "node:fs";

const BASE = "https://xr-code.vercel.app";
const SEC = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8").match(/XR_AUTH_SECRET:\s*"([^"]+)"/)[1];
const mint = (uid) => {
  const body = Buffer.from(JSON.stringify({ uid, email: uid + "@test.local", name: "Diag", ts: Date.now() })).toString("base64url");
  return body + "." + crypto.createHmac("sha256", SEC).update(body).digest("base64url");
};
const OUTAGE = /warming up|unreachable|busy/i;

const picks = process.argv[2] ? [process.argv[2]] : ["auto", "glm-4.5-flash", "gemini-4-hydrogen", "claude-opus-5.5"];
for (const model of picks) {
  const t = Date.now();
  let status = 0, body = "";
  try {
    const res = await fetch(BASE + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-xr-stamp": mint("xrprodtest1") },
      body: JSON.stringify({ model, mode: "chat", messages: [{ role: "user", content: "In one short sentence, say hello." }] }),
      signal: AbortSignal.timeout(90000),
    });
    status = res.status;
    const j = await res.json().catch(() => null);
    body = j ? JSON.stringify(j).slice(0, 220) : "(no json)";
  } catch (e) {
    body = "THROW " + String(e).slice(0, 120);
  }
  const outage = OUTAGE.test(body);
  console.log(`${model} → HTTP ${status} ${Date.now() - t}ms ${outage ? "OUTAGE-BUBBLE" : ""}\n  ${body}\n`);
}
