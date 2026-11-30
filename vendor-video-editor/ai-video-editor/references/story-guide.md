# Writing story.js

story.js is the only code you write for an edit. It draws the motion graphics for the edited video
(cut.mp4) in one of the seven styles, at whatever shape the project has. The page loads, in order:

1. `engine/universal.js`: the universal layer. It maps the style's fixed 1280x720 design space onto the real
   output frame (16:9, 9:16, 4:5, 1:1, ...) and provides **UVK**, the adaptive scene kit.
2. `styles/<style>/base.js`: the style engine, unchanged from the Nafay 3D Style Library reference. It holds
   CM (helpers and seeded randomness), SFX (synthesized sound kit), the style's palette `C`, fonts, drawing
   helpers, and the reference demo (scene functions, `explainer`, `scoreSound`) as a worked example.
3. `story.js`: yours.
4. `engine/player.js`: the editor player. It defines `FOOTAGE`, `gfxInOut`, `window.seek` and the render hooks.

## The contract

```js
var EDIT = {
  D: 312.4,                            // length of cut.mp4 in seconds (edit.json "cut_seconds")
  SPANS: [[12.1, 18.6], [40.0, 52.3]], // where graphics are on screen. Outside them the plain footage plays.
  draw(ctx, t) { ... },                // draws frame t, only called inside a span
  score(k) { ... },                    // all sound effects for the whole video, at the same times as the picture
};
```

- Times are seconds of the EDITED video. Take them from `transcript_edited.txt` / `transcript_edited.json`.
- Start a span about 0.1 to 0.3 s before the first word it illustrates; end it when the idea is done.
  Leave plain footage between spans. Spans must not overlap.
- Every frame is a pure function of t (the renderer draws frames out of order on several workers).
  Use `CM.rng(seed)` and `CM.noise1(seed)`, never `Math.random`. Caching static layers is fine.
- Keep each frame fast (well under 50 ms). Make offscreen canvases once (`CM.layer(w, h)`), not per frame.
- Declare `TL`, `CUTS`, `PUNCH`, `SCENES` with `var` if you reuse those names (base.js declares them with var
  so you can redefine them). Name your own scene functions freshly (for example `gfxIntro`, `gfxSteps`).
- Never assign `window.scoreSound` or `window.seek`, and do not redefine the style's helpers unless you mean to
  change them everywhere.
- Text in any script works: Devanagari falls back to Noto Sans Devanagari inside every style font; the
  system picks CJK/Arabic/Cyrillic fonts on every desktop.

## Two ways to draw a beat

### A. UVK scenes (recommended: they look right in any shape)

UVK draws in REAL output pixels and lays itself out for portrait, square or landscape. The colours, fonts and
card styling follow whichever style is loaded, so the graphics always match the style the user picked.
Wrap a scene with `UVK.scene` once, then call it with local time:

```js
var sList = UVK.scene((c, t) => UVK.list(c, t, {
  title: 'What changes',
  items: [{ w: 'Any aspect ratio' }, { w: 'Any language' }, { w: 'Any AI agent' }],
}));
var EDIT = {
  D: 44.2,
  SPANS: [[5.0, 11.0]],
  draw(c, t) { if (t >= 5.0 && t < 11.0) sList(c, t - 5.0); },
  score(k) { UVK.score(k, [[5.0, 'whoosh', { gain: 0.6 }], [5.6, 'pop']]); },
};
```

The kit:

| scene | what it is | options |
|---|---|---|
| `UVK.list(c, t, o)` | key-point cards with numbered chips | `title`, `items: [{w, t, n, color}]`, `topPad` |
| `UVK.steps(c, t, o)` | process: cards in a row (wide) or a vertical rail (tall) | `title`, `items: [{w, t}]` |
| `UVK.stat(c, t, o)` | one number that counts up | `label`, `value`, `prefix`, `suffix`, `decimals`, `sub`, `c0`, `c1` |
| `UVK.compare(c, t, o)` | before/after cards + verdict | `a: {head, text}`, `b: {head, text}`, `verdict` |
| `UVK.quote(c, t, o)` | a quote card | `quote`, `author` |
| `UVK.statement(c, t, o)` | big kinetic line, word by word | `text`, `accentWord`, `footage`, `dim`, `t0`, `stagger` |
| `UVK.end(c, t, o)` | closing card | `title`, `sub` |

And the pieces you compose yourself:

```js
UVK.ui(c, () => { ... })                     // draw in real frame pixels (UVK scenes use this for you)
UVK.caption(c, t, words, o)                  // adaptive word-by-word captions; words = [{w, s, e, cap?}]
UVK.lowerThird(c, t, {t0, t1, title, sub})   // name / label card
UVK.footage(c, t, x, y, w, h, {z, fx, fy})   // cover-fit the edited footage into any rect
UVK.footageFull(c, t)                        // the footage filling the frame
UVK.split(c, t, (c, r) => {...}, {share})    // footage + panel, side by side (wide) or stacked (tall)
UVK.pip(c, t, {corner})                      // footage full-frame + picture-in-picture corner
UVK.bg(c, t)                                 // the style's background in the real frame
UVK.score(k, [[t, 'whoosh'], [t, 'slam', {gain}], ...])   // timed cues on the style's SFX kit
```

`UVK.caption` is the short-video caption system: it picks the biggest size that fits two lines, splits long
transcripts into cards, dims upcoming words and brightens the words being spoken. Use it for captions on
footage spans (with the built-in `.ass` captions off) or inside graphics beats.

### B. Style scenes (borrow the style's own look)

Every style's demo scene functions (`sceneHook`, `sceneBoard`, `sceneChalk`, ...) still work. They draw in the
style's 1280x720 space; the universal layer fits that into the real frame (letterboxed with the style's
background, never cropped). Useful when you want the style's signature graphics (Chalk Talk's board,
Creator Motion Graphics' kinetic type) rather than the neutral UVK cards.

```js
var EDIT = {
  D: 44.2, SPANS: [[5.0, 11.0]],
  draw(c, t) { gfxInOut(c, t, 5.0, 11.0, (g, tt) => sceneChalk(g, 12.5 + (tt - 5.0)), { type: 'fade' }); },
  score(k) { ... },
};
```

Remember: in a portrait project this fills the middle band of the frame. If the user chose portrait and the
beat is important, prefer UVK.

## Footage

```js
FOOTAGE.full(c, z = 1, fx = 0.5, fy = 0.38)      // the footage in the 1280x720 style space (style scenes)
FOOTAGE.draw(c, x, y, w, h, z, fx, fy)           // cover-fit into any 1280x720-space rect
gfxInOut(c, t, a, b, drawFn, { type, d })        // full-screen graphics for span [a, b] with an entrance and
                                                 // exit from/to the footage: 'push' | 'up' | 'fade' | 'cut'
```
`FOOTAGE` is always the footage at time t. Warm Canvas's own A-roll helpers (`fullARoll`, `pip`,
`arollFeed`) already use it, so call them directly. In UVK scenes use `UVK.footage*` instead.

## Sound

- `score(k)` gets the SFX kit: `k.play(name, t, opts)` for the named sounds in base.js (`slam`, `whoosh`, `click`,
  `tick`, `keys`, `marker`, `strike`, `stamp`, `boom`, ...), plus `k.voice()`, `k.hiss()`, `k.drone()`.
  Each style's demo `scoreSound` shows its own palette (Warm Canvas: soft paper slides, low wooden taps).
- With UVK: `UVK.score(k, [[time, name, opts], ...])` does the same in one line.
- The mix is always rendered in voiceover mode (music bus low, `soft` sounds at 55%), because it sits under
  a real voice. Keep it sparse: one sound per visual event that deserves one, never more than two at once.
- No chimes, bells, pings, sparkles or high-pitched game-style pops (`ping`, `shimmer`, `sparkle`, `pop`).
  No music beat under speech.
- Every sound time must come from the same TL numbers as the picture.

## Taste rules (the user's defaults)

- Add motion graphics only where they communicate something: a list, a number, a comparison, a process, a
  definition, a before/after. Never decoration for its own sake. Plenty of the video stays plain footage.
- Never put a small coloured label or tag above a title or heading. Put supporting text below or beside.
- One idea per beat; on-screen words are short (2 to 6 words), spelled exactly as spoken where possible.
- Double-check any facts and numbers you show; if the speaker says them, match what they said.
- Write the on-screen words in the video's language. If the language has a non-Latin script, use it (the
  bundled and system fonts cover it).
- Follow the style's own rules in `styles/<style>/style.md`. Ignore the parts of that file about storyboards,
  asking for a topic, the player, target duration or rendering: this skill handles those.

## Checking your work

```
python scripts/render.py WORK --check           # loads the page; prints errors, spans, output size
python scripts/render.py WORK --stills auto     # 3 stills per span -> WORK/stills/contact.png
python scripts/render.py WORK --stills 14.2,15  # stills at chosen times
```

Open the contact sheet (it is an image file) and look at it: text inside the frame and not overlapping,
nothing covering the speaker's face in a PiP, readable sizes, the style's look. Fix and re-check before
the full render. Check the same beats in the project's shape: for portrait projects the stills are already
portrait, and UVK scenes will have re-laid themselves out.

## Layout cheatsheet for any shape

- Portrait: think in a column. Titles top, content middle, captions bottom. UVK does this automatically;
  for hand-drawn beats keep content within the side margins (`UVK.content` gives the safe box).
- Square: same as portrait but wider: two cards fit side by side only for short labels; `UVK.compare`
  stacks in square.
- Landscape: rows are natural. `UVK.steps` goes horizontal, `UVK.compare` side by side.
- Never position text with fixed numbers relative to 1280x720 in UVK scenes: use `UVK.W`, `UVK.H`,
  `UVK.content` and the fractional sizing (`UVK.S(0.05)` = 5% of the short edge).
