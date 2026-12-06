// Focused test: New chat button + empty-chat pruning (no visitor mode).
const { chromium } = require('playwright');
const DAY = 864e5, N = Date.now();
const m = (t, r) => ({ r: r || 'u', t });
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => console.log('PAGE-ERROR:', String(e).slice(0, 300)));
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle', timeout: 60000 });
  const chats = [
    { id: 'c1', title: 'snake game in one html file', ts: N - 2 * 36e5, messages: [m('make snake'), m('Here is the game', 'a')] },
    { id: 'c4', title: 'react dashboard build', ts: N - 3 * DAY, messages: [m('build a dashboard'), m('Shipped', 'a')] },
  ];
  await page.evaluate(chats => {
    try { localStorage.removeItem('xr-visitor-mode'); } catch (e) {}
    try { sessionStorage.removeItem('xr-visitor-mode'); } catch (e) {}
    try { localStorage.setItem('xrcode.v1', JSON.stringify({ theme: 'dark', chats, active: 'c1', model: 'auto', mode: 'koder' })); } catch (e) {}
    return 'seeded';
  }, chats);
  await page.reload({ waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(2500);
  let app = null;
  for (const f of page.frames()) { try { if (await f.$('#chatList')) { app = f; break; } } catch (e) {} }
  if (!app) { console.log('FAIL: no app frame'); await browser.close(); process.exit(1); }

  const locked = await app.evaluate(() => window.__xrLocked);
  console.log('LOCKED:', locked);

  // 1) New chat -> fresh blank chat becomes active
  await app.evaluate(() => document.querySelector('#btnNewChat').click());
  await page.waitForTimeout(600);
  const s1 = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('xrcode.v1')); return { active: s.active, ids: s.chats.map(c => c.id), empty: s.chats.filter(c => !(c.messages || []).length).length }; });
  console.log('AFTER-NEW-CHAT:', JSON.stringify(s1), '(expect a 3rd blank id, active = it)');

  // 2) New chat again while already blank -> reuses the same blank chat, no pile-up
  await app.evaluate(() => document.querySelector('#btnNewChat').click());
  await page.waitForTimeout(600);
  const s2 = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('xrcode.v1')); return { active: s.active, ids: s.chats.map(c => c.id) }; });
  console.log('AFTER-2ND-NEW-CHAT:', JSON.stringify(s2), '(expect still 3 chats)');

  // 3) Switch to an old chat -> the blank one is pruned
  await app.evaluate(() => {
    const item = Array.from(document.querySelectorAll('#chatList .cl-item')).find(b => b.querySelector('.cl-t').textContent === 'snake game in one html file');
    item.click();
  });
  await page.waitForTimeout(600);
  const s3 = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('xrcode.v1')); return { active: s.active, ids: s.chats.map(c => c.id) }; });
  console.log('AFTER-SWITCH:', JSON.stringify(s3), '(expect blank pruned -> 2 chats, active c1)');

  // 4) Chat list never shows the blank one while it is not active
  const items = await app.evaluate(() => Array.from(document.querySelectorAll('#chatList .cl-item .cl-t')).map(t => t.textContent));
  console.log('LIST-ITEMS:', JSON.stringify(items));

  // 5) Esc cancels rename without losing the old title
  await app.evaluate(() => {
    const item = Array.from(document.querySelectorAll('#chatList .cl-item')).find(b => b.querySelector('.cl-t').textContent === 'react dashboard build');
    item.querySelectorAll('button')[1].click();
  });
  await page.waitForTimeout(300);
  await app.evaluate(() => { const i = document.querySelector('#chatList .cl-rename'); i.value = 'WRONG NAME'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  await page.waitForTimeout(400);
  const esc = await page.evaluate(() => JSON.parse(localStorage.getItem('xrcode.v1')).chats.find(c => c.id === 'c4').title);
  console.log('ESC-KEEPS-TITLE:', esc, '(expect react dashboard build)');

  await page.screenshot({ path: '/tmp/render/chatzai-newchat.png' });
  await browser.close();
  console.log('DONE');
})().catch(e => { console.log('FATAL:', String(e).slice(0, 400)); process.exit(1); });
