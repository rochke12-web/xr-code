#!/usr/bin/env python3
"""Install this skill for every common AI agent, on any OS. Free, no dependencies.

  python install.py                 # install for every agent folder found on this machine
  python install.py --list          # show the agent folders this machine has
  python install.py --only cursor   # install just one
  python install.py --target DIR    # install into any folder you name (e.g. a repo's .skills/)

It copies this folder (minus the installer itself) into:
  Claude Code   ~/.claude/skills/ai-video-editor
  Codex CLI     ~/.codex/skills/ai-video-editor            (and AGENTS.md at the repo level works too)
  OpenCode      ~/.config/opencode/skills/ai-video-editor
  Gemini CLI    ~/.gemini/skills/ai-video-editor
  Cursor        ~/.cursor/skills/ai-video-editor
  Copilot CLI   ~/.github/skills/ai-video-editor
  Generic       ~/.agents/skills/ai-video-editor           (Cline, Windsurf, Aider, Zed, ...)

Every folded copy is identical: the same SKILL.md and AGENTS.md, so each agent finds instructions
in the form it reads. Re-running the installer refreshes an existing copy.
"""
import argparse
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")


def targets():
    t = {
        "claude": os.path.join(HOME, ".claude", "skills"),
        "codex": os.path.join(HOME, ".codex", "skills"),
        "opencode": os.path.join(HOME, ".config", "opencode", "skills"),
        "gemini": os.path.join(HOME, ".gemini", "skills"),
        "cursor": os.path.join(HOME, ".cursor", "skills"),
        "copilot": os.path.join(HOME, ".github", "skills"),
        "agents": os.path.join(HOME, ".agents", "skills"),
    }
    win = sys.platform.startswith("win")
    if win:
        # GitHub Copilot CLI reads %USERPROFILE%\.github\skills on Windows too; Codex the same
        t["copilot"] = os.path.join(HOME, ".github", "skills")
    return t


AGENT_NAMES = {
    "claude": "Claude Code",
    "codex": "Codex CLI",
    "opencode": "OpenCode",
    "gemini": "Gemini CLI",
    "cursor": "Cursor",
    "copilot": "GitHub Copilot CLI",
    "agents": "generic agents (Cline, Windsurf, Aider, Zed, ...)",
}

IGNORE = shutil.ignore_patterns("install.py", "__pycache__", "*.pyc", ".git")


def install(src, dst):
    parent = os.path.dirname(dst)
    os.makedirs(parent, exist_ok=True)
    if os.path.exists(dst):
        shutil.rmtree(dst)
    shutil.copytree(src, dst, ignore=IGNORE)
    return dst


def main():
    ap = argparse.ArgumentParser(description="Install the AI Video Editor skill for every AI agent on this machine.")
    ap.add_argument("--list", action="store_true", help="just show which agent folders exist")
    ap.add_argument("--only", help="install for one agent key (see --list)")
    ap.add_argument("--target", help="install into this exact folder instead")
    a = ap.parse_args()

    ts = targets()
    if a.list:
        print("agent folders:")
        for k, d in ts.items():
            print(f"  {k:8s} {AGENT_NAMES[k]:45s} {'FOUND' if os.path.isdir(d) else '-'}   {d}")
        return 0
    if a.target:
        dst = install(HERE, os.path.abspath(a.target))
        print(f"installed to {dst}")
        return 0
    if a.only:
        if a.only not in ts:
            print("unknown agent:", a.only, "(one of:", ", ".join(ts), ")", file=sys.stderr)
            return 2
        dst = install(HERE, os.path.join(ts[a.only], "ai-video-editor"))
        print(f"installed for {AGENT_NAMES[a.only]}: {dst}")
        return 0

    found = [(k, d) for k, d in ts.items() if os.path.isdir(d)]
    # always install the generic one; install agent-specific copies where the machine already has that agent
    targets_to_use = [("agents", ts["agents"])] + found
    seen = set()
    for k, d in targets_to_use:
        dst = os.path.join(d, "ai-video-editor")
        if dst in seen:
            continue
        seen.add(dst)
        install(HERE, dst)
        print(f"installed for {AGENT_NAMES[k]}: {dst}")
    if len(seen) == 1:
        print("\nNo agent folders were found, so only the generic copy was written. If your agent keeps skills")
        print("elsewhere, run: python install.py --target <that folder>  (or just point the agent at this folder).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
