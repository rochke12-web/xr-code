// Probe which video models the gateway serves: unsupported ids error
// instantly at create(); supported ones return a task id.
import ZAI from "z-ai-web-dev-sdk";

// 2026-11-28: user directive 'use wan ai or minimax' — probe ONLY those
// families and STOP at the first served id (errors are free, one render max).
const CANDIDATES = [
  "wan-3.0", "wan-2.7-video", "wan-2.2", "minimax-h3", "hailuo-02-pro", "hailuo-2.3",
];
const zai = await ZAI.create();
let served = false;
for (const m of CANDIDATES) {
  if (served) break;
  try {
    const p = zai.video.generations.create({ model: m, prompt: "a red cube rotating on white background", quality: "speed", size: "1280x720", fps: 30, duration: 5 });
    p.catch(() => {}); // a late 429 after the race timed out must not crash node
    const r = await Promise.race([
      p,
      new Promise<null>(res => setTimeout(() => res(null), 20000)),
    ]);
    console.log(`${m}: ${r?.id ? "SERVED id=" + r.id : "no-id"}`);
    if (r?.id) { served = true; console.log("HIT:", m); }
  } catch (e) {
    console.log(`${m}: ✗ ${String(e?.message || e).slice(0, 70).replace(/\n/g, " ")}`);
  }
}
