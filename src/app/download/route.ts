import { NextResponse } from "next/server";
import { getDesktopReleaseConfig } from "../../lib/desktopRelease";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { driveUrl } = getDesktopReleaseConfig();
  if (!driveUrl) {
    return NextResponse.json(
      { ok: false, error: "Desktop installer not configured yet" },
      { status: 404 }
    );
  }
  return NextResponse.redirect(driveUrl, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function HEAD() {
  return GET();
}
