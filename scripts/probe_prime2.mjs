// Probe 2: Bearer auth (as primeChat sends it) + the ZAI gateway video engine.
import fs from "node:fs";
const src = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8");
const base = (src.match(/PRIME_API_BASE:\s*"([^"]+)"/) || [])[1];
const key = (src.match(/PRIME_API_KEY:\s*"([^"]+)"/) || [])[1];

(async () => {
  // 1. Bearer-auth /v1/messages exactly like primeChat does (no anthropic-version)
  try {
    const res = await fetch(base + "/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "prime-v1", max_tokens: 40, system: "You are XR Code.", messages: [{ role: "user", content: "Say BEARER OK" }] }),
      signal: AbortSignal.timeout(30000),
    });
    const t = await res.text();
    console.log("bearer prime-v1:", res.status, t.slice(0, 220).replace(/\s+/g, " "));
  } catch (e) { console.log("bearer THROW:", String(e).slice(0, 150)); }

  // 2. the gateway video engine — same call startVideoGen makes
  try {
    const ZAI = (await import("z-ai-web-dev-sdk")).default;
    const zai = await ZAI.create();
    const t0 = Date.now();
    const task = await Promise.race([
      zai.video.generations.create({ prompt: "a paper boat sailing on a calm blue sea, gentle waves, warm sunset light", quality: "speed", with_audio: false, size: "1920x1080", fps: 30, duration: 5, model: "minimax-h3" }),
      new Promise((r) => setTimeout(() => r(null), 30000)),
    ]);
    console.log("video task:", JSON.stringify(task).slice(0, 200), `${Date.now() - t0}ms`);
    if (task && task.id) {
      // one poll after 20s to see it progresses
      await new Promise((r) => setTimeout(r, 20000));
      const r = await zai.async.result.query(task.id).catch((e) => ({ err: String(e).slice(0, 100) }));
      console.log("video poll:", JSON.stringify(r).slice(0, 300));
    }
  } catch (e) { console.log("video THROW:", String(e).slice(0, 300)); }
})();
