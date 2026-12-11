import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { verifiedGoogleSession, mintRelayStamp } from "../../../lib/firebase-server";
import { arenaDecode, arenaLabel } from "../../../lib/arena-token";
import { ON_VERCEL } from "../../../lib/asset-store";

// ---- /api/arena — the battle vote box + the leaderboard (LMArena logic) ----
// POST { token, vote } → opens the reply's fighter capsule, records the vote
// and REVEALS who fought: vote 'a'/'b' moves ELO, 'tie' splits, 'bad' counts
// nothing. Votes land as JSON lines on the mirror box's disk (db/arena/);
// Vercel is read-only so prod relays every call to the mirror — the same
// relay pattern the chat route films through. GET → the live leaderboard.
const VOTE_DIR = path.join(process.cwd(), "db", "arena");
const VOTE_FILE = path.join(VOTE_DIR, "votes.jsonl");
const VOTE_MAX_AGE = 1000 * 60 * 60 * 24 * 30; // a month of votes feeds the board

type VoteLine = { ts: number; vote: string; a: string; b: string };

function recordVote(v: VoteLine): void {
  fs.mkdirSync(VOTE_DIR, { recursive: true });
  fs.appendFileSync(VOTE_FILE, JSON.stringify(v) + "\n");
}

function readVotes(): VoteLine[] {
  try {
    const cut = Date.now() - VOTE_MAX_AGE;
    return fs
      .readFileSync(VOTE_FILE, "utf8")
      .split("\n")
      .filter(Boolean)
      .map(l => {
        try { return JSON.parse(l) as VoteLine; } catch { return null; }
      })
      .filter((v): v is VoteLine => !!v && typeof v.ts === "number" && v.ts >= cut && typeof v.a === "string" && typeof v.b === "string");
  } catch {
    return [];
  }
}

// ELO-lite from the vote log: every 'a'/'b' vote is one rated game (K=24),
// 'tie' rates 0.5 for both sides, 'bad' counts nothing — exactly the spirit of
// the arena leaderboard, sized for our pool.
function board(votes: VoteLine[]): { model: string; label: string; battles: number; wins: number; losses: number; ties: number; elo: number }[] {
  const elo = new Map<string, number>();
  const rec = new Map<string, { battles: number; wins: number; losses: number; ties: number }>();
  const seat = (m: string) => {
    if (!elo.has(m)) { elo.set(m, 1200); rec.set(m, { battles: 0, wins: 0, losses: 0, ties: 0 }); }
    return rec.get(m)!;
  };
  const K = 24;
  const exp = (x: number, y: number) => 1 / (1 + Math.pow(10, (y - x) / 400));
  for (const v of votes) {
    if (v.a === v.b) continue; // a converged fight rates nothing
    const ra = seat(v.a), rb = seat(v.b);
    const ea = exp(elo.get(v.a)!, elo.get(v.b)!);
    const sa = v.vote === "a" ? 1 : v.vote === "b" ? 0 : v.vote === "tie" ? 0.5 : null;
    if (sa === null) continue; // 'bad' — nobody wins, nobody moves
    ra.battles += 1; rb.battles += 1;
    if (sa === 1) { ra.wins += 1; rb.losses += 1; }
    else if (sa === 0) { rb.wins += 1; ra.losses += 1; }
    else { ra.ties += 1; rb.ties += 1; }
    const da = K * (sa - ea);
    elo.set(v.a, Math.round((elo.get(v.a)! + da) * 10) / 10);
    elo.set(v.b, Math.round((elo.get(v.b)! - da) * 10) / 10);
  }
  return [...elo.entries()]
    .map(([model, e]) => ({ model, label: arenaLabel(model), elo: e, ...(rec.get(model)!) }))
    .sort((x, y) => y.elo - x.elo);
}

export async function GET(req: Request) {
  const user = await verifiedGoogleSession(req);
  if (!user) return NextResponse.json({ ok: false, error: "auth" }, { status: 401 });
  if (ON_VERCEL) {
    try {
      const { MIRROR_BASE } = await import("../../../lib/video-brain");
      const r = await fetch(MIRROR_BASE + "/api/arena", {
        headers: { cookie: req.headers.get("cookie") || "", "x-xr-stamp": mintRelayStamp(user) },
        signal: AbortSignal.timeout(12000),
      });
      if (r.ok) return NextResponse.json(await r.json());
    } catch { /* mirror down → the local (empty) board answers */ }
  }
  return NextResponse.json({ ok: true, board: board(readVotes()) });
}

export async function POST(req: Request) {
  const user = await verifiedGoogleSession(req);
  if (!user) return NextResponse.json({ ok: false, error: "auth" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { token?: unknown; vote?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token : "";
  const vote = typeof body?.vote === "string" ? body.vote.toLowerCase() : "";
  if (!token || !["a", "b", "tie", "bad"].includes(vote)) {
    return NextResponse.json({ ok: false, error: "bad request" }, { status: 400 });
  }
  if (ON_VERCEL) {
    try {
      const { MIRROR_BASE } = await import("../../../lib/video-brain");
      const r = await fetch(MIRROR_BASE + "/api/arena", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-xr-via": "arena-vote", // never double-gated on the mirror side
          "x-xr-stamp": mintRelayStamp(user), // Vercel verified the session — the stamp is the door
          cookie: req.headers.get("cookie") || "",
          ...Object.fromEntries([...req.headers].filter(([k]) => k.startsWith("x-") && k !== "x-xr-via")),
        },
        body: JSON.stringify({ token, vote }),
        signal: AbortSignal.timeout(12000),
      });
      if (r.ok) return NextResponse.json(await r.json());
      return NextResponse.json({ ok: false, error: "arena_unavailable" }, { status: 503 });
    } catch {
      return NextResponse.json({ ok: false, error: "arena_unavailable" }, { status: 503 });
    }
  }
  const fighters = arenaDecode(token);
  if (!fighters) {
    return NextResponse.json({ ok: false, error: "stale_battle" }, { status: 400 });
  }
  // a dead capsule still reveals (restarts wipe nothing — it's stateless), but
  // a vote too old to trust the fight window is not counted
  const fresh = Date.now() - fighters.ts < 1000 * 60 * 60 * 6;
  if (fresh) {
    try {
      recordVote({ ts: Date.now(), vote, a: fighters.a, b: fighters.b });
    } catch { /* ledger hiccups never block the reveal */ }
  }
  return NextResponse.json({
    ok: true,
    voted: vote,
    a: fighters.a,
    b: fighters.b,
    aLabel: arenaLabel(fighters.a),
    bLabel: arenaLabel(fighters.b),
    counted: fresh,
  });
}
