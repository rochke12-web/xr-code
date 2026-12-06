#!/usr/bin/env python3
"""Strip the marker-guarded appended patch block from download/xr-code.html so
build_zai.py re-appends the freshly edited scripts/zai_chats_patch.html.

The zai patch lives in the source in two places that must stay identical:
  scripts/zai_chats_patch.html   (the canonical edit target)
  download/xr-code.html          (the copy build_zai.py appended, guarded by
                                  the XR-ZAI-CHAT-PATCH v2 marker)
Editing the script file alone would never propagate once the marker is in the
source, so this removes the appended block (and only that block) first.
"""
import re
import sys

SRC = '/home/z/my-project/download/xr-code.html'
MARK = 'XR-ZAI-CHAT-PATCH v2'

with open(SRC, encoding='utf-8') as f:
    html = f.read()

if MARK not in html:
    print('patch block not present in source - nothing to strip')
    sys.exit(0)

# the appended block is the last <script>...</script> before </body>; find the
# script opener that immediately precedes the marker line
idx = html.find(MARK)
start = html.rfind('<script>', 0, idx)
end = html.find('</script>', idx)
if start < 0 or end < 0:
    sys.exit('FATAL: could not locate the appended patch block boundaries')
end += len('</script>')
# keep any newline the block sat on clean
tail = html[end:]
stripped = html[:start] + tail.lstrip('\n')
# sanity: the drive patch and app markers must survive
for must in ('Google Drive connect - chat storage wiring', 'XR-TRIPLATFORM', 'btnNewChat'):
    if must not in stripped:
        sys.exit(f'FATAL: stripping removed a required marker: {must}')
if MARK in stripped:
    sys.exit('FATAL: a second zai patch copy is present - aborting')

with open(SRC, 'w', encoding='utf-8', newline='') as f:
    f.write(stripped)
print(f'stripped appended patch: {len(html)} -> {len(stripped)} bytes (-{len(html) - len(stripped)})')
