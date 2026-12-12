// Unit test of the parseJsonLoose repair chain (stage 1 escape repair +
// stage 2 bracket-balance repair) against real brain outputs that broke it.
function repair(s) {
  // stage 2 replica (stage 1 is plain escape fixing — already in prod)
  let out = "";
  let inStr = false;
  const stack = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      out += c;
      if (c === "\\") { out += s[i + 1] || ""; i++; }
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === "{" || c === "[") stack.push(c === "{" ? "}" : "]");
    else if (c === "}" || c === "]") {
      if (stack.length && stack[stack.length - 1] === c) { stack.pop(); out += c; }
      continue;
    }
    out += c;
  }
  if (inStr) out += '"';
  out += stack.reverse().join("");
  return JSON.parse(out);
}

const cases = [
  // 1 — the REAL failure from today's live test: missing file-object brace
  [String.raw`{"action":"exe","name":"hello","lang":"c","files":[{"name":"main.c","content":"#include <stdio.h>\n\nint main() {\n    printf(\"Hello, World!\\n\");\n    return 0;\n}"]}`, "exe"],
  // 2 — truncated directive (max_tokens cut mid-object)
  [`{"action":"file","name":"app.html","files":[{"name":"app.html","content":"<h1>hi</h1>`, "file"],
  // 3 — valid JSON must survive untouched
  [`{"action":"exe","name":"ok","lang":"c","files":[{"name":"main.c","content":"int main(){return 0;}"}]}`, "exe"],
  // 4 — stray closer inside code (C file with unmatched brace in a string)
  [String.raw`{"action":"exe","name":"ok2","lang":"cpp","files":[{"name":"m.cpp","content":"int main(){ std::cout << \"}\"; }"}]}`, "exe"],
];
let fail = 0;
for (const [i, [s, want]] of cases.entries()) {
  try {
    const o = repair(s);
    const ok = o && o.action === want;
    console.log(`case ${i + 1}:`, ok ? "PASS" : "FAIL", "->", o?.action, o?.files?.length + " file(s)", o?.files?.[0]?.content?.slice(-20));
    if (!ok) fail++;
  } catch (e) { console.log(`case ${i + 1}: FAIL parse:`, e.message); fail++; }
}
process.exit(fail ? 1 : 0);
