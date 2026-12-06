#!/usr/bin/env node
// Insert the Drive-connect patch into the decoded payload and re-encode it
// back over payload.ts — latin1 (byte-exact) XOR, no decode-clobber: the
// encode happens HERE, not via decode_payload.js --reencode.
//   node scripts/payload_insert.js
const fs = require("fs");

const PAYLOAD = "/home/z/my-project/src/app/payload.ts";
const HTML = "/tmp/payload.html";
const PATCH = "/home/z/my-project/scripts/drive_patch.html";
const K = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8")
  .match(/XR_PAYLOAD_KEY:\s*"([0-9a-fA-F]{16,64})"/)[1];

let html = fs.readFileSync(HTML, "latin1"); // binary-safe — the payload html is NOT utf8
const patch = fs.readFileSync(PATCH, "utf8").trim();
if (html.includes("xr-drive-connect")) {
  console.log("patch already present — skipping insert");
} else {
  const anchor = "</body>";
  const at = html.lastIndexOf(anchor);
  if (at < 0) { console.error("no </body> found"); process.exit(1); }
  html = html.slice(0, at) + patch + "\n" + html.slice(at);
  fs.writeFileSync(HTML, html, "latin1");
  console.log(`patched: inserted ${patch.length} bytes before </body>`);
}

// encode html -> payload.ts (byte-exact latin1 XOR over APP_B64)
const buf = Buffer.from(html, "latin1");
const nc = Buffer.alloc(buf.length);
for (let i = 0; i < buf.length; i++) nc[i] = buf[i] ^ K.charCodeAt(i % K.length);
const src = fs.readFileSync(PAYLOAD, "utf8");
const m = src.match(/APP_B64 = "([^"]+)"/);
if (!m) { console.error("APP_B64 not found"); process.exit(1); }
fs.writeFileSync(PAYLOAD, src.slice(0, m.index) + `APP_B64 = "${nc.toString("base64")}"` + src.slice(m.index + m[0].length));

// verify: decode back and diff against the patched html
const back = Buffer.from(fs.readFileSync(PAYLOAD, "utf8").match(/APP_B64 = "([^"]+)"/)[1], "base64");
const plain = Buffer.alloc(back.length);
for (let i = 0; i < back.length; i++) plain[i] = back[i] ^ K.charCodeAt(i % K.length);
const ok = plain.toString("latin1") === html;
console.log("round-trip byte-exact:", ok, plain.length, "bytes");
console.log("patch present after encode:", plain.toString("latin1").includes("xr-drive-connect"));
if (!ok) process.exit(1);
