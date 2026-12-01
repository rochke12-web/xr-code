import { NextResponse } from "next/server";
import { verifiedGoogleSession } from "@/lib/firebase-server";
import { spacePut, spaceList, spaceDelete, spaceBackend, safeChatId, SPACE_CAP } from "@/lib/space-store";

// ---------- /api/space — the 128MB per-chat workspace ----------
// POST { op:'put', chatId, title, name, data(b64) }   → { ok, url, size, backend }
// POST { op:'delete', chatId, name }                  → { ok }
// GET  ?op=list&chatId=…                              → { backend, files, used, cap }
// GET  ?op=status                                     → { backend, cap }
// All ops require the verified Google session; every account only ever
// touches its own workspace (uid is the storage key, like the chat store).
const MAX_BODY_B64 = Math.floor(SPACE_CAP * 1.4); // base64 of the cap + slack

export async function GET(req: Request) {
  const u = await verifiedGoogleSession(req);
  if (!u) return NextResponse.json({ ok: false, error: "auth" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const op = sp.get("op") || "list";
  if (op === "status") {
    return NextResponse.json({ ok: true, backend: spaceBackend(), cap: SPACE_CAP }, { headers: { "Cache-Control": "no-store" } });
  }
  const chatId = safeChatId(sp.get("chatId") || "");
  if (!chatId) return NextResponse.json({ ok: false, error: "bad chatId" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await spaceList(u.uid, chatId)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String((e as Error)?.message || e).slice(0, 120) }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const u = await verifiedGoogleSession(req);
  if (!u) return NextResponse.json({ ok: false, error: "auth" }, { status: 401 });
  let body: { op?: string; chatId?: string; title?: string; name?: string; data?: string } | null = null;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad body" }, { status: 400 });
  }
  const chatId = safeChatId(String(body?.chatId || ""));
  if (!chatId) return NextResponse.json({ ok: false, error: "bad chatId" }, { status: 400 });
  try {
    if (body?.op === "delete") {
      const d = await spaceDelete(u.uid, chatId, String(body?.name || ""));
      return NextResponse.json({ ok: d.ok, error: d.error });
    }
    // put
    const data = String(body?.data || "");
    if (!data || data.length > MAX_BODY_B64) return NextResponse.json({ ok: false, error: "bad data" }, { status: 400 });
    const b64 = data.includes(",") ? data.slice(data.indexOf(",") + 1) : data; // accept data URLs raw
    const buf = Buffer.from(b64, "base64");
    if (!buf.length) return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
    const driveToken = req.headers.get("x-xr-drive-token") || undefined;
    const r = await spacePut(u.uid, chatId, String(body?.name || ""), buf, { title: body?.title, driveToken });
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String((e as Error)?.message || e).slice(0, 120) }, { status: 503 });
  }
}
