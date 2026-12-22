# Courtside end-to-end tests (Playwright)

Run these before every deploy. The app is served from this repo on your own computer and
every request to the internet is blocked, so the tests never touch Supabase, email or the live site.

```
cd e2e
npm install
npx playwright install chromium
npm test
```

`npm run report` opens the last results in your browser. `npm run test:ui` lets you watch each step.

What is covered (each test runs on a laptop screen and on a phone, layout runs once per width):

- **Booking page:** a customer picks a date and two hours, enters details and gets a reference;
  name and phone are checked; what customers type can't run as code on the page.
- **Owner app:** sign-up, setup wizard and trial; the setup PIN locks the app and only the right PIN opens it;
  a customer request reaches the owner and is approved onto the schedule.
- **Layout:** every owner screen, the New booking, Walk-in, Settings and setup forms, and the booking page
  at 320, 375, 414, 768, 1024, 1280, 1440 and 1920 px. Fails if a page is wider than the screen,
  anything runs past the right edge, text sits on text, buttons sit on buttons or a button is cut off.
  The check itself is `../_qa/layout-audit.js`, which you can also paste into the browser console.

Already have Chromium? Point the tests at it with `CS_CHROMIUM_PATH=/path/to/chrome npm test`.
