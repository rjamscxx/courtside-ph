import { defineConfig, devices } from '@playwright/test';

// Courtside end-to-end tests. Run from this folder:
//   npm install && npx playwright install chromium && npm test
// The app is served locally and every request to the internet is blocked
// (see tests/helpers.ts), so tests never touch Supabase, email or the live site.
// CS_CHROMIUM_PATH lets the tests use a Chromium you already have.
const executablePath = process.env.CS_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    timezoneId: 'Asia/Manila',
    locale: 'en-PH',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
    launchOptions: executablePath ? { executablePath, args: ['--no-sandbox', '--disable-gpu'] } : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] }, grepInvert: /@desktop-only/ },
  ],
  webServer: {
    command: 'node serve.mjs',
    url: 'http://127.0.0.1:4173/courtside-19.html',
    reuseExistingServer: !process.env.CI,
  },
});
