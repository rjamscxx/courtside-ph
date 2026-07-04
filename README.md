# Courtside PH

A court reservation app for Philippine sports venues. Players book a slot, the owner approves it, and check-in happens with a QR code at the gate. It covers six sports: basketball, volleyball, badminton, tennis, pickleball, and football.

**Live:** [courtside-ph.vercel.app](https://courtside-ph.vercel.app)

![Booking view](shots/app-booking.png)

## How it works

A player picks a sport, a court, and a time slot, then sends the booking request. The venue owner sees it on their side ([owner.html](owner.html)), approves or rejects it, and the player gets an email either way. Approved bookings come with a QR code that the venue scans at check-in, so there's no "I swear I booked this" moment at the counter.

The owner dashboard covers the day-to-day: today's schedule, pending requests, customer history, and revenue.

<table><tr>
<td><img src="shots/app-schedule.png" alt="Schedule view"/></td>
<td><img src="shots/app-revenue.png" alt="Revenue view"/></td>
</tr></table>

## How it's built

The app itself is a single HTML file (vanilla JavaScript, no build step) that runs as an installable, offline-first PWA. A service worker keeps it usable on flaky connections, which is a real consideration for covered courts here.

Behind it sits Supabase:

- **Postgres** with a sync layer, so local-first data reconciles with the cloud
- **Row Level Security** on every table (policies live in [supabase/migrations](supabase/migrations))
- **Edge functions** for booking confirmation emails, rejection emails, and web push

The schema and sync design are documented in [supabase/SCHEMA.md](supabase/SCHEMA.md). There's also a live end-to-end test ([_qa/dryrun.js](_qa/dryrun.js)) that runs the full booking flow against production.

## Running it

Open `courtside-19.html` in a browser for the app, or serve the folder and install it as a PWA. The Supabase pieces need your own project: run the migrations in order, then deploy the functions with the Supabase CLI.
