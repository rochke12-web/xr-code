#!/usr/bin/env python3
"""Unify the XR-Code build at the source level.

The shipped payload (src/app/payload.ts) had drifted stale: the sidebar
upgrades (date groups, pin, rename, new chat) lived only in the HTML source
while prod served an older build, and the Drive-connect patch existed only as
a payload-level append that any fresh build_private.py run silently dropped.

This script makes the source the single source of truth again:
  1. append scripts/drive_patch.html (Google Drive connect)      [marker-guarded]
  2. append scripts/zai_chats_patch.html (per-chat URLs + share) [marker-guarded]
  3. run build_private.py  (obfuscate app script, minify CSS -> payload.ts)
  4. verify: markers present, script-block counts preserved, payload round trip
"""
import base64
import hashlib
import re
import subprocess
import sys

ROOT = '/home/z/my-project'
SRC = f'{ROOT}/download/xr-code.html'
DRIVE = f'{ROOT}/scripts/drive_patch.html'
ZAI = f'{ROOT}/scripts/zai_chats_patch.html'
XRCFG = f'{ROOT}/src/lib/xrsecrets.ts'

DRIVE_MARK = 'Google Drive connect - chat storage wiring'
ZAI_MARK = 'XR-ZAI-CHAT-PATCH v2'
TRI_MARK = 'XR-TRIPLATFORM'


def read(p):
    with open(p, encoding='utf-8') as f:
        return f.read()


def write(p, s):
    with open(p, 'w', encoding='utf-8', newline='') as f:
        f.write(s)


def key():
    m = re.search(r'XR_PAYLOAD_KEY:\s*"([0-9a-fA-F]{16,64})"', read(XRCFG))
    return m.group(1)


html = read(SRC)
orig_len = len(html)
print(f'source: {orig_len} bytes, <script> blocks: {html.count("<script>")}')

for path, mark in ((DRIVE, DRIVE_MARK), (ZAI, ZAI_MARK)):
    block = read(path)
    if mark in html:
        print(f'  {mark[:40]}... already present, skip')
        continue
    if not block.strip().endswith('</script>'):
        sys.exit(f'FATAL: {path} does not end with </script>')
    if not block.isascii():
        sys.exit(f'FATAL: {path} is not pure ASCII')
    html = html.replace('</body>\n</html>', block + '\n</body>\n</html>')
    if mark not in html:
        sys.exit(f'FATAL: appending {path} failed (no </body></html> tail?)')
    print(f'  appended {path.split("/")[-1]}: +{len(block)} bytes ({mark[:36]}...)')

write(SRC, html)
print(f'source now: {len(html)} bytes (+{len(html) - orig_len}), <script> blocks: {html.count("<script>")}')

# ---- rebuild ----------------------------------------------------------------
r = subprocess.run(['python3', f'{ROOT}/scripts/build_private.py'],
                   capture_output=True, text=True)
print(r.stdout, end='')
if r.returncode != 0:
    sys.exit(f'FATAL: build_private.py failed:\n{r.stderr}')
if r.stderr.strip():
    print('build stderr:', r.stderr[:500])

# ---- verify -----------------------------------------------------------------
priv = read(f'{ROOT}/download/xr-code-private.html')
for mark in (DRIVE_MARK, ZAI_MARK, TRI_MARK, 'XR-Code', 'btnNewChat', 'cl-h', 'chatGroupName'):
    if mark not in priv:
        sys.exit(f'FATAL: build output missing marker: {mark}')
if priv.count('<script>') != html.count('<script>'):
    sys.exit('FATAL: script block count changed in build output')
print('markers OK, script block count preserved:',
      priv.count('<script>'), 'blocks')

# payload round trip: utf-8 bytes XOR key must reproduce the private build
ts = read(f'{ROOT}/src/app/payload.ts')
b64 = re.search(r'APP_B64 = "([^"]+)"', ts).group(1)
K = key()
cipher = base64.b64decode(b64)
plain = bytes(c ^ ord(K[i % len(K)]) for i, c in enumerate(cipher)).decode('utf-8')
if plain != priv:
    sys.exit('FATAL: payload round trip mismatch')
print('payload round trip VERIFIED:', len(priv), 'bytes, md5',
      hashlib.md5(priv.encode("utf-8")).hexdigest())

# syntax-check every appended (non-obfuscated) script block in the build
app_js = re.search(r'<script>(.*?)</script>', priv, re.S).group(1)
blocks = re.findall(r'<script>(.*?)</script>', priv, re.S)
print(f'{len(blocks)} script blocks: main {len(app_js) // 1024} KB (obfuscated) +',
      ', '.join(f'{len(b) // 1024 or max(1, len(b) // 1024)}' for b in blocks[1:]), 'KB others')
open('/tmp/zai_check_main.js', 'w').write(app_js)
subprocess.run(['node', '--check', '/tmp/zai_check_main.js'], check=True)
for i, b in enumerate(blocks[1:], 2):
    open(f'/tmp/zai_check_{i}.js', 'w').write(b)
    subprocess.run(['node', '--check', f'/tmp/zai_check_{i}.js'], check=True)
print('node --check passed on all script blocks')
print('BUILD OK')
