-- Add booked_slots snapshot to venue_public_config so remote /book?v=
-- customers can see which hourly slots are already taken without seeing PII.
-- Each element: { court, date, start, end } — no customer data.
alter table public.venue_public_config
  add column if not exists booked_slots jsonb not null default '[]';
