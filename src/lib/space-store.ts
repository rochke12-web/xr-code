import "server-only";
import fs from "fs";
import path from "path";
import { ON_VERCEL, saveAssetBytes, loadAssetBytes } from "./asset-store";
import { firebaseDb } from "./firebase-server";
import { subdir } from "./xrstore";

// ---------- per-chat space: a 128MB workspace for every chat ----------
// The "arenas sandbox" storage the master asked for. Every chat owns a
// workspace (128MB) that holds the files a chat accumulates — big user
// attachments, AI-produced files — so they survive reloads and cold starts
// and stay downloadable forever. Three backends, picked per request:
//   · SANDBOX  — writable host (mirror / standalone BRAIN): plain files under
//                db/space/<uid>/<chatId>/. Fast, persistent, no setup.
//   · DRIVE    — the user's own Google Drive, 15GB free: one folder per chat
//                named "XR-Code — <chat title>" (the chat heading IS the
//                folder name), files uploaded with the user's drive.file
//                access token, reader-anyoneWithLink so downloads never need
//                the token again. Nothing else in the Drive is reachable.
//   · CLOUD    — Firestore chunked bytes (the fixed asset-store) + an index
//                doc for quota. The no-setup Vercel fallback.
// Quota is enforced per chat across all backends.

export const SPACE_CAP = 128 * 1024 * 1024; // 128MB per chat

export type SpaceFile = { name: string; url: string; size: number; ts: number };
export type SpaceInfo = { backend: "sandbox" | "drive" | "cloud"; files: SpaceFile[]; used: number; cap: number };

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,100}$/;
const CHAT_RE = /^[A-Za-z0-9_-]{1,80}$/;

// strict file names — no traversal, no junk
export function safeName(name: string): string | null {
  return NAME_RE.test(name) ? name : null;
}
export function safeChatId(id: string): string | null {
  return CHAT_RE.test(id) ? id : null;
}

// ---------- SANDBOX backend ----------
function spaceDir(uid: string, chatId: string): string | null {
  if (ON_VERCEL) return null; // serverless FS is disposable — never sandbox there
  const id = safeChatId(chatId);
  if (!id) return null;
  try {
    const dir = path.join(subdir("space"), uid, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
  } catch {
    return null;
  }
}

function dirUsed(dir: string): number {
  try {
    return fs.readdirSync(dir).reduce((a, f) => {
      try { return a + fs.statSync(path.join(dir, f)).size; } catch { return a; }
    }, 0);
  } catch {
    return 0;
  }
}

// ---------- DRIVE backend (user's own Google Drive) ----------
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UP = "https://www.googleapis.com/upload/drive/v3";

async function driveFolder(token: string, title: string): Promise<string | null> {
  const name = "XR-Code — " + String(title || "Chat").slice(0, 80).replace(/[\\/*?"<>:|]/g, " ").trim();
  try {
    const q = encodeURIComponent(`name='${name.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const s = await fetch(`${DRIVE_API}/files?q=${q}&fields=files(id)&pageSize=1`, { headers: { Authorization: `Bearer ${token}` } });
    if (s.ok) {
      const j = (await s.json()) as { files?: { id: string }[] };
      if (j.files?.length) return j.files[0].id;
    }
    const c = await fetch(`${DRIVE_API}/files`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder" }),
    });
    if (!c.ok) return null;
    return ((await c.json()) as { id: string }).id;
  } catch {
    return null;
  }
}

async function driveUpload(token: string, folderId: string, name: string, buf: Buffer): Promise<{ id: string; link: string } | null> {
  try {
    const meta = JSON.stringify({ name, parents: [folderId] });
    let res: Response;
    if (buf.length <= 5 * 1024 * 1024) {
      const boundary = "xrxr" + Date.now().toString(36);
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
        buf,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      res = await fetch(`${DRIVE_UP}/files?uploadType=multipart&fields=id,webContentLink`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
        body: new Uint8Array(body),
      });
    } else {
      // resumable for anything over the 5MB multipart cap
      const init = await fetch(`${DRIVE_UP}/files?uploadType=resumable&fields=id,webContentLink`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "application/octet-stream",
          "X-Upload-Content-Length": String(buf.length),
        },
        body: meta,
      });
      const loc = init.headers.get("location");
      if (!init.ok || !loc) return null;
      res = await fetch(loc, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array(buf) });
    }
    if (!res.ok) return null;
    const j = (await res.json()) as { id: string; webContentLink?: string };
    // reader-anyoneWithLink — downloads then work without the token around
    await fetch(`${DRIVE_API}/files/${j.id}/permissions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ role: "reader", type: "anyone" }),
    }).catch(() => {});
    return { id: j.id, link: j.webContentLink || `https://drive.google.com/uc?export=download&id=${j.id}` };
  } catch {
    return null;
  }
}

// ---------- generated-artifact saves (exe / zip / file / xlsx / pptx …) ----------
// Chat BUILDS land in the user's own Drive too — one "XR-Code Builds" folder,
// the same drive.file-reachable space as the per-chat folders. The bytes are
// already in hand where the factory produced them, so this is one multipart
// PUT on the token the browser carries. Failure stays silent: the chat's own
// download card always exists, Drive is the bonus copy.
const GEN_FOLDER = "Builds";
const genFolderCache = new Map<string, string>(); // token → folder id (token lives ~1h)

export async function driveSaveGenerated(token: string, name: string, buf: Buffer): Promise<string | null> {
  try {
    if (!token || !buf?.length || buf.length > 60 * 1024 * 1024) return null;
    let folder = genFolderCache.get(token) || null;
    if (!folder) {
      folder = await driveFolder(token, GEN_FOLDER);
      if (folder) genFolderCache.set(token, folder);
    }
    if (!folder) return null;
    const clean = safeName(name) || "xr-code-file";
    const up = await driveUpload(token, folder, clean, buf);
    return up?.link || null;
  } catch {
    return null;
  }
}

// ---------- index doc (cloud + drive backends) ----------
// xrSpaces/<uid>__<chatId> — { backend, folderId, files: [{name,url,size,ts}], used }
type Index = { backend?: string; folderId?: string; files?: SpaceFile[]; used?: number };

async function getIndex(uid: string, chatId: string): Promise<Index> {
  try {
    const s = await firebaseDb().collection("xrSpaces").doc(`${uid}__${chatId}`).get();
    return (s.data() || {}) as Index;
  } catch {
    return {};
  }
}
async function putIndex(uid: string, chatId: string, idx: Index): Promise<void> {
  await firebaseDb().collection("xrSpaces").doc(`${uid}__${chatId}`).set(idx);
}

// ---------- public API ----------
export async function spacePut(
  uid: string,
  chatId: string,
  name: string,
  buf: Buffer,
  opts: { title?: string; driveToken?: string } = {},
): Promise<{ ok: boolean; url?: string; size?: number; backend?: string; error?: string }> {
  const n = safeName(name);
  if (!n) return { ok: false, error: "bad name" };

  // 1 — sandbox on writable hosts (mirror + BRAIN server)
  const dir = spaceDir(uid, chatId);
  if (dir) {
    try {
      if (dirUsed(dir) + buf.length > SPACE_CAP) return { ok: false, error: "space full — 128MB per chat" };
      fs.writeFileSync(path.join(dir, n), buf);
      return { ok: true, url: `/api/space/get?chatId=${encodeURIComponent(chatId)}&name=${encodeURIComponent(n)}`, size: buf.length, backend: "sandbox" };
    } catch {
      /* fall through to cloud */
    }
  }

  // 2 — the user's own Google Drive when they connected one
  if (opts.driveToken) {
    const idx = await getIndex(uid, chatId);
    if ((idx.used || 0) + buf.length > SPACE_CAP) return { ok: false, error: "space full — 128MB per chat" };
    const folder = idx.folderId || (await driveFolder(opts.driveToken, opts.title || "Chat"));
    if (folder) {
      const up = await driveUpload(opts.driveToken, folder, n, buf);
      if (up) {
        const files = (idx.files || []).filter(f => f.name !== n).concat({ name: n, url: up.link, size: buf.length, ts: Date.now() });
        await putIndex(uid, chatId, { backend: "drive", folderId: folder, files, used: files.reduce((a, f) => a + f.size, 0) });
        return { ok: true, url: up.link, size: buf.length, backend: "drive" };
      }
    }
    // Drive failed → fall through to cloud
  }

  // 3 — chunked cloud store (fixed asset-store: grouped commits, no 10MiB batch bomb)
  const idx = await getIndex(uid, chatId);
  if ((idx.used || 0) + buf.length > SPACE_CAP) return { ok: false, error: "space full — 128MB per chat" };
  const url = await saveAssetBytes(buf, "application/octet-stream", n);
  if (!url) return { ok: false, error: "store unavailable" };
  const files = (idx.files || []).filter(f => f.name !== n).concat({ name: n, url, size: buf.length, ts: Date.now() });
  await putIndex(uid, chatId, { backend: "cloud", files, used: files.reduce((a, f) => a + f.size, 0) });
  return { ok: true, url, size: buf.length, backend: "cloud" };
}

export async function spaceGet(uid: string, chatId: string, name: string): Promise<{ buf?: Buffer; redirect?: string } | null> {
  const n = safeName(name);
  if (!n) return null;
  const dir = spaceDir(uid, chatId);
  if (dir) {
    try {
      const file = path.resolve(dir, n);
      if (!file.startsWith(path.resolve(dir))) return null;
      return { buf: fs.readFileSync(file) };
    } catch {
      return null;
    }
  }
  const idx = await getIndex(uid, chatId);
  const f = (idx.files || []).find(x => x.name === n);
  if (!f) return null;
  // drive links are direct downloads (reader-anyoneWithLink was set at upload)
  if (/drive\.google\.com|googleusercontent\.com/.test(f.url)) return { redirect: f.url };
  const id = f.url.split("/").pop() || "";
  const stored = await loadAssetBytes(id.replace(/__.*$/, "") + (f.url.includes("__") ? "__" + n : ""));
  return stored ? { buf: stored.buf } : null;
}

export async function spaceList(uid: string, chatId: string): Promise<SpaceInfo> {
  const dir = spaceDir(uid, chatId);
  if (dir) {
    const files: SpaceFile[] = [];
    try {
      for (const f of fs.readdirSync(dir)) {
        try {
          const st = fs.statSync(path.join(dir, f));
          files.push({ name: f, url: `/api/space/get?chatId=${encodeURIComponent(chatId)}&name=${encodeURIComponent(f)}`, size: st.size, ts: st.mtimeMs });
        } catch { /* skip */ }
      }
    } catch { /* empty */ }
    return { backend: "sandbox", files, used: files.reduce((a, f) => a + f.size, 0), cap: SPACE_CAP };
  }
  const idx = await getIndex(uid, chatId);
  const files = (idx.files || []).slice();
  return { backend: (idx.backend as SpaceInfo["backend"]) || "cloud", files, used: files.reduce((a, f) => a + f.size, 0), cap: SPACE_CAP };
}

export async function spaceDelete(uid: string, chatId: string, name: string): Promise<{ ok: boolean; error?: string }> {
  const n = safeName(name);
  if (!n) return { ok: false, error: "bad name" };
  const dir = spaceDir(uid, chatId);
  if (dir) {
    try { fs.unlinkSync(path.join(dir, n)); return { ok: true }; } catch { return { ok: false, error: "not found" }; }
  }
  const idx = await getIndex(uid, chatId);
  const files = (idx.files || []).filter(f => f.name !== n);
  await putIndex(uid, chatId, { ...idx, files, used: files.reduce((a, f) => a + f.size, 0) });
  return { ok: true };
}

export function spaceBackend(): "sandbox" | "cloud" {
  return ON_VERCEL ? "cloud" : "sandbox";
}
