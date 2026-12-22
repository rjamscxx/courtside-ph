import { Page, expect } from '@playwright/test';

/** Block every request that leaves this computer: no Supabase, no email relay, no fonts. */
export async function offline(page: Page) {
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') return route.continue();
    return route.abort('internetdisconnected');
  });
}

/** Wait for the first-run splash to finish (it removes itself). */
export async function pastSplash(page: Page) {
  await page.waitForFunction(() => {
    const s = document.getElementById('introSplash');
    return !s || getComputedStyle(s).display === 'none' || s.classList.contains('hide') || s.classList.contains('gone');
  }, null, { timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => { const s = document.getElementById('introSplash'); if (s) s.remove(); });
}

/** Sign up as a new owner (offline path), walk the setup wizard and set a PIN. */
export async function signUpOwner(page: Page, opts: { venue?: string; court?: string; rate?: string; pin?: string } = {}) {
  const venue = opts.venue ?? 'Laguna Hoops Center';
  await page.goto('/courtside-19.html');
  await pastSplash(page);
  const auth = page.locator('#authOverlay');
  await expect(auth).toBeVisible();
  // the sign-up tab is the default for a brand-new device
  await page.locator('#authName').fill('Test Owner');
  await page.locator('#authEmail').fill('owner@example.com');
  await page.locator('#authPassword').fill('secret123');
  await page.locator('#authSubmit').click();
  await expect(auth).toBeHidden();
  // setup wizard
  const wiz = page.locator('#onboardOverlay');
  await expect(wiz).toBeVisible();
  const next = page.locator('#onboardNext');
  await next.click(); // welcome
  await page.locator('#obBrandName').fill('Courtside');
  await page.locator('#obVenueName').fill(venue);
  await next.click();
  await page.locator('#obCourtName').fill(opts.court ?? 'Court A');
  await page.locator('#obCourtRate').fill(opts.rate ?? '400');
  await next.click();
  await page.locator('#obPin').fill(opts.pin ?? '2604');
  await next.click(); // finish setup
  await expect(page.locator('.onboard-step-tag')).toHaveText(/All set/);
  await next.click(); // proceed
  await expect(wiz).toBeHidden();
  // the owner guide opens once, after setup; close it for the test
  const guide = page.locator('#guideOverlay');
  await guide.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
  if (await guide.isVisible()) {
    await page.getByRole('button', { name: /Got it/ }).click();
    await expect(guide).toBeHidden();
  }
}

/** Tomorrow's date in Manila as YYYY-MM-DD. */
export function tomorrowISO() {
  const d = new Date(Date.now() + 8 * 3600e3 + 24 * 3600e3);
  return d.toISOString().slice(0, 10);
}

/** Type a PIN on the lock screen's keypad. */
export async function enterPin(page: Page, pin: string) {
  const lock = page.locator('#lockScreen');
  await expect(lock).toBeVisible();
  for (const k of pin) await lock.locator(`.pin-key[data-key="${k}"]`).click();
}
