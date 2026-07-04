-- ============================================================
-- COURTSIDE PH — Remote Booking Layer
-- Enables customers to book from their own phones via /book?v=userId
-- without needing the venue's device.
--
-- Two tables:
--   venue_public_config  — publicly readable courts + config snapshot
--                          (no PII, no bookings history)
--   public_pending_bookings — anon-insertable; venue owner reads and pulls
-- ============================================================

-- ── venue_public_config: publicly safe snapshot ──────────────
create table if not exists public.venue_public_config (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  courts     jsonb not null default '[]',
  config     jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

alter table public.venue_public_config enable row level security;

-- Anyone (including unauthenticated customers) can read a venue's public config
create policy "vpc_public_read" on public.venue_public_config
  for select to anon, authenticated using (true);

-- Only the venue owner (or app owner) can write their own row
create policy "vpc_own_upsert" on public.venue_public_config
  for all to authenticated
  using (user_id = auth.uid() or public.is_app_owner())
  with check (user_id = auth.uid() or public.is_app_owner());

create index if not exists vpc_user_idx on public.venue_public_config (user_id);

-- ── public_pending_bookings: remote customer submissions ──────
create table if not exists public.public_pending_bookings (
  id             text primary key,
  venue_id       uuid not null references auth.users(id) on delete cascade,
  court          text not null,
  date           text not null,
  start_time     text not null,
  end_time       text not null,
  customer_name  text not null,
  customer_phone text not null,
  customer_email text,
  notes          text,
  group_id       text,
  group_size     integer not null default 1,
  group_index    integer not null default 0,
  pulled         boolean not null default false,
  created_at     timestamptz not null default now()
);

alter table public.public_pending_bookings enable row level security;

-- Unauthenticated customers can submit bookings
create policy "ppb_anon_insert" on public.public_pending_bookings
  for insert to anon with check (true);

-- Venue owner can read and update (mark as pulled) their own bookings
create policy "ppb_own_read" on public.public_pending_bookings
  for select to authenticated
  using (venue_id = auth.uid() or public.is_app_owner());

create policy "ppb_own_update" on public.public_pending_bookings
  for update to authenticated
  using (venue_id = auth.uid() or public.is_app_owner())
  with check (venue_id = auth.uid() or public.is_app_owner());

create index if not exists ppb_venue_pulled_idx
  on public.public_pending_bookings (venue_id, pulled, created_at);
