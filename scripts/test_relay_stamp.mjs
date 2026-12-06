// live relay-stamp test: mint a stamp with the repo's server-only secret and
// POST to the MIRROR exactly the way Vercel's relay does. Before the fix the
// mirror answered 401 on every relayed ask; after it deploys the new code it
// must answer 200 with a real GLM reply.
import crypto from "crypto";
import fs from "fs";

const MIRROR = "https://preview-chat-caecb24c-b927-48e1-93b7-2fa2e52b34a9.space-z.ai";
const ts = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8");
const secret = ts.match(/XR_AUTH_SECRET:\s*"([0-9a-f]{64})"/)?.[1];
if (!secret) { console.error("FAIL: secret not found"); process.exit(1); }

function mint(uid) {
  const body = Buffer.from(JSON.stringify({ uid, email: "relay-test@xr-code.app", name: "", ts: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return body + "." + sig;
}

// negative control first: a FORGED stamp must be rejected
const bad = mint("attacker").slice(0, -2) + "xx";
const r0 = await fetch(MIRROR + "/api/chat", {
  method: "POST",
  headers: { "content-type": "application/json", "x-xr-via": "mirror-forward", "x-xr-stamp": bad },
  body: JSON.stringify({ messages: [{ role: "user", content: "say ok" }], mode: "koder" }),
  signal: AbortSignal.timeout(60000),
});
console.log("forged stamp:", r0.status, r0.status === 401 ? "(rejected — HMAC holds)" : "(SECURITY FAIL)");

// the real relay-shaped request
const stamp = mint("relay-test-" + crypto.randomBytes(4).toString("hex"));
const t0 = Date.now();
const r = await fetch(MIRROR + "/api/chat", {
  method: "POST",
  headers: { "content-type": "application/json", "x-xr-via": "mirror-forward", "x-xr-stamp": stamp },
  body: JSON.stringify({ messages: [{ role: "user", content: "Say exactly: relay works" }], mode: "koder" }),
  signal: AbortSignal.timeout(60000),
});
const j = await r.json().catch(() => null);
console.log("stamped relay:", r.status, "in", ((Date.now() - t0) / 1000).toFixed(1) + "s", "| via:", j?.via || "-", "| text:", String(j?.text || "").slice(0, 80));
process.exit(r.ok && j?.text ? 0 : 1);
