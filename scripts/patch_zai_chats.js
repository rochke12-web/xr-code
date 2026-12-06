#!/usr/bin/env node
// Appends the chat.z.ai-style patch (scripts/zai_chats_patch.html) to the
// decoded payload and re-encodes src/app/payload.ts byte-exact — same latin1
// XOR cipher decode_payload.js uses (the payload bytes are NOT valid utf8; a
// utf8 round trip corrupts them, latin1 maps bytes 1:1 both ways).
// Refuses to run twice (marker check) and refuses a non-ASCII patch.
const fs = require('fs');
const { execFileSync } = require('child_process');

const ROOT = '/home/z/my-project';
const PAYLOAD = ROOT + '/src/app/payload.ts';
const PATCH = ROOT + '/scripts/zai_chats_patch.html';
const CHECK = '/tmp/zai_patch_check.js';
const MARK = 'XR-ZAI-CHAT-PATCH v1';

const ts = fs.readFileSync(PAYLOAD, 'utf8');
const m = ts.match(/APP_B64 = "([^"]+)"/);
if (!m) { console.error('FATAL: APP_B64 not found in payload.ts'); process.exit(1); }
const K = fs.readFileSync(ROOT + '/src/lib/xrsecrets.ts', 'utf8')
  .match(/XR_PAYLOAD_KEY:\s*"([0-9a-fA-F]{16,64})"/)[1];

const cipher = Buffer.from(m[1], 'base64');
const plain = Buffer.alloc(cipher.length);
for (let i = 0; i < cipher.length; i++) plain[i] = cipher[i] ^ K.charCodeAt(i % K.length);
let html = plain.toString('latin1');
const origLen = html.length;
console.log('decoded payload.ts ->', origLen, 'bytes');

if (html.includes(MARK)) { console.error('FATAL: patch already applied'); process.exit(1); }
if (!html.includes('Google Drive connect - chat storage wiring')) {
  console.error('FATAL: drive patch marker missing — this is not the built payload');
  process.exit(1);
}
if (!/<\/body>\s*<\/html>\s*$/.test(html)) {
  console.error('FATAL: payload does not end with </body></html>');
  process.exit(1);
}

let patch = fs.readFileSync(PATCH, 'utf8');
if (!/^[\x09\x0a\x0d\x20-\x7e]*$/.test(patch)) {
  console.error('FATAL: patch block is not pure ASCII — latin1 round trip would corrupt it');
  process.exit(1);
}
if (!patch.trimEnd().endsWith('</script>')) patch = patch.trimEnd() + '\n</script>\n';

html = html.replace(/<\/body>\s*<\/html>\s*$/, patch.trimEnd() + '\n</body>\n</html>\n');
const newLen = html.length;
console.log('patched payload ->', newLen, 'bytes (+' + (newLen - origLen) + ')');

// syntax-check the appended script exactly as it will ship
const body = patch.trimEnd();
const js = body.slice(body.indexOf('<script>') + 8, body.lastIndexOf('</script>'));
fs.writeFileSync(CHECK, js);
execFileSync('node', ['--check', CHECK], { stdio: 'inherit' });
console.log('node --check passed');

// re-encode over payload.ts (byte-exact latin1 XOR, base64)
const out = Buffer.alloc(newLen);
for (let i = 0; i < newLen; i++) out[i] = html.charCodeAt(i) ^ K.charCodeAt(i % K.length);
fs.writeFileSync(PAYLOAD, '// XR-Code - private build (encrypted + obfuscated). Do not edit by hand.\nexport const APP_B64 = "' + out.toString('base64') + '";\n');
console.log('payload.ts rewritten:', fs.statSync(PAYLOAD).size, 'bytes (was', ts.length + ')');

// self-verify: decode the NEW payload back and diff against the patched html
const ts2 = fs.readFileSync(PAYLOAD, 'utf8');
const c2 = Buffer.from(ts2.match(/APP_B64 = "([^"]+)"/)[1], 'base64');
const p2 = Buffer.alloc(c2.length);
for (let i = 0; i < c2.length; i++) p2[i] = c2[i] ^ K.charCodeAt(i % K.length);
const back = p2.toString('latin1');
if (back === html && back.includes(MARK) && back.includes('Google Drive connect - chat storage wiring')) {
  console.log('round trip VERIFIED byte-exact (' + back.length + ' bytes, both patches present)');
} else {
  console.error('FATAL: round trip mismatch');
  process.exit(1);
}
