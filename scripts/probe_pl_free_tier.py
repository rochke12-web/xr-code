#!/usr/bin/env python3
"""Probe gen.pollinations.ai keyless behavior: free-tier vs paid models."""
import json, urllib.request, urllib.error

MODELS = [
    "openai/gpt-6.2-sol",
    "x-ai/grok-4.7",
    "moonshotai/kimi-k3.1-pro",
    "z-ai/glm-5.3",
    "openai/gpt-6-luna",
    "anthropic/claude-opus-5.5",
    "google/gemini-4-carbon",
]

for m in MODELS:
    body = json.dumps({
        "model": m,
        "messages": [{"role": "user", "content": "Reply with exactly: OK-1"}],
        "max_tokens": 16,
    }).encode()
    req = urllib.request.Request(
        "https://gen.pollinations.ai/v1/chat/completions",
        data=body,
        headers={"content-type": "application/json", "Referer": "https://xr-code.vercel.app"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            j = json.loads(r.read().decode())
            c = j.get("choices", [{}])[0].get("message", {}).get("content", "")
            print(f"{m} => HTTP {r.status} content={c[:90]!r}")
    except urllib.error.HTTPError as e:
        print(f"{m} => HTTP {e.code} {e.read().decode()[:140]!r}")
    except Exception as e:
        print(f"{m} => ERR {str(e)[:140]}")
