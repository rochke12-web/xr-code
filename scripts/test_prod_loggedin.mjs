#!/usr/bin/env node
// PRODUCTION end-to-end: authenticated relay-stamp POST to xr-code.vercel.app.
// On Vercel the request relays to the sandbox mirror, which runs the SAME
// updated walk — this proves logged-in arena picks answer in PRODUCTION.
import crypto from "node:crypto";
import fs from "node:fs";

const BASE = "https://xr-code.vercel.app";
const UID = "xrprodtest1";
const SEC = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8")
  .match(/XR_AUTH_SECRET:\s*"([^"]+)"/)[1];
const mint = () => {
  const body = Buffer.from(JSON.stringify({ uid: UID, email: UID + "@test.local", name: "Prod Test", ts: Date.now() })).toString("base64url");
  return body + "." + crypto.createHmac("sha256", SEC).update(body).digest("base64url");
};
let fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  | " + extra : ""));
  if (!cond) fail++;
};
const OUTAGE = /warming up|unreachable/i;
const REAL = ["glm-5.3", "glm-4.6", "kimi-k2", "glm-4.5-flash", "dpsk-4.1", "pl-retry", "prime-v1", "prime-v1-flash", "prime-v1-vision", "prime-nolimit"];

async function chat(model) {
  const t = Date.now();
  const res = await fetch(BASE + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-xr-stamp": mint() },
    body: JSON.stringify({ model, mode: "chat", messages: [{ role: "user", content: "In one short sentence, say hello." }] }),
    signal: AbortSignal.timeout(75000),
  });
  return { status: res.status, json: await res.json().catch(() => null), ms: Date.now() - t };
}

const c1 = await chat("claude-opus-5.5");
check("PROD claude pick answered", c1.json?.ok && c1.json?.text && !OUTAGE.test(c1.json?.text || ""), `engine=${c1.json?.engine} ms=${c1.ms} text=${String(c1.json?.text || "").slice(0, 60)}`);
check("PROD claude pick rode a real lane", REAL.includes(c1.json?.engine), c1.json?.engine);

process.exit(fail ? 1 : 0);
