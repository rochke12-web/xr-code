// One poll per call for a video job ticket created by /api/chat (video mode).
// The client drives the cadence (every 6s); each request here stays ≤10s so a
// multi-minute render can never hit Vercel's 60s function kill (which is what
// produced the old "busy · retrying…" loops). Members-only: the ticket rides
// the verified Google session, and the daily video count lands on SUCCESS.
import { NextResponse } from "next/server";
import { verifyRequest } from "@/lib/request-auth";
import { pollVideoGen } from "@/lib/videogen";
import { storyBrainPoll, storyBrainCount, MIRROR_BASE } from "@/lib/video-brain";
import { ON_VERCEL } from "@/lib/asset-store";

export async function GET(req: Request) {
  const v = await verifyRequest(req);
  if (!v.ok || !v.uid)
    return NextResponse.json({ ok: false, error: "auth" }, { status: 401 });
  const tid = new URL(req.url).searchParams.get("tid") || "";
  if (!/^[A-Za-z0-9_-]{6,120}$/.test(tid))
    return NextResponse.json({ ok: false, error: "bad ticket" }, { status: 400 });
  // story-brain tickets (sb-*) — the film lives on the mirror box's disk.
  // On the mirror it resolves locally; on Vercel the local store is always
  // empty (Vercel's FS is ephemeral) so the poll proxies to the mirror's
  // /api/video-status — the same forward /api/video's poll uses.
  if (tid.startsWith("sb-")) {
    if (ON_VERCEL) {
      const pr = await fetch(`${MIRROR_BASE}/api/video-status?tid=${encodeURIComponent(tid)}`, {
        headers: { cookie: req.headers.get("cookie") || "" },
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      const pj = pr ? (await pr.json().catch(() => null)) as Record<string, unknown> | null : null;
      if (pj?.url) return NextResponse.json({ ok: true, done: true, url: pj.url, cover: pj.cover, engine: "story-brain" });
      if (pj?.failed || pj?.error) return NextResponse.json({ ok: true, failed: true, error: pj?.error || "render failed — film again in a minute", engine: "story-brain" });
      return NextResponse.json({ ok: true, pending: true, tid, engine: "story-brain" });
    }
    const r = await storyBrainPoll(tid, v.uid);
    if (r.done && r.url) await storyBrainCount(v.uid);
    return NextResponse.json({ ok: true, ...r });
  }
  const r = await pollVideoGen(tid, v.uid);
  return NextResponse.json({ ok: true, ...r });
}
