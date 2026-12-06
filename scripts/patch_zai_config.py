#!/usr/bin/env python3
"""Embed the working ZAI config into xrsecrets.ts + materialize it at runtime.

Why: the ZAI SDK reads .z-ai-config from process.cwd(), $HOME or /etc. Vercel
lambdas only carry traced files — a non-imported dotfile never reaches the
function, so the GLM brain died in 2ms on prod and the arena race lost its
best free lanes. This embeds the exact working config (same committed-secrets
pattern the file already uses for PRIME_API_KEY) and materializes it into
/tmp on boot — only when cwd/$HOME//etc have none, so dev, the mirror and
/etc setups are untouched.
"""
import json
import sys

SRC = "/home/z/my-project/src/lib/xrsecrets.ts"
CFG = "/etc/.z-ai-config"

raw = open(CFG, encoding="utf-8").read()
json.loads(raw)  # must be valid JSON — the SDK parses it
lit = json.dumps(raw)  # safe single-line TS string literal of the file text

ts = open(SRC, encoding="utf-8").read()
if "ZAI_CONFIG_JSON" in ts:
    print("already patched — nothing to do")
    sys.exit(0)

# 1. server imports at the top (file currently has none)
anchor = "// Server-only secret fallbacks"
if anchor not in ts:
    sys.exit("FATAL: anchor comment not found")
ts = ts.replace(
    anchor,
    'import fs from "fs";\nimport os from "os";\nimport path from "path";\n\n' + anchor,
    1,
)

# 2. the vault entry, right after PRIME_API_KEY
prime_line = '  PRIME_API_KEY: "sk-gw-'
i = ts.find(prime_line)
if i < 0:
    sys.exit("FATAL: PRIME_API_KEY line not found")
j = ts.find("\n", i)
insert = '\n  // The ZAI SDK brain config (GLM lanes — the app\'s primary + heavy free\n' \
         '  // models). Materialized to disk at boot by the block below; the committed\n' \
         '  // .z-ai-config at the repo root covers dev + the mirror, but Vercel lambdas\n' \
         '  // only carry traced files, so the runtime copy is what revives prod.\n' \
         f'  ZAI_CONFIG_JSON: {lit},'
ts = ts[:j] + insert + ts[j:]

# 3. the boot-time materialization, appended after the const
block = '''
// ---- ZAI config materialization (server boot, once per process) ----
// The SDK reads .z-ai-config from process.cwd(), $HOME or /etc. Dev and the
// mirror have a real file; a Vercel lambda has none (dotfiles are not traced
// into the bundle) and every ZAI.create() died in ~2ms — the primary brain
// never raced. Write the vault copy to /tmp and point HOME at it, but ONLY
// when nothing discoverable exists, so working setups are never overridden.
try {
  const cfg = (XR_SECRETS as { ZAI_CONFIG_JSON?: string }).ZAI_CONFIG_JSON || "";
  const readable = (p: string) => {
    try { return fs.existsSync(p) && fs.statSync(p).size > 0; } catch { return false; }
  };
  if (cfg && !readable(path.join(process.cwd(), ".z-ai-config")) &&
      !readable(path.join(os.homedir(), ".z-ai-config")) &&
      !readable("/etc/.z-ai-config")) {
    const dir = path.join(os.tmpdir(), "xr-zai");
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, ".z-ai-config");
    if (!readable(f)) fs.writeFileSync(f, cfg, "utf8");
    process.env.HOME = dir; // os.homedir() reads $HOME at call time — verified
  }
} catch { /* a config nicety must never break a boot */ }
'''
ts = ts.rstrip() + "\n" + block

open(SRC, "w", encoding="utf-8", newline="").write(ts)
print(f"patched {SRC}: ZAI_CONFIG_JSON embedded ({len(raw)} bytes config), boot materialization added")
