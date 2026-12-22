import { test, expect } from '@playwright/test';
import { offline, signUpOwner, pastSplash, enterPin } from './helpers';

test.beforeEach(async ({ page }) => { await offline(page); });

test('new owner signs up, sets up the venue and lands in the app', async ({ page }) => {
  await signUpOwner(page, { venue: 'Laguna Hoops Center', court: 'Main Court', rate: '450' });
  await expect(page.locator('body')).toHaveAttribute('data-view', 'schedule');
  await expect(page.locator('#authOverlay')).toBeHidden();
  // trial is running and the court from the wizard is saved
  const saved = await page.evaluate(() => ({ trial: trialStatus(), court: state.courts[0] }));
  expect(saved.trial.used).toBeTruthy();
  expect(saved.court.name).toBe('Main Court');
  expect(Number(saved.court.rate)).toBe(450);
});

test('sign-up checks email, password and name', async ({ page }) => {
  await page.goto('/courtside-19.html');
  await pastSplash(page);
  await page.locator('#authEmail').fill('not-an-email');
  await page.locator('#authSubmit').click();
  await expect(page.locator('#authError')).toHaveText(/valid email/);
  await page.locator('#authEmail').fill('owner@example.com');
  await page.locator('#authPassword').fill('123');
  await page.locator('#authSubmit').click();
  await expect(page.locator('#authError')).toHaveText(/at least 6/);
});

test('PIN from the setup wizard locks the app, and only the right PIN opens it', async ({ page }) => {
  await signUpOwner(page, { pin: '2604' });
  expect(await page.evaluate(() => typeof state.config.pin === 'string' && state.config.pin.startsWith('sha256:'))).toBe(true);
  await page.evaluate(() => lockApp());
  await enterPin(page, '1111');
  await expect(page.locator('#pinError')).not.toBeEmpty();
  await expect(page.locator('#lockScreen')).toBeVisible();
  await enterPin(page, '2604');
  await expect(page.locator('#lockScreen')).toBeHidden();
  // reopening the app asks for the PIN again
  await page.reload();
  await pastSplash(page);
  await expect(page.locator('#lockScreen')).toBeVisible();
  await enterPin(page, '2604');
  await expect(page.locator('#lockScreen')).toBeHidden();
});

test('a customer request shows up for the owner and can be approved', async ({ page, context }) => {
  await signUpOwner(page, { pin: '2604' });
  await page.close();

  // customer books on the venue's booking page (same device, kiosk mode)
  const cust = await context.newPage();
  await offline(cust);
  await cust.goto('/courtside-19.html?book=1');
  await cust.locator('#pbDates .pb-date').nth(1).click();
  await cust.locator('#publicSlotGrid button:not([disabled])').first().click();
  await cust.locator('.pb-summary .pb-continue').click();
  await cust.locator('#pbName').fill('Miguel Santos');
  await cust.locator('#pbPhone').fill('09171234567');
  await cust.locator('#pbSubmitBtn').click();
  await expect(cust.locator('.public-confirm-title')).toBeVisible();
  await cust.close();

  // owner opens the app, unlocks and finds the request
  const owner = await context.newPage();
  await offline(owner);
  await owner.goto('/courtside-19.html');
  await pastSplash(owner);
  await enterPin(owner, '2604');
  await expect(owner.locator('#lockScreen')).toBeHidden();
  await owner.evaluate(() => setView('pending'));
  const card = owner.locator('#view-pending .pending-page-card', { hasText: 'Miguel Santos' }).first();
  await expect(card).toBeVisible();
  const before = await owner.evaluate(() => state.bookings.length);

  await card.getByRole('button', { name: 'Approve', exact: true }).click();
  const anyway = owner.locator('#csConflictModal button', { hasText: 'Approve Anyway' });
  if (await anyway.count()) await anyway.click();

  await expect.poll(() => owner.evaluate(() => state.bookings.length)).toBe(before + 1);
  expect(await owner.evaluate(() => state.pendingBookings.filter(p => p.status === 'pending' && /Miguel/.test(p.customerName)).length)).toBe(0);
  await owner.evaluate(() => setView('schedule'));
  await expect(owner.locator('#view-schedule')).toContainText('Miguel Santos');
});

test('owner guide is readable: dark text sits on a light page', async ({ page }) => {
  await signUpOwner(page);
  await page.evaluate(() => showOnboardingGuideForce());
  const guide = page.locator('#guideOverlay');
  await expect(guide).toBeVisible();
  const lum = await page.evaluate(() => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const L = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const bg = getComputedStyle(document.getElementById('guideOverlay')!).backgroundColor;
    const h2 = getComputedStyle(document.querySelector('#guideContent .gsec h2')!).color;
    return { bg: L(rgb(bg)), text: L(rgb(h2)) };
  });
  expect(lum.bg - lum.text).toBeGreaterThan(120);
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(guide).toBeHidden();
});

test('opening splash is short and shows once per visit', async ({ page }) => {
  await page.goto('/courtside-19.html');
  await expect(page.locator('#introSplash')).toBeAttached();
  await expect(page.locator('#introSplash')).not.toBeAttached({ timeout: 2_500 });
  await page.reload();
  await expect(page.locator('#introSplash')).not.toBeAttached({ timeout: 500 });
});
