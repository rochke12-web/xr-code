import "server-only";
import { ON_VERCEL } from "./asset-store";
import { firebaseDb } from "./firebase-server";
import { readChats, writeChats, hasLocalChats, chatsMeta, sanitizeChats } from "./xrstore";

// ---------- hybrid cloud chat store ----------
// The file store (db/chats/<uid>.json) is perfect on writable hosts — the
// mirror, the standalone BRAIN server. On Vercel the serverless FS is
// read-only outside /tmp, so xrstore silently degraded there: every chat sync
// landed in a lambda's disposable /tmp, cold starts wiped accounts, syncs
// 400'd, and the admin console read empty history for every offline user.
// This layer picks the backend once:
//   · writable host (not Vercel) → the plain file store, unchanged
//   · Vercel → Firestore: one meta doc per account (xrChatStores/<uid>:
//     savedAt + chat order) and one doc per chat (xrChatStores/<uid>/chats/
//     <chatId>, JSON ≤ 850KB — messages trimmed newest-first until it fits)
// Everything downstream (sync API, admin console, history reader) goes through
// these async functions and never knows which backend answered.

type Chat = Record<string, unknown>;
const MAX_CHAT_DOC = 850_000; // chars of JSON per chat doc — under the 1MiB cap

function fsCol(uid: string) {
  return firebaseDb().collection("xrChatStores").doc(uid).collection("chats");
}

// trim one chat's JSON until it fits a Firestore doc — newest messages win
function fitChat(c: Chat): { blob: string; dropped: number } {
  const msgs = Array.isArray(c.messages) ? (c.messages as Chat[]) : [];
  const rest: Chat = { ...c, messages: undefined };
  let dropped = 0;
  let n = msgs.length;
  for (;;) {
    const body: Chat = { ...rest, messages: msgs.slice(msgs.length - n) };
    const blob = JSON.stringify(body);
    if (blob.length <= MAX_CHAT_DOC || n <= 20) return { blob, dropped };
    n = Math.floor(n * 0.8);
    dropped = msgs.length - n;
  }
}

async function fsLoad(uid: string): Promise<Chat[]> {
  const meta = await firebaseDb().collection("xrChatStores").doc(uid).get();
  if (!meta.exists) return [];
  const order = Array.isArray(meta.data()?.order) ? (meta.data()!.order as string[]) : [];
  if (!order.length) return [];
  const snaps = await Promise.all(order.map(id => fsCol(uid).doc(id).get()));
  const out: Chat[] = [];
  order.forEach((id, i) => {
    const s = snaps[i];
    if (!s.exists) return;
    try {
      const chat = JSON.parse(String(s.data()?.blob || "")) as Chat;
      chat.id = id;
      out.push(chat);
    } catch { /* skip a corrupt doc, keep the rest */ }
  });
  return out;
}

async function fsSave(uid: string, chats: unknown): Promise<{ ok: boolean; savedAt?: number; error?: string }> {
  try {
    const clean = sanitizeChats(chats) as Chat[];
    const ids = clean.map(c => String(c.id));
    const col = fsCol(uid);
    // remove chats the device no longer has (same semantics as the file store)
    const existing = await col.listDocuments();
    await Promise.all(existing.filter(d => !ids.includes(d.id)).map(d => d.delete()));
    // upsert every chat (docs are independent — no batch payload limit applies)
    let bytes = 0;
    await Promise.all(clean.map(c => {
      const { blob } = fitChat(c);
      bytes += blob.length;
      return col.doc(String(c.id)).set({ blob });
    }));
    await firebaseDb().collection("xrChatStores").doc(uid).set({ savedAt: Date.now(), order: ids, bytes, chats: ids.length });
    return { ok: true, savedAt: Date.now() };
  } catch (e) {
    return { ok: false, error: "firestore: " + String((e as Error)?.message || e).slice(0, 120) };
  }
}

// the async facade every caller uses
export async function loadChats(uid: string): Promise<unknown[]> {
  if (ON_VERCEL) {
    try { return await fsLoad(uid); } catch { return []; }
  }
  return readChats(uid);
}

export async function saveChats(uid: string, chats: unknown): Promise<{ ok: boolean; savedAt?: number; error?: string }> {
  if (ON_VERCEL) return fsSave(uid, chats);
  return writeChats(uid, chats);
}

export async function hasChats(uid: string): Promise<boolean> {
  if (ON_VERCEL) {
    try { return (await firebaseDb().collection("xrChatStores").doc(uid).get()).exists; } catch { return false; }
  }
  return hasLocalChats(uid);
}

export async function storeMeta(uid: string): Promise<{ savedAt: number | null; bytes: number }> {
  if (ON_VERCEL) {
    try {
      const s = await firebaseDb().collection("xrChatStores").doc(uid).get();
      const d = s.data();
      return { savedAt: typeof d?.savedAt === "number" ? d.savedAt : null, bytes: typeof d?.bytes === "number" ? d.bytes : 0 };
    } catch { return { savedAt: null, bytes: 0 }; }
  }
  return chatsMeta(uid);
}
