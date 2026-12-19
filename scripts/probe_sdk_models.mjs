// Probe which models the internal gateway serves — via the real ZAI SDK.
const models = ["glm-4.6", "glm-5.3", "kimi-k2", "kimi-k3.1-pro", "dpsk-4.1", "glm-4.5-flash"];
(async () => {
  const ZAI = (await import("z-ai-web-dev-sdk")).default;
  const zai = await ZAI.create();
  for (const m of models) {
    try {
      const r = await Promise.race([
        zai.chat.completions.create({ model: m, messages: [{ role: "user", content: "say OK" }] }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 25000)),
      ]);
      const c = r?.choices?.[0]?.message?.content || "";
      console.log(m, "=> OK", JSON.stringify(String(c).slice(0, 40)));
    } catch (e) {
      console.log(m, "=> ERR", String(e?.message || e).slice(0, 120));
    }
  }
})();
