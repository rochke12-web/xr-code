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
    return new NextResponse(
      '<!doctype html><html><body style="background:#0a0a0a;color:#888;font:14px system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">admin access only — sign in to XR-Code as the master or an added admin, then reopen this window.</body></html>',
      { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
    );
  }
  return new NextResponse(buildConsolePage(), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
