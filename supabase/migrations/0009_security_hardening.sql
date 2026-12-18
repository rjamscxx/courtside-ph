-- ============================================================
-- 0009: security hardening before onboarding paying venues
--
-- Closes the gaps found in the Dec 2026 audit:
--   1. public_pending_bookings accepted ANY row from anyone: any venue id,
--      any size, any date, pulled=true, fake created_at, no rate limit.
--      Now an insert-only trigger validates every public request and
--      rate-limits floods, and anon can only write the booking columns.
--   2. Requests that overlap a slot the venue already confirmed are
--      rejected server-side (the browser check alone could be bypassed).
--   3. Venues can only flip `pulled` on their own requests, nothing else.
--   4. get_booking_page_views() was SECURITY DEFINER without a fixed
--      search_path.
--   5. venue_state could be written directly, skipping push_state()'s
--      optimistic-concurrency check. Writes now go through push_state only.
--   6. email_log: lets the email edge functions dedupe and cap sends, so
--      they can no longer be used as an open mail relay.
-- Safe to run more than once.
-- ============================================================

-- ── 1. new bookkeeping columns ───────────────────────────────
alter table public.public_pending_bookings
  add column if not exists confirm_emailed_at timestamptz,
  add column if not exists push_sent_at       timestamptz;

-- ── 2. column-level grants ───────────────────────────────────
-- anon may insert only the booking fields; bookkeeping columns are
-- server-owned. authenticated venues may only update `pulled`.
revoke insert, update, delete on public.public_pending_bookings from anon;
grant insert (id, venue_id, court, date, start_time, end_time,
              customer_name, customer_phone, customer_email, notes,
              group_id, group_size, group_index)
  on public.public_pending_bookings to anon;

revoke insert, update, delete on public.public_pending_bookings from authenticated;
grant update (pulled) on public.public_pending_bookings to authenticated;

-- ── 3. validate + rate-limit public booking requests ─────────
create or replace function public.validate_public_pending_booking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg      public.venue_public_config%rowtype;
  v_today    date := (now() at time zone 'Asia/Manila')::date;
  v_date     date;
  v_recent   integer;
begin
  -- server-owned fields: never trust the client
  new.pulled             := false;
  new.created_at         := now();
  new.confirm_emailed_at := null;
  new.push_sent_at       := null;

  -- the service role (edge functions, RJ's scripts) skips the checks
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;

  -- shape + size
  if new.id !~ '^[A-Za-z0-9_-]{4,64}$' then
    raise exception 'invalid_request: id' using errcode = '22023';
  end if;
  if new.group_id is not null and new.group_id !~ '^[A-Za-z0-9_-]{4,64}$' then
    raise exception 'invalid_request: group_id' using errcode = '22023';
  end if;
  if char_length(btrim(new.customer_name)) not between 2 and 60 then
    raise exception 'invalid_request: name' using errcode = '22023';
  end if;
  if new.customer_phone !~ '^[0-9+() -]{7,20}$' then
    raise exception 'invalid_request: phone' using errcode = '22023';
  end if;
  if new.customer_email is not null and new.customer_email <> '' and
     (char_length(new.customer_email) > 80 or new.customer_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid_request: email' using errcode = '22023';
  end if;
  if new.customer_email = '' then new.customer_email := null; end if;
  if char_length(coalesce(new.notes, '')) > 200 then
    raise exception 'invalid_request: notes' using errcode = '22023';
  end if;
  if char_length(new.court) > 64 then
    raise exception 'invalid_request: court' using errcode = '22023';
  end if;
  if new.group_size not between 1 and 12 or new.group_index < 0 or new.group_index >= new.group_size then
    raise exception 'invalid_request: group' using errcode = '22023';
  end if;

  -- date + time window (the booking page offers today .. +60 days)
  if new.date !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'invalid_request: date' using errcode = '22023';
  end if;
  begin
    v_date := new.date::date;
  exception when others then
    raise exception 'invalid_request: date' using errcode = '22023';
  end;
  if v_date < v_today - 1 or v_date > v_today + 62 then
    raise exception 'invalid_request: date out of range' using errcode = '22023';
  end if;
  if new.start_time !~ '^([01]\d|2[0-3]):[0-5]\d$' or new.end_time !~ '^([01]\d|2[0-4]):[0-5]\d$'
     or new.start_time >= new.end_time then
    raise exception 'invalid_request: time' using errcode = '22023';
  end if;

  -- the venue must exist and must have this court on its public page
  select * into v_cfg from public.venue_public_config where user_id = new.venue_id;
  if not found then
    raise exception 'invalid_request: unknown venue' using errcode = '22023';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(coalesce(v_cfg.courts, '[]'::jsonb)) c
    where c->>'id' = new.court
  ) then
    raise exception 'invalid_request: unknown court' using errcode = '22023';
  end if;

  -- no double booking: reject overlap with a slot the venue already confirmed
  if exists (
    select 1 from jsonb_array_elements(coalesce(v_cfg.booked_slots, '[]'::jsonb)) s
    where s->>'court' = new.court
      and s->>'date'  = new.date
      and (s->>'start') < new.end_time
      and new.start_time < (s->>'end')
  ) then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;

  -- flood guards: per phone (per venue) and per venue, rolling hour
  select count(*) into v_recent
  from public.public_pending_bookings
  where venue_id = new.venue_id
    and customer_phone = new.customer_phone
    and created_at > now() - interval '1 hour';
  if v_recent >= 12 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  select count(*) into v_recent
  from public.public_pending_bookings
  where venue_id = new.venue_id
    and created_at > now() - interval '1 hour';
  if v_recent >= 150 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  return new;
end $$;

drop trigger if exists validate_public_pending_booking on public.public_pending_bookings;
create trigger validate_public_pending_booking
  before insert on public.public_pending_bookings
  for each row execute function public.validate_public_pending_booking();

-- tighten the RLS policies to match (the trigger does the real checks)
drop policy if exists "ppb_anon_insert" on public.public_pending_bookings;
create policy "ppb_anon_insert" on public.public_pending_bookings
  for insert to anon
  with check (pulled = false);

-- ── 4. fixed search_path on the page-view counter ────────────
create or replace function public.get_booking_page_views(days_back integer default 30)
returns bigint
language sql security definer stable
set search_path = public
as $$
  select count(*)
  from public.page_views
  where query like '%v=' || auth.uid()::text || '%'
    and ts >= now() - make_interval(days => least(greatest(days_back, 1), 365));
$$;
revoke all on function public.get_booking_page_views(integer) from public;
grant execute on function public.get_booking_page_views(integer) to authenticated;

-- ── 5. venue_state: writes only through push_state() ─────────
drop policy if exists "state_own_write"  on public.venue_state;
drop policy if exists "state_own_update" on public.venue_state;
revoke insert, update, delete on public.venue_state from anon, authenticated;

-- ── 6. email log (service role only) ─────────────────────────
create table if not exists public.email_log (
  id         bigint generated always as identity primary key,
  sender_id  uuid,                  -- venue user id; null for customer receipts
  venue_id   uuid not null,
  kind       text not null check (kind in ('request_received', 'confirmed', 'rejected')),
  recipient  text not null,
  created_at timestamptz not null default now()
);
alter table public.email_log enable row level security;
-- no policies: only the service role (edge functions) reads or writes it
revoke all on public.email_log from anon, authenticated;
create index if not exists email_log_venue_ts_idx on public.email_log (venue_id, created_at desc);
