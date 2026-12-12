"""Patch XR-Code app HTML (download/xr-code.html) — Google Drive round 2.

Two gaps closed:
1. The MAIN chat POST never rode window.xrDriveHeaders() → the server never
   saw x-xr-drive-token → generated files (exe/zip/xlsx/...) could never land
   in the user's Drive. Now the live send carries the token like the rest.
2. Generated-file cards render an "Open in Drive" chip when the reply's asset
   carries a `drive` link (server fills it after the bonus Drive upload).

The history path re-uses assetEl() so one renderer patch covers live + saved.
"""
import re, shutil, sys

SRC = '/home/z/my-project/download/xr-code.html'
BAK = '/home/z/my-project/scripts/xr-pre-drive2.html'

html = open(SRC, encoding='utf-8').read()
shutil.copyfile(SRC, BAK)
orig = html

# ---- Patch 1: main chat POST rides the Drive token header ----
old_call = """  const call = () => fetch(API_BASE + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: ctx, model: S.model || 'auto', mode: S.mode || 'koder' })   // engine + mode ride together
  });"""
new_call = """  const call = () => fetch(API_BASE + '/api/chat', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, window.xrDriveHeaders ? window.xrDriveHeaders() : {}),
    body: JSON.stringify({ messages: ctx, model: S.model || 'auto', mode: S.mode || 'koder' })   // engine + mode ride together; the Drive token rides too — builds land in the user's Drive
  });"""
assert html.count(old_call) == 1, 'main call fetch not found exactly once: %d' % html.count(old_call)
html = html.replace(old_call, new_call)

# ---- Patch 2: Drive chip on generated-file cards (live + history via assetEl) ----
old_card = """    card.querySelector('.file-name').textContent = as.name || 'file';
    row.append(card);
    // arena mode — runnable apps RUN right here: games and sites built by the
    // brain open in the sandbox (auto-open happens on the live reply; this
    // button re-runs any saved one, including from history)"""
new_card = """    card.querySelector('.file-name').textContent = as.name || 'file';
    if(as.drive){                                        // the server mirrored this build into the user's own Drive
      card.querySelector('.file-meta').innerHTML = (as.size ? window.fmtSz(as.size) : 'download') + ' · also in your Drive';
      const dv = document.createElement('a'); dv.className = 'file-run'; dv.type = 'button';
      dv.href = as.drive; dv.target = '_blank'; dv.rel = 'noopener'; dv.title = 'Also saved in your Google Drive';
      dv.innerHTML = '<svg class="ic small"><use href="#i-cloud"/></svg><span>Drive</span>';
      row.append(dv);
    }
    row.append(card);
    // arena mode — runnable apps RUN right here: games and sites built by the
    // brain open in the sandbox (auto-open happens on the live reply; this
    // button re-runs any saved one, including from history)"""
assert html.count(old_card) == 1, 'file-card block not found exactly once: %d' % html.count(old_card)
html = html.replace(old_card, new_card)

assert html != orig
open(SRC, 'w', encoding='utf-8').write(html)
print('patched OK: +%d bytes' % (len(html) - len(orig)))
for marker in ('xrDriveHeaders ? window.xrDriveHeaders() : {}),\n    body: JSON.stringify({ messages: ctx', "dv.href = as.drive"):
    assert marker in html, 'marker missing: ' + marker[:60]
print('markers verified')
