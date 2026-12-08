// live LLM check on BOTH homes: mint a relay stamp with the repo's server-only
// secret and POST /api/chat exactly the way the prod relay does — one minimal
// chat per host (quota single-count, x-xr-via set). Proves "the llm works".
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

const hosts = process.argv.slice(2);
let fail = 0;
for (const H of hosts) {
  const stamp = mint("relay-test-" + crypto.randomBytes(4).toString("hex"));
  const t0 = Date.now();
  const r = await fetch(H + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-xr-via": "mirror-forward", "x-xr-stamp": stamp },
    body: JSON.stringify({ messages: [{ role: "user", content: "Reply with exactly: LLM OK" }], mode: "koder" }),
    signal: AbortSignal.timeout(70000),
  });
  const j = await r.json().catch(() => null);
  const ok = r.ok && j?.ok && j?.text;
  if (!ok) fail = 1;
  console.log(
    H.replace(/^https?:\/\//, "").split("/")[0] + ":",
    r.status, "in", ((Date.now() - t0) / 1000).toFixed(1) + "s",
    "| engine:", j?.engine || "-", "| via:", j?.via || "-",
    "| text:", String(j?.text || JSON.stringify(j)).slice(0, 90)
  );
}
process.exit(fail);
