import { NextResponse } from 'next/server';
import { currentAdmin } from '@/lib/admin';
import { buildConsolePage } from '@/lib/xrconsole';

// GET /api/admin/console — the admin chat console as a STANDALONE page, meant
// to be opened in its own browser tab/window (window.open from the master
// panel, or bookmarked directly). Lists every account that ever signed in —
// online and offline — and reads any account's full synced history in the
// same window. Admin-session-gated; the page itself is harmless (data loads
// re-verify the session server-side).
export async function GET(req: Request) {
  const a = await currentAdmin(req);
  if (!a) {
    // not signed in (or not an admin) — give the visitor a way back to the
    // app to sign in, then they can reopen this window
    return new NextResponse(
      `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>XR-Code · chat console</title></head>` +
      `<body style="background:#0a0a0a;color:#888;font:14px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:20px">` +
      `<div><div style="font-size:40px;margin-bottom:12px">🔐</div>` +
      `<div style="color:#fafafa;font-size:17px;margin-bottom:8px">Admin access only</div>` +
      `<div style="max-width:420px;margin-bottom:18px">Sign in to XR-Code as the master (rochke12@gmail.com) or an added admin, then reopen this window to read every account's chats.</div>` +
      `<a href="/" style="display:inline-block;background:#fafafa;color:#0a0a0a;border-radius:10px;padding:10px 22px;text-decoration:none;font-weight:600">Open XR-Code &amp; sign in</a>` +
      `<div style="margin-top:14px;font-size:12px;color:#555">Already signed in? <a href="javascript:void(0)" onclick="location.reload()" style="color:#888">Reload this window</a></div></div></body></html>`,
      { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
    );
  }
  return new NextResponse(buildConsolePage(), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
