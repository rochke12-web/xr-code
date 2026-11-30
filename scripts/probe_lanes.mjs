// direct lane probe — reproduce the koder chain's calls outside the route to
// see the REAL upstream errors for a long html-generation prompt
import ZAI from "z-ai-web-dev-sdk";

const SHORT = "say ok";
const LONG = `make me a modern html page with css styling for a coffee shop landing page, single file. reply with ONLY this JSON and nothing else: {"action":"file","name":"index.html","files":[{"name":"index.html","content":"<the FULL file content>"}]}`;

const MODELS = ["glm-4.5-flash", "dpsk-4.1-flash", "glm-4.6"];

async function probe(model, prompt, label) {
  const t0 = Date.now();
  try {
    const zai = await ZAI.create();
    const r = await zai.chat.completions.create({
      model,
      messages: [{ role: "user", content: prompt }],
    });
    const text = (r?.choices?.[0]?.message?.content || "").slice(0, 90).replace(/\n/g, " | ");
    console.log(`[${label}] ${model}: OK ${Date.now() - t0}ms :: ${text}`);
  } catch (e) {
    console.log(`[${label}] ${model}: FAIL ${Date.now() - t0}ms :: ${String(e?.message || e).slice(0, 180)}`);
  }
}

await probe(MODELS[0], SHORT, "short");
await probe(MODELS[0], LONG, "long ");
await probe(MODELS[1], SHORT, "short");
await probe(MODELS[1], LONG, "long ");
await probe(MODELS[2], SHORT, "short");
