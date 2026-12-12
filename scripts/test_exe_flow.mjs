// End-to-end local test of the XR-Code exe build path + honest presenter + Drive header.
// Mints a fresh relay stamp (same HMAC the Vercel relay uses) and POSTs a real
// exe ask to the local dev server, then downloads the produced asset and
// verifies it is a real PE binary.
import crypto from 'node:crypto';

const SECRET = '0bb201eba83d12682c84c98e326eb3288dcbd6ff880293764c7084231413937f';
const BASE = process.env.XR_BASE || 'http://localhost:3000';

function stamp(uid, email) {
  const body = Buffer.from(JSON.stringify({ uid, email, name: 'Local Test', ts: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}

const ask = process.argv[2] || 'bro make me a windows optimizer exe';
const uid = 'localtest' + Math.random().toString(36).slice(2, 8);
const res = await fetch(BASE + '/api/chat', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-xr-stamp': stamp(uid, 'localtest@example.com'),
    'x-xr-via': 'local-test',
    ...(process.env.XR_DRIVE_TOKEN ? { 'x-xr-drive-token': process.env.XR_DRIVE_TOKEN } : {}),
  },
  body: JSON.stringify({ messages: [{ role: 'user', content: ask }], model: 'auto', mode: 'koder' }),
  signal: AbortSignal.timeout(180000),
});
console.log('HTTP', res.status);
const j = await res.json().catch(e => ({ parseErr: String(e) }));
console.log(JSON.stringify({ ok: j.ok, engine: j.engine, limit: j.limit, usage: j.usage, text: (j.text || '').slice(0, 220), asset: j.asset ? { type: j.asset.type, name: j.asset.name, size: j.asset.size, url: j.asset.url, drive: j.asset.drive || null } : null, videoJob: j.videoJob || undefined }, null, 2));
if (j.asset?.url) {
  const u = j.asset.url.startsWith('http') ? j.asset.url : BASE + j.asset.url;
  const r = await fetch(u);
  const buf = Buffer.from(await r.arrayBuffer());
  console.log('asset fetch:', r.status, buf.length, 'bytes | first4:', buf.subarray(0, 4).toString('hex'));
  if (j.asset.name.endsWith('.exe')) {
    const pe = buf[0] === 0x4d && buf[1] === 0x5a; // MZ
    console.log(pe ? 'PE/MZ header ✓ — real Windows binary' : 'NOT an MZ binary ✗');
    process.exitCode = pe ? 0 : 1;
  } else if (j.asset.name.endsWith('.zip')) {
    console.log(buf[0] === 0x50 && buf[1] === 0x4b ? 'PK zip header ✓' : 'NOT a zip ✗');
  }
}
