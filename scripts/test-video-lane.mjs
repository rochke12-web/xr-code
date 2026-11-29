// Direct gateway video-lane probe — mirrors src/lib/videogen.ts ladder logic.
// Confirms: config loads, gateway reachable, task created (tid returned).
import ZAI from "z-ai-web-dev-sdk";

async function main() {
  const zai = await ZAI.create();
  console.log("ZAI.create: OK");
  const ladder = ["minimax-h3", undefined]; // first rung + gateway default
  for (const m of ladder) {
    const body = {
      prompt: "a red race car speeding down a neon track, cinematic, 3 seconds",
      quality: "speed",
      with_audio: false,
      size: "1920x1080",
      fps: 30,
      duration: 5,
    };
    if (m) body.model = m;
    try {
      const task = await Promise.race([
        zai.video.generations.create(body),
        new Promise((_, rej) => setTimeout(() => rej(new Error("30s timeout")), 30000)),
      ]);
      console.log(`MODEL ${m || "default"}: TASK OK →`, JSON.stringify(task).slice(0, 200));
      return; // one successful ticket proves the lane
    } catch (e) {
      console.log(`MODEL ${m || "default"}: threw →`, String(e).slice(0, 200));
    }
  }
  console.log("RESULT: all rungs failed");
  process.exit(1);
}
main().catch(e => { console.error("FATAL:", String(e).slice(0, 300)); process.exit(1); });
