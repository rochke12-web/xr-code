import { NextResponse } from "next/server";
import { verifiedGoogleSession } from "@/lib/firebase-server";
import { spaceGet, safeChatId, safeName } from "@/lib/space-store";

// GET /api/space/get?chatId=…&name=… — stream one file back out of the chat's
// workspace. Session-gated: only the account that owns the chat can download.
// Drive-backed files redirect to the Drive download link (reader-anyoneWithLink
// was set at upload; the file lives in the user's own Drive).
export async function GET(req: Request) {
  const u = await verifiedGoogleSession(req);
  if (!u) return NextResponse.json({ ok: false, error: "auth" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const chatId = safeChatId(sp.get("chatId") || "");
  const name = safeName(sp.get("name") || "");
  if (!chatId || !name) return NextResponse.json({ ok: false, error: "bad id" }, { status: 400 });
  try {
    const r = await spaceGet(u.uid, chatId, name);
    if (!r) return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
    if (r.redirect) return NextResponse.redirect(r.redirect, 302);
    return new NextResponse(new Uint8Array(r.buf!), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String((e as Error)?.message || e).slice(0, 120) }, { status: 503 });
  }
}
