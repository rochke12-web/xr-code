# AI Video Editor (free, universal skill)

Give your AI agent a talking-head video. It asks you a few questions, then:

1. Transcribes it on your computer with Whisper — **any language** it knows (~99), auto-detected
2. Cuts the silent parts and your mistakes (retakes, false starts)
3. Adds motion graphics in one of 7 styles — **in the video's own shape** (16:9, 9:16, 4:5, 1:1, 4:3, 21:9)
4. Adds sound effects and optional captions, and renders the final MP4

No paid APIs. Everything runs locally: Whisper, ffmpeg and a headless browser.

- **Any topic.** The graphics are written for whatever your video is about; nothing is hardcoded to a subject.
- **Any shape.** Vertical clips stay vertical, square stays square; or ask for shorts/feed/cinema formats.
- **Any agent.** Claude Code, Codex CLI, Cursor, Gemini CLI, Copilot CLI, OpenCode, Cline, Windsurf, Aider, Zed…
- **Any OS.** Windows, macOS, Linux (and anything else with Python + ffmpeg).

## Install

1. Install **ffmpeg**
   - Windows: `winget install Gyan.FFmpeg` (then open a new terminal)
   - Mac: `brew install ffmpeg`
   - Linux: `sudo apt install ffmpeg` (or `dnf`, `pacman`)
2. Install **Python 3.9+** if you don't have it (python.org).
3. Unzip this folder somewhere stable, then run the installer:
   ```
   python install.py          # or: python3 install.py
   ```
   It copies the skill into every AI agent folder it finds (`~/.claude/skills`, `~/.codex/skills`,
   `~/.config/opencode/skills`, `~/.gemini/skills`, `~/.cursor/skills`, `~/.agents/skills`) — or use
   `python install.py --target <folder>` for anywhere else. Dragging the folder into
   `~/.claude/skills/ai-video-editor/` still works too.

## Use

Start your agent and say: **"Edit my video C:\path\to\video.mp4"**.

The first time, the agent runs the setup script, which installs the Python packages and the headless
browser (free, one time). You can also run it yourself:

```
python scripts/setup.py --check     # what is missing
python scripts/setup.py             # install it
```

Without an agent you can drive the scripts by hand: `transcribe.py` → `cut.py` → write `story.js`
see `AGENTS.md` → `render.py`.

## Good to know

- The first transcription downloads a Whisper model once (0.5 to 1.6 GB).
- Non-English language models are larger; on a laptop without an NVIDIA GPU they can take about as long
  as the video.
- Long videos use a lot of your AI plan's usage, because the agent reads the transcript and writes
  the graphics code.
- Changing a video's shape crops the footage to fill it (center crop); graphics re-layout on their own.

Made by Nafay 3D: youtube.com/@nafay3d — made universal for every agent, language and ratio.
