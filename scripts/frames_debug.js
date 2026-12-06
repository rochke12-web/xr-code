const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => console.log('PAGE-ERROR:', String(e).slice(0, 200)));
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(4000);
  console.log('MAIN URL:', page.url());
  for (const f of page.frames()) console.log('FRAME:', f.name(), '|', f.url().slice(0, 80));
  const html = await page.evaluate(() => document.body.innerHTML.slice(0, 400));
  console.log('BODY SNIP:', html.replace(/\s+/g, ' ').slice(0, 300));
  const ifr = await page.evaluate(() => Array.from(document.querySelectorAll('iframe')).map(i => ({ id: i.id, src: (i.src || '').slice(0, 60), srcdocLen: (i.srcdoc || '').length })));
  console.log('IFRAMES:', JSON.stringify(ifr));
  await browser.close();
})().catch(e => console.log('FATAL:', String(e).slice(0, 300)));
