import { NextResponse } from 'next/server';
import { currentAdmin } from '@/lib/admin';
import { fullHistory } from '@/lib/xrconsole';

// GET /api/admin/history?uid=<firebase uid> — the WHOLE synced chat history of
// an account (the old /api/admin/chats trimmed to 40x40; the master asked for
// everything). Read-only: image attachment previews ride along within a 14MB
// budget, `send` blobs never leave the server. Works for offline accounts —
// anything the account ever synced to this server is served.
export async function GET(req: Request) {
  const a = await currentAdmin(req);
  if (!a) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const uid = new URL(req.url).searchParams.get('uid') || '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid))
    return NextResponse.json({ error: 'bad uid' }, { status: 400 });
  try {
    const h = await fullHistory(uid);
    return NextResponse.json(h, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: 'unavailable: ' + String(e).slice(0, 120) }, { status: 503 });
  }
}
