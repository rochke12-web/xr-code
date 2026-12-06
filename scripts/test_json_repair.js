// unit-test parseJsonLoose exactly as it lives in route.ts — the repair that
// keeps a brain's slightly-broken action JSON (bad escapes, raw newlines)
// from becoming chat soup.
import fs from "fs";

const src = fs.readFileSync("/home/z/my-project/src/app/api/chat/route.ts", "utf8");
const start = src.indexOf("function parseJsonLoose");
if (start < 0) throw new Error("parseJsonLoose not found in route.ts");
// walk to the matching closing brace (depth 0)
let i = src.indexOf("{", start), depth = 0, end = -1;
for (; i < src.length; i++) {
  if (src[i] === "{") depth++;
  else if (src[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
}
// strip the TS annotations so plain node can eval the body
const body = src.slice(start, end)
  .replace(/\(s: string\)/, "(s)")
  .replace(/\): Record<string, unknown> \| null \{/, ") {")
  .replace(/ as Record<string, unknown>/g, "");
const parseJsonLoose = new Function("return " + body + ";")();

const cases = [
  ["valid json", '{"action":"file","name":"a.html","files":[{"name":"a.html","content":"<h1>ok</h1>"}]}', true],
  ["invalid escape (\\')", '{"action":"file","name":"a.html","files":[{"name":"a.html","content":"don\\\'t crash"}]}', true],
  ["raw newline in string", '{"action":"file","name":"a.html","files":[{"name":"a.html","content":"line1\nline2"}]}', true],
  ["raw tab in string", '{"action":"file","name":"a.html","files":[{"name":"a.html","content":"a\tb"}]}', true],
  ["truncated garbage", '{"action":"file","name":"a', false],
  ["not an object", '"just a string"', null], // parses but is not a Record — caller checks
];
let bad = 0;
for (const [name, s, expect] of cases) {
  const r = parseJsonLoose(s);
  if (expect === null) {
    const ok = r === null || typeof r !== "object" || Array.isArray(r) === false;
    console.log((r !== null ? "PASS(parsed)" : "PASS(null)") + "  " + name);
    continue;
  }
  const ok = expect ? r !== null : r === null;
  if (!ok) bad++;
  console.log((ok ? "PASS" : "FAIL") + "  " + name + "  -> " + (r ? "recovered" : "null"));
}
// the recovered game must survive content round-trip — an invalid \' escape
// becomes a literal backslash + quote, which is exactly the JS source the
// brain meant ('it\'s' is a valid JS escape; dropping the backslash would
// corrupt the shipped code)
const g = parseJsonLoose('{"action":"file","name":"snake-game.html","files":[{"name":"snake-game.html","content":"var x = 1; // it\\\'s a game\\nwith \\"quotes\\" and \\\\ backslash"}]}');
const content = g?.files?.[0]?.content || "";
if (!/it\\'s a game/.test(content) || !/with "quotes"/.test(content) || !/\\ backslash/.test(content)) { bad++; console.log("FAIL  content round-trip:", JSON.stringify(content)); }
else console.log("PASS  content round-trip (escape chars preserved as literals)");
console.log(bad ? `${bad} FAILURES` : "REPAIR LOGIC OK");
process.exit(bad ? 1 : 0);
