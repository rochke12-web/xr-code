// Video-brain lane — the uploaded ai-video-editor engine, driven end to end
// (GLM writes story.js motion graphics, headless chromium draws the frames,
// ffmpeg renders the final mp4). VIDEO MODE ONLY: imported by the video
// routes, never by chat (koder) or imagine (image mode).
//
// The toolchain (python3 + playwright chromium + ffmpeg) lives on the sandbox
// mirror, so jobs only START here (ON_VERCEL routes never call this); Vercel
// reaches the lane through its mirror forward, and polls proxy to the
// mirror's /api/video-status, which resolves sb-* tickets through
// storyBrainPoll below. One film at a time — the box has 2 cores.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFileSync, spawn } from "child_process";
import { saveAssetBytes } from "./asset-store";

const ROOT = process.cwd();
const SB_DIR = path.join(ROOT, "db", "videojobs");
// the mirror's public base — asset URLs must be ABSOLUTE so a Vercel-served
// client streams the film straight from the sandbox mirror. Exported: the
// chat route's video action forwards Vercel-originated films here too.
export const MIRROR_BASE = process.env.VIDEO_MIRROR || "https://preview-chat-caecb24c-b927-48e1-93b7-2fa2e52b34a9.space-z.ai";
const ACTIVE_STAGES = new Set(["queued", "story", "bg", "render"]);
const STALE_MS = 12 * 60_000; // a wedged job must not block the studio forever

type JobState = { stage: string; updated: number; url?: string; file?: string; error?: string };

function readJob(id: string): JobState | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(SB_DIR, id, "job.json"), "utf8")) as JobState;
  } catch {
    return null;
  }
}

/** true when another film is mid-render — callers fall back to the next lane. */
function studioBusy(): boolean {
  try {
    for (const d of fs.readdirSync(SB_DIR)) {
      if (!d.startsWith("sb-")) continue;
      const j = readJob(d);
      if (j && ACTIVE_STAGES.has(j.stage) && Date.now() - (j.updated || 0) < STALE_MS) return true;
    }
  } catch { /* first run — nothing there */ }
  return false;
}

// the story-brain toolchain: python3 + playwright chromium + ffmpeg. A host
// without it (managed preview boxes) must SKIP the lane in ms and let the
// gateway ladder film instead — a started job that can never render is what
// produced "the film studio could not finish that clip" on prod. Cached for
// 5 minutes: the check costs ~50ms and hosts don't grow tools mid-flight.
let tcOk: boolean | null = null;
let tcAt = 0;
function hasToolchain(): boolean {
  if (tcOk !== null && Date.now() - tcAt < 300_000) return tcOk;
  tcOk = false;
  tcAt = Date.now();
  try {
    execFileSync("ffmpeg", ["-version"], { timeout: 6000, stdio: "ignore" });
    execFileSync("python3", ["-c", "import playwright"], { timeout: 12000, stdio: "ignore" });
    const dirs = [
      process.env.PLAYWRIGHT_BROWSERS_PATH || "",
      path.join(process.env.HOME || "", ".cache", "ms-playwright"),
      "/opt/pw-browsers",
    ].filter(Boolean);
    for (const d of dirs) {
      try {
        for (const e of fs.readdirSync(d)) {
          if (/chrom/i.test(e)) { tcOk = true; return true; }
        }
      } catch { /* dir missing */ }
    }
  } catch { tcOk = false; }
  return tcOk;
}

/** Spawn a detached render job; returns its ticket id or null when busy. */
export function storyBrainStart(
  prompt: string,
  opts: { aspect?: string; duration?: number; style?: string } = {}
): string | null {
  try {
    if (!hasToolchain()) return null; // no ffmpeg/playwright here — the gateway ladder films
    if (studioBusy()) return null;
    fs.mkdirSync(SB_DIR, { recursive: true });
    const id = "sb-" + crypto.randomBytes(6).toString("hex");
    const dir = path.join(SB_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "request.json"),
      JSON.stringify({ prompt: String(prompt || "").slice(0, 2000), ...opts })
    );
    fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify({ id, stage: "queued", updated: Date.now() }));
    const child = spawn("node", [path.join(ROOT, "scripts", "video_brain_job.mjs"), dir], {
      cwd: ROOT, stdio: "ignore", detached: true,
    });
    child.unref();
    return id;
  } catch (e) {
    console.error("[video-brain] start failed:", String((e as Error)?.message || e).slice(0, 160));
    return null;
  }
}

/** ONE poll per call — read the job's stage; when done, land the mp4 in the
 * asset store (once) and hand back its ABSOLUTE url. */
export async function storyBrainPoll(
  id: string,
  uid: string
): Promise<{ pending?: boolean; done?: boolean; failed?: boolean; url?: string; cover?: string; error?: string; note?: string }> {
  const j = readJob(id);
  if (!j) return { failed: true, error: "no such film" };
  if (j.stage === "done" && j.file) {
    // landed — store once (cached in the job file), then serve
    if (!j.url) {
      try {
        const buf = fs.readFileSync(j.file);
        const asset = await saveAssetBytes(buf, "video/mp4", "story-brain.mp4");
        const url = /^https?:/i.test(asset) ? asset : MIRROR_BASE + asset;
        fs.writeFileSync(path.join(SB_DIR, id, "job.json"), JSON.stringify({ ...j, url, stage: "served", updated: Date.now() }));
        j.url = url;
      } catch (e) {
        return { pending: true, note: String((e as Error)?.message || e).slice(0, 120) };
      }
    }
    return { done: true, url: j.url, cover: undefined };
  }
  if (j.stage === "failed") return { failed: true, error: j.error || "render failed" };
  return { pending: true, note: j.stage === "render" ? "filming…" : j.stage === "story" ? "writing the storyboard…" : "building…" };
}

/** count a finished brain film against the viewer's daily allowance */
export async function storyBrainCount(uid: string): Promise<void> {
  try {
    const { addMedia } = await import("./xrstore");
    await addMedia(uid, "videos", 1);
  } catch { /* quota store hiccup never eats the film */ }
}
