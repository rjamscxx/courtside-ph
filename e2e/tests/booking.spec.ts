import { test, expect } from '@playwright/test';
import { offline } from './helpers';

test.beforeEach(async ({ page }) => { await offline(page); });

test('customer books two hours and gets a reference', async ({ page }) => {
  await page.goto('/courtside-19.html?book=1');
  await expect(page.getByText('Pick your time')).toBeVisible();

  // tomorrow, so no hour has passed yet
  const dates = page.locator('#pbDates .pb-date');
  await expect(dates.first()).toBeVisible();
  await dates.nth(1).click();
  await expect(dates.nth(1)).toHaveAttribute('aria-selected', 'true');

  const open = page.locator('#publicSlotGrid button:not([disabled])');
  await expect(open.first()).toBeVisible();
  await open.nth(0).click();
  await open.nth(1).click();
  await expect(page.locator('#pbCount')).toHaveText('2 selected');
  await expect(page.locator('.pb-sum-hours')).toContainText('2');

  await page.locator('.pb-summary .pb-continue').click();
  await page.locator('#pbName').fill('Ana Reyes');
  await page.locator('#pbPhone').fill('0917 111 2222');
  await page.locator('#pbSubmitBtn').click();

  await expect(page.locator('.public-confirm-title')).toBeVisible();
  await expect(page.locator('.pb-ref strong')).toHaveText(/^[A-Z0-9-]{6,}$/);
});

test('booking form asks for a name and a real phone number', async ({ page }) => {
  await page.goto('/courtside-19.html?book=1');
  await page.locator('#pbDates .pb-date').nth(1).click();
  await page.locator('#publicSlotGrid button:not([disabled])').first().click();
  await page.locator('.pb-summary .pb-continue').click();
  await page.locator('#pbSubmitBtn').click();
  await expect(page.getByText('Please enter your name')).toBeVisible();
  await page.locator('#pbName').fill('Ana Reyes');
  await page.locator('#pbPhone').fill('call me');
  await page.locator('#pbSubmitBtn').click();
  await expect(page.getByText(/valid phone number/)).toBeVisible();
  await expect(page.locator('.public-confirm-title')).toHaveCount(0);
});

test('booking page escapes what customers type', async ({ page }) => {
  let alerted = false;
  page.on('dialog', d => { alerted = true; d.dismiss(); });
  await page.goto('/courtside-19.html?book=1');
  await page.locator('#pbDates .pb-date').nth(1).click();
  await page.locator('#publicSlotGrid button:not([disabled])').first().click();
  await page.locator('.pb-summary .pb-continue').click();
  await page.locator('#pbName').fill('<img src=x onerror=alert(1)>');
  await page.locator('#pbPhone').fill('09171112222');
  await page.locator('#pbSubmitBtn').click();
  await expect(page.locator('.public-confirm-title')).toBeVisible();
  expect(alerted).toBe(false);
});
