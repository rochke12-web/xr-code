import { NextResponse } from "next/server";
import { getDesktopReleaseConfig } from "../../../lib/desktopRelease";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ file: string }> }
) {
  const { file } = await params;
  const fileParam = String(file || "").replace(/^\/+/, "");
  const { version, sha512, size, notes, releaseDate, driveUrl, setupName } = getDesktopReleaseConfig();

  if (fileParam === "info.json") {
    return NextResponse.json(
      {
        ok: true,
        latestVersion: version,
        releaseNotes: notes,
        releaseDate,
        configured: Boolean(driveUrl),
        downloadUrl: driveUrl ? `https://xr-code.vercel.app/updates/${setupName}` : "",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  if (fileParam === "latest.yml") {
    if (!driveUrl || !sha512 || !size) {
      return new NextResponse("No update manifest published yet.", { status: 404 });
    }
    const yaml = [
      `version: ${version}`,
      `files:`,
      `  - url: ${setupName}`,
      `    sha512: ${sha512}`,
      `    size: ${size}`,
      `path: ${setupName}`,
      `sha512: ${sha512}`,
      `releaseDate: '${releaseDate}'`,
      notes ? `releaseNotes: ${JSON.stringify(notes)}` : null,
      "",
    ]
      .filter((line) => line !== null)
      .join("\n");

    return new NextResponse(yaml, {
      status: 200,
      headers: {
        "Content-Type": "text/yaml; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  if (fileParam === "latest" || /^XR-Code-Setup-.*\.exe$/i.test(fileParam)) {
    if (!driveUrl) {
      return NextResponse.json({ ok: false, error: "No update binary configured yet" }, { status: 404 });
    }
    return NextResponse.redirect(driveUrl, {
      status: 302,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
}

export async function HEAD(
  req: Request,
  context: { params: Promise<{ file: string }> }
) {
  return GET(req, context);
}
