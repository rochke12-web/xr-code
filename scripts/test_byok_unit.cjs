// BYOK vault unit test — compiles src/lib/xrkeys.ts against in-memory stubs
// and verifies the NEW per-model routing + dual transports end-to-end against
// the local mock upstream (:3100, scripts/mock_byok_upstream.js).
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = "/home/z/my-project";
const STUB = path.join(ROOT, "scripts/byok_test_stub");

// fresh compile of the CURRENT xrkeys.ts — tsc follows imports, so compile to
// a scratch dir and lift out ONLY xrkeys.js over the stub dir (the compiled
// firebase-server/serp/etc stay behind; the stub dir keeps its fakes).
const SCRATCH = "/tmp/xrkeys_compile";
fs.rmSync(SCRATCH, { recursive: true, force: true });
execSync(
  `npx tsc ${ROOT}/src/lib/xrkeys.ts --outDir ${SCRATCH} --module commonjs --target es2022 ` +
    `--skipLibCheck --esModuleInterop --moduleResolution node --noImplicitAny false`,
  { cwd: ROOT, stdio: "pipe" }
);
fs.copyFileSync(path.join(SCRATCH, "xrkeys.js"), path.join(STUB, "xrkeys.js"));
fs.copyFileSync(path.join(ROOT, "src/lib/byok-cipher.mjs"), path.join(STUB, "byok-cipher.mjs"));

const xrkeys = require(path.join(STUB, "xrkeys.js"));
const { __store } = require(path.join(STUB, "firebase-server.js"));

let fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  | " + extra : ""));
  if (!cond) fail++;
};

(async () => {
  const uid = "xrbyoktest1";
  __store.clear();

  // 1. save anthropic + openai keys against the localhost mock upstream
  const s1 = await xrkeys.putKey(uid, "anthropic", "sk-ant-test-key-000000000001", "", "http://localhost:3100/v1");
  const s2 = await xrkeys.putKey(uid, "openai", "sk-test-openai-key-0000000002", "", "http://localhost:3100/v1");
  check("putKey anthropic ok", s1.ok === true, s1.error || "");
  check("putKey openai ok", s2.ok === true, s2.error || "");
  check("active = last saved (openai)", (await xrkeys.listKeys(uid)).find(k => k.provider === "openai")?.active === true);

  // 2. masked listing — no raw key ever leaves
  const listed = JSON.stringify(await xrkeys.listKeys(uid));
  check("listing masked", !listed.includes("sk-ant-test-key") && !listed.includes("sk-test-openai-key"));

  // 3. claude pick → anthropic lane, native transport, dots→hyphens model
  const laneC = await xrkeys.loadByokLane(uid, "anthropic/claude-opus-5.5");
  check("claude pick → anthropic lane", laneC?.provider === "anthropic" && laneC?.transport === "anthropic", JSON.stringify(laneC && { p: laneC.provider, m: laneC.model, t: laneC.transport }));
  check("claude model mapped claude-opus-5-5", laneC?.model === "claude-opus-5-5", laneC?.model);
  check("claude lane base = mock", laneC?.baseUrl === "http://localhost:3100/v1");

  // 4. gpt pick (catalog id as the route resolves it) → openai lane
  const laneG = await xrkeys.loadByokLane(uid, "openai/gpt-6.2-astra");
  check("gpt pick → openai lane", laneG?.provider === "openai" && laneG?.transport === "openai", laneG?.provider + "/" + laneG?.model);
  check("gpt model passes through", laneG?.model === "gpt-6.2-astra", laneG?.model);

  // 5. Auto (no pick) → active lane (openai, saved default model)
  const laneAuto = await xrkeys.loadByokLane(uid, "");
  check("auto → active lane", laneAuto?.provider === "openai" && laneAuto?.model === "gpt-4o-mini", laneAuto?.provider + "/" + laneAuto?.model);

  // 6. or: pick with NO openrouter key → NO interception (chain rides orUserKey)
  const laneOr = await xrkeys.loadByokLane(uid, "or:mistral");
  check("or: pick without OR key → null", laneOr === null);
  const orKey = await xrkeys.byokOpenRouterKey(uid);
  check("byokOpenRouterKey empty", orKey === "");

  // 7. save openrouter key → or: pick rides it with the alias catalog model
  await xrkeys.putKey(uid, "openrouter", "sk-or-test-key-0000000000003", "", "http://localhost:3100/v1");
  const laneOr2 = await xrkeys.loadByokLane(uid, "or:mistral");
  check("or:mistral → openrouter lane + catalog id", laneOr2?.provider === "openrouter" && laneOr2?.model === "mistralai/mistral-large-4-0", laneOr2?.provider + "/" + laneOr2?.model);
  const laneOr3 = await xrkeys.loadByokLane(uid, "or:claude");
  check("or:claude → anthropic catalog id", laneOr3?.provider === "openrouter" && laneOr3?.model === "anthropic/claude-opus-5.5", laneOr3?.provider + "/" + laneOr3?.model);
  check("byokOpenRouterKey returns the key", (await xrkeys.byokOpenRouterKey(uid)).startsWith("sk-or-test"));

  // 8. gemini pick with only openai/openrouter/anthropic keys → openrouter fallback catalog
  const laneV = await xrkeys.loadByokLane(uid, "google/gemini-4-carbon");
  check("gemini pick → openrouter fallback", laneV?.provider === "openrouter" && laneV?.model === "google/gemini-4-carbon", laneV?.provider + "/" + laneV?.model);

  // 9. TRANSPORTS against the live mock upstream
  const txtA = await xrkeys.byokChat(laneC, "You are XR Code.", [{ role: "user", content: "hello" }], 8000);
  check("anthropic transport answered", txtA === "MOCK-ANTHROPIC model=claude-opus-5-5", txtA || "(null)");
  const txtO = await xrkeys.byokChat(laneG, "You are XR Code.", [{ role: "user", content: "hello" }], 8000);
  check("openai transport answered", txtO === "MOCK-OPENAI model=gpt-6.2-astra", txtO || "(null)");
  const txtBad = await xrkeys.byokChat({ provider: "anthropic", key: "k", baseUrl: "http://localhost:9", model: "x", transport: "anthropic" }, "s", [{ role: "user", content: "h" }], 1500);
  check("dead lane → null (hosted chain takes over)", txtBad === null);

  // 10. cleanup + re-route after deletion
  await xrkeys.delKey(uid, "openai");
  await xrkeys.delKey(uid, "openrouter");
  await xrkeys.delKey(uid, "anthropic");
  check("vault empty after deletes", (await xrkeys.listKeys(uid)).length === 0);

  console.log("\n--- mock upstream hits this run ---");
  console.log(fs.readFileSync("/tmp/mock_byok.log", "utf8").split("\n").slice(-6).join("\n"));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("HARNESS CRASH", e); process.exit(2); });
