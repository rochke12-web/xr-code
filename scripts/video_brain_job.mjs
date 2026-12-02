// Video brain job — the uploaded ai-video-editor engine, driven end to end
// with NO source footage: GLM writes story.js motion graphics, a synthetic
// background stands in for cut.mp4, headless chromium draws every frame and
// ffmpeg renders the final mp4. One job = one folder under db/videojobs/sb-*.
//
//   node scripts/video_brain_job.mjs <jobDir>
//   input  <jobDir>/request.json { prompt, style?, aspect?, duration? }
//   output <jobDir>/job.json     { stage, note, file?, error?, updated }
// Stages: story → bg → render → done. This process is spawned detached by
// src/lib/video-brain.ts and only ever touches the video lane — never koder
// or image mode.
import fs from "node:fs";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import ZAI from "z-ai-web-dev-sdk";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SKILL = path.join(ROOT, "vendor-video-editor", "ai-video-editor");

const jobDir = process.argv[2];
if (!jobDir || !fs.existsSync(jobDir)) {
  console.error("usage: video_brain_job.mjs <jobDir>");
  process.exit(1);
}
const jobPath = path.join(jobDir, "job.json");
const req = JSON.parse(fs.readFileSync(path.join(jobDir, "request.json"), "utf8"));

function setJob(patch) {
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(jobPath, "utf8")); } catch {}
  fs.writeFileSync(jobPath, JSON.stringify({ ...cur, ...patch, updated: Date.now() }));
}

const sh = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout || 120000, maxBuffer: 1 << 24 }, (err, stdout, stderr) =>
      resolve({ err, stdout: String(stdout || ""), stderr: String(stderr || "") }));
  });

// kill the whole process tree when the budget is blown — a stuck render must
// never become a zombie eating the 2-core box forever
const DIE_AT = Date.now() + 9 * 60_000;
const guard = setTimeout(() => {
  setJob({ stage: "failed", error: "render budget blown (9 min)" });
  process.exit(3);
}, 9.5 * 60_000);
guard.unref?.();

// ---- style pick: explicit, or mapped from the topic ----
const styleDir = (id) => path.join(SKILL, "styles", id);
const STYLE_MAP = [
  [/(data|statistic|number|chart|market|finance|growth|revenue|trend)/i, "data-story"],
  [/(app|saas|product|startup|tech|ai|code|software|developer|tool)/i, "clean-tech"],
  [/(tutorial|how to|guide|walkthrough|step)/i, "software-walkthrough"],
  [/(kid|fun|cartoon|story|fairytale)/i, "pop-info"],
  [/(explain|idea|concept|philosoph|history)/i, "chalk-talk"],
  [/(vlog|personal|creator|influencer|social)/i, "creator-motion-graphics"],
];
const ASPECTS = { "16:9": [1280, 720], "9:16": [720, 1280], "1:1": [720, 720], "4:5": [720, 900], "4:3": [960, 720] };
const aspect = ASPECTS[req.aspect] ? req.aspect : "16:9";
const [W, H] = ASPECTS[aspect];
const styleId = (() => {
  const s = String(req.style || "").trim();
  if (s && fs.existsSync(styleDir(s))) return s;
  for (const [re, id] of STYLE_MAP) if (re.test(req.prompt || "")) return id;
  return "clean-tech";
})();

// the style's REAL sound kit — GLM loves inventing kit names the style card
// mentions but base.js never shipped (the first test died on 'rise1'), and
// play() throws on an unknown name mid-render. Extract the truth from base.js.
function sfxNames(id) {
  try {
    const js = fs.readFileSync(path.join(styleDir(id), "base.js"), "utf8");
    const names = new Set();
    for (const m of js.matchAll(/^\s+(\w+):\s*\((?:t|t,\s*o)\)\s*=>/gm)) names.add(m[1]);
    return [...names];
  } catch { return ["slam", "pop", "tick", "click", "whoosh", "riser", "ping"]; }
}
const SFX = sfxNames(styleId);
// mechanically replace any invented kit name with 'pop' — deterministic repair,
// no second GLM round-trip needed
function repairSfx(txt) {
  const ok = new Set(SFX);
  let fixed = 0;
  txt = txt.replace(/(k\.play\(\s*')([\w-]+)(')/g, (m, a, name, b) => {
    if (ok.has(name)) return m; fixed++; return a + "pop" + b;
  });
  txt = txt.replace(/(\[\s*[\d.]+\s*,\s*')([\w-]+)(')/g, (m, a, name, b) => {
    if (ok.has(name)) return m; fixed++; return a + "pop" + b;
  });
  return { txt, fixed };
}

// ---- helper shim: GLM also invents easing/math helpers the style lacks
// (the first films died on CM.easeOutExpo). Extract what base.js/universal.js
// REALLY define, then prepend safe shims for anything missing: standard
// easing formulas for known names, harmless numeric fallbacks for the rest,
// and unknown UVK scenes degrade to a statement card instead of crashing.
const EASE = {
  easeOutExpo: (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  easeInExpo: (x) => (x <= 0 ? 0 : Math.pow(2, 10 * x - 10)),
  easeInOutExpo: (x) => (x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : 1 - Math.pow(2, -20 * x + 10) / 2),
  easeOutCubic: (x) => 1 - Math.pow(1 - x, 3),
  easeInCubic: (x) => x * x * x,
  easeInOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  easeOutQuad: (x) => 1 - (1 - x) * (1 - x),
  easeInQuad: (x) => x * x,
  easeInOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2),
  easeOutBack: (x) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2),
  easeOutElastic: (x) => (x === 0 || x === 1 ? x : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
  lerp: (a, b, t) => a + (b - a) * t,
  mix: (a, b, t) => a + (b - a) * t,
  clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
  smoothstep: (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); },
};
function missingHelpers(id, txt) {
  const cmHave = new Set(Object.keys(EASE));
  const uvkHave = new Set(["scene", "list", "steps", "stat", "compare", "quote", "statement", "end", "ui", "caption", "lowerThird", "footage", "footageFull", "split", "pip", "bg", "score"]);
  try {
    const base = fs.readFileSync(path.join(styleDir(id), "base.js"), "utf8");
    const uni = fs.readFileSync(path.join(SKILL, "engine", "universal.js"), "utf8");
    for (const m of base.matchAll(/\bCM\.(\w+)\s*=/g)) cmHave.add(m[1]);
    for (const m of base.matchAll(/^\s+(\w+):\s*[=(]/gm)) cmHave.add(m[1]); // object-literal members
    for (const m of uni.matchAll(/\bUVK\.(\w+)\s*=/g)) uvkHave.add(m[1]);
    for (const m of uni.matchAll(/^\s+(\w+):\s*[=(]/gm)) uvkHave.add(m[1]);
  } catch {}
  const cmMissing = new Set(), uvkMissing = new Set();
  for (const m of txt.matchAll(/\bCM\.(\w+)\s*\(/g)) if (!cmHave.has(m[1])) cmMissing.add(m[1]);
  for (const m of txt.matchAll(/\bUVK\.(\w+)\s*\(/g)) if (!uvkHave.has(m[1])) uvkMissing.add(m[1]);
  return { cmMissing: [...cmMissing], uvkMissing: [...uvkMissing] };
}
function shimHelpers(txt, id) {
  const { cmMissing, uvkMissing } = missingHelpers(id, txt);
  if (!cmMissing.length && !uvkMissing.length) return txt;
  const ease = cmMissing.filter((n) => EASE[n]);
  const other = cmMissing.filter((n) => !EASE[n]);
  const lines = [
    "// ——— factory shim: helpers the style kit lacks, added so the film renders ———",
    "(function(){",
  ];
  for (const n of ease) lines.push(`  if (typeof CM.${n} !== 'function') CM.${n} = ${EASE[n].toString()};`);
  for (const n of other) lines.push(`  if (typeof CM.${n} !== 'function') CM.${n} = function (v) { return typeof v === 'number' ? v : 0; };`);
  for (const n of uvkMissing) lines.push(`  if (typeof UVK.${n} !== 'function' && typeof UVK.statement === 'function') UVK.${n} = function (c, t, o) { o = o || {}; return UVK.statement(c, t, { text: o.text || o.title || o.quote || '' }); };`);
  lines.push("})();");
  return lines.join("\n") + "\n" + txt;
}

// cap the film length: every extra second is 24 more frames for a 2-core box;
// the client polls ~5 min, so stay well inside that window
const D = Math.max(10, Math.min(40, Number(req.duration) >= 10 ? Number(req.duration) : 24));

// ---- one bounded GLM completion, thinking off ----
async function ask(model, system, user, capMs = 200000) {
  const zai = await ZAI.create();
  const res = (await Promise.race([
    zai.chat.completions.create({
      model,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      thinking: { type: "disabled" },
    }),
    new Promise((r) => setTimeout(() => r(null), capMs)),
  ]));
  return String(res?.choices?.[0]?.message?.content || "").trim();
}

// ---- stage 1a: STORYBOARD PLAN — the bhul-bill builder's algorithm ----
// The brain plans the film BEFORE writing a single line of graphics code:
// the prompt decomposes into 4-8 scenes cut every ~3s (one idea per card),
// each with a scene tag, an on-screen caption and a concrete key visual.
// The same discipline the Bangla story builder uses — scenes split at
// place/time/idea changes, captions carry the narration's key words —
// driven purely by the user's prompt.
async function planStory() {
  const SYS =
    "You are the storyboard planner of an automated motion-graphics video factory. Output ONLY JSON — no fences, no commentary:\n" +
    '{"scenes":[{"tag":"<=4 words","sec":<2.5-5 seconds>,"caption":"<=9 words shown on screen","visual":"<exactly what this scene draws: objects, layout, motion>"}]}\n' +
    "Rules: 4-8 scenes. Scene 1 = a HOOK (bold statement about the topic). The LAST scene = a closing card (the takeaway / call to action). Middle scenes follow the prompt's arc — a new scene at every change of place, time, idea or aspect (the bhul-bill cutting rule). Every scene VISUALLY shows its idea (an object, a number, a comparison, a process), never just a title. Captions and tags in the user's language. Numbers must be real or clearly illustrative — never invent statistics. sec values must sum to roughly the film length.";
  for (const model of ["glm-4.6", "glm-4.5-flash"]) {
    try {
      const raw = await ask(
        model,
        SYS,
        `Topic: ${String(req.prompt || "").slice(0, 1200)}\nFilm length: ${D} seconds.\nPlan the scenes now.`,
        150000
      );
      const m = raw.match(/\{[\s\S]*\}/);
      if (!m) continue;
      const o = JSON.parse(m[0]);
      const scenes = Array.isArray(o.scenes) ? o.scenes.filter((s) => s && typeof s === "object") : [];
      if (scenes.length < 3) continue;
      return scenes
        .slice(0, 8)
        .map((s) => ({
          tag: String(s.tag || "").slice(0, 40),
          caption: String(s.caption || "").slice(0, 90),
          visual: String(s.visual || "").slice(0, 220),
          sec: Math.max(2, Math.min(6, Number(s.sec) || 3.5)),
        }));
    } catch (e) {
      console.error("[video-brain] plan attempt failed:", model, String(e).slice(0, 120));
    }
  }
  return null;
}

// the plan's seconds normalize to windows covering EXACTLY D — deterministic
// pacing, cut boundaries the writer can gate scenes to
function windowsOf(scenes) {
  const total = scenes.reduce((a, s) => a + s.sec, 0) || 1;
  let t = 0;
  return scenes.map((s, i) => {
    const dur = i === scenes.length - 1 ? Math.max(2, +(D - t).toFixed(2)) : Math.max(1.5, +((s.sec / total) * D).toFixed(2));
    const w = { tag: s.tag, caption: s.caption, visual: s.visual, a: +t.toFixed(2), b: +(t + dur).toFixed(2) };
    t = +(t + dur).toFixed(2);
    return w;
  });
}

// ---- stage 1b: WRITE story.js — the graphics brain implements the plan ----
async function writeStory(plan, model) {
  let styleCard = "";
  try { styleCard = fs.readFileSync(path.join(SKILL, "styles", styleId, "style.md"), "utf8").slice(0, 3500); } catch {}
  const planTxt = plan
    .map(
      (w, i) =>
        `Scene ${i + 1} [${w.a}s-${w.b}s] tag="${w.tag}" caption="${w.caption}"\n  draws: ${w.visual}`
    )
    .join("\n");
  const SYSTEM = `You are the graphics writer of an automated video factory. You output ONLY JavaScript — the contents of a story.js file — no markdown fences, no commentary.

The runtime page loads, in order: engine/universal.js (defines UVK), styles/${styleId}/base.js (defines CM helpers, SFX kit, palette C, fonts), then YOUR story.js, then engine/player.js which reads window.DURATION and window.SPANS from your EDIT.

THE CONTRACT — your file must end with exactly this shape:
var EDIT = {
  D: ${D},                 // film length in seconds — MUST be ${D}
  SPANS: [[0, ${D}]],      // graphics cover the WHOLE film — keep exactly this
  draw(c, t) { ... },      // draws frame t. Pure function of t — never Math.random, use CM.rng(seed).
  score(k) { ... },        // all sound cues: k.play(name, t, opts) — names exist in base.js (slam, whoosh, pop, click, tick, chime, riser...). Or UVK.score(k, [[t, 'whoosh'], ...]).
};

CRITICAL — this film has NO FOOTAGE:
- The background is a plain dark surface. Every frame must be FULLY PAINTED by you: begin draw() with UVK.bg(c, t) (the style's own background), then draw scenes on top. Gaps read as black screen.
- NEVER call FOOTAGE.*, UVK.footage, UVK.footageFull, UVK.pip, UVK.split or any a-roll helper — there is no footage; they would draw nothing.
- Build the film from UVK scenes (they auto-layout to any frame shape):
  UVK.statement(c, t, { text, accentWord }) — big kinetic line, word by word
  UVK.list(c, t, { title, items: [{w}, ...] }) — numbered key-point cards
  UVK.steps(c, t, { title, items: [{w}, ...] }) — process rail
  UVK.stat(c, t, { label, value, prefix, suffix, sub }) — counting number
  UVK.compare(c, t, { a: {head, text}, b: {head, text}, verdict }) — versus card
  UVK.quote(c, t, { quote, author }); UVK.end(c, t, { title, sub }) — closing card
  UVK.scene((c, t) => ...) wraps a custom scene into a callable sFn(c, localT).
- A scene helper returns a function; call it with LOCAL time inside draw(), gated to its window, e.g.
  var s1 = UVK.scene((c, t) => UVK.statement(c, t, { text: '...', accentWord: 'X' }));
  draw(c, t) { UVK.bg(c, t); if (t < 3.2) s1(c, t); else if (t < 7) s2(c, t - 3.2); ... }
${plan ? `- STORYBOARD (implement EXACTLY these scenes, in this order, gated to these windows — cut exactly at the boundaries):
${planTxt}
- each scene draws its stated visual with its caption as kinetic on-screen text (accent the key word via the style's accent color); the scene's tag guides the visual language, it is NOT drawn as a label
- every scene keeps something alive (entrance springs, drift, a counter); the LAST window is the UVK.end closing card
- scenes may compose helpers (statement + stat, list + icons drawn with canvas paths) to honor "draws:"`
: `- FILM PLAN: ${D}s total. Beat 1 (0-3s): a hook statement. 3-6 middle beats (~3-4s each): the idea, developed with 2-4 different scene types. Final beat (~3s): UVK.end closing card. One new element every 0.3-1s.`}
- Keep every frame well under 50 ms: cache static layers offscreen, no loops over thousands of items.
- Keep all text in the user's language. Facts and numbers must be real — never invent statistics.
- SOUND NAMES — the kit has ONLY these (inventing one crashes the film): ${SFX.join(", ")}. Map each scene's entrance to whoosh/pop/slam/tick per the style card.
- HELPERS — use ONLY what the style kit and UVK actually define (the UVK scenes listed above, plus basic canvas 2D and CM.rng/CM.noise1/CM.layer). NEVER invent CM.* easing or UVK.* helper names — check yourself before every call; unknown ones break or degrade the film.

STYLE CARD (obey its palette, type, motion and sound rules):
${styleCard}`;
  const res = await ask(model, SYSTEM, `Topic: ${String(req.prompt || "").slice(0, 1200)}\n\nWrite story.js now. Output only the code.`);
  let txt = res.replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/i, "").trim();
  if (!/EDIT\s*=/.test(txt) || !/draw\s*\(/.test(txt) || !/score\s*\(/.test(txt) || !/SPANS/.test(txt)) {
    throw new Error("missing EDIT contract pieces");
  }
  txt = repairSfx(txt).txt; // invented kit names → 'pop' before they can crash the render
  txt = shimHelpers(txt, styleId); // invented helpers → safe shims
  const p = path.join(jobDir, "story.js");
  fs.writeFileSync(p, txt);
  const chk = await sh("node", ["--check", p], { timeout: 30000 });
  if (chk.err) throw new Error("syntax: " + chk.stderr.slice(0, 300));
  return txt;
}

async function main() {
  // ---- stage 1: plan the storyboard, then write story.js from it ----
  setJob({ stage: "story", note: "planning the storyboard…", prompt: String(req.prompt || "").slice(0, 500) });
  const plan = await planStory();
  if (plan) setJob({ note: `storyboard ready — ${plan.length} scenes…`, scenes: plan.length });
  let story = "";
  let lastErr = "";
  let usedModel = "";
  const BRAINS = ["glm-4.6", "glm-4.6", "glm-4.5-flash"]; // heaviest brain leads; flash catches its bad days
  for (let attempt = 0; attempt < BRAINS.length && !story; attempt++) {
    try {
      story = await writeStory(plan, BRAINS[attempt]);
      usedModel = BRAINS[attempt];
    } catch (e) {
      lastErr = String((e && e.message) || e).slice(0, 300);
      // a plan the writer keeps failing on is worse than no plan — one
      // planless fallback keeps the factory moving
      if (plan && attempt === 1) {
        try { story = await writeStory(null, BRAINS[2]); usedModel = BRAINS[2]; } catch (e2) { lastErr = String((e2 && e2.message) || e2).slice(0, 300); }
      }
    }
  }
  if (!story) throw new Error("story writing failed: " + lastErr);

  // ---- stage 2: synthetic background stands in for cut.mp4 ----
  setJob({ stage: "bg", note: "building the film base…" });
  const bg = await sh("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i",
    `color=c=0x101014:s=${W}x${H}:d=${D}:r=24`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p",
    path.join(jobDir, "cut.mp4")], { timeout: 120000 });
  if (bg.err) throw new Error("background build failed: " + bg.stderr.slice(0, 300));
  fs.writeFileSync(path.join(jobDir, "edit.json"), JSON.stringify({ style: styleId, fps: 24, aspect, res: 720 }));

  // ---- stage 3: render — chromium draws every frame, ffmpeg encodes ----
  setJob({ stage: "render", note: "filming — this takes 2-4 min, keep the tab open…" });
  const storyPath = path.join(jobDir, "story.js");
  let r = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    // re-shim before every attempt — catches anything the first pass missed
    fs.writeFileSync(storyPath, shimHelpers(fs.readFileSync(storyPath, "utf8"), styleId));
    r = await sh("python3", [
      path.join(SKILL, "scripts", "render.py"), jobDir,
      "--height", "720", "--workers", "1", "--preset", "veryfast", "--crf", "22",
      "--no-captions", "--no-normalize", "--out", "final.mp4",
    ], { timeout: 8.5 * 60_000 });
    if (!r.err && fs.existsSync(path.join(jobDir, "final.mp4"))) break;
    const errTxt = (r.stderr || r.stdout || "").slice(-800);
    // self-heal: a missed invented sound name crashes mid-SFX — repair + one retry
    const snd = errTxt.match(/unknown sound ([\w-]+)/);
    if (attempt === 0 && snd) {
      const cur = fs.readFileSync(storyPath, "utf8");
      fs.writeFileSync(storyPath, repairSfx(cur.replace(new RegExp("('" + snd[1] + "')", "g"), "'pop'")).txt);
      setJob({ note: "fixed a sound cue — filming again…" });
      continue;
    }
    // self-heal: a helper call that slipped past the scan — re-shim + retry
    if (attempt === 0 && /is not a function/.test(errTxt)) {
      setJob({ note: "fixed a graphics helper — filming again…" });
      continue;
    }
    break;
  }
  if (r.err || !fs.existsSync(path.join(jobDir, "final.mp4"))) {
    throw new Error("render failed: " + ((r && (r.stderr || r.stdout)) || "no output").slice(-600));
  }
  // ---- stage 4: FILM QA — the stills check, mechanically ----
  // bhul-bill renders a contact sheet and LOOKS at it before delivering; a
  // detached job sees through ffprobe + brightness stats instead: a film that
  // is mostly black, or never changes at all, fails the check and gets ONE
  // bounded re-film on the alternate brain. Whatever survives ships — a real
  // film beats no film.
  const finalPath = path.join(jobDir, "final.mp4");
  async function filmStats(file) {
    const probe = await sh("ffprobe", ["-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=width,height,duration", "-of", "json", file], { timeout: 30000 });
    let dims = null, dur = 0;
    try {
      const j = JSON.parse(probe.stdout);
      const st = (j.streams || [])[0] || {};
      dims = [st.width, st.height];
      dur = Number(st.duration) || 0;
    } catch {}
    // luminance samples across the film — YAVG/YMIN/YMAX per analyzed frame (2 fps)
    const qaLog = path.join(jobDir, "qa.log");
    await sh("ffmpeg", ["-v", "error", "-i", file, "-vf",
      "fps=2,signalstats,metadata=mode=print:file=" + qaLog, "-f", "null", "-"], { timeout: 90000 });
    const yavg = [], ymax = [], ymin = [];
    try {
      const log = fs.readFileSync(qaLog, "utf8");
      for (const m of log.matchAll(/YAVG=([\d.]+)/g)) yavg.push(Number(m[1]));
      for (const m of log.matchAll(/YMAX=([\d.]+)/g)) ymax.push(Number(m[1]));
      for (const m of log.matchAll(/YMIN=([\d.]+)/g)) ymin.push(Number(m[1]));
    } catch {}
    return { dims, dur, yavg, ymax, ymin };
  }
  function filmBroken(s) {
    if (!s.dims || !s.dims[0]) return "no video stream";
    if (!s.yavg.length) return "brightness unreadable";
    const avg = s.yavg.reduce((a, b) => a + b, 0) / s.yavg.length;
    const lo = Math.min(...s.yavg), hi = Math.max(...s.yavg);
    if (avg < 18) return "film mostly black (avg YAVG " + avg.toFixed(1) + ")";
    if (hi - lo < 5) return "film never changes (YAVG spread " + (hi - lo).toFixed(1) + ")";
    // within-frame contrast: a painted scene always carries dark shapes on a
    // light bg (or the reverse) — a bare gradient background does not. This
    // catches blank films on BOTH dark and light styles (YAVG alone could not).
    let maxSpread = 0;
    for (let i = 0; i < s.ymax.length; i++) {
      const sp = (s.ymax[i] || 0) - (s.ymin[i] || 0);
      if (sp > maxSpread) maxSpread = sp;
    }
    if (maxSpread < 30) return "film has no readable content (max luma spread " + maxSpread.toFixed(0) + ")";
    return "";
  }
  const st = await filmStats(finalPath);
  const why = filmBroken(st);
  if (why && Date.now() < DIE_AT - 4.5 * 60_000) {
    setJob({ note: "QA: " + why + " — re-filming on the second brain…" });
    const v1 = path.join(jobDir, "final_v1.mp4");
    try {
      fs.renameSync(finalPath, v1); // keep the first film until a better one exists
      const alt = usedModel === "glm-4.6" ? "glm-4.5-flash" : "glm-4.6";
      await writeStory(plan, alt);
      const r2 = await sh("python3", [
        path.join(SKILL, "scripts", "render.py"), jobDir,
        "--height", "720", "--workers", "1", "--preset", "veryfast", "--crf", "22",
        "--no-captions", "--no-normalize", "--out", "final.mp4",
      ], { timeout: Math.max(60_000, DIE_AT - Date.now() - 30_000) });
      const st2 = r2.err || !fs.existsSync(finalPath) ? null : await filmStats(finalPath);
      if (!st2 || filmBroken(st2)) {
        // the re-film broke or is still broken — the first film ships
        if (fs.existsSync(v1) && !fs.existsSync(finalPath)) fs.renameSync(v1, finalPath);
        else if (fs.existsSync(v1)) fs.unlinkSync(v1);
      } else {
        try { fs.unlinkSync(v1); } catch {}
      }
    } catch {
      try { if (fs.existsSync(v1) && !fs.existsSync(finalPath)) fs.renameSync(v1, finalPath); } catch {}
    }
  }
  clearTimeout(guard);
  setJob({ stage: "done", note: "", file: path.join(jobDir, "final.mp4"), style: styleId, seconds: D });
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    setJob({ stage: "failed", error: String((e && e.message) || e).slice(0, 400) });
    process.exit(2);
  });
