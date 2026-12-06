// Production check: the grouped chat history renders on the live site.
const { chromium } = require('playwright');
const DAY = 864e5, N = Date.now();
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => console.log('PAGE-ERROR:', String(e).slice(0, 200)));
  await page.goto('https://xr-code.vercel.app/', { waitUntil: 'networkidle', timeout: 90000 });
  await page.evaluate(chats => {
    try { sessionStorage.setItem('xr-visitor-mode', '1'); } catch (e) {}
    try { localStorage.setItem('xrcode.v1', JSON.stringify({ theme: 'dark', chats, active: 'c1', model: 'auto', mode: 'koder' })); } catch (e) {}
  }, [
    { id: 'c1', title: 'snake game in one html file', ts: N - 2 * 36e5, messages: [{ r: 'u', t: 'make snake' }] },
    { id: 'c2', title: 'why the ocean is important video', ts: N - DAY - 36e5, messages: [{ r: 'u', t: 'ocean' }] },
    { id: 'c3', title: 'python web scraper', ts: N - 10 * DAY, messages: [{ r: 'u', t: 'scraper' }] },
    { id: 'c4', title: 'pinned server notes', ts: N - 20 * DAY, pin: true, messages: [{ r: 'u', t: 'notes' }] },
  ]);
  await page.reload({ waitUntil: 'networkidle', timeout: 90000 });
  await page.waitForTimeout(3000);
  let app = null;
  for (const f of page.frames()) { try { if (await f.$('#chatList')) { app = f; break; } } catch (e) {} }
  if (!app) { console.log('FAIL: no app frame on prod'); await browser.close(); process.exit(1); }
  const groups = await app.evaluate(() => Array.from(document.querySelectorAll('#chatList .cl-h')).map(h => h.textContent));
  const items = await app.evaluate(() => Array.from(document.querySelectorAll('#chatList .cl-item .cl-t')).map(t => t.textContent));
  const nb = await app.$('#btnNewChat');
  console.log('PROD GROUPS:', JSON.stringify(groups));
  console.log('PROD ITEMS:', JSON.stringify(items));
  console.log('PROD NEW-CHAT BTN:', !!nb);
  const health = await page.evaluate(() => fetch('/api/health').then(r => r.status).catch(() => 0));
  console.log('PROD HEALTH:', health);
  await page.screenshot({ path: '/tmp/render/chatzai-prod.png' });
  await browser.close();
  console.log('PROD DONE');
})().catch(e => console.log('FATAL:', String(e).slice(0, 300)));
