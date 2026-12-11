// live arena-modes test: (1) battle mode — two anonymous fighters answer, the
// token rides; (2) the vote reveals the fighters and records the ELO; (3) the
// leaderboard carries both; (4) side-by-side respects the user's picks.
// Same relay-stamp auth as test_sandbox_mode.mjs.
import crypto from "crypto";
import fs from "fs";

const H = process.argv[2] || "http://localhost:3000";
const ts = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8");
const secret = ts.match(/XR_AUTH_SECRET:\s*"([0-9a-f]{64})"/)?.[1];
if (!secret) { console.error("FAIL: secret not found"); process.exit(1); }
function mint() {
  const body = Buffer.from(JSON.stringify({ uid: "relay-test-" + crypto.randomBytes(4).toString("hex"), email: "relay-test@xr-code.app", name: "", ts: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return body + "." + sig;
}
const hdr = () => ({ "content-type": "application/json", "x-xr-via": "arena-test", "x-xr-stamp": mint() });

async function battle(mode, extra = {}) {
  const t0 = Date.now();
  const r = await fetch(H + "/api/chat", {
    method: "POST", headers: hdr(),
    body: JSON.stringify({ messages: [{ role: "user", content: "In one short sentence, what is the capital of France?" }], model: "auto", mode, ...extra }),
    signal: AbortSignal.timeout(90000),
  });
  const j = await r.json().catch(() => null);
  return { ms: Date.now() - t0, status: r.status, j };
}

let fail = 0;
const ok = (name, cond, detail) => { console.log(cond ? "PASS" : "FAIL", name, detail); if (!cond) fail++; };

// 1) BATTLE — two anonymous answers + token
const b = await battle("battle");
ok("battle reply", b.status === 200 && b.j?.ok && b.j?.arena === true, `${b.status} in ${(b.ms / 1000).toFixed(1)}s`);
const at = String(b.j?.a?.t || ""), bt = String(b.j?.b?.t || "");
ok("battle side A answered", at.length > 10, at.slice(0, 60));
ok("battle side B answered", bt.length > 10, bt.slice(0, 60));
// two models may legitimately agree on a trivial question — the real invariant
// (distinct fighters) is proven by the vote reveal below
console.log(at === bt ? "WARN battle texts identical (models agreed — fine on trivial asks)" : "PASS battle texts differ");
const token = b.j?.token || "";
ok("battle token present", token.length > 20, token.slice(0, 14) + "…");
ok("battle names hidden", !JSON.stringify(b.j).includes('"aLabel"') && !b.j?.names, "no identity leak in the reply");

// 2) VOTE — reveal + record
let v = null;
try {
  const r = await fetch(H + "/api/arena", { method: "POST", headers: hdr(), body: JSON.stringify({ token, vote: "a" }) });
  v = await r.json().catch(() => null);
} catch { v = null; }
ok("vote accepted", !!v?.ok && !!v?.counted, `voted=${v?.voted} counted=${v?.counted}`);
ok("vote reveals A", !!v?.aLabel && !!v?.a, "A was " + (v?.aLabel || "?"));
ok("vote reveals B", !!v?.bLabel && !!v?.b, "B was " + (v?.bLabel || "?"));
ok("fighters differ after reveal", v?.a !== v?.b, v?.a + " vs " + v?.b);

// 3) LEADERBOARD
let board = null;
try {
  const r = await fetch(H + "/api/arena", { headers: hdr() });
  const j = await r.json().catch(() => null);
  board = j?.board;
} catch { board = null; }
ok("leaderboard has rows", Array.isArray(board) && board.length >= 2, (board || []).length + " models ranked");
const top = (board || [])[0];
ok("leaderboard elo sane", !!top && top.elo >= 1200 && top.battles >= 1, `#1 ${top?.label} ${top?.elo} elo, ${top?.battles} battles`);

// 4) SIDE-BY-SIDE — user picks respected
const s = await battle("sbs", { models: ["glm-4.6", "glm-4.5-flash"] });
ok("sbs reply", s.status === 200 && s.j?.ok && s.j?.arena === true, `${s.status} in ${(s.ms / 1000).toFixed(1)}s`);
// a pick is a PREFERENCE: a dead picked lane falls back to a healthy one and
// the reply flags it (never a silent swap) — the reveal names what ACTUALLY fought
ok("sbs picks honored or honestly flagged",
  (s.j?.names?.a === "glm-4.6" || s.j?.fell?.a === true) &&
  (s.j?.names?.b === "glm-4.5-flash" || s.j?.fell?.b === true),
  `A=${s.j?.names?.a}${s.j?.fell?.a ? " (fallback)" : ""} B=${s.j?.names?.b}${s.j?.fell?.b ? " (fallback)" : ""}`);
ok("sbs names visible", JSON.stringify(s.j || {}).includes('"names"'), "front-named fighters");

console.log(fail ? `\n${fail} FAILURES` : "\nARENA MODES ALL GREEN");
process.exit(fail ? 1 : 0);
