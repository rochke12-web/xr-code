import { NextResponse } from "next/server";
import { verifyRequest } from "../../../lib/request-auth";
import { mediaOverLimit, addMedia } from "../../../lib/xrstore";
import { runVideoJob } from "../../../lib/video-inline";
import { startVideoGen } from "../../../lib/videogen";
import { storyBrainStart, storyBrainPoll, storyBrainCount } from "../../../lib/video-brain";
import { ON_VERCEL, saveAssetBytes } from "../../../lib/asset-store";
import { MASTER_EMAIL } from "../../../lib/admin";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";

// POST /api/video — inline video generation (runs in-process so it survives on
// Vercel serverless — the old detached spawn() died when the function returned).
// The route long-polls the SDK pipeline inline (up to ~240s) and returns the
// final mp4 URL in the same response. The client just waits.
//   { prompt, size?, withAudio?, quality?, duration?, image_url?, narrate? }
//
// Free tier: 3 videos/day per Google account (mediaOverLimit). Counted when the
// job starts — a failed generation still counts (the model slot was spent).
const ROOT = process.cwd();
// job scratch must be writable — Vercel's FS is read-only outside /tmp
const JOBS = ON_VERCEL ? path.join(os.tmpdir(), "videojobs") : path.join(ROOT, "db", "videojobs");
const SIZES = new Set(["1920x1080", "1080x1920", "1024x1024"]);
const DURATIONS = new Set([5, 10]);
const OUTAGE_TEXT =
  "You've used today's 3-video allowance for this account — it resets at 00:00 UTC.";

// Pollinations studio lane — the ONLY video engine reachable from Vercel (the
// z.ai gateway host is a network wall from AWS egress, UND_ERR_CONNECT_TIMEOUT).
// gen.pollinations.ai has no anonymous video tier, so this lane needs an sk_
// key (prepaid pollen, from ~$0.01: enter.pollinations.ai/keys) set as
// POLLINATIONS_KEY. Flow: start the job with Prefer: respond-async (202, job
// lives on THEIR side — nothing to hold on the serverless FS), hand the job id
// to the client, and the client polls GET /api/video?pl=1&id=… until the mp4
// lands. Every hop is short → fits any function timeout.
const PL_KEY = () => process.env.POLLINATIONS_KEY || "";
const PL_BASE = "https://gen.pollinations.ai";
// $0 film lane — the 24/7 sandbox mirror (space-z.ai) can reach the z.ai
// gateway, which Vercel egress cannot; Vercel forwards jobs there.
const MIRROR_BASE = process.env.VIDEO_MIRROR || "https://preview-chat-caecb24c-b927-48e1-93b7-2fa2e52b34a9.space-z.ai";
const PL_HEADERS = (key: string): Record<string, string> => ({
  authorization: `Bearer ${key}`,
  Referer: "https://xr-code.vercel.app",
});

// ---- Studio video ranking (arena top text-to-video, 2026-11) ----
// Aliases from the ranking map to exact gen-host catalog ids; raw
// "publisher/model" ids pass through; legacy chip names map to their closest
// catalog successor so stale saved clients keep filming.
const VIDEO_RANKING: Record<string, string> = {
  "gemini-omni-1.2-flash": "google/gemini-omni-1.2-flash", // arena #1 · $0.70
  "gemini-omni-1.1-flash": "google/gemini-omni-1.1-flash", // #2/#3 · $1.00
  "grok-imagine-1.5": "x-ai/grok-imagine-video-1.5",       // #4
  "grok-imagine-1.5-lite": "x-ai/grok-imagine-video-1.5-lite", // new lite lane (verified gen catalog 2026-12-18)
  "seedance-2.0": "bytedance/seedance-2.0",                // #5 · $1.66
  "seedance-2.5": "bytedance/seedance-2.5",                // #6 · $2.31
  "seedance-2.5-flash": "bytedance/seedance-2.5-flash",    // new fast seedance
  "wan-3.0": "alibaba/wan-3.0",                            // #7 · $2.00
  "happywan": "alibaba/happywan",                          // new alibaba lane
  "flux-3-video": "black-forest-labs/flux-3-max",          // #9 · $0.85
  "flux-3.1-video": "black-forest-labs/flux-3.1-video",    // newest FLUX film engine
  "minimax-h3": "minimax/minimax-h3-max",                  // #11 · $0.80
  "minimax-h3-max": "minimax/minimax-h3-max",              // explicit max lane
  "muse-video-2": "meta/muse-video-2",                     // new muse film engine
  "happyhorse-1.0": "alibaba/happyhorse-1.1",              // #12
  "kling-v4-flash": "kwaivgi/kling-v4.0-flash",            // newest kling generation
  "kling-v3-pro": "kwaivgi/kling-v3.0-pro",                // #31 successor
  "kling-v3-std": "kwaivgi/kling-v3.0-std",
  "veo-3.1-fast": "google/veo-3.1-fast",                   // #16 · $1.20
  "grok-imagine": "x-ai/grok-imagine-video",               // #20 · $0.56
  "wan-2.7": "alibaba/wan-2.7",                            // #22 · $0.80
  "wan-2.6": "alibaba/wan-2.6",                            // #23 · $0.45
  "p-video": "prunaai/p-video",                            // #32
  "ltx-2.5": "lightricks/ltx-2.5-pro",                     // LTX-2 successor
  "kandinsky-6": "kandinskylab/kandinsky-6.0-lite",        // Kandinsky successor
  // legacy chip names → closest catalog successor
  "seedance-1.0-pro": "bytedance/seedance-1-pro-fast",
  "seedance-1.0-lite": "bytedance/seedance-2.0-mini",
  "cogvideox-3": "", // retired → default
};
const VIDEO_DEFAULT = "minimax/minimax-h3-max"; // user directive: MiniMax films first
const VIDEO_FALLBACK = "alibaba/wan-3.0"; // …Wan AI catches a minimax miss, then the $0 lane
function videoResolve(wanted: string): string {
  const w = String(wanted || "").trim();
  if (!w || w === "auto") return VIDEO_DEFAULT;
  if (VIDEO_RANKING[w]) return VIDEO_RANKING[w] || VIDEO_DEFAULT;
  if (/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9.:-]{1,60}$/i.test(w)) return w; // raw catalog id
  return VIDEO_DEFAULT;
}

async function plStart(prompt: string, model: string): Promise<{ jobId?: string; bytes?: Buffer; err?: string }> {
  const q = "model=" + encodeURIComponent(model) + "&duration=5";
  try {
    const r = await Promise.race([
      fetch(`${PL_BASE}/video/${encodeURIComponent(prompt.slice(0, 900))}?${q}`, {
        headers: { ...PL_HEADERS(PL_KEY()), Prefer: "respond-async" },
        signal: AbortSignal.timeout(25000),
      }),
      withJail(28000),
    ]) as Response | null;
    if (!r) return { err: "start timeout" };
    if (r.status === 200) {
      // cached / instant — the bytes are the mp4 itself
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 10000 && /^video\//.test(r.headers.get("content-type") || "")) return { bytes: buf };
      return { err: "start returned non-video" };
    }
    if (r.status === 202) {
      const j = (await r.json().catch(() => null)) as { id?: string } | null;
      const loc = r.headers.get("location") || "";
      const jobId = j?.id || loc.split("/").pop() || "";
      if (jobId) return { jobId };
      return { err: "start returned no job id" };
    }
    return { err: `start status ${r.status}` };
  } catch (e) {
    return { err: String((e as Error)?.message || e).slice(0, 120) };
  }
}

function withJail(ms: number): Promise<null> {
  return new Promise(r => setTimeout(() => r(null), ms));
}

export async function POST(req: Request) {
  const gv = await verifyRequest(req);
  if (!gv.ok)
    return NextResponse.json({ ok: false, error: "auth", auth: gv.error }, { status: 401 });
  const uid = gv.uid || "";
  const isMaster = (gv.email || "").toLowerCase() === MASTER_EMAIL;

  // the master account films without a daily cap (usage still tallied);
  // forwarded films (x-xr-via) were already gated on Vercel — never double-count
  const viaMirror = req.headers.get("x-xr-via") === "mirror-forward";
  const q = isMaster || viaMirror
    ? { over: false, used: 0, limit: 0, day: "" }
    : await mediaOverLimit(uid, "video");
  if (q.over) {
    return NextResponse.json({
      ok: true, limit: true, engine: "xr-code", text: OUTAGE_TEXT,
      usage: { used: q.used, limit: q.limit, day: q.day },
    });
  }

  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const prompt = String(body?.prompt || "").trim();
    if (prompt.length < 3) return NextResponse.json({ ok: false, error: "no prompt" }, { status: 400 });

    // image-to-video: resolve /api/asset/* refs to base64 data URLs
    let imageUrl = "";
    if (typeof body?.image_url === "string") {
      const ref = body.image_url.trim().slice(0, 8_000_000);
      if (ref.startsWith("data:image/")) imageUrl = ref;
      else if (ref.startsWith("/api/asset/")) {
        try {
          const aid = ref.slice("/api/asset/".length).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
          const ap = path.join(ROOT, "db", "assets", aid + ".jpg");
          const apPng = path.join(ROOT, "db", "assets", aid + ".png");
          const apath = fs.existsSync(ap) ? ap : fs.existsSync(apPng) ? apPng : "";
          if (apath) {
            const buf = fs.readFileSync(apath);
            const ext = path.extname(apath).slice(1).toLowerCase();
            imageUrl = `data:${ext === "png" ? "image/png" : "image/jpeg"};base64,${buf.toString("base64")}`;
          }
        } catch { /* ignore — text-to-video */ }
      }
    }

    // arena-style model pick — ranking alias, raw catalog id or auto → the
    // arena #1 engine (videoResolve; unknown names fall back to the default)
    const reqModel = /^[A-Za-z0-9._/-]{1,60}$/.test(String(body?.model || "")) ? String(body?.model) : "auto";
    const model = videoResolve(reqModel);

    // ---- studio lane first: pollinations async video (works from Vercel) ----
    // MiniMax is the default engine; an explicit non-minimax pick films on its
    // own engine, a minimax miss (or auto) gets one Wan retry before the $0 lane.
    if (PL_KEY()) {
      let start = await plStart(prompt, model);
      if (!start.bytes && !start.jobId && model === VIDEO_DEFAULT) {
        console.error("[video] minimax start failed:", start.err, "— retrying on wan");
        start = await plStart(prompt, VIDEO_FALLBACK);
      }
      if (start.bytes) {
        const url = await saveAssetBytes(start.bytes, "video/mp4");
        const usage = await addMedia(uid, "videos", 1); // counted only on success
        return NextResponse.json({ ok: true, url, engine: "pollinations-studio", usage: { used: usage.videos, limit: q.limit, day: usage.day } });      }
      if (start.jobId) {
        // the render lives on the studio's side — the client polls ?pl=1&id=…
        return NextResponse.json({ ok: true, pending: true, jobId: start.jobId, engine: "pollinations-studio" });
      }
      console.error("[video] studio lane failed:", start.err, "— falling to free lanes");
    } else if (!ON_VERCEL) {
      console.error("[video] no studio key — filming on the free gateway ladder");
    }

    // ---- $0 lane: the z.ai gateway via the 24/7 sandbox mirror ----
    // The gateway is a network wall from Vercel egress but wide open from the
    // sandbox, so on Vercel the whole job (auth cookie + guest headers
    // included) forwards to the mirror's own /api/video, which creates a
    // gateway task on the free ladder and hands back a ticket. The mirror
    // itself runs the gateway block below directly.
    if (ON_VERCEL) {
      const fwd = await fetch(MIRROR_BASE + "/api/video", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-xr-via": "mirror-forward",
          cookie: req.headers.get("cookie") || "",
          ...Object.fromEntries([...req.headers].filter(([k]) => k.startsWith("x-"))),
        },
        body: JSON.stringify({
          prompt, model: reqModel, duration: 5,
          withAudio: body?.withAudio === true, size: "1280x720",
          image_url: imageUrl || undefined,
        }),
        signal: AbortSignal.timeout(55000),
      }).catch(() => null);
      const mj = fwd ? (await fwd.json().catch(() => null)) as Record<string, unknown> | null : null;
      if (mj?.ok && (mj.url || mj.jobId)) {
        return NextResponse.json({ ...mj, engine: (mj.engine as string) || "gateway-free" });
      }
      console.error("[video] mirror lane failed:", fwd?.status, String(mj?.error || "").slice(0, 120));
      return NextResponse.json(
        mj?.limit
          ? { ok: true, limit: true, text: mj.text, engine: "gateway-free" }
          : { ok: false, nokey: true, error: "The free engines are busy right now — give it a minute and film again." },
        { status: mj?.limit ? 200 : 502 }
      );
    }

    // ---- story-brain lane — the uploaded ai-video-editor engine films first ----
    // GLM writes story.js motion graphics, headless chromium draws every frame,
    // ffmpeg renders the mp4 — $0, no paid quota, no engine keys. Runs ONLY on
    // this mirror (the toolchain lives on this box); Vercel reaches it through
    // the mirror forward above and polls back via /api/video-status. A busy
    // studio (one film at a time) falls to the gateway ladder untouched.
    if (!ON_VERCEL) {
      const bSize = String(body?.size || "");
      const sbAspect = bSize === "1080x1920" ? "9:16" : bSize === "1024x1024" ? "1:1" : "16:9";
      const sbDur = Number(body?.duration) >= 10 ? Number(body?.duration) : 24;
      const sb = storyBrainStart(prompt, {
        aspect: sbAspect,
        duration: sbDur,
        style: typeof body?.style === "string" ? body.style : undefined,
      });
      if (sb) {
        return NextResponse.json({ ok: true, pending: true, jobId: sb, engine: "story-brain" });
      }
      console.error("[video] story-brain busy — filming on the gateway ladder");
    }

    // mirror/dev path: no studio key — create the gateway task (≤30s, free
    // ladder) and hand back a ticket the client polls via ?pl=1. Wan picks map
    // to the free ladder: the gateway serves no wan/minimax ids (probed 11-28).
    const gwPick = model === VIDEO_DEFAULT ? "auto" : reqModel;
    const g = await startVideoGen(prompt, body?.withAudio === true, gwPick, uid, isMaster);
    if (g?.tid) {
      return NextResponse.json({ ok: true, pending: true, jobId: g.tid, engine: "gateway-free" });
    }
    if (g?.limit) {
      return NextResponse.json({ ok: true, limit: true, text: g.limit, engine: "gateway-free" });
    }
    console.error("[video] gateway lane failed — falling to the slow inline pipeline");

    const size = SIZES.has(String(body?.size || "")) ? String(body?.size) : "1280x720";
    // 5s/720p finishes in ~155s — fits the 300s function cap. 10s/1080p runs 300s+
    // and dies mid-render, so it stays selectable but is NOT the default.
    const duration = DURATIONS.has(Number(body?.duration)) ? Number(body?.duration) : 5;
    const withAudio = body?.withAudio === true;
    const narrate = body?.narrate === true;
    const quality = body?.quality === "quality" ? "quality" : "speed";

    const id = crypto.randomBytes(10).toString("hex");
    const dir = path.join(JOBS, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "job.json"), JSON.stringify({
      id, status: "queued", step: "queued", note: "", progress: 0,
      mode: "clip", prompt: prompt.slice(0, 2000), size, duration, withAudio, scenes: 1,
      narrate, quality, model, imageUrl, watermark: false, createdAt: Date.now(),
    }));

    await addMedia(uid, "videos", 1);

    // RUN INLINE — long-poll up to 240s. On Vercel Pro the function timeout is
    // 300s, so this fits. The client gets the final URL in the same response.
    try {
      const { url, engine } = await runVideoJob({
        id, mode: "clip", prompt: prompt.slice(0, 2000), size, duration,
        withAudio, scenes: 1, narrate, quality, imageUrl, watermark: false, model,
      });
      return NextResponse.json({
        ok: true, id, url, engine,
        usage: { used: q.used + 1, limit: q.limit, day: q.day },
      });
    } catch (e) {
      const err = String((e as Error)?.message || e).slice(0, 300);
      try {
        const jp = path.join(dir, "job.json");
        const j = JSON.parse(fs.readFileSync(jp, "utf8"));
        fs.writeFileSync(jp, JSON.stringify({ ...j, status: "error", error: err, step: "error" }));
      } catch {}
      return NextResponse.json({ ok: false, error: err, id }, { status: 502 });
    }
  } catch (e) {
    return NextResponse.json({ ok: false, error: "bad request: " + String(e).slice(0, 160) }, { status: 500 });
  }
}

export async function GET(req: Request) {
  const gv = await verifyRequest(req);
  if (!gv.ok)
    return NextResponse.json({ ok: false, error: "auth", auth: gv.error }, { status: 401 });
  const uid = gv.uid || "";
  const url = new URL(req.url);

  // pollinations studio job — poll THEIR result endpoint (the render lives on
  // their side). When the mp4 has landed: store it (Firestore-chunked on
  // Vercel) and only then count it against the daily allowance.
  if (url.searchParams.get("pl") === "1") {
    const plid = url.searchParams.get("id") || "";
    if (!/^[A-Za-z0-9._-]{6,80}$/.test(plid))
      return NextResponse.json({ ok: false, error: "bad studio job" }, { status: 400 });
    // Studio job first (when keyed); a 404 means the id is a gateway-free
    // ticket → the gateway is unreachable from Vercel, so the poll proxies to
    // the mirror's /api/video-status (ONE gateway query per call, ≤20s).
    if (PL_KEY()) {
      try {
        const r = await fetch(`${PL_BASE}/v1/jobs/${plid}/result`, {
          headers: PL_HEADERS(PL_KEY()), redirect: "follow", signal: AbortSignal.timeout(15000),
        });
        if (r.status === 200 && /^video\//.test(r.headers.get("content-type") || "")) {
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length < 10000) return NextResponse.json({ ok: true, pending: true, jobId: plid });
          const save = await saveAssetBytes(buf, "video/mp4");
          const usage = await addMedia(uid, "videos", 1).catch(() => null);
          return NextResponse.json({
            ok: true, url: save, engine: "pollinations-studio",
            usage: usage ? { used: usage.videos, day: usage.day } : undefined,
          });
        }
        if (r.status === 404 && ON_VERCEL) {
          // not a studio job — fall through to the gateway-free proxy below
        } else {
          const j = (await r.json().catch(() => null)) as { status?: string; state?: string } | null;
          return NextResponse.json({ ok: true, pending: true, jobId: plid, status: j?.status || j?.state || r.status });
        }
      } catch (e) {
        // a poll blip must never kill the job — the client just tries again
        return NextResponse.json({ ok: true, pending: true, jobId: plid, note: String((e as Error)?.message || e).slice(0, 80) });
      }
    }
    if (plid.startsWith("sb-") && !ON_VERCEL) {
      // story-brain ticket — resolve it here on the mirror (the film lives in
      // this box's job store). On Vercel the ON_VERCEL proxy below forwards the
      // same poll to the mirror's /api/video-status, whose sb- branch answers.
      const r = await storyBrainPoll(plid, uid);
      if (r.done && r.url) await storyBrainCount(uid);
      if (r.done) return NextResponse.json({ ok: true, url: r.url, engine: "story-brain" });
      if (r.failed) return NextResponse.json({ ok: false, error: r.error || "render failed — film again in a minute", engine: "story-brain" });
      return NextResponse.json({ ok: true, pending: true, jobId: plid, engine: "story-brain" });
    }
    if (ON_VERCEL) {
      const pr = await fetch(`${MIRROR_BASE}/api/video-status?tid=${encodeURIComponent(plid)}`, {
        headers: { cookie: req.headers.get("cookie") || "" },
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      const pj = pr ? (await pr.json().catch(() => null)) as Record<string, unknown> | null : null;
      if (pj?.url) return NextResponse.json({ ok: true, url: pj.url, cover: pj.cover, engine: "gateway-free" });
      if (pj?.failed || pj?.error) return NextResponse.json({ ok: false, error: "render failed — film again in a minute", engine: "gateway-free" });
      if (pj?.ok) return NextResponse.json({ ok: true, pending: true, jobId: plid });
      return NextResponse.json({ ok: false, error: "free engine unreachable — try again" }, { status: 502 });
    }
    return NextResponse.json({ ok: false, error: "bad studio job" }, { status: 400 });
  }

  const id = url.searchParams.get("id") || "";
  if (!/^[a-f0-9]{16,24}$/.test(id))
    return NextResponse.json({ ok: false, error: "bad id" }, { status: 400 });
  try {
    const j = JSON.parse(fs.readFileSync(path.join(JOBS, id, "job.json"), "utf8"));
    return NextResponse.json({ ok: true, job: j });
  } catch {
    return NextResponse.json({ ok: false, error: "no such job" }, { status: 404 });
  }
}
