#!/usr/bin/env node
// Logged-in arena answers — live probe against the LOCAL dev server (:3000).
// Verifies the new heavy fleet: premium picks must answer from a REAL free
// lane (glm-5.3/glm-4.6/kimi-k2/glm-4.5-flash), never the outage bubble.
import crypto from "node:crypto";
import fs from "node:fs";

const BASE = "http://localhost:3000";
const UID = "xrlivetest1";
const SEC = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8")
  .match(/XR_AUTH_SECRET:\s*"([^"]+)"/)[1];
const mint = () => {
  const body = Buffer.from(JSON.stringify({ uid: UID, email: UID + "@test.local", name: "Live Test", ts: Date.now() })).toString("base64url");
  return body + "." + crypto.createHmac("sha256", SEC).update(body).digest("base64url");
};
let fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  | " + extra : ""));
  if (!cond) fail++;
};
const OUTAGE = /warming up|unreachable/i;

async function chat(model) {
  const res = await fetch(BASE + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-xr-stamp": mint() },
    body: JSON.stringify({ model, mode: "chat", messages: [{ role: "user", content: "In one short sentence, say hello and name which model family you are." }] }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const REAL = ["glm-5.3", "glm-4.6", "kimi-k2", "glm-4.5-flash", "dpsk-4.1", "pl-retry", "prime-v1", "prime-v1-flash", "prime-v1-vision", "prime-nolimit"];

const t0 = Date.now();
const c1 = await chat("claude-opus-5.5");
check("claude pick answered (logged-in)", c1.json?.ok && c1.json?.text && !OUTAGE.test(c1.json.text || ""), `engine=${c1.json?.engine} ms=${Date.now() - t0} text=${String(c1.json?.text || "").slice(0, 70)}`);
check("claude pick rode a REAL free lane", REAL.includes(c1.json?.engine), c1.json?.engine);

const t1 = Date.now();
const c2 = await chat("glm-5.3");
check("glm-5.3 direct pick rides the gateway lane", c2.json?.engine === "glm-5.3" && !OUTAGE.test(c2.json?.text || ""), `engine=${c2.json?.engine} ms=${Date.now() - t1}`);

const t2 = Date.now();
const c3 = await chat("kimi-k3.1-pro");
check("kimi pick answered (family fallback ok)", c3.json?.ok && !OUTAGE.test(c3.json?.text || ""), `engine=${c3.json?.engine} ms=${Date.now() - t2}`);

process.exit(fail ? 1 : 0);
