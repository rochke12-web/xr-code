// Probe the Prime gateway: dialects, models, vision behavior. Server-side probe only.
import fs from "node:fs";
const src = fs.readFileSync("/home/z/my-project/src/lib/xrsecrets.ts", "utf8");
const base = (src.match(/PRIME_API_BASE:\s*"([^"]+)"/) || [])[1];
const key = (src.match(/PRIME_API_KEY:\s*"([^"]+)"/) || [])[1];
if (!base || !key) { console.log("no base/key"); process.exit(1); }
console.log("base:", base);

async function probe(name, path, body, headers) {
  const t0 = Date.now();
  try {
    const res = await fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });
    const text = await res.text();
    console.log(`\n== ${name} → HTTP ${res.status} (${Date.now() - t0}ms)`);
    console.log(text.slice(0, 600).replace(/\s+/g, " "));
    return { status: res.status, text };
  } catch (e) {
    console.log(`\n== ${name} → THROW ${String(e).slice(0, 200)}`);
    return { status: 0, text: "" };
  }
}

const anth = { "x-api-key": key, "anthropic-version": "2023-06-01" };
const oai = { authorization: "Bearer " + key };

(async () => {
  for (const model of ["prime-v1", "prime-v1-flash", "prime-nolimit"]) {
    await probe(`anthropic ${model}`, "/v1/messages",
      { model, max_tokens: 60, messages: [{ role: "user", content: "Reply with exactly: GATEWAY OK" }] }, anth);
  }
  await probe("openai prime-v1", "/v1/chat/completions",
    { model: "prime-v1", max_tokens: 60, messages: [{ role: "user", content: "Reply with exactly: GATEWAY OK" }] }, oai);
  // vision: is prime-vision a text-vision chat model?
  const img = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8AARIQBEwMDAwMDAwA0DQEDpM3jXAAAAABJRU5ErkJggg==", "base64");
  await probe("anthropic prime-vision text", "/v1/messages",
    { model: "prime-vision", max_tokens: 60, messages: [{ role: "user", content: "Say OK" }] }, anth);
  await probe("anthropic prime-vision image", "/v1/messages",
    { model: "prime-vision", max_tokens: 100, messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: "image/png", data: img.toString("base64") } },
      { type: "text", text: "What color dominates this 10x10 png? One word." }] }] }, anth);
  // video via gateway? try common shapes
  await probe("openai images prime-vision", "/v1/images/generations",
    { model: "prime-vision", prompt: "a red apple on a table", size: "1024x1024" }, oai);
  await probe("openai images prime-nolimit", "/v1/images/generations",
    { model: "prime-nolimit", prompt: "a red apple on a table", size: "1024x1024" }, oai);
})();
