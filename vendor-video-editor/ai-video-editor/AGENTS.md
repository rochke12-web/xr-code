# AI Video Editor — instructions for any AI agent

This folder is a self-contained skill: a video editor that runs entirely on the user's computer.
Any agent that can read files and run shell commands can use it — Claude Code, Codex CLI, Cursor,
Gemini CLI, GitHub Copilot CLI, OpenCode, Cline, Windsurf, Aider, Zed, or a plain chat with a terminal.
Nothing here is tied to one vendor's skill format; this file is the contract.

If you are an agent reading `SKILL.md` or this file: follow the steps below exactly, run the scripts
in order, and read every script's JSON output before the next step.

---

## 0. What this does

Give it a talking-head video. It asks the user a few questions, then:
1. transcribes the video locally with Whisper (any of the ~99 languages Whisper knows),
2. cuts silent parts and mistakes (retakes, false starts) — frame-accurately,
3. adds code-drawn motion graphics in one of 7 styles, in the video's own aspect ratio
   or any aspect the user wants (16:9, 9:16, 1:1, 4:5, 4:3, 21:9, …),
4. adds synthesized sound effects, optional captions, and renders the final MP4 at the
   loudness YouTube expects (-14 LUFS).

Free and local. No paid APIs. Everything runs on the user's computer.

---

## 1. Find the Python and the folder

`SKILL` = the folder containing this file (it also contains `scripts/render.py`).

Python command, in order of preference:
- `python3` if `python3 --version` prints 3.9 or newer,
- `python`, `py -3` (Windows) if that works,
- `uv run python` if `uv` is installed and the others are missing.

Quote every path (video paths frequently contain spaces). Use forward slashes or native paths.

## 2. Setup (once per computer)

```
PY "SKILL/scripts/setup.py" --check
```
JSON reports what is missing. If something is missing, run without `--check`; it installs
faster-whisper, PyAV (pinned <14), playwright, numpy, pillow and the headless Chromium.
ffmpeg is separate — the report prints the exact command per OS
(Windows `winget install Gyan.FFmpeg`, macOS `brew install ffmpeg`, Linux `apt`/`dnf`/`pacman`).
Ask the user before installing anything system-wide.

## 3. Ask the user (once, together)

Use your question tool if you have one; otherwise a short numbered list. Offer the defaults so the
user can answer "defaults".

1. **Cut silent parts?** yes / no `[yes]`. Pace: natural (keeps 0.3 s pauses) or tight (0.15 s) `[natural]`.
2. **Cut mistakes?** retakes, false starts, repeated lines: yes / no `[yes]`. Show the mistake list for approval first? `[yes]`
3. **Style** (read `SKILL/styles/index.json`; one line each):
   - Warm Canvas — calm editorial, you stay on screen with serif captions and a PiP canvas of cards. Best default for talking heads.
   - Creator Motion Graphics — punchy kinetic type, dark, high energy.
   - Clean Tech — light, crisp UI cards and kinetic type for tech topics.
   - Software Walkthrough — mock app screens, cursor and clicks for tutorials.
   - Data Story — dark charts and counters for numbers and trends.
   - Chalk Talk — hand-drawn chalkboard for explaining ideas.
   - Pop Info — flat illustrated infographic scenes with a character.
   - **Try to match the style to the topic** (a tutorial → Software Walkthrough, a numbers video → Data Story,
     an explainer → Chalk Talk or Clean Tech). Or "no graphics" (just the cut, with captions if wanted).
4. **Language:** the language of the audio, or `auto` to let Whisper detect it `[auto]`.
   *Any language works* — pass a code (`en`, `hi`, `es`, `ja`, `pt-BR`) or a name (`Spanish`).
5. **Captions:** yes / no `[no]`. For languages with two scripts in common use (Hindi: Devanagari or
   Roman letters), ask which one.
6. **Shape:** keep the video's own aspect ratio `[source]`, or force one: `16:9`, `9:16` (shorts),
   `1:1`, `4:5` (feed), `4:3`, `3:4`, `21:9`. Always tell the user what the source is first
   (e.g. "your video is already 9:16 — keep that, or should it be 16:9/9:16?"). Never crop to 16:9 silently.
7. **Graphics density:** light (only key moments) / medium `[light]`. Graphics only where they explain something.
8. **Check-ins:** review the graphics plan and stills before the final render? `[yes]`

If the user already answered some of these, ask only the rest. "Any topic" needs no special handling:
the graphics are generated for whatever the video talks about.

## 4. Transcribe

```
PY "SKILL/scripts/transcribe.py" "VIDEO" --lang auto
```
Creates `<video name>_edit/` next to the video with `transcript.txt`, `transcript.json`, `edit.json`.
Model choice is automatic: `small.en` for English on CPU, `large-v3-turbo` for every other language and
for any language on an NVIDIA GPU. The first run downloads the model once (0.5–1.6 GB). On a CPU,
`large-v3-turbo` takes roughly the video's length — say so before a long run. `--model medium.en`
is a middle ground for English.

## 5. Find the mistakes (skip if the user said no)

Read `WORK/transcript.txt`: `[start-end] wA-wB: text` per phrase, `(pause Ns)` between.
Look for:
- **Retakes:** the same sentence said twice — keep the LAST complete take; remove earlier attempts.
- **False starts:** a phrase that stops mid-thought and restarts — remove the abandoned part.
- **Explicit redo cues:** "let me say that again", "cut that", "one more time", "wait", "sorry" — remove the cue and its take.
- **Filler at the start/end:** "okay, recording", "is this on", trailing "and, um, yeah".
- Fillers inside sentences: remove only clusters or long ones; single fillers sound natural.
  In Hindi, `matlab`, `toh`, `na` are normal speech — keep them. Same for equivalents in other languages.
Never reorder sentences and never remove content just because it is informal.

Write `WORK/edits.json`:
```json
{ "remove": [ {"from": 41, "to": 58, "why": "first take of the intro"},
              {"from": 203, "to": 207, "why": "false start"} ] }
```
`from`/`to` are word indices (inclusive). Preview:
```
PY "SKILL/scripts/cut.py" WORK --dry-run --style STYLE --captions yes|no --aspect 9:16 [--no-silence] [--pause 0.15]
```
(Only pass `--aspect` when the user chose one. The default keeps the source shape.)
If the user wanted to approve mistake cuts, show the `mistake_cuts` list and wait.

## 6. Cut

```
PY "SKILL/scripts/cut.py" WORK --style STYLE --captions yes|no [--aspect 9:16] [--res 1080]
```
Writes `cut.mp4` at the chosen shape and resolution (short edge; 1080 by default = 1920x1080, 1080x1920, 1080x1350...), `transcript_edited.txt/json`
with NEW times, `cut_plan.json`, and saves the settings to `edit.json`.
No graphics? Use `--style warm-canvas` (it only sets the caption look) and skip to step 9 with an empty story:
`var EDIT = { D: <cut_seconds>, SPANS: [], draw() {}, score() {} };`

## 7. Plan the graphics

Read, in this order:
1. `SKILL/references/story-guide.md` — the contract, the UVK scene kit, footage helpers, sound and taste rules. Always.
2. `SKILL/styles/STYLE/style.md` — the look and rules of the style.
3. `SKILL/styles/STYLE/base.js` from the `STYLE:` banner to the end — helpers and demo scenes to learn from.
4. `WORK/transcript_edited.txt`.

Two ways to build a story, both valid at any aspect:
- **UVK scenes (recommended, any shape):** `UVK.scene((c, t) => UVK.list(c, t, {...}))` draws natively in
  the real frame and lays itself out for portrait, square or landscape: `list`, `steps`, `stat`, `compare`,
  `quote`, `statement`, `end`, plus `caption`, `lowerThird`, `footage`, `split`, `pip`. The colors and fonts
  follow whichever style is loaded. See `SKILL/references/story-guide.md`.
- **Style scenes:** the style's own demo scene functions still work and are automatically letterboxed
  into the frame (safe, never cropped) — good for borrowing a style's distinctive look.

Pick the beats: moments where a visual makes the idea clearer (a list, number, comparison, process, key term,
before/after, a named tool). Light = about one beat per 30–60 s; medium = one per 15–30 s. Leave personal and
emotional lines on the plain footage. For each beat note: start/end time, words it illustrates, what is on
screen, how it enters and leaves. If the user wanted check-ins, show the beat list (a short table) and wait.

## 8. Write story.js and check it

Follow `SKILL/references/story-guide.md`. Set `EDIT.D` to `cut_seconds` from `WORK/edit.json`. Then:
```
PY "SKILL/scripts/render.py" WORK --check
PY "SKILL/scripts/render.py" WORK --stills auto
```
Open `WORK/stills/contact.png` (an image — actually look at it) and fix anything off: clipped or overlapping
text, small type, graphics covering the face, off-style colours, wrong words. Repeat until right.
Optional live preview with sound: `PY "SKILL/scripts/preview.py" WORK` (background; prints a link).

## 9. Render

```
PY "SKILL/scripts/render.py" WORK [--res 1080|1440|2160] [--preset slow] [--sfx-gain 0.7] [--no-captions]
```
Renders the graphics frames in parallel, burns captions (if on), mixes voice and effects, normalizes to
-14 LUFS, writes `WORK/final.mp4`. Expect a few frames per second of graphics on a laptop.
Tell the user where `final.mp4` is, how much was cut (from the cut summary), the shape, and what graphics were added.

## Fixing things later

- A cut is wrong: edit `edits.json` (or run with `--no-silence` / another `--pause`), re-run cut.py.
  Then shift the story's times if words moved (re-read `transcript_edited.txt`) and render again.
- Wrong shape: `python scripts/cut.py WORK --aspect 9:16` then re-render. Style scenes re-letterbox,
  UVK scenes re-layout on their own.
- A misheard word in captions: edit its `"w"` in `transcript_edited.json` (or add `"cap"`), render again.
- Captions in Roman letters for Hindi etc.: add a `"cap"` with the Roman spelling to each word.
- Only the graphics changed: edit `story.js` and run render.py; nothing else needs redoing.
- Style scenes look cropped/letterboxed oddly: they are letterboxed by design in non-16:9 shapes; for a
  native fit, write the beat with UVK scenes instead.

## Limits (honest ones)

- One continuous recording per edit (join clips first with ffmpeg if needed).
- Aspect changes crop footage to fill the new shape (center crop); graphics re-layout, footage does not reframe itself.
- Whisper is strongest in European languages, fine in most others, weakest in very low-resource ones;
  if the transcript is poor, offer `--model large-v3-turbo` and a manual language (`--lang xx`).
- Long videos use a lot of the agent's context: the agent reads the transcript and writes the graphics code.
