export function extractDriveFileId(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return "";
  const m1 = s.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (m1) return m1[1];
  const m2 = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m2) return m2[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(s)) return s;
  return "";
}

export function buildDriveDownloadUrl(raw = "") {
  const s = String(raw || "").trim();
  if (!s) return "";
  const id = extractDriveFileId(s);
  if (id) {
    return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
  }
  if (/^https:\/\//i.test(s)) return s;
  return "";
}

export function getDesktopReleaseConfig() {
  const version = String(process.env.UPDATE_VERSION || "1.0.15").trim();
  const sha512 = String(process.env.UPDATE_SHA512 || "").trim();
  const size = Number(process.env.UPDATE_SIZE || 0);
  const notes = String(process.env.UPDATE_NOTES || "").trim();
  const releaseDate = String(process.env.UPDATE_DATE || new Date().toISOString()).trim();
  const driveUrl = buildDriveDownloadUrl(
    process.env.UPDATE_DRIVE_ID || process.env.UPDATE_DOWNLOAD_URL || ""
  );
  const setupName = `XR-Code-Setup-${version}.exe`;
  return { version, sha512, size, notes, releaseDate, driveUrl, setupName };
}
