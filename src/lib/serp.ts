import 'server-only';
import fs from "fs";
import path from "path";
import os from "os";
import { execFile } from "child_process";

// ---- exact-Google SERP engine (QnA's Tier-1 source) ----
// google.com serves a JS shell to plain server fetches, but headless chromium
// renders the page a human sees. This lib runs scripts/google_serp.py (the
// same python-playwright lane the video brain films with), caches every
// successful render, and gates re-attempts behind a cooldown after Google's
// "unusual traffic" wall — one flagged IP must not hammer the page into a
// longer ban. Hosts without python/chromium (Vercel, the FC brain) get
// ok:false instantly and the chat route forwards to the 24/7 mirror, which
// has chromium — the same split the video lane uses.

export type SerpItem = { name: string; snippet: string; url: string };
export type SerpOut = {
  ok: boolean;
  aiov?: string; // Google AI Overview — the answer block Google itself shows
  featured?: string; // featured snippet / answer box when Google picked one
  items: SerpItem[];
  cached?: boolean;
  wall?: boolean;
  error?: string;
};

const ON_VERCEL = process.env.VERCEL === "1";
const ROOT = process.cwd();
const CACHE_FILE = ON_VERCEL ? path.join(os.tmpdir(), "xr-serp-cache.json") : path.join(ROOT, "db", "serp-cache.json");
const STATE_FILE = ON_VERCEL ? path.join(os.tmpdir(), "xr-serp-state.json") : path.join(ROOT, "db", "serp-state.json");
const SERP_SCRIPT = path.join(ROOT, "scripts", "google_serp.py");
const WALL_COOLDOWN_MS = 4 * 60 * 1000; // after a wall, let the IP cool before retrying
const CACHE_TTL = 7 * 24 * 3600 * 1000; // exact Google answers stay true for days
const CACHE_MAX = 400;

type CacheEntry = { ts: number; aiov: string; featured: string; items: SerpItem[] };
type CacheMap = Record<string, CacheEntry>;
type State = { wallUntil: number };

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}
function writeJson(file: string, data: unknown): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  } catch {
    /* read-only FS (Vercel) — cache degrades to per-process memory, fine */
  }
}

const norm = (q: string) =>
  q.toLowerCase().replace(/[\s?!.,'"“”‘’()\-]+/g, " ").replace(/\s+/g, " ").trim();

// cheap per-minute cap — /api/serp is public-ish and chromium renders cost real CPU
const BUCKETS = new Map<number, number>();
function overRate(): boolean {
  const b = Math.floor(Date.now() / 60_000);
  const n = (BUCKETS.get(b) || 0) + 1;
  BUCKETS.set(b, n);
  if (BUCKETS.size > 5) for (const k of BUCKETS.keys()) if (k < b - 2) BUCKETS.delete(k);
  return n > 20;
}

// the detached dev server's PATH often misses the venv (/home/z/.venv/bin) —
// its bare `python3` resolves to the system python which has NO playwright and
// dies with ImportError in ~40ms. Probe once for an interpreter that can
// actually render, cache the pick.
const PY_CANDIDATES = [
  process.env.XR_PYTHON || "",
  "python3",
  "/home/z/.venv/bin/python3",
  "/usr/local/bin/python3",
  "/usr/bin/python3",
].filter(Boolean);
let PY_BIN: string | null = null;

function probePython(bin: string): Promise<boolean> {
  return new Promise(resolve => {
    try {
      execFile(bin, ["-c", "import playwright"], { timeout: 6_000 }, err => resolve(!err));
    } catch {
      resolve(false);
    }
  });
}

async function pythonBinPlayable(): Promise<string> {
  if (PY_BIN) return PY_BIN;
  for (const c of PY_CANDIDATES) {
    if (await probePython(c)) {
      PY_BIN = c;
      return c;
    }
  }
  PY_BIN = PY_CANDIDATES[0]; // none playable — fail fast at the spawn like before
  return PY_BIN;
}

function runPython(q: string): Promise<SerpOut> {
  return new Promise(resolve => {
    void (async () => {
      const bin = await pythonBinPlayable();
      try {
        execFile(
          bin,
          [SERP_SCRIPT, q],
          { timeout: 45_000, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
          (err, stdout) => {
            if (err && !stdout) {
              // ENOENT (no python) or missing script or timeout — no chromium on this host
              resolve({ ok: false, items: [], error: String((err as Error)?.message || err || "python failed").slice(0, 120) });
              return;
            }
            try {
              const line = String(stdout).trim().split("\n").filter(Boolean).pop() || "";
              const j = JSON.parse(line) as Partial<SerpOut>;
              if (j?.ok) {
                resolve({
                  ok: true,
                  aiov: String(j.aiov || ""),
                  featured: String(j.featured || ""),
                  items: Array.isArray(j.items) ? j.items.slice(0, 8) : [],
                });
              } else {
                resolve({ ok: false, wall: /wall|unusual/i.test(String(j?.error || "")), items: [], error: String(j?.error || "").slice(0, 120) });
              }
            } catch {
              resolve({ ok: false, items: [] });
            }
          }
        );
      } catch {
        resolve({ ok: false, items: [], error: "spawn failed: " + bin });
      }
    })();
  });
}

function pruneCache(cache: CacheMap): CacheMap {
  const now = Date.now();
  const live = Object.entries(cache).filter(([, v]) => now - v.ts < CACHE_TTL);
  live.sort((a, b) => b[1].ts - a[1].ts);
  return Object.fromEntries(live.slice(0, CACHE_MAX));
}

// one render attempt, cooldown- and rate-gated; successful renders are cached
export async function runSerp(q: string): Promise<SerpOut> {
  const query = q.trim().slice(0, 280);
  if (!query) return { ok: false, items: [] };
  const key = norm(query);

  const cache = readJson<CacheMap>(CACHE_FILE, {});
  const hit = cache[key];
  if (hit && Date.now() - hit.ts < CACHE_TTL) {
    console.error("[serp] cache hit:", !!hit.aiov, "featured:", !!hit.featured, "items:", hit.items?.length || 0);
    return { ok: true, aiov: hit.aiov, featured: hit.featured, items: hit.items, cached: true };
  }

  const state = readJson<State>(STATE_FILE, { wallUntil: 0 });
  if (state.wallUntil > Date.now()) {
    console.error("[serp] wall cooldown active — skipping render");
    return { ok: false, wall: true, items: [] };
  }
  if (overRate()) {
    console.error("[serp] rate cap hit — skipping render");
    return { ok: false, items: [] };
  }

  const out = await runPython(query);
  console.error("[serp] python:", out.ok, "wall:", out.wall || false, "items:", out.items?.length || 0, "err:", out.error || "");
  if (out.ok) {
    cache[key] = { ts: Date.now(), aiov: out.aiov || "", featured: out.featured || "", items: out.items };
    writeJson(CACHE_FILE, pruneCache(cache));
    return out;
  }
  if (out.wall) {
    writeJson(STATE_FILE, { wallUntil: Date.now() + WALL_COOLDOWN_MS });
  }
  return out;
}

// the paste — Google's own text, verbatim, in Google's own order. No model
// touches any character of it. AI Overview (Google's own answer block) leads
// when Google produced one; otherwise the featured snippet, then the organic
// results exactly as Google ranked them.
export function serpPaste(q: string, out: SerpOut): string {
  // the AI Overview block IS the answer — ship it alone, verbatim, structured
  // exactly like the user's example (lead line + labeled breakdown). The
  // results list below only fills in when the engine produced no answer block.
  const lead = (out.aiov || "").trim() || (out.featured || "").trim();
  if (lead) return lead;
  const parts: string[] = [];
  const list = out.items.filter(it => it.name || it.snippet).slice(0, 3);
  if (list.length) {
    parts.push("Results for \"" + q.slice(0, 120) + "\":");
    list.forEach((it, i) => {
      let block = `${i + 1}. ${it.name || it.url}`;
      if (it.snippet && it.snippet !== it.name) block += `\n${it.snippet}`;
      if (it.url) block += `\n${it.url}`;
      parts.push(block);
    });
  }
  return parts.join("\n\n").trim();
}
