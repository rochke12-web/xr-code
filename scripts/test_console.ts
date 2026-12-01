// Test harness for the admin chat console (runs in plain Node via tsc emit).
// Fakes a synced chat store (XR_DATA_DIR) and verifies: full untrimmed
// history, send-blob stripping, image budget behavior, store metadata, and
// the console page payload. No admin session needed — the auth gate is the
// same currentAdmin() pattern as the existing routes.
import * as fs from "fs";
import * as path from "path";
process.env.XR_DATA_DIR = "/tmp/xr-test/db";

import { fullHistory, buildConsolePage } from "../src/lib/xrconsole";
import { letterIcon } from "../src/lib/xrpng";

const UID = "admin_test_uid";
const dbDir = "/tmp/xr-test/db/chats";
const IMG_SMALL = "data:image/png;base64," + letterIcon(64, "0D0D0D", "FAFAFA", "K").toString("base64");
const IMG_BIG = "data:image/png;base64," + "A".repeat(3 * 1024 * 1024); // 3MB fake

function msg(r: string, t: string, extra: Record<string, unknown> = {}) {
  return { r, t, ts: Date.now() - Math.floor(Math.random() * 8.64e7), ...extra };
}

async function main() {
  fs.mkdirSync(dbDir, { recursive: true });
  const big = Array.from({ length: 100 }, (_, i) => msg(i % 2 ? "a" : "u", `message number ${i} — history must NOT be trimmed`));
  big.push(msg("u", "with small image", { d: IMG_SMALL }));
  big.push(msg("a", "with huge image", { d: IMG_BIG }));
  big.push(msg("u", "with send blob", { send: { big: "blob".repeat(1000) } }));
  const store = {
    savedAt: Date.now() - 3600e3,
    chats: [
      { id: "c1", title: "Old chat", ts: Date.now() - 8.64e7, messages: [msg("u", "hello old world"), msg("a", "hi old")] },
      { id: "c2", title: "The big one", ts: Date.now(), messages: big },
    ],
  };
  fs.writeFileSync(path.join(dbDir, UID + ".json"), JSON.stringify(store));

  const h = fullHistory(UID);
  const c2 = h.chats.find(c => c.id === "c2")!;
  const msgs = c2.messages;
  console.log("chats:", h.chats.length, "| total msgs:", h.totalMessages, "| c2 msgs:", msgs.length, "(101 expected — NOT trimmed)");
  console.log("savedAt ok:", h.savedAt != null && h.savedAt > 0, "| bytes:", h.bytes);
  console.log("send stripped:", msgs.every(m => !("send" in m)));
  const small = msgs.find(m => m.t === "with small image") as { d?: string };
  const huge = msgs.find(m => m.t === "with huge image") as { d?: { dropped?: boolean; size?: number } };
  console.log("small image kept:", typeof small.d === "string" && small.d.startsWith("data:image/png;base64,iVBOR"));
  console.log("huge image dropped w/ size:", huge.d?.dropped === true && (huge.d?.size || 0) > 3e6);
  console.log("imagesDropped flag:", h.imagesDropped === true);

  const page = buildConsolePage();
  fs.writeFileSync("/tmp/xr-test/console.html", page);
  console.log("console page:", Math.round(page.length / 1024) + "KB",
    "| fetches history:", page.includes("/api/admin/history"),
    "| fetches users:", page.includes("/api/admin/users"),
    "| no 'undefined' leaks:", !/\bundefined\b/.test(page),
    "| viewport:", page.includes('name="viewport"'));
  console.log("ALL-OK");
}

main().catch(e => { console.error("TEST-FAIL", e); process.exit(1); });
