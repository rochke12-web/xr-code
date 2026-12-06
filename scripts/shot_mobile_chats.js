const { chromium } = require('playwright');
const DAY = 864e5, N = Date.now();
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle', timeout: 60000 });
  const chats = [
    { id: 'c1', title: 'snake game in one html file', ts: N - 2 * 36e5, messages: [{ r: 'u', t: 'make snake' }] },
    { id: 'c4', title: 'react dashboard build', ts: N - 3 * DAY, messages: [{ r: 'u', t: 'build it' }] },
    { id: 'c6', title: 'old pptx deck for school', ts: N - 45 * DAY, messages: [{ r: 'u', t: 'pptx' }] },
  ];
  await page.evaluate(chats => {
    try { sessionStorage.setItem('xr-visitor-mode', '1'); } catch (e) {}
    try { localStorage.setItem('xrcode.v1', JSON.stringify({ theme: 'dark', chats, active: 'c1', model: 'auto', mode: 'koder' })); } catch (e) {}
  }, chats);
  await page.reload({ waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/tmp/render/chatzai-mobile.png' });
  await browser.close();
  console.log('MOBILE SHOT DONE');
})().catch(e => console.log('FATAL:', String(e).slice(0, 300)));
