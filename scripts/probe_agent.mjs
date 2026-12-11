// Agent-mode live probe on the mirror (and optionally prod): mint a relay
// stamp like scripts/test_llm_live.mjs and POST /api/chat with mode=agent.
// Prints the reply, engine, trace and any error so the failure mode is plain.
import crypto from "crypto";
import fs from "fs";

const ts = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8");
const secret = ts.match(/XR_AUTH_SECRET:\s*"([0-9a-f]{64})"/)?.[1];
if (!secret) { console.error("FAIL: secret not found"); process.exit(1); }

function mint(uid) {
  const body = Buffer.from(JSON.stringify({ uid, email: "relay-test@xr-code.app", name: "", ts: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return body + "." + sig;
}

const host = process.argv[2] || "http://localhost:3000";
const ask = process.argv[3] || "Use search then tell me: what is the capital of Australia? One line.";
const stamp = mint("relay-test-" + crypto.randomBytes(4).toString("hex"));
const t0 = Date.now();
const r = await fetch(host + "/api/chat", {
  method: "POST",
  headers: { "content-type": "application/json", "x-xr-via": "mirror-forward", "x-xr-stamp": stamp },
  body: JSON.stringify({ messages: [{ role: "user", content: ask }], model: "auto", mode: "agent" }),
  signal: AbortSignal.timeout(120000),
});
const j = await r.json().catch(() => null);
console.log("HTTP", r.status, "in", ((Date.now() - t0) / 1000).toFixed(1) + "s");
console.log("ok:", j?.ok, "engine:", j?.engine, "mode:", j?.mode, "limit:", j?.limit, "error:", j?.error);
console.log("trace:", JSON.stringify(j?.trace || null));
console.log("text:", (j?.text || "(none)").slice(0, 600));
if (j?.asset) {
  const a = { ...j.asset };
  for (const k of Object.keys(a)) if (typeof a[k] === "string" && a[k].length > 300) a[k] = `<len ${a[k].length}> ` + a[k].slice(0, 200) + "…";
  console.log("asset:", JSON.stringify(a, null, 1).slice(0, 1200));
}
