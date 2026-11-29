// Probe: is the z.ai gateway chat lane up right now? One tiny call on the
// free model — prints status or the exact error.
import ZAI from "z-ai-web-dev-sdk";

const zai = await ZAI.create();
try {
  const r = await Promise.race([
    zai.chat.completions.create({
      model: "glm-4.5-flash",
      messages: [{ role: "user", content: "say ok" }],
      max_tokens: 8,
    }),
    new Promise((_, rej) => setTimeout(() => rej(new Error("probe timeout 20s")), 20000)),
  ]);
  console.log("CHAT OK:", JSON.stringify(r?.choices?.[0]?.message?.content || r).slice(0, 120));
} catch (e) {
  console.log("CHAT FAIL:", String(e?.message || e).slice(0, 200));
}
