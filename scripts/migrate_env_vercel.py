#!/usr/bin/env python3
"""Migrate .env DATABASE_URL to the Vercel project (production+preview).
Value is read from the file and posted — never printed."""
import json
import os
import sys
import urllib.parse
import urllib.request

# the PAT never lives in the repo — export VERCEL_TOKEN before running
# (GitHub push protection rightly blocks hardcoded tokens)
TOKEN = os.environ.get("VERCEL_TOKEN", "")
PRJ = "prj_lvwWZS9TFYBqWIlquenPMgmfJ4jk"


def main() -> int:
    if not TOKEN:
        print("set VERCEL_TOKEN in the environment first")
        return 1
    val = ""
    for line in open("/home/z/my-project/.env", encoding="utf-8"):
        line = line.strip()
        if line.startswith("DATABASE_URL="):
            val = line.split("=", 1)[1].strip().strip('"').strip("'")
            break
    if not val:
        print("no DATABASE_URL found")
        return 1
    host = urllib.parse.urlsplit(val).netloc if ":" in val or "." in val else "?"
    masked = host.split("@")[-1] if "@" in host else host  # no creds in output

    body = json.dumps({
        "key": "DATABASE_URL",
        "value": val,
        "type": "encrypted",
        "target": ["production", "preview"],
    }).encode()
    req = urllib.request.Request(
        f"https://api.vercel.com/v9/projects/{PRJ}/env",
        data=body,
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            j = json.loads(r.read().decode())
            print("created env DATABASE_URL ->", j.get("key"), "| target prod+preview | host:", masked)
            return 0
    except urllib.error.HTTPError as e:
        detail = e.read().decode()[:200]
        if e.code == 409:
            print("already exists (409) — fine")
            return 0
        print("HTTP", e.code, detail)
        return 1


if __name__ == "__main__":
    sys.exit(main())
