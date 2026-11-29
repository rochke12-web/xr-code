"""Shared helpers for the ai-video-editor scripts (paths, ffmpeg, project state, local web server)."""
import json
import os
import re
import shutil
import subprocess
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

# Windows consoles often default to a legacy code page: keep Hindi text from crashing prints
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

SKILL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STYLES_DIR = os.path.join(SKILL_DIR, "styles")


def die(msg, code=1):
    print("ERROR: " + msg, file=sys.stderr)
    sys.exit(code)


def need(tool):
    path = shutil.which(tool)
    if not path:
        die(f"'{tool}' was not found. Run: python scripts/setup.py")
    return path


def run(cmd, quiet=True, **kw):
    """Run a command, raising with its stderr on failure."""
    p = subprocess.run(cmd, stdout=subprocess.PIPE if quiet else None, stderr=subprocess.PIPE, **kw)
    if p.returncode != 0:
        err = p.stderr.decode("utf-8", "replace")[-3000:] if p.stderr else ""
        die(f"command failed: {' '.join(map(str, cmd[:6]))} ...\n{err}")
    return p


def probe(path):
    """Basic facts about a video: duration, fps, size, audio."""
    need("ffprobe")
    p = run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", path])
    info = json.loads(p.stdout)
    v = next((s for s in info["streams"] if s["codec_type"] == "video"), None)
    a = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    if v is None:
        die(f"no video stream in {path}")

    def rate(r):
        try:
            n, d = r.split("/")
            return float(n) / float(d) if float(d) else 0.0
        except Exception:
            return 0.0

    w, h = int(v["width"]), int(v["height"])
    rot = 0
    for sd in v.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = int(sd["rotation"])
    if (v.get("tags") or {}).get("rotate"):
        rot = int(v["tags"]["rotate"])
    if abs(rot) in (90, 270):
        w, h = h, w
    fps = rate(v.get("avg_frame_rate", "0/0")) or rate(v.get("r_frame_rate", "0/0")) or 30.0
    dur = float(info["format"].get("duration") or v.get("duration") or 0)
    return {"width": w, "height": h, "fps": fps, "duration": dur, "has_audio": a is not None,
            "audio_rate": int(a.get("sample_rate", 48000)) if a else 48000}


def pick_fps(fps):
    """Snap a (possibly variable) frame rate to a standard constant one."""
    for std in (23.976, 24, 25, 29.97, 30, 50, 59.94, 60):
        if abs(fps - std) < 0.6:
            return 30 if std == 29.97 else 60 if std == 59.94 else 24 if std == 23.976 else std
    return 60 if fps > 45 else 30


def out_height(src_short, want=None):
    """The resolution of the output, given as its SHORT edge: the meaning "1080p" has everywhere.

    1080 -> 1920x1080 landscape, 1080x1920 portrait, 1080x1080 square, 1080x1350 (4:5) feed.
    `want` is what the user asked for; without it the default is 1080 (720 for small sources).
    Requesting more than the source's own short edge only upscales the footage: allowed, and noted
    by the callers, never silently capped (a 1080p landscape source can still become a 4K portrait).
    """
    src = int(src_short or 1080)
    if want:
        return max(480, int(want))
    return 720 if src < 1080 else 1080


# ---------------------------------------------------------------------------------------------
# Aspect ratios. A project's output shape is stored in edit.json as "aspect" ("9:16", "1:1", ...).
# "auto" (or a missing value) keeps whatever shape the cut has, and cut.py preserves the source's
# shape by default, so the whole pipeline adapts to any video: vertical, square, wide, cinema.
# ---------------------------------------------------------------------------------------------
ASPECT_PRESETS = {
    "16:9": (16, 9), "9:16": (9, 16), "1:1": (1, 1), "4:5": (4, 5),
    "4:3": (4, 3), "3:4": (3, 4), "21:9": (21, 9), "3:2": (3, 2), "2:3": (2, 3),
}


def parse_aspect(text):
    """'9:16' -> (9, 16); '9x16' and ' 9 / 16 ' are accepted too. None/invalid -> None."""
    if not text:
        return None
    m = re.match(r"^\s*(\d+(?:\.\d+)?)\s*[:x/\-]\s*(\d+(?:\.\d+)?)\s*$", str(text))
    if not m:
        return None
    w, h = float(m.group(1)), float(m.group(2))
    return (w, h) if w > 0 and h > 0 else None


def aspect_label(aw, ah):
    """(9, 16) -> '9:16', (1920, 1080) -> '16:9'; snapped to a preset for the common shapes."""
    if not aw or not ah:
        return "16:9"
    r = aw / ah
    for name, (a, b) in ASPECT_PRESETS.items():
        if abs(r - a / b) / (a / b) < 0.012:
            return name
    return f"{round(aw)}:{round(ah)}"


def source_aspect(info):
    """The source's own shape as a label. Rotated phone clips already arrive corrected from probe()."""
    return aspect_label(info["width"], info["height"])


def resolve_aspect(state, info=None, given=None):
    """Decide the project's output aspect: an explicit value wins, then the project state, then
    the source's own shape. Returns a normalized label."""
    asp = given or state.get("aspect")
    if asp and asp != "auto":
        p = parse_aspect(asp)
        if p:
            return aspect_label(*p)
        die(f"could not read the aspect '{asp}'. Use width:height, for example 9:16, 1:1, 4:5, 16:9.")
    if info:
        return source_aspect(info)
    return "16:9"


def aspect_ratio(state, info=None, given=None):
    label = resolve_aspect(state, info, given)
    p = parse_aspect(label) or (16, 9)
    return p[0] / p[1], label


def out_size(state, info, want_height=None, aspect=None):
    """Output (width, height) for the chosen aspect.

    The resolution knob is the SHORT edge (what "1080p" means everywhere): 1080 gives 1920x1080
    landscape, 1080x1920 portrait, 1080x1080 square. Projects remember it as "res", so renders and
    re-renders keep the same quality; the stored width/height are only a cache of the last render.
    """
    r, label = aspect_ratio(state, info, aspect)
    src_short = min(info["width"], info["height"])
    short = out_height(src_short, want_height or state.get("res"))
    if r >= 1:
        H = int(round(short / 2) * 2)
        W = int(round(H * r / 2) * 2)
    else:
        W = int(round(short / 2) * 2)
        H = int(round(W / r / 2) * 2)
    return W, H, label


def load_state(work):
    p = os.path.join(work, "edit.json")
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}


def save_state(work, **kv):
    st = load_state(work)
    st.update(kv)
    json.dump(st, open(os.path.join(work, "edit.json"), "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    return st


def styles():
    return json.load(open(os.path.join(STYLES_DIR, "index.json"), encoding="utf-8"))


def style_meta(sid):
    p = os.path.join(STYLES_DIR, sid, "style.json")
    if not os.path.exists(p):
        die(f"unknown style '{sid}'. Choose one of: " + ", ".join(s["id"] for s in styles()))
    return json.load(open(p, encoding="utf-8"))


def build_page(work, style_id, story="story.js", out="page.html", skill_url="/skill", footage="cut.mp4",
               aspect=None, out_w=None, out_h=None):
    """Write the preview/render page for this project.

    The page always loads engine/universal.js: it maps the style's 1280x720 design onto whatever
    shape the output has (16:9, 9:16, 1:1, 4:5, ...) and provides the UVK scene kit for story.js.
    """
    meta = style_meta(style_id)
    st = load_state(work)
    asp = resolve_aspect(st, None, aspect)
    aw, ah = parse_aspect(asp) or (16, 9)
    # the real frame: what the renderer will encode. Falls back to the cut's stored size.
    if out_w and out_h:
        ow, oh = int(out_w), int(out_h)
    else:
        ow, oh = int(st.get("width") or 0), int(st.get("height") or 0)
        if not ow or not oh:
            oh = int(st.get("height") or 1080)
            ow = int(round(oh * aw / ah / 2) * 2)
    tpl = open(os.path.join(SKILL_DIR, "engine", "page.html"), encoding="utf-8").read()
    html = (tpl.replace("{{TITLE}}", f"{meta['title']} edit")
               .replace("{{SKILL}}", skill_url)
               .replace("{{STYLE}}", style_id)
               .replace("{{STORY}}", story)
               .replace("{{FONTS}}", json.dumps(meta["fonts"]))
               .replace("{{FOOTAGE}}", json.dumps(footage))
               .replace("{{ASPECT}}", json.dumps(asp))
               .replace("{{ASPECT_ATTR}}", asp)
               .replace("{{OUTW}}", str(ow))
               .replace("{{OUTH}}", str(oh))
               .replace("{{STYLE_JSON}}", json.dumps(style_id)))
    open(os.path.join(work, out), "w", encoding="utf-8").write(html)
    return os.path.join(work, out)


class _Handler(SimpleHTTPRequestHandler):
    roots = {}

    def translate_path(self, path):
        path = path.split("?", 1)[0].split("#", 1)[0]
        for prefix, root in self.roots.items():
            if path.startswith(prefix + "/"):
                rel = path[len(prefix) + 1:]
                from urllib.parse import unquote
                full = os.path.normpath(os.path.join(root, unquote(rel)))
                if os.path.commonpath([full, root]) == root:
                    return full
        return os.path.join(self.roots.get("/work", "."), "__nope__")

    def send_head(self):
        # byte ranges, so the preview's <video> can seek
        rng = self.headers.get("Range")
        path = self.translate_path(self.path)
        if not rng or not os.path.isfile(path):
            return super().send_head()
        try:
            size = os.path.getsize(path)
            a, b = rng.replace("bytes=", "").split("-")[:2]
            start = int(a) if a else max(0, size - int(b))
            end = min(int(b), size - 1) if (a and b) else size - 1
            f = open(path, "rb")
            f.seek(start)
            self.send_response(206)
            self.send_header("Content-Type", self.guess_type(path))
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            self._remaining = end - start + 1
            return f
        except Exception:
            return super().send_head()

    def copyfile(self, source, outputfile):
        n = getattr(self, "_remaining", None)
        if n is None:
            return super().copyfile(source, outputfile)
        self._remaining = None
        while n > 0:
            buf = source.read(min(65536, n))
            if not buf:
                break
            try:
                outputfile.write(buf)
            except (BrokenPipeError, ConnectionResetError):
                break
            n -= len(buf)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def log_message(self, *a):
        pass


def serve(work, port=0):
    """Serve /work (the project folder) and /skill (this skill) on localhost. Returns (server, base_url)."""
    handler = type("H", (_Handler,), {"roots": {"/work": os.path.abspath(work), "/skill": SKILL_DIR}})
    handler.extensions_map = dict(SimpleHTTPRequestHandler.extensions_map, **{".js": "text/javascript", ".mp4": "video/mp4", ".woff2": "font/woff2"})
    srv = ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"
