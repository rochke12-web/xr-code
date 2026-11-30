"""Word-by-word captions (ASS subtitles) matched to each style. render.py calls this automatically when
captions are on; run it yourself only to inspect the file:  python captions.py WORK

The caption text comes from transcript_edited.json. To fix a misheard word, or to show Hindi in Roman letters,
edit the "w" values there (or add a "cap" value to a word, which is shown instead of "w").
Captions are hidden while graphics are on screen (inside EDIT.SPANS).
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import aspect_ratio, die, load_state  # noqa: E402

# per style: font file stem (assets/fonts/ttf), size at 1080p, text colour, highlight colour, outline colour, outline px, shadow px, uppercase
STYLE = {
    "creator-motion-graphics": ("inter-800", 74, "#f4f1ea", "#ffd60a", "#000000", 0, 3, True),
    "warm-canvas": ("fraunces-600", 80, "#ffffff", "#4f9cf0", "#000000", 0, 3, False),
    "clean-tech": ("inter-tight-800", 74, "#ffffff", "#7d9bff", "#0d0f14", 0, 3, False),
    "software-walkthrough": ("dm-sans-700", 72, "#ffffff", "#9b9bff", "#14161c", 0, 3, False),
    "data-story": ("archivo-800", 74, "#eef1f5", "#ff6b5b", "#0f141c", 0, 3, False),
    "chalk-talk": ("kalam-700", 82, "#f2efe6", "#f4d35e", "#24392f", 3, 2, False),
    "pop-info": ("fredoka-700", 78, "#ffffff", "#ffd86b", "#2f3e46", 4, 0, False),
}
DEVA = re.compile(r"[\u0900-\u097F]")  # Devanagari
CJK = re.compile(r"[\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af\u0e00-\u0e7f]")
# script -> caption font the system/bundle can supply. libass falls back through the list.
SCRIPT_FONTS = [
    (re.compile(r"[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]"), "Noto Sans Arabic"),  # Arabic/Persian/Urdu
    (re.compile(r"[\u0590-\u05FF]"), "Noto Sans Hebrew"),
    (re.compile(r"[\u0400-\u04FF]"), "Noto Sans"),                       # Cyrillic
    (re.compile(r"[\u0370-\u03FF]"), "Noto Sans"),                       # Greek
    (CJK, "Noto Sans CJK SC"),                                            # CJK + Thai
    (DEVA, "noto-sans-devanagari-700"),                                   # bundled
]

# caption chunking works on characters for scripts written without spaces (CJK, Thai),
# and on words everywhere else.
def char_script(text):
    return bool(CJK.search(text))


def ass_color(hexcol, alpha=0):
    h = hexcol.lstrip("#")
    r, g, b = h[0:2], h[2:4], h[4:6]
    return f"&H{alpha:02X}{b}{g}{r}".upper()


def ts(t):
    t = max(0.0, t)
    h, m = int(t // 3600), int(t % 3600 // 60)
    s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def chunks(words, max_words=5, max_chars=30, gap=0.45):
    """Group words into caption cards. CJK/Thai words arrive already split into small units;
    for those the limits are looser since every 'word' is 1-3 characters."""
    out, cur = [], []
    cjk = char_script(" ".join(w.get("cap", w["w"])[:30] for w in words[:20]))
    mw = 9 if cjk else max_words
    mc = 16 if cjk else max_chars
    for w in words:
        txt = w.get("cap", w["w"])
        if cur:
            n = sum(len(x.get("cap", x["w"])) + (0 if cjk else 1) for x in cur) + len(txt)
            end = cur[-1].get("cap", cur[-1]["w"])[-1:]
            if w["s"] - cur[-1]["e"] > gap or len(cur) >= mw or n > mc or end in ".?!।。！？,":
                out.append(cur)
                cur = []
        cur.append(w)
    if cur:
        out.append(cur)
    return out


def build(work, spans, style_id, W, H, out="captions.ass"):
    tr = os.path.join(work, "transcript_edited.json")
    if not os.path.exists(tr):
        die("transcript_edited.json not found (run cut.py first)")
    words = json.load(open(tr, encoding="utf-8"))["words"]
    inspan = lambda t: any(a - 0.05 <= t < b + 0.05 for a, b in spans)  # noqa: E731
    words = [w for w in words if not inspan((w["s"] + w["e"]) / 2)]
    font, size, col, hi, outl, bord, shad, upper = STYLE.get(style_id, STYLE["clean-tech"])
    k = min(W, H) / 1080.0            # scale to the short edge: the same look in portrait and landscape
    # if the transcript is in a script the style font does not cover, swap to a covering font
    text_all = " ".join(w.get("cap", w["w"]) for w in words[:400])
    script_font = next((f for rx, f in SCRIPT_FONTS if rx.search(text_all)), None)
    if script_font and script_font != "noto-sans-devanagari-700":
        font = script_font
    deva_font = "kalam-700" if font == "kalam-700" else "noto-sans-devanagari-700"
    # which extra named styles the captions need, so render.py can embed exactly those faces in .fonts
    extra_fonts = []
    if DEVA.search(text_all):
        extra_fonts = [deva_font]
    elif script_font:
        extra_fonts = [script_font]   # may not exist locally; libass falls back to a system font of the same family
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,CVE {font},{int(size * k)},{ass_color(col)},{ass_color(hi)},{ass_color(outl)},{ass_color('#000000', 0x70)},0,0,0,0,100,100,0,0,1,{bord * k:.1f},{shad * k:.1f},2,{int(120 * k)},{int(120 * k)},{int((90 if H >= W else 170) * k)},1
Style: CapDeva,CVE {deva_font},{int(size * 0.92 * k)},{ass_color(col)},{ass_color(hi)},{ass_color(outl)},{ass_color('#000000', 0x70)},0,0,0,0,100,100,0,0,1,{bord * k:.1f},{shad * k:.1f},2,{int(120 * k)},{int(120 * k)},{int((90 if H >= W else 170) * k)},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    ev = []
    groups = chunks(words)
    for gi, g in enumerate(groups):
        texts = [w.get("cap", w["w"]) for w in g]
        if upper:
            texts = [t.upper() for t in texts]
        sty = "CapDeva" if any(DEVA.search(t) for t in texts) else "Cap"
        end_all = g[-1]["e"] + 0.25
        if gi + 1 < len(groups):
            end_all = min(end_all, groups[gi + 1][0]["s"])
        for i, w in enumerate(g):
            s = w["s"] if i else g[0]["s"]
            e = g[i + 1]["s"] if i + 1 < len(g) else end_all
            if e <= s:
                continue
            parts = []
            for j, t in enumerate(texts):
                t = t.replace("{", "(").replace("}", ")")
                parts.append("{\\c" + ass_color(hi) + "}" + t + "{\\c" + ass_color(col) + "}" if j == i else t)
            pop = "{\\fad(60,0)}" if i == 0 else ""
            ev.append(f"Dialogue: 0,{ts(s)},{ts(e)},{sty},,0,0,0,,{pop}" + " ".join(parts))
    path = os.path.join(work, out)
    open(path, "w", encoding="utf-8").write(head + "\n".join(ev) + "\n")
    meta = os.path.join(work, "captions_meta.json")
    json.dump({"font_files": [font] + extra_fonts, "scripts": [f for f in extra_fonts if f != font]},
              open(meta, "w"), ensure_ascii=False)
    return path


if __name__ == "__main__":
    work = os.path.abspath(sys.argv[1])
    st = load_state(work)
    r, asp = aspect_ratio(st)
    H = int(st.get("height") or 1080)
    W = int(round(H * r / 2) * 2) if r >= 1 else H
    H = H if r >= 1 else int(round(H / r / 2) * 2)
    print(json.dumps({"aspect": asp, "captions": build(work, [], st.get("style", "clean-tech"), W, H)}, indent=1))
