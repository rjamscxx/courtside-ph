-- ============================================================
-- COURTSIDE PH — Push Notification Subscriptions
-- Stores Web Push subscriptions per venue so the server can
-- send push notifications when a customer submits a booking.
-- ============================================================

create table if not exists public.push_subscriptions (
  id          uuid default gen_random_uuid() primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  endpoint    text not null,
  subscription jsonb not null,
  created_at  timestamptz default now(),
  unique (endpoint)  -- each browser/device endpoint is globally unique
);

alter table public.push_subscriptions enable row level security;

-- Venue owners manage their own subscriptions
create policy "ps_own_manage" on public.push_subscriptions
  for all to authenticated
  using  (user_id = auth.uid())
  with check (user_id = auth.uid());

-- App owner can read all (for admin visibility)
create policy "ps_owner_read" on public.push_subscriptions
  for select to authenticated
  using (public.is_app_owner());

create index if not exists ps_user_idx on public.push_subscriptions (user_id);
