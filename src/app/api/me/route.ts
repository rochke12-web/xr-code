import { NextResponse } from 'next/server';
import { verifiedGoogleSession } from '@/lib/firebase-server';
import { currentAdmin } from '@/lib/admin';
import { getUsage, DAILY_TOKEN_LIMIT } from '@/lib/xrstore';

// GET /api/me — the one call the top-bar status pill needs: who is signed in,
// which tier they hold (guest / member / admin / master) and today's usage.
// The tier is ALWAYS server-verified from the session cookie + the xrAdmins
// registry — the UI never decides a role on its own.
export async function GET(req: Request) {
  const user = await verifiedGoogleSession(req);
  if (!user) return NextResponse.json({ authenticated: false, tier: 'guest' }, { headers: { 'Cache-Control': 'no-store' } });
  const a = await currentAdmin(req);
  const tier = a ? (a.role === 'master' ? 'master' : 'admin') : 'member';
  // token ledger for today (resets 00:00 UTC) — the pill's "n / limit" counter
  let usage: { used: number; limit: number; day: string } | null = null;
  try {
    const u = getUsage(user.uid);
    usage = { used: u.tokens, limit: DAILY_TOKEN_LIMIT, day: u.day };
  } catch { /* ledger hiccup — pill shows a dash instead of a count */ }
  return NextResponse.json(
    { authenticated: true, email: user.email, name: user.name || null, tier, usage },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
