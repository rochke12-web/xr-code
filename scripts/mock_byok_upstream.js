#!/usr/bin/env node
// BYOK e2e mock upstream — speaks BOTH wire protocols on one port so the
// vault transports can be verified without burning real provider quotas:
//   POST /v1/chat/completions  (openai transport)    → MOCK-OPENAI <model>
//   POST /v1/messages          (anthropic transport) → MOCK-ANTHROPIC <model>
// Every hit is logged to /tmp/mock_byok.log (endpoint, model, header presence).
const http = require("http");
const fs = require("fs");
const LOG = "/tmp/mock_byok.log";
fs.writeFileSync(LOG, "");
const log = (s) => fs.appendFileSync(LOG, s + "\n");

http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let j = {};
    try { j = JSON.parse(body || "{}"); } catch {}
    const model = j.model || "?";
    if (req.url.endsWith("/chat/completions")) {
      const auth = req.headers.authorization || "";
      log(`OPENAI-TRANSPORT model=${model} bearer=${auth ? auth.slice(0, 12) + "…" : "MISSING"}`);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: `MOCK-OPENAI model=${model}` } }] }));
    } else if (req.url.endsWith("/messages")) {
      const xkey = req.headers["x-api-key"] || "";
      const ver = req.headers["anthropic-version"] || "";
      const sys = String(j.system || "").slice(0, 40);
      log(`ANTHROPIC-TRANSPORT model=${model} xapikey=${xkey ? "present" : "MISSING"} ver=${ver || "MISSING"} sys="${sys}"`);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ content: [{ type: "text", text: `MOCK-ANTHROPIC model=${model}` }] }));
    } else {
      res.writeHead(404).end();
    }
  });
}).listen(3100, () => console.log("mock upstream on :3100"));
