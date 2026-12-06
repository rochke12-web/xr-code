// real-brain test: "make a snake game" + the NEW system prompt must emit the
// file action JSON with a complete playable .html game (not a code block).
// The prompt constants are extracted verbatim from route.ts so the test
// exercises exactly what production will send.
import fs from "fs";
import ZAI from "z-ai-web-dev-sdk";

const src = fs.readFileSync("/home/z/my-project/src/app/api/chat/route.ts", "utf8");

// pull a `const NAME = <string expression>;` declaration (top-level, ; at depth 0)
function extractConst(name) {
  const start = src.indexOf(`const ${name} =`);
  if (start < 0) throw new Error(`const ${name} not found`);
  let i = src.indexOf("=", start) + 1, depth = 0, inStr = false, q = "";
  for (; i < src.length; i++) {
    const c = src[i], p = src[i - 1];
    if (inStr) { if (c === q && p !== "\\") inStr = false; continue; }
    if (c === '"' || c === "'" || c === "`") { inStr = true; q = c; continue; }
    if (c === "(" || c === "[" ) depth++;
    if (c === ")" || c === "]") depth--;
    if (c === ";" && depth === 0) break;
  }
  return src.slice(src.indexOf("=", start) + 1, i).trim();
}
// declare in source-file order — the consts reference each other (TDZ)
const need = ["ATT_BLIND", "ATT_VISION", "SYSTEM_KODER", "TOOL_RULES", "DEPTH_RULES", "IDENTITY_LOCK"];
const defs = need
  .map(n => ({ n, at: src.indexOf(`const ${n} =`) }))
  .sort((a, b) => a.at - b.at)
  .map(({ n }) => `const ${n} = ${extractConst(n)};`)
  .join("\n");
const sys = new Function(defs + "; return SYSTEM_KODER + TOOL_RULES;")();
console.log("system prompt assembled:", sys.length, "chars");
if (!sys.includes("BROWSER GAMES")) throw new Error("GAME directive missing from assembled prompt");

const zai = await ZAI.create();
const t0 = Date.now();
const res = await Promise.race([
  zai.chat.completions.create({
    model: "glm-4.5-flash",
    messages: [{ role: "system", content: sys }, { role: "user", content: "make a snake game" }],
    thinking: { type: "disabled" },
    max_tokens: 12288,
  }),
  new Promise((_, rej) => setTimeout(() => rej(new Error("timeout 150s")), 150000)),
]);
const text = String(res?.choices?.[0]?.message?.content || "").trim();
fs.writeFileSync("/tmp/brain_reply.txt", text); // raw reply for parser debugging
console.log("brain replied in", ((Date.now() - t0) / 1000).toFixed(1) + "s,", text.length, "chars");

const checks = {
  "file action JSON": /"action"\s*:\s*"file"/.test(text),
  "no code fence": !text.includes("```"),
  ".html name": /"name"\s*:\s*"[^"]*\.html"/.test(text),
  "canvas or DOM game": /<canvas|createElement\(['"]canvas|innerHTML/.test(text),
  "game loop (raf)": /requestAnimationFrame|setInterval|setTimeout/.test(text),
  "touch controls": /touch|pointer|on-screen|swipe/i.test(text),
  "score + best": /best|high|localStorage/i.test(text),
  "restart": /restart|play again|again/i.test(text),
  "no truncation": !/"content"\s*:\s*"[\s\S]*$/.test(text.slice(-50)) || text.trimEnd().endsWith("}"),
};
let bad = 0;
for (const [k, v] of Object.entries(checks)) { if (!v) bad++; console.log((v ? "PASS" : "FAIL") + "  " + k); }

// the JSON must actually parse and carry the full file — both the files-array
// form and the flat form ({"action":"file","name":...,"content":...}) the
// route's parseAction normalizes
try {
  const j = JSON.parse(text);
  const f = j.files?.[0] || (typeof j.content === "string" ? { name: j.name, content: j.content } : null);
  console.log("JSON parses:", !!j, "| form:", j.files ? "files[]" : "flat", "| file:", f?.name, "|", (f?.content || "").length, "chars of game source");
  if (!f || f.content.length < 3000) { bad++; console.log("FAIL  game source suspiciously short"); }
  if (!/<\/html>/i.test(f?.content || "")) { bad++; console.log("FAIL  game html not complete (no </html>)"); }
} catch (e) { bad++; console.log("FAIL  reply is not parseable JSON:", String(e).slice(0, 120)); }

console.log(bad ? `${bad} FAILURES` : "BRAIN SHIPS THE GAME");
process.exit(bad ? 1 : 0);
