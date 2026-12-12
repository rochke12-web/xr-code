import { NextResponse } from "next/server";

// lightweight liveness probe — no model call, safe to hit every few seconds.
// BUILD_STAMP is bumped by hand with every deploy so the deploy queue's
// "pending build" state is observable from the outside (which of Vercel and
// the mirror space is still serving the previous build).
const BUILD_STAMP = "drive2-repair2";

export async function GET() {
  return NextResponse.json({ ok: true, ts: Date.now(), build: BUILD_STAMP });
}
