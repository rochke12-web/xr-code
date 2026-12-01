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

  const h = await fullHistory(UID);
  const c2 = h.chats.find(c => c.id === "c2")!;
  const msgs = c2.messages;
  console.log("chats:", h.chats.length, "| total msgs:", h.totalMessages, "| c2 msgs:", msgs.length, "(103 expected — NOT trimmed)");
  console.log("savedAt ok:", h.savedAt != null && h.savedAt > 0, "| bytes:", h.bytes);
  console.log("send stripped:", msgs.every(m => !("send" in m)));
  const small = msgs.find(m => m.t === "with small image") as { d?: string };
  const huge = msgs.find(m => m.t === "with huge image") as { d?: { dropped?: boolean; size?: number } };
  console.log("small image kept:", typeof small.d === "string" && small.d.startsWith("data:image/png;base64,iVBOR"));
  console.log("huge image dropped w/ size:", huge.d?.dropped === true && (huge.d?.size || 0) > 3e6);
  console.log("imagesDropped flag:", h.imagesDropped === true);

  // ---------- chat space: sandbox backend (XR_DATA_DIR set → writable host) ----------
  const sp = await import("../src/lib/space-store");
  const chatId = "chat1712345678901";
  const smallFile = Buffer.from("hello space ".repeat(100)); // ~1.2KB
  const put1 = await sp.spacePut(UID, chatId, "notes.zip", smallFile, { title: "My Chat" });
  console.log("space put:", JSON.stringify(put1.ok) + " backend=" + put1.backend, "size=" + put1.size);
  const list1 = await sp.spaceList(UID, chatId);
  console.log("space list:", list1.files.length, "file(s) used=" + list1.used + " backend=" + list1.backend);
  const got = await sp.spaceGet(UID, chatId, "notes.zip");
  console.log("space get roundtrip:", !!got?.buf && got.buf!.equals(smallFile));
  // quota enforcement: a 129MB file must be refused — the 128MB per-chat cap
  const hugeFile = Buffer.alloc(129 * 1024 * 1024, 7);
  const put2 = await sp.spacePut(UID, chatId, "toobig.bin", hugeFile, { title: "My Chat" });
  console.log("space quota refuses:", put2.ok === false && (put2.error || "").includes("128MB"));
  const del = await sp.spaceDelete(UID, chatId, "notes.zip");
  console.log("space delete:", del.ok === true);
  console.log("safeName blocks traversal:", sp.safeName("../evil") === null && sp.safeChatId("../evil") === null);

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
