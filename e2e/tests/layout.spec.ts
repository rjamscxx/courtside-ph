import { test, expect, Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { offline } from './helpers';

// Runs _qa/layout-audit.js on every screen at 8 widths, from small phones to wide desktops.
// Fails on: a page wider than the screen, anything past the right edge, text on top of text,
// or two buttons on top of each other (the floating Walk-in and + buttons are allowed to
// pass over content while the page scrolls).
const AUDIT = fs.readFileSync(path.join(__dirname, '..', '..', '_qa', 'layout-audit.js'), 'utf8');
const OWNER_SEED = fs.readFileSync(path.join(__dirname, 'fixtures', 'owner-seed.js'), 'utf8');
const PUBLIC_SEED = fs.readFileSync(path.join(__dirname, 'fixtures', 'public-seed.js'), 'utf8');
const WIDTHS = [320, 375, 414, 768, 1024, 1280, 1440, 1920];
const VIEWS = ['overview', 'schedule', 'calendar', 'courts', 'history', 'revenue', 'pending', 'customers'];
const FLOATING = /fab-walkin|fab-new/;

type Audit = { pageOverflow: number; offRight: string[]; overlap: string[]; textOverlap: string[]; cutoff: string[] };
// Rows that are meant to scroll sideways (swipe for more): their items may run past the edge.
const SCROLLERS = /pb-date|settings-tab|stat-chip|depth-item|court-row|hm-cell/;

async function audit(page: Page, label: string, problems: string[]) {
  await page.waitForTimeout(350);
  const r: Audit = JSON.parse(await page.evaluate(AUDIT));
  if (r.pageOverflow > 0) problems.push(`${label}: page is ${r.pageOverflow}px wider than the screen`);
  r.offRight.forEach(x => problems.push(`${label}: past the right edge: ${x}`));
  r.textOverlap.forEach(x => problems.push(`${label}: text overlaps: ${x}`));
  r.overlap.filter(x => !FLOATING.test(x)).forEach(x => problems.push(`${label}: buttons overlap: ${x}`));
  (r.cutoff || []).filter(x => !SCROLLERS.test(x)).forEach(x => problems.push(`${label}: button cut off: ${x}`));
}

test.describe('layout @desktop-only', () => {
  for (const w of WIDTHS) {
    test(`owner app at ${w}px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 800 });
      await offline(page);
      await page.goto('/courtside-19.html');
      await page.evaluate(OWNER_SEED);
      await page.evaluate(() => { state.config.onboarded = true; save(); localStorage.setItem('cs.guide.shown', '1'); });
      await page.waitForTimeout(1500);
      await page.evaluate(() => {
        document.getElementById('onboardOverlay')?.classList.remove('open');
        document.getElementById('guideOverlay')?.classList.remove('open');
        document.body.style.overflow = '';
      });
      const problems: string[] = [];
      for (const v of VIEWS) {
        await page.evaluate(v => { setView(v); scrollTo(0, 0); }, v);
        await audit(page, `${v}`, problems);
      }
      await page.evaluate(() => { setView('overview'); openModal(); });
      await audit(page, 'new booking form', problems);
      await page.evaluate(() => { closeModal(); openWalkIn(); });
      await audit(page, 'walk-in form', problems);
      await page.evaluate(() => { closeWalkIn(); openSettings(); });
      await audit(page, 'settings', problems);
      await page.evaluate(() => { closeSettings(); openOnboarding(); });
      await audit(page, 'setup wizard: welcome', problems);
      await page.locator('#onboardNext').click();
      await audit(page, 'setup wizard: venue', problems);
      await page.evaluate(() => { dismissOnboarding(); showOnboardingGuideForce(); });
      await audit(page, 'owner guide', problems);
      await page.evaluate(() => hideOnboardingGuide());
      expect(problems, problems.join('\n')).toEqual([]);
    });

    test(`booking page at ${w}px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 800 });
      await offline(page);
      await page.goto('/courtside-19.html?book=1');
      await page.evaluate(PUBLIC_SEED);
      const problems: string[] = [];
      await audit(page, 'pick a time', problems);
      await page.locator('#publicSlotGrid button:not([disabled])').first().click();
      await audit(page, 'time picked', problems);
      await page.locator('.pb-summary .pb-continue').click();
      await audit(page, 'your details', problems);
      expect(problems, problems.join('\n')).toEqual([]);
    });
  }
});
