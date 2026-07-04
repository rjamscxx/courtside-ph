// _qa/dryrun.js — live demo-day dry-run: seed demo -> public booking -> approve in admin
// Run: node dryrun.js   (from _qa; resolves playwright from E:\SaaS\node_modules)
const { chromium } = require('playwright');

const BASE = 'https://courtside-ph.vercel.app';
let passed = 0, failed = 0;
const check = (name, ok, extra) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  ok ? passed++ : failed++;
};

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 850 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', e => errors.push('PAGEERROR ' + String(e).slice(0, 200)));

  // ---- 1. /demo seeds and lands in admin ----
  await page.goto(BASE + '/demo', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => sessionStorage.setItem('cs.tourDone', '1'));
  await page.waitForURL('**/app**', { timeout: 20000 });
  await page.waitForTimeout(3000);
  const seeded = await page.evaluate(() =>
    (JSON.parse(localStorage.getItem('courtside.account.v1') || '{}').user || {}).id);
  check('demo seeds + redirects to /app as demo account', seeded === 'demo_admin_001', String(seeded));

  // NOTE: the badge keeps stale textContent when hidden — always read visibility, not raw text
  const readBadge = () => page.evaluate(() => {
    const e = document.getElementById('pendingBadge');
    if (!e) return -1;
    return e.offsetParent === null ? 0 : parseInt(e.textContent.trim() || '0', 10);
  });
  const pendingBefore = await readBadge();
  check('pending baseline readable', pendingBefore >= 0, `count=${pendingBefore}`);

  // ---- 2. public booking page ----
  await page.goto(BASE + '/book', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const isPublic = await page.evaluate(() => document.body.classList.contains('cs-public'));
  check('/book renders public mode (no admin chrome)', isPublic);

  // pick Court B, then the first Available slot
  await page.click('button:has-text("Court B")');
  await page.waitForTimeout(600);
  const slot = page.locator('button:has-text("Available")').first();
  const slotLabel = (await slot.textContent() || '').replace(/\s+/g, ' ').trim();
  await slot.click();
  await page.waitForTimeout(800);
  check('court + free slot selectable', !!slotLabel, slotLabel);

  // wizard: Continue -> details form
  await page.click('button:has-text("Continue")');
  await page.waitForTimeout(1000);

  // details form should now be visible — discover it
  const form = await page.evaluate(() => {
    const vis = el => !!(el && el.offsetParent !== null);
    return {
      inputs: [...document.querySelectorAll('input, textarea')].filter(vis)
        .map(e => ({ id: e.id, type: e.type, ph: e.placeholder })),
      buttons: [...document.querySelectorAll('button')].filter(vis)
        .map(b => ({ id: b.id, text: (b.textContent || '').trim().slice(0, 40) })),
      qrs: [...document.querySelectorAll('img')].filter(vis)
        .filter(i => /qr|gcash|bpi|gotyme|pay/i.test(i.src + ' ' + i.alt + ' ' + i.className)).length,
    };
  });
  console.log('  [form discovery]', JSON.stringify(form));

  // fill name + phone by heuristic (id or placeholder)
  const fillBy = async (rx, value) => {
    const sel = await page.evaluate(({ rxs }) => {
      const rx = new RegExp(rxs, 'i');
      const el = [...document.querySelectorAll('input, textarea')]
        .filter(e => e.offsetParent !== null)
        .find(e => rx.test(e.id + ' ' + e.placeholder + ' ' + (e.name || '')));
      if (!el) return null;
      if (!el.id) el.id = 'qa_' + Math.random().toString(36).slice(2, 8);
      return '#' + el.id;
    }, { rxs: rx });
    if (sel) await page.fill(sel, value);
    return !!sel;
  };

  // validation: try submitting empty first (exclude the lookup button)
  const submitBtn = page.locator('button:visible', {
    hasText: /submit|confirm|send|request|reserve|book now/i,
  }).last();
  await submitBtn.click().catch(() => {});
  await page.waitForTimeout(800);
  const blockedEmpty = await page.evaluate(() =>
    ![...document.querySelectorAll('*')].some(e => e.offsetParent !== null && /reference|confirmed|received/i.test(e.id)));

  const gotName = await fillBy('name', 'QA Dry Run');
  const gotPhone = await fillBy('phone|mobile|09', '09171234567');
  check('details form has name + phone fields', gotName && gotPhone);
  check('payment QR(s) visible on booking form', form.qrs >= 1, `${form.qrs} visible`);

  await submitBtn.click();
  await page.waitForTimeout(1500);
  const done = await page.evaluate(() => {
    const vis = [...document.querySelectorAll('h1,h2,h3,p,div')].filter(e => e.offsetParent !== null);
    const hit = vis.find(e => /request sent|received|confirmed|reference|we.?ll text|pending approval/i.test(e.textContent || ''));
    return hit ? (hit.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) : null;
  });
  check('booking submits to confirmation step', !!done, done || 'no confirmation text found');
  check('empty-form submit was blocked earlier', blockedEmpty);

  // ---- 3. back to admin: pending +1, approve ----
  await page.goto(BASE + '/app', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const pendingAfter = await readBadge();
  check('pending request reached the dashboard', pendingAfter === pendingBefore + 1,
    `${pendingBefore} -> ${pendingAfter}`);

  await page.click('#pendingBtn');
  await page.waitForTimeout(1200);
  const pendingDump = await page.evaluate(() => {
    const v = document.querySelector('#view-pending') || document.body;
    return [...v.querySelectorAll('button, .btn, [onclick]')].filter(e => e.offsetParent !== null)
      .map(e => ({ tag: e.tagName, id: e.id, cls: String(e.className).slice(0, 40), text: (e.textContent || '').trim().slice(0, 40), onclick: (e.getAttribute('onclick') || '').slice(0, 50) })).slice(0, 20);
  });
  console.log('  [pending view]', JSON.stringify(pendingDump));

  // real flow: Awaiting Payment -> Verify (No Proof) -> Verified -> Approve Booking
  await page.click('button[onclick^="verifyPaymentGroup"]');
  await page.waitForTimeout(1500);
  const approveBtn = page.locator('button[onclick^="approvePendingGroup"]').first();
  const hasApprove = await approveBtn.isVisible().catch(() => false);
  check('verify payment -> Approve Booking appears', hasApprove);
  if (hasApprove) {
    await approveBtn.click();
    await page.waitForTimeout(1500);
    const inboxCleared = await page.evaluate(() =>
      /Total Pending\s*0/.test((document.querySelector('#view-pending')?.textContent || '').replace(/\s+/g, ' ')));
    check('approve clears the pending inbox', inboxCleared);
    await page.click('button.nav-btn:has-text("Schedule")');
    await page.waitForTimeout(1200);
    const onSchedule = await page.evaluate(() =>
      [...document.querySelectorAll('#view-schedule *')].some(e => /QA Dry Run/.test(e.textContent || '') && e.children.length === 0));
    check('approved booking lands on the schedule', onSchedule);
    const badgeFinal = await readBadge();
    check('pending badge visually clears after approve', badgeFinal === pendingBefore, `shows ${badgeFinal}`);
  }

  check('zero console errors across the whole flow', errors.length === 0,
    errors.length ? errors.slice(0, 3).join(' | ') : '');

  console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILURES'}: ${passed} passed, ${failed} failed`);
  await browser.close();
  process.exit(failed === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
