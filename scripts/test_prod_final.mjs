// final prod verification: (1) plain chat answers, (2) agent mode returns a
// trace WITHOUT a model-written Ran: log, (3) "make a snake game" produces a
// real .html file asset end-to-end on production.
import crypto from "crypto";
import fs from "fs";

const H = "https://xr-code.vercel.app";
const ts = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8");
const secret = ts.match(/XR_AUTH_SECRET:\s*"([0-9a-f]{64})"/)?.[1];
if (!secret) { console.error("FAIL: secret not found"); process.exit(1); }
function mint(uid) {
  const body = Buffer.from(JSON.stringify({ uid, email: "relay-test@xr-code.app", name: "", ts: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return body + "." + sig;
}
async function chat(body) {
  const stamp = mint("relay-test-" + crypto.randomBytes(4).toString("hex"));
  for (let attempt = 0; attempt < 12; attempt++) {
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

let fail = 0;
const t0 = Date.now();
const p = await chat({ messages: [{ role: "user", content: "Reply with exactly: LLM OK" }], mode: "koder" });
const plainOk = p.status === 200 && /llm ok/i.test(String(p.j?.text || ""));
console.log("1 PLAIN:", p.status, "in", ((Date.now() - t0) / 1000).toFixed(1) + "s", "| via:", p.j?.via || "-", "| text:", String(p.j?.text || "").slice(0, 60));
if (!plainOk) fail = 1;

const t1 = Date.now();
const g = await chat({ messages: [{ role: "user", content: "search the web: capital of japan, one line" }], mode: "agent" });
const noRan = !/^\s*Ran:/i.test(String(g.j?.text || ""));
const agentOk = g.status === 200 && Array.isArray(g.j?.trace) && g.j.trace.length > 0 && String(g.j?.text || "").length > 5 && noRan;
console.log("2 AGENT:", g.status, "in", ((Date.now() - t1) / 1000).toFixed(1) + "s", "| trace:", JSON.stringify(g.j?.trace || null), "| Ran-echo:", noRan ? "none" : "STILL THERE", "| text:", String(g.j?.text || "").slice(0, 60));
if (!agentOk) fail = 1;

const t2 = Date.now();
const f = await chat({ messages: [{ role: "user", content: "make a snake game" }], mode: "koder" });
const a = f.j?.asset;
const snakeOk = !!(a && a.url && (a.name || "").toLowerCase().endsWith(".html"));
let fileFetch = "skipped";
if (snakeOk) {
  const fr = await fetch(a.url.startsWith("/") ? H + a.url : a.url);
  const body = await fr.text();
  fileFetch = `${fr.status} ${body.length}B doctype=${/^(\s*<!doctype html|<html)/i.test(body)}`;
  if (!fr.ok || body.length < 3000) fail = 1;
}
console.log("3 SNAKE:", f.status, "in", ((Date.now() - t2) / 1000).toFixed(1) + "s", "| asset:", a ? `${a.type} ${a.name} ${a.size || ""}B` : "NONE", "| fetch:", fileFetch);
if (!snakeOk) fail = 1;

console.log(fail ? "FAILURES PRESENT" : "PROD ALL GREEN");
process.exit(fail);
