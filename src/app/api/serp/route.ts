import { NextResponse } from "next/server";
import { runSerp, serpPaste } from "../../../lib/serp";

// GET /api/serp?q=<query> — the exact-Google lane. Hosts without chromium
// (Vercel, the FC brain) forward here exactly like the video brain forwards
// its film jobs: the 24/7 mirror renders google.com with headless chromium
// and returns Google's own answer text + ranked results, verbatim.
//   ?paste=1 → the ready-to-ship QnA paste instead of raw items
export const maxDuration = 60;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") || "").trim();
  if (!q || q.length > 300) {
    return NextResponse.json({ ok: false, error: "bad q" }, { status: 400 });
  }
  // server-to-server forwards ride x-xr-via (mirrors the video lane); browsers
  // of the app carry cookies — anything else has no business scraping Google
  // through this host
  const via = req.headers.get("x-xr-via");
  const hasCookie = !!req.headers.get("cookie");
  if (!via && !hasCookie) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const out = await runSerp(q);
  if (url.searchParams.get("paste") === "1") {
    return NextResponse.json(
      { ...out, paste: out.ok ? serpPaste(q, out) : "" },
      { headers: { "cache-control": "no-store" } }
    );
  }
  return NextResponse.json(out, { headers: { "cache-control": "no-store" } });
}
