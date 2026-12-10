// live sandbox-mode test on the mirror: (1) a koder file ask ("make a snake
// game") must produce a downloadable .html file asset; (2) an agent-mode ask
// must return a trace[] (the arena steps the client renders). Follows the
// mirror's 503 auto-retry flow for file jobs exactly like the client does.
import crypto from "crypto";
import fs from "fs";

const H = process.argv[2] || "http://localhost:3000";
const ts = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8");
const secret = ts.match(/XR_AUTH_SECRET:\s*"([0-9a-f]{64})"/)?.[1];
if (!secret) { console.error("FAIL: secret not found"); process.exit(1); }
function mint(uid) {
  const body = Buffer.from(JSON.stringify({ uid, email: "relay-test@xr-code.app", name: "", ts: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return body + "." + sig;
}
async function chat(body, label) {
  const stamp = mint("relay-test-" + crypto.randomBytes(4).toString("hex"));
  for (let attempt = 0; attempt < 14; attempt++) {
    const r = await fetch(H + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-xr-via": "mirror-forward", "x-xr-stamp": stamp },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(75000),
    });
    const j = await r.json().catch(() => null);
    if (r.status === 503 && j?.retry) { await new Promise(s => setTimeout(s, 5000)); continue; }
    return { status: r.status, j };
  }
  return { status: 0, j: null };
}

// 1) koder file ask — the snake game
const t0 = Date.now();
const f = await chat({ messages: [{ role: "user", content: "make a snake game" }], mode: "koder" }, "snake");
const a = f.j?.asset;
console.log("SNAKE:", f.status, "in", ((Date.now() - t0) / 1000).toFixed(1) + "s",
  "| asset:", a ? `${a.type} ${a.name} ${a.url} ${a.size || ""}B` : "NONE",
  "| text:", String(f.j?.text || "").slice(0, 70));
let snakeOk = !!(a && a.url && (a.name || "").toLowerCase().endsWith(".html"));
if (snakeOk) {
  const fr = await fetch(a.url.startsWith("/") ? H + a.url : a.url);
  const body = await fr.text();
  console.log("  file fetch:", fr.status, "bytes:", body.length, "| startsWith doctype/html:", /^(\s*<!doctype html|<html|<!DOCTYPE)/i.test(body));
  snakeOk = fr.ok && body.length > 3000;
}

// 2) agent mode — visible steps
const t1 = Date.now();
const g = await chat({ messages: [{ role: "user", content: "search the web: what is the current stable next.js version? keep it short" }], mode: "agent" }, "agent");
console.log("AGENT:", g.status, "in", ((Date.now() - t1) / 1000).toFixed(1) + "s",
  "| trace:", JSON.stringify(g.j?.trace || null),
  "| text:", String(g.j?.text || "").slice(0, 70));
const agentOk = Array.isArray(g.j?.trace) && g.j.trace.length > 0 && (g.j.text || "").length > 10;

console.log(snakeOk && agentOk ? "ALL GREEN" : "FAILURES PRESENT");
process.exit(snakeOk && agentOk ? 0 : 1);
