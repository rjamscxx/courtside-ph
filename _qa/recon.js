// _qa/recon.js — map the live demo flow DOM before writing assertions
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 850 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', e => errors.push('PAGEERROR ' + String(e).slice(0, 200)));

  // 1) /demo seeds and redirects to /app
  await page.goto('https://courtside-ph.vercel.app/demo', { waitUntil: 'domcontentloaded' });
  // suppress the demo tour before the app boots
  await page.evaluate(() => sessionStorage.setItem('cs.tourDone', '1'));
  await page.waitForURL('**/app**', { timeout: 20000 });
  await page.waitForTimeout(3500);

  const admin = await page.evaluate(() => {
    const vis = el => !!(el && el.offsetParent !== null);
    return {
      url: location.pathname,
      userId: (JSON.parse(localStorage.getItem('courtside.account.v1') || '{}').user || {}).id || null,
      onboardOpen: !!document.querySelector('#onboardOverlay.open'),
      topbarButtons: [...document.querySelectorAll('header button, .topbar button')].map(b => ({ id: b.id, text: (b.textContent || '').trim().slice(0, 30), vis: vis(b) })).slice(0, 15),
      statsStrip: [...document.querySelectorAll('.stats-strip .stat-value, .stat-chip-value')].map(e => e.textContent.trim()).slice(0, 8),
      pendingBtn: (() => { const b = document.querySelector('#pendingBtn'); return b ? { text: b.textContent.trim().slice(0, 30), vis: vis(b) } : null; })(),
      activeView: (document.querySelector('.view.active') || {}).id || null,
      bookingCards: document.querySelectorAll('.booking-card, .card').length,
    };
  });
  console.log('ADMIN:', JSON.stringify(admin, null, 1));

  // 2) /book public page in same context (shares localStorage)
  await page.goto('https://courtside-ph.vercel.app/book', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const pub = await page.evaluate(() => {
    const vis = el => !!(el && el.offsetParent !== null);
    return {
      bodyClass: document.body.className,
      title: (document.querySelector('h1, .public-title') || {}).textContent?.trim().slice(0, 50),
      courts: [...document.querySelectorAll('[data-court], .court-option, .court-pill, .court-select button')].map(e => ({ tag: e.tagName, id: e.id, cls: e.className.slice(0, 40), text: (e.textContent || '').trim().slice(0, 30), vis: vis(e) })).slice(0, 8),
      slots: [...document.querySelectorAll('.slot, .time-slot, [data-slot]')].filter(vis).slice(0, 5).map(e => ({ cls: e.className.slice(0, 50), text: (e.textContent || '').trim().slice(0, 20) })),
      inputs: [...document.querySelectorAll('input, select')].filter(vis).map(e => ({ id: e.id, name: e.name, type: e.type, ph: e.placeholder })).slice(0, 12),
      buttons: [...document.querySelectorAll('button')].filter(vis).map(b => ({ id: b.id, text: (b.textContent || '').trim().slice(0, 30) })).slice(0, 15),
    };
  });
  console.log('PUBLIC:', JSON.stringify(pub, null, 1));
  console.log('CONSOLE ERRORS:', errors.length ? errors : 'none');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
