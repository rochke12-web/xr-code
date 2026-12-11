// Prime lane stress probe: 4 sequential calls like the agent's step-0 shape
// (big agent-style system prompt, max_tokens 12288) — prints status + latency
// so we can see the gateway's real failure rate under storm conditions.
import fs from 'fs';
const ts = fs.readFileSync('/home/z/my-project/src/lib/xrsecrets.ts', 'utf8');
const base = ts.match(/PRIME_API_BASE:\s*"([^"]+)"/)?.[1];
const key = ts.match(/PRIME_API_KEY:\s*"([^"]+)"/)?.[1];
const sys = 'You are XR Code, the AI of the XR-Code app by Yug Sunar — currently in Agent Mode: an autonomous multi-step agent. You COMPLETE tasks end-to-end. '.repeat(12) +
  'TOOL DIRECTIVE: to build a file, reply with ONLY {"action":"file","name":"<file>","files":[{"name":"<name>","content":"<full content>"}]} and nothing else.';
for (let i = 0; i < 4; i++) {
  const t0 = Date.now();
  try {
    const r = await fetch(base + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ model: i % 2 ? 'prime-v1-flash' : 'prime-v1', max_tokens: 12288, system: sys, messages: [{ role: 'user', content: 'Make a tetris game html file' }] }),
      signal: AbortSignal.timeout(30000),
    });
    const t = await r.text();
    console.log(i, r.status, ((Date.now() - t0) / 1000).toFixed(1) + 's', 'len', t.length, t.slice(0, 120).replace(/\n/g, ' '));
  } catch (e) {
    console.log(i, 'ERR', ((Date.now() - t0) / 1000).toFixed(1) + 's', String(e).message || e);
  }
}
