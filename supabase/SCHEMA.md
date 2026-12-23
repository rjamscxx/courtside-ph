# Courtside PH — Database Schema

**Project:** `courtside-ph` · region `ap-southeast-1` (Singapore) · Postgres 17
**Project ref:** `qmeoieuecmmrtzkgxiad` · URL `https://qmeoieuecmmrtzkgxiad.supabase.co`

## Design in one sentence
The app stays **local-first** and syncs **one JSON blob per venue** (`venue_state`); a database trigger automatically **shreds that blob into proper relational tables** on every sync. The blob is the *write model* (simple, conflict-safe). The tables are the *read model* (typed, indexed, queryable).

```
 app (browser, localStorage)
        │  push_state(blob, rev)        ← optimistic concurrency
        ▼
 venue_state  ──trigger: project_venue_state()──►  courts
 (jsonb blob)                                       bookings
                                                    teams
                                                    pending_requests
                                                    customers   (aggregated)
        │
        ▼
 owner_dashboard (view)  ← RJ's mission control: one row per venue
```

## Tables

### Account & sync (write side)
| Table | Purpose | Key |
|---|---|---|
| `venue_accounts` | One row per signup. Auto-created by trigger on `auth.users` insert. Holds trial clock + plan. | `user_id` |
| `venue_state` | The synced app-state blob + `rev` counter. Written via `push_state()` RPC only. | `user_id` |
| `app_owners` | Who gets the god-view (you). | `user_id` |

### Projection tables (read side — never write directly)
| Table | Derived from blob path | Notes |
|---|---|---|
| `courts` | `state.courts[]` | rate, sport, location |
| `bookings` | `state.bookings[]` | typed date/time, customer, payment status |
| `teams` | `state.teams[]` | |
| `pending_requests` | `state.pendingBookings[]` | public booking approvals |
| `customers` | aggregated from `bookings` | visits, hours, spend (mirrors the app's CRM logic; key = phone else name) |

### View
| View | Purpose |
|---|---|
| `owner_dashboard` | One row per venue: trial days left, last sync, booking/court/customer counts, lifetime revenue. RLS-respecting. |

## Security (RLS)
- Every projection + account table: a venue reads **only its own rows** (`venue_id = auth.uid()`); an **app owner reads all**.
- Projection tables have **no insert/update/delete policies** — only the `SECURITY DEFINER` trigger writes them, so they can never drift from the synced blob.
- `push_state()` enforces optimistic concurrency: a device must send the `rev` it last saw; a stale write raises `stale_rev` so the device pulls + merges instead of clobbering newer data.
- Trial/plan fields on `venue_accounts` can only be changed by an app owner (`guard_plan_changes` trigger) — a venue can't extend its own trial.

## Migrations
| File | What |
|---|---|
| `0001_sync_layer.sql` | accounts, state blob, app_owners, `push_state()`, signup trigger, base RLS |
| `0002_projections.sql` | projection tables, the shredder trigger, customers aggregation, `owner_dashboard` view, plan-guard fix |
| `0003`–`0008` | plan guard update, public booking (`venue_public_config`, `public_pending_bookings`), page views, push subscriptions |
| `0009_security_hardening.sql` | server-side checks on public booking requests (valid venue/court/date/time, no double-booking, per-phone and per-venue rate limits), column-level grants, `venue_state` writable only through `push_state()`, `email_log` for email caps |
| `0010_server_access.sql` | the server decides access: `my_access()`, `claim_payment()`, `push_state()` and the online booking page stop once a trial or plan has ended; owners can change plans from the SQL editor |

## Public booking safety (0009)
- Anyone can **insert** a booking request, but a trigger checks it first: the venue and court must exist, the date must be within the booking window, the time must be valid and free (`slot_taken`), the name/phone/email must look real, and there are limits of 12 requests an hour per phone per venue and 150 an hour per venue (`rate_limited`).
- Anonymous visitors can't read requests or set `pulled`; venues can only flip `pulled` on their own rows.
- Edge functions never trust names or addresses sent by the browser: `confirm-request-email` and `send-booking-push` take only `{venue_id, booking_id}` and read the rest from the database (one send per request, within 15 minutes); `send-booking-email` and `send-rejection-email` need a signed-in venue and only write to that venue's own customers, with a daily cap of 300 emails per venue.

## Deploying 0009 and the functions
```bash
# 1) Supabase dashboard > SQL Editor: paste supabase/migrations/0009_security_hardening.sql and Run
# 2) Then deploy the four functions:
npx supabase functions deploy confirm-request-email --no-verify-jwt --project-ref qmeoieuecmmrtzkgxiad
npx supabase functions deploy send-booking-push --no-verify-jwt --project-ref qmeoieuecmmrtzkgxiad
npx supabase functions deploy send-booking-email --project-ref qmeoieuecmmrtzkgxiad
npx supabase functions deploy send-rejection-email --project-ref qmeoieuecmmrtzkgxiad
```

## Access: trial, plan and payment review (0010)
- `venue_access_status()` is the one rule: **active** (app owner, or a plan within 30/365 days of `plan_started_at`, or a plan with no start date = comped), **trial** (within `trial_days` of `trial_started_at`), **review** (3 days after the venue reports a GCash/bank payment, once per 30 days), otherwise **expired**.
- When expired, `push_state()` raises `access_expired` (the app keeps working on the device but stops syncing) and the venue's online booking page gets `venue_unavailable`.
- The app reads `my_access()` after every sync and the server's answer replaces whatever the device stored, so editing browser storage no longer extends a trial for a signed-in venue.
- Venues report a payment with `claim_payment(plan, ref)`; they can't write the claim, trial or plan columns directly.

### Run 0010
Supabase dashboard > SQL Editor: paste `supabase/migrations/0010_server_access.sql` and Run. It is safe to run more than once. Run it **before** deploying the site version that includes it, or at the same time (the app falls back to the old plan check if `my_access()` doesn't exist yet).

### Activate or renew a venue's plan (SQL Editor)
```sql
update public.venue_accounts
   set plan = 'monthly',            -- or 'annual'
       plan_started_at = now(),     -- renewal: set to the day the new period starts
       payment_claimed_at = null, payment_claim_plan = null, payment_claim_ref = null
 where email = 'venue@example.com';
```
See open payment claims: `select email, venue_name, payment_claim_plan, payment_claim_ref, payment_claimed_at from public.venue_accounts where payment_claimed_at is not null order by payment_claimed_at desc;`

## Verified (2026-06-11)
End-to-end test (`_video/db-test.js`): created a venue user → signup row auto-created (14d trial) → pushed a realistic blob → trigger projected 2 courts, 3 bookings, 1 pending, 2 aggregated customers (Juan Cruz: 2 visits/4h/₱1400 ✓) → owner_dashboard showed venue with ₱1,850 lifetime revenue → cleanup cascaded. **All green.**

## To make yourself the app owner (after you create your real account in the app)
```sql
insert into public.app_owners (user_id)
select id from auth.users where email = 'rjamscxx@gmail.com';
```
(Run in the Supabase SQL editor once your account exists.)

## Local keys (gitignored / never deployed)
`supabase/.dbpass`, `supabase/.service-key`, `supabase/.anon-key`, `.supabase-token` — all in `.vercelignore`. Keep them; losing `.dbpass` means resetting the DB password to run migrations.
