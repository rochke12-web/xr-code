#!/usr/bin/env python3
"""Probe which models the internal Z.ai gateway (the SDK lane) actually serves.
Tiny max_tokens=8 probes — one-off availability check for the free fleet."""
import re, json, base64, urllib.request, urllib.error

src = open("/home/z/my-project/src/lib/zai-config-bundle.ts").read()
cfg = json.loads(base64.b64decode(re.search(r'ZAI_CONFIG_B64\s*=\s*"([^"]+)"', src).group(1)).decode())
base = (cfg.get("baseUrl") or "").rstrip("/")
tok = cfg.get("token") or ""
models = ["glm-5.3", "glm-5.3-flash", "glm-4.6", "kimi-k2", "kimi-k3.1-pro", "kimi-k2.6", "dpsk-4.1", "argon-1.0"]

for m in models:
    body = json.dumps({"model": m, "messages": [{"role": "user", "content": "say OK"}], "max_tokens": 8}).encode()
    req = urllib.request.Request(base + "/chat/completions", data=body, headers={
        "content-type": "application/json",
        "authorization": "Bearer " + tok,
    }, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            j = json.loads(r.read().decode())
            c = (j.get("choices") or [{}])[0].get("message", {}).get("content", "")
            print(f"{m} => HTTP {r.status} {c[:40]!r}")
    except urllib.error.HTTPError as e:
        print(f"{m} => HTTP {e.code} {e.read().decode()[:110]!r}")
    except Exception as e:
        print(f"{m} => ERR {str(e)[:110]}")
