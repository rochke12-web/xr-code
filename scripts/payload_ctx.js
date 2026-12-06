// extract readable context around marker strings in the decoded payload
const fs = require("fs");
const html = fs.readFileSync("/tmp/payload.html", "utf8");
const MARK = process.argv[2] || "xrDriveHeaders";
const WIN = 450;
let idx = 0, n = 0;
while ((idx = html.indexOf(MARK, idx)) !== -1 && n < 6) {
  console.log(`--- @${idx}:`);
  console.log(html.slice(Math.max(0, idx - WIN), idx + WIN).replace(/\s+/g, " "));
  console.log();
  idx += MARK.length; n++;
}
if (!n) console.log("NOT FOUND:", MARK);
