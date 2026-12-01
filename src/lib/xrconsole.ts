import { loadChats, storeMeta } from "./chat-store";

// ---- Admin chat console ----
// Two pieces the master panel needed: the FULL history of a user's synced
// chats (the old /api/admin/chats trimmed to 40x40 and stripped attachments —
// the master asked for the whole thing), and a standalone reader page that
// opens in its own browser tab/window: every user (online and offline) on the
// left, their complete transcripts on the right, images included. Strictly
// read-only — nothing here writes, mutates or deletes user data.

const MSG_DATA_CAP = 2.5 * 1024 * 1024; // keep attachment previews up to 2.5MB each
const TOTAL_CAP = 14 * 1024 * 1024;     // ~14MB response budget before images get dropped

export type FullHistory = {
  ok: true;
  uid: string;
  savedAt: number | null;
  bytes: number;
  totalMessages: number;
  imagesDropped: boolean;
  chats: { id: unknown; title: unknown; ts: unknown; messages: Record<string, unknown>[] }[];
};

// every chat, every message — attachments kept as data:image previews while
// they fit the budget, `send` blobs never leave the server. Reads through the
// hybrid chat store: file-backed on writable hosts, Firestore on Vercel —
// so offline users' synced history is served on BOTH.
export async function fullHistory(uid: string): Promise<FullHistory> {
  const chats = (await loadChats(uid)) as Array<Record<string, unknown>>;
  const meta = await storeMeta(uid);
  let budget = TOTAL_CAP;
  let imagesDropped = false;
  let totalMessages = 0;
  const out = chats.map((c) => {
    const msgs = Array.isArray(c.messages) ? (c.messages as Array<Record<string, unknown>>) : [];
    totalMessages += msgs.length;
    return {
      id: c.id,
      title: c.title,
      ts: c.ts,
      messages: msgs.map((m) => {
        const o: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(m || {})) {
          if (k === "send") continue;
          if (k === "d") {
            if (typeof v === "string" && v.startsWith("data:image/") && v.length <= MSG_DATA_CAP && v.length <= budget) {
              budget -= v.length;
              o[k] = v;
            } else {
              imagesDropped = imagesDropped || (typeof v === "string" && v.length > MSG_DATA_CAP);
              o[k] = { dropped: true, size: typeof v === "string" ? v.length : 0 };
            }
            continue;
          }
          o[k] = v;
        }
        return o;
      }),
    };
  });
  return { ok: true, uid, savedAt: meta.savedAt, bytes: meta.bytes, totalMessages, imagesDropped, chats: out };
}

// the standalone reader — one HTML document, opens in its own tab. Inner JS
// uses plain string concat (no nested template literals) to keep escaping sane.
export function buildConsolePage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>XR-Code · Chat console</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box;margin:0}
body{background:#0a0a0a;color:#fafafa;font:14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;min-height:100vh;display:flex;flex-direction:column}
header{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 16px;background:#111;border-bottom:1px solid #222;position:sticky;top:0;z-index:5}
header h1{font-size:15px;letter-spacing:.02em;margin-right:auto;display:flex;align-items:center;gap:8px}
header h1 .dot{width:8px;height:8px;border-radius:50%;background:#22c55e;display:inline-block}
button,select{background:#1d1d1d;color:#fafafa;border:1px solid #333;border-radius:8px;padding:6px 12px;font-size:13px;cursor:pointer}
button:hover{background:#262626}
button.on{background:#fafafa;color:#0a0a0a;border-color:#fafafa}
input{background:#161616;color:#fafafa;border:1px solid #333;border-radius:8px;padding:6px 10px;font-size:13px}
#wrap{display:grid;grid-template-columns:300px 1fr;flex:1;min-height:0}
aside{border-right:1px solid #222;overflow-y:auto;padding:10px;background:#0d0d0d}
main{overflow-y:auto;padding:14px 18px}
.usr{padding:9px 10px;border-radius:10px;cursor:pointer;border:1px solid transparent;margin-bottom:6px}
.usr:hover{background:#161616}
.usr.sel{background:#161616;border-color:#333}
.usr .m{font-size:13px;word-break:break-all}
.usr .sub{display:flex;gap:6px;flex-wrap:wrap;margin-top:3px;font-size:11px}
.tag{background:#1d1d1d;border:1px solid #333;border-radius:999px;padding:1px 8px;color:#bbb}
.tag.on{color:#22c55e;border-color:#22c55e44}
.tag.off{color:#888}
.tag.master{color:#f59e0b;border-color:#f59e0b66}
.tag.admin{color:#60a5fa;border-color:#60a5fa66}
.tag.blk{color:#ef4444;border-color:#ef444466}
.tag.chats{color:#a78bfa;border-color:#a78bfa66}
.chatbar{display:flex;gap:8px;overflow-x:auto;padding-bottom:10px;margin-bottom:12px;border-bottom:1px solid #222;flex-wrap:wrap}
.chatbar button{white-space:nowrap;border-radius:999px}
.chatbar button.sel{background:#fafafa;color:#0a0a0a}
.chead{font-size:13px;color:#888;margin-bottom:10px;display:flex;gap:10px;flex-wrap:wrap}
.msg{max-width:820px;margin:0 0 14px;padding:10px 14px;border-radius:14px;white-space:pre-wrap;word-break:break-word}
.msg.u{background:#1e3a8a33;border:1px solid #1e3a8a;margin-left:auto}
.msg.a{background:#151515;border:1px solid #262626}
.msg .who{font-size:11px;color:#888;margin-bottom:4px;display:flex;gap:8px}
.msg img{max-width:min(360px,100%);max-height:320px;border-radius:10px;display:block;margin-top:8px;border:1px solid #333}
.drop{color:#888;font-style:italic;font-size:12px}
#empty{color:#666;text-align:center;margin-top:15vh;font-size:15px}
mark{background:#f59e0b;color:#000;border-radius:2px}
.hint{color:#777;font-size:12px;margin:6px 0 14px}
#uq{width:100%;box-sizing:border-box;background:#111;color:#eee;border:1px solid #333;border-radius:8px;padding:7px 10px;margin-bottom:4px;font-size:13px}
#uq:focus{outline:none;border-color:#555}
#uqc{color:#666;font-size:11px;margin-bottom:8px;display:block}
.usr{position:relative}
.ban{margin-top:6px;font-size:11px;padding:3px 10px;border-radius:7px;border:1px solid #533;background:#160d0d;color:#f87171;cursor:pointer}
.ban:hover{border-color:#f87171;background:#241212}
.allsec{border-top:2px solid #222;margin-top:18px;padding:14px 0 4px}
.allsec h2{margin:0 0 10px;font-size:16px;color:#eee}
#allprog{color:#888;font-style:italic}
.backbtn{display:none}
@media (max-width:760px){
  #wrap{grid-template-columns:1fr}
  aside{max-height:38vh;border-right:0;border-bottom:1px solid #222}
  main{padding:12px}
  .backbtn{display:inline-block}
}
</style>
</head>
<body>
<header>
  <h1><span class="dot"></span> XR-Code · chat console <span style="color:#666;font-weight:400">(read-only)</span></h1>
  <button id="allchats" style="font-size:12px">All chats</button>
  <input id="q" type="search" placeholder="Search messages…" style="width:min(220px,40vw)">
  <label style="font-size:12px;color:#999;display:flex;gap:5px;align-items:center"><input type="checkbox" id="live"> live ·10s</label>
  <button id="refresh">Refresh</button>
  <button id="back" class="backbtn">← users</button>
</header>
<div id="wrap">
  <aside id="users"><div class="hint">loading users…</div></aside>
  <main id="reader"><div id="empty">Pick a user on the left — every chat they synced to this server opens here, offline included.</div></main>
</div>
<script>
(function(){
  var $ = function(s){ return document.querySelector(s); };
  var esc = function(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
  var state = { users: [], sel: null, chats: [], selChat: null, timer: null, q: '', uq: '', lastMeta: null, view: null };

  function when(ts){ if(!ts) return ''; var d = new Date(ts); return isNaN(d) ? '' : d.toLocaleString(); }
  function ago(ts){ if(!ts) return 'never'; var m = Math.floor((Date.now() - ts) / 60000);
    if(m < 2) return 'just now'; if(m < 60) return m + 'm ago'; var h = Math.floor(m / 60);
    if(h < 24) return h + 'h ago'; return Math.floor(h / 24) + 'd ago'; }

  // ---------- users ----------
  function loadUsers(){
    return fetch('/api/admin/users', { cache: 'no-store' }).then(function(r){
      if(r.status === 403){ $('#users').innerHTML = '<div class="hint">admin access only — sign in as the master or an added admin.</div>'; throw new Error('forbidden'); }
      return r.json();
    }).then(function(d){
      if(!(d && d.ok && Array.isArray(d.users))) throw new Error('bad payload');
      state.users = d.users; paintUsers();
    }).catch(function(e){ if(String(e) !== 'Error: forbidden') $('#users').innerHTML = '<div class="hint">could not reach the server.</div>'; });
  }
  function paintUsers(){
    var html = '<input id="uq" type="search" placeholder="search gmail — type to find + ban…" value="' + esc(state.uq || '') + '">';
    html += '<span id="uqc"></span>';
    html += '<div class="hint">' + state.users.length + ' account(s) · click one to read its chats · "All chats" in the header reads everyone</div>';
    html += state.users.map(function(u){
      var ls = u.lastSignIn ? Date.parse(u.lastSignIn) : 0;
      var fresh = ls && (Date.now() - ls) < 24 * 3600 * 1000;
      var tags = (u.blocked ? '<span class="tag blk">blocked</span>' : '') +
        (fresh ? '<span class="tag on">active · ' + esc(ago(ls)) + '</span>' : '<span class="tag off">offline' + (ls ? ' · ' + esc(ago(ls)) : '') + '</span>') +
        (u.hasChats ? '<span class="tag chats">chats synced</span>' : '');
      return '<div class="usr' + (state.sel === u.uid ? ' sel' : '') + '" data-uid="' + esc(u.uid) + '" data-email="' + esc(u.email) + '">' +
        '<div class="m">' + (esc(u.email) || esc(u.uid)) + '</div><div class="sub">' + tags + '</div>' +
        '<button class="ban" data-email="' + esc(u.email) + '" data-blocked="' + (u.blocked ? '1' : '') + '" title="' + (u.blocked ? 'Unban this account' : 'Block this account') + '">' + (u.blocked ? 'Unban' : 'Ban') + '</button></div>';
    }).join('');
    $('#users').innerHTML = html;
    Array.prototype.forEach.call(document.querySelectorAll('.usr'), function(el){
      el.onclick = function(){ selectUser(el.dataset.uid); };
    });
    Array.prototype.forEach.call(document.querySelectorAll('#users .ban'), function(b){
      b.onclick = function(ev){ ev.stopPropagation(); banUser(b.dataset.email, b.dataset.blocked !== '1', b); };
    });
    $('#uq').addEventListener('input', applyUq);
    applyUq();
  }
  // gmail search — filters the account list as you type, no re-render (keeps focus)
  function applyUq(){
    var inp = $('#uq'); if(!inp) return;
    var v = (inp.value || '').trim().toLowerCase(); state.uq = v;
    var n = 0;
    Array.prototype.forEach.call(document.querySelectorAll('#users .usr'), function(el){
      var hit = !v || String(el.dataset.email || '').toLowerCase().indexOf(v) > -1 || String(el.dataset.uid || '').toLowerCase().indexOf(v) > -1;
      el.style.display = hit ? '' : 'none'; if(hit) n++;
    });
    var c = $('#uqc'); if(c) c.textContent = v ? n + ' of ' + state.users.length + ' shown' : '';
  }
  function banUser(email, disable, btn){
    var u = null;
    for(var i = 0; i < state.users.length; i++){ if(state.users[i].email === email){ u = state.users[i]; break; } }
    btn.textContent = '…';
    fetch('/api/admin/policy', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, dailyLimit: (u && u.dailyLimit != null ? u.dailyLimit : 100), disabled: !!disable }) })
    .then(function(r){ return r.json(); })
    .then(function(d){
      if(d && d.error){ btn.textContent = 'error'; return; }
      loadUsers(); // repaint with the fresh block state
    }).catch(function(){ btn.textContent = 'error'; });
  }
  function selectUser(uid){
    state.sel = uid; state.selChat = null; paintUsers();
    location.hash = 'uid=' + encodeURIComponent(uid);
    $('#reader').innerHTML = '<div id="empty">loading full history…</div>';
    fetch('/api/admin/history?uid=' + encodeURIComponent(uid), { cache: 'no-store' }).then(function(r){
      if(r.status === 403) throw new Error('forbidden');
      return r.json();
    }).then(function(d){
      if(!(d && d.ok)) throw new Error('bad payload');
      state.chats = d.chats || [];
      state.chats.sort(function(a, b){ return (b.ts || 0) - (a.ts || 0); }); // newest chat reads first
      state.lastMeta = { savedAt: d.savedAt, totalMessages: d.totalMessages, imagesDropped: d.imagesDropped };
      if(!state.chats.length){ $('#reader').innerHTML = '<div id="empty">No chats synced to this server for this account yet.</div>'; return; }
      state.selChat = 0;
      paintReader(state.lastMeta);
    }).catch(function(e){
      $('#reader').innerHTML = '<div id="empty">' + (String(e) === 'Error: forbidden' ? 'admin access only.' : 'could not load history.') + '</div>';
    });
  }

  // ---------- reader ----------
  function paintReader(meta){
    state.lastMeta = meta || state.lastMeta;
    var rd = $('#reader');
    var c0 = state.chats[state.selChat] || {}, n0 = (c0.messages || []).length;
    var prev = state.view && state.view.chat === c0.id ? state.view : null;
    state.view = null;
    if(prev){ state.view = { chat: c0.id, count: n0, top: rd.scrollTop, bottom: rd.scrollTop + rd.clientHeight >= rd.scrollHeight - 30 }; }
    var html = '<div class="chatbar">';
    html += state.chats.map(function(c, i){
      return '<button data-i="' + i + '" class="' + (i === state.selChat ? 'sel' : '') + '">' + esc(String(c.title || 'New chat').slice(0, 40)) + ' · ' + (c.messages || []).length + '</button>';
    }).join('');
    html += '</div>';
    var c = state.chats[state.selChat] || { messages: [] };
    var msgs = c.messages || [];
    html += '<div class="chead"><b>' + esc(String(c.title || 'New chat')) + '</b><span>' + msgs.length + ' message(s) · ' + esc(when(c.ts)) + '</span>' +
      (meta && meta.savedAt ? '<span>store synced ' + esc(ago(meta.savedAt)) + '</span>' : '') +
      (meta && meta.totalMessages ? '<span>' + meta.totalMessages + ' msgs total · ' + state.chats.length + ' chats</span>' : '') +
      (meta && meta.imagesDropped ? '<span class="drop">some oversized images were skipped</span>' : '') + '</div>';
    var q = state.q.toLowerCase();
    var shown = 0;
    html += msgs.map(function(m){
      var txt = String(m.t || '');
      if(q && txt.toLowerCase().indexOf(q) < 0) return '';
      shown++;
      var who = m.r === 'u' ? 'user' : 'XR Code';
      var body = esc(txt);
      if(q) body = body.replace(new RegExp('(' + q.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&') + ')', 'gi'), '<mark>$1</mark>');
      var inner = '<div class="who">' + who + (m.ts ? ' · ' + esc(when(m.ts)) : '') + '</div>' + (body || '');
      if(m.d && typeof m.d === 'string' && m.d.slice(0, 11) === 'data:image/') inner += '<img alt="attachment" src="' + esc(m.d) + '">';
      else if(m.d && m.d.dropped) inner += '<div class="drop">[image attachment ' + Math.round((m.d.size || 0) / 1024) + 'KB — too big for the console]</div>';
      return '<div class="msg ' + (m.r === 'u' ? 'u' : 'a') + '">' + inner + '</div>';
    }).join('');
    if(q && !shown) html += '<div class="hint">no messages match "' + esc(state.q) + '" in this chat.</div>';
    $('#reader').innerHTML = html;
    Array.prototype.forEach.call(document.querySelectorAll('.chatbar button'), function(b){
      b.onclick = function(){ state.selChat = Number(b.dataset.i); paintReader(meta); };
    });
    var rd2 = $('#reader');
    if(state.view){
      // same chat repainted (live refresh / search): keep the reader's place —
      // jump to the end only when it was already at the bottom
      if(state.view.bottom || state.view.count !== n0) rd2.scrollTop = rd2.scrollHeight;
      else rd2.scrollTop = state.view.top;
    } else rd2.scrollTop = rd2.scrollHeight;
    state.view = { chat: c0.id, count: n0 };
  }

  // ---------- all-chats master view ----------
  // every account that synced chats, one feed — sections load as they arrive
  // so a big account list reads progressively instead of blocking on one fetch
  function allChats(){
    state.sel = null; state.selChat = null; state.view = null; paintUsers();
    location.hash = '';
    var withChats = state.users.filter(function(u){ return u.hasChats; });
    if(!withChats.length){ $('#reader').innerHTML = '<div id="empty">No account has synced chats yet.</div>'; return; }
    $('#reader').innerHTML = '<div id="allprog">loading 0 / ' + withChats.length + ' account(s)…</div>';
    var done = 0;
    withChats.forEach(function(u){
      fetch('/api/admin/history?uid=' + encodeURIComponent(u.uid), { cache: 'no-store' })
      .then(function(r){ return r.json(); })
      .then(function(d){
        done++;
        var prog = $('#allprog');
        if(prog) prog.textContent = 'loading ' + done + ' / ' + withChats.length + ' account(s)…';
        if(!(d && d.ok)) return;
        var h = '<div class="allsec"><h2>' + (esc(u.email) || esc(u.uid)) +
          (u.blocked ? ' <span class="tag blk">blocked</span>' : '') +
          (d.savedAt ? ' <span style="color:#666;font-weight:400;font-size:12px">synced ' + esc(ago(d.savedAt)) + '</span>' : '') + '</h2>';
        var chats = d.chats || [];
        if(!chats.length) h += '<div class="hint">no chats synced.</div>';
        chats.forEach(function(c){
          var msgs = c.messages || [];
          h += '<div class="chead"><b>' + esc(String(c.title || 'New chat')) + '</b><span>' + msgs.length + ' message(s) · ' + esc(when(c.ts)) + '</span></div>';
          msgs.forEach(function(m){
            var who = m.r === 'u' ? 'user' : 'XR Code';
            var inner = '<div class="who">' + who + (m.ts ? ' · ' + esc(when(m.ts)) : '') + '</div>' + esc(String(m.t || ''));
            if(m.d && typeof m.d === 'string' && m.d.slice(0, 11) === 'data:image/') inner += '<img alt="attachment" src="' + esc(m.d) + '">';
            else if(m.d && m.d.dropped) inner += '<div class="drop">[image attachment — too big for the console]</div>';
            h += '<div class="msg ' + (m.r === 'u' ? 'u' : 'a') + '">' + inner + '</div>';
          });
        });
        h += '</div>';
        var sec = document.createElement('div');
        sec.innerHTML = h;
        $('#reader').appendChild(sec);
        if(done === withChats.length){ var p = $('#allprog'); if(p) p.remove(); }
      }).catch(function(){ done++; });
    });
  }

  // ---------- wiring ----------
  $('#refresh').onclick = function(){ state.sel ? selectUser(state.sel) : loadUsers(); };
  $('#allchats').onclick = allChats;
  $('#back').onclick = function(){ state.sel = null; location.hash = ''; $('#reader').innerHTML = '<div id="empty">Pick a user above.</div>'; paintUsers(); };
  $('#q').oninput = function(){ state.q = $('#q').value.trim(); if(state.sel) paintReader(state.lastMeta); };
  $('#live').onchange = function(){
    if(state.timer){ clearInterval(state.timer); state.timer = null; }
    if($('#live').checked && state.sel){
      state.timer = setInterval(function(){ selectUserRefresh(); }, 10000);
    }
  };
  function selectUserRefresh(){
    if(!state.sel) return;
    fetch('/api/admin/history?uid=' + encodeURIComponent(state.sel), { cache: 'no-store' }).then(function(r){ return r.json(); }).then(function(d){
      if(!(d && d.ok)) return;
      state.chats = d.chats || [];
      if(state.selChat == null || state.selChat >= state.chats.length) state.selChat = state.chats.length - 1;
      paintReader({ savedAt: d.savedAt, totalMessages: d.totalMessages, imagesDropped: d.imagesDropped });
    }).catch(function(){});
  }
  window.addEventListener('hashchange', function(){
    var m = location.hash.match(/uid=([^&]+)/);
    if(m) selectUser(decodeURIComponent(m[1]));
  });
  var boot = (new URLSearchParams(location.search)).get('uid') || (location.hash.match(/uid=([^&]+)/) || [])[1];
  loadUsers().then(function(){ if(boot) selectUser(decodeURIComponent(boot)); });
})();
</script>
</body>
</html>`;
}
