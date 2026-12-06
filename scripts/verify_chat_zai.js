// Verify the chat.z.ai-style chat history in XR-Code on the local dev server.
// Seeds chats across dates, screenshots the sidebar, then exercises
// New chat / pin / rename / delete and re-screenshots.
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => console.log('PAGE-ERROR:', String(e).slice(0, 300)));
  page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE-ERR:', m.text().slice(0, 200)); });

  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle', timeout: 60000 });
  // visitor mode — the payload iframe runs locked; set it so boot renders the app shell
  const seeded = await page.evaluate(() => {
    try { sessionStorage.setItem('xr-visitor-mode', '1'); } catch (e) {}
    return true;
  });

  const DAY = 864e5, N = Date.now();
  const mk = (id, title, ts, msgs, pin) => ({ id, title, ts, pin: !!pin, messages: msgs });
  const m = (t, r) => ({ r: r || 'u', t });
  const chats = [
    mk('c1', 'snake game in one html file', N - 2 * 36e5, [m('make snake'), m('Here is the game', 'a')]),
    mk('c2', 'calculator exe with good ui', N - 5 * 36e5, [m('calculator exe'), m('Done — real PE32+', 'a')]),
    mk('c3', 'why the ocean is important video', N - DAY - 36e5, [m('ocean video'), m('Film ready', 'a')]),
    mk('c4', 'react dashboard build', N - 3 * DAY, [m('build a dashboard'), m('Shipped', 'a')]),
    mk('c5', 'python web scraper', N - 10 * DAY, [m('scraper'), m('Done', 'a')]),
    mk('c6', 'old pptx deck for school', N - 45 * DAY, [m('pptx'), m('Deck ready', 'a')]),
    mk('c7', 'pinned: my server notes', N - 20 * DAY, [m('nginx notes'), m('Saved', 'a')], true),
    mk('c8', 'november chat about zig', N - 70 * DAY, [m('zig cross compile'), m('Notes', 'a')]),
  ];
  await page.evaluate(chats => {
    try { localStorage.setItem('xrcode.v1', JSON.stringify({ theme: 'dark', chats, active: 'c1', model: 'auto', mode: 'koder', imgStyle: 'auto', imgSize: '1344x768', videoModel: 'auto', anim: 'auto', lastSync: null })); } catch (e) { return String(e); }
    return 'seeded';
  }, chats);

  await page.reload({ waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(2500);

  const frame = () => {
    for (const f of page.frames()) if (f !== page.mainFrame() && /about:srcdoc|shell|payload/.test(f.url()) === false && f.url() === 'about:srcdoc') return f;
    for (const f of page.frames()) if (f !== page.mainFrame()) return f;
    return page.mainFrame();
  };

  // find the frame hosting the payload (it renders #chatList)
  let app = null;
  for (const f of page.frames()) {
    try { if (await f.$('#chatList')) { app = f; break; } } catch (e) {}
  }
  if (!app) { console.log('FAIL: no frame with #chatList'); await page.screenshot({ path: '/tmp/render/chatzai-boot.png' }).catch(()=>{}); await browser.close(); process.exit(1); }

  const groups = await app.evaluate(() => Array.from(document.querySelectorAll('#chatList .cl-h')).map(h => h.textContent));
  console.log('GROUPS:', JSON.stringify(groups));
  const items = await app.evaluate(() => Array.from(document.querySelectorAll('#chatList .cl-item .cl-t')).map(t => t.textContent));
  console.log('ITEMS:', JSON.stringify(items));
  const newBtn = await app.$('#btnNewChat');
  console.log('NEW-CHAT-BTN:', !!newBtn);

  await page.screenshot({ path: '/tmp/render/chatzai-sidebar.png' });

  // --- pin toggle on c2 (Today group -> Pinned) ---
  await app.evaluate(() => {
    const item = Array.from(document.querySelectorAll('#chatList .cl-item')).find(b => b.querySelector('.cl-t').textContent === 'calculator exe with good ui');
    item.querySelector('.cl-p').click();
  });
  await page.waitForTimeout(400);
  const groups2 = await app.evaluate(() => Array.from(document.querySelectorAll('#chatList .cl-h')).map(h => h.textContent));
  console.log('AFTER-PIN GROUPS:', JSON.stringify(groups2));

  // --- inline rename on c4 ---
  await app.evaluate(() => {
    const item = Array.from(document.querySelectorAll('#chatList .cl-item')).find(b => b.querySelector('.cl-t').textContent === 'react dashboard build');
    item.querySelectorAll('button')[1].click(); // rename btn (pin, ren, del order)
  });
  await page.waitForTimeout(300);
  const hasInput = await app.evaluate(() => !!document.querySelector('#chatList .cl-rename'));
  console.log('RENAME-INPUT-OPEN:', hasInput);
  await app.evaluate(() => { const i = document.querySelector('#chatList .cl-rename'); i.value = 'My React Dashboard'; });
  await app.evaluate(() => { const i = document.querySelector('#chatList .cl-rename'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await page.waitForTimeout(400);
  const titles = await app.evaluate(() => Array.from(document.querySelectorAll('#chatList .cl-item .cl-t')).map(t => t.textContent));
  console.log('AFTER-RENAME ITEMS:', JSON.stringify(titles));
  const stored = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('xrcode.v1')).chats.find(c => c.id === 'c4').title; } catch (e) { return 'ERR'; } });
  console.log('RENAMED PERSISTED:', stored);

  // --- new chat button ---
  await app.evaluate(() => document.querySelector('#btnNewChat').click());
  await page.waitForTimeout(500);
  const state = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('xrcode.v1')); return { active: s.active, chats: s.chats.length }; });
  console.log('AFTER-NEW-CHAT STATE:', JSON.stringify(state));

  // --- empty chats never linger: close-over save should prune when switching ---
  await app.evaluate(() => {
    const item = Array.from(document.querySelectorAll('#chatList .cl-item')).find(b => b.querySelector('.cl-t').textContent === 'My React Dashboard');
    if (item) item.click();
  });
  await page.waitForTimeout(500);
  const state2 = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('xrcode.v1')); return { active: s.active, ids: s.chats.map(c => c.id) }; });
  console.log('AFTER-SWITCH (empty pruned?):', JSON.stringify(state2));

  await page.screenshot({ path: '/tmp/render/chatzai-final.png' });
  await browser.close();
  console.log('DONE');
})().catch(e => { console.log('FATAL:', String(e).slice(0, 500)); process.exit(1); });
