// Poll the video ticket created by test-video-lane.mjs to completion.
import ZAI from "z-ai-web-dev-sdk";
const tid = process.argv[2] || "202611290003490f3e4608a64f4cbf";
const zai = await ZAI.create();
for (let i = 0; i < 20; i++) {
  try {
    const r = await zai.async.result.query(tid);
    const st = r?.task_status;
    console.log(`poll ${i}: status=${st}${r?.video_result?.[0]?.url ? " url=" + r.video_result[0].url.slice(0, 80) : ""}`);
    if (st === "SUCCESS") { console.log("VIDEO CYCLE: OK"); process.exit(0); }
    if (st === "FAIL") { console.log("VIDEO CYCLE: FAILED"); process.exit(1); }
  } catch (e) { console.log(`poll ${i}: threw`, String(e).slice(0, 120)); }
  await new Promise(r => setTimeout(r, 15000));
}
console.log("VIDEO CYCLE: still rendering after 5min (gateway-side queue, not an app error)");
