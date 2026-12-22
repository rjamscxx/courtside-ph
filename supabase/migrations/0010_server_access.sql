-- ============================================================
-- 0010: the server decides who has access
--
-- Until now the free trial and the paid plan were checked only in the
-- browser (localStorage), so anyone could edit their way past the paywall
-- and keep syncing and taking online bookings. The trial clock and the
-- plan already live in venue_accounts (guarded by 0003), so this
-- migration makes them count:
--
--   1. venue_access_status(user) — one place that says
--      'active' | 'trial' | 'review' | 'expired'.
--   2. my_access() — the app reads its own status and dates.
--   3. claim_payment() — a venue reports a GCash/bank payment; it gets
--      a 3-day "review" window (once per 30 days) while the owner checks.
--   4. push_state() refuses to save once access has ended.
--   5. The online booking page stops accepting requests for a venue
--      whose access has ended.
--
-- Renewing a plan: set plan and plan_started_at on the venue's row
-- (Table editor or SQL, as the app owner). monthly = 30 days,
-- annual = 365 days, from plan_started_at. A plan with a null
-- plan_started_at never runs out (for comped venues).
-- ============================================================

-- ── 0. who may change billing columns ───────────────────────
-- The guards from 0002/0003 only let an app owner (or, in 0003, the
-- service role) change plan and trial columns. 0002's guard also blocked
-- the service role and the dashboard's SQL editor, so the owner could not
-- activate a plan from Supabase Studio. Both guards now share one rule:
-- app owners, the service role, and a direct database session with no
-- signed-in user (Supabase SQL editor / table editor as postgres).
create or replace function public.billing_admin()
returns boolean
language sql stable
security definer
set search_path = public
as $$
  select coalesce(auth.role(), '') = 'service_role'
      or public.is_app_owner()
      or (auth.uid() is null and session_user in ('postgres', 'supabase_admin'))
$$;
revoke all on function public.billing_admin() from public, anon, authenticated;

create or replace function public.guard_plan_changes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.plan is distinct from old.plan
      or new.plan_started_at is distinct from old.plan_started_at
      or new.trial_started_at is distinct from old.trial_started_at
      or new.trial_days is distinct from old.trial_days)
     and not public.billing_admin() then
    raise exception 'plan_guard: only app owners may change plan or trial columns';
  end if;
  return new;
end $$;

create or replace function public.guard_plan_columns()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.plan            is distinct from old.plan
   or new.plan_started_at is distinct from old.plan_started_at
   or new.trial_days      is distinct from old.trial_days
   or new.trial_started_at is distinct from old.trial_started_at)
   and not public.billing_admin()
  then
    raise exception 'plan_guard: only app owners may change plan or trial columns';
  end if;
  return new;
end $$;

-- ── 1. payment claims (set only through claim_payment) ───────
alter table public.venue_accounts
  add column if not exists payment_claimed_at  timestamptz,
  add column if not exists payment_claim_plan  text,
  add column if not exists payment_claim_ref   text;

do $$ begin
  alter table public.venue_accounts
    add constraint venue_accounts_claim_plan_chk check (payment_claim_plan in ('monthly', 'annual'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.venue_accounts
    add constraint venue_accounts_claim_ref_chk check (char_length(payment_claim_ref) <= 64);
exception when duplicate_object then null; end $$;

create or replace function public.guard_claim_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.payment_claimed_at is distinct from old.payment_claimed_at
   or new.payment_claim_plan is distinct from old.payment_claim_plan
   or new.payment_claim_ref  is distinct from old.payment_claim_ref)
   and not public.billing_admin()
   and coalesce(current_setting('courtside.claim', true), '') <> 'on'
  then
    raise exception 'plan_guard: payment claims go through claim_payment()';
  end if;
  return new;
end $$;

drop trigger if exists guard_claim_columns on public.venue_accounts;
create trigger guard_claim_columns
  before update on public.venue_accounts
  for each row execute function public.guard_claim_columns();

-- ── 2. the one access rule ───────────────────────────────────
create or replace function public.plan_ends_at(p_plan text, p_started timestamptz)
returns timestamptz
language sql immutable
as $$
  select case
    when p_plan is null or p_started is null then null
    when p_plan = 'annual' then p_started + interval '365 days'
    else p_started + interval '30 days'
  end
$$;

create or replace function public.venue_access_status(p_user uuid)
returns text
language sql stable
security definer
set search_path = public
as $$
  select coalesce((
    select case
      when exists (select 1 from public.app_owners o where o.user_id = a.user_id) then 'active'
      when a.plan is not null
       and (a.plan_started_at is null or public.plan_ends_at(a.plan, a.plan_started_at) > now()) then 'active'
      when a.trial_started_at + make_interval(days => a.trial_days) > now() then 'trial'
      when a.payment_claimed_at is not null
       and a.payment_claimed_at + interval '3 days' > now() then 'review'
      else 'expired'
    end
    from public.venue_accounts a
    where a.user_id = p_user
  ), 'expired')
$$;
revoke all on function public.venue_access_status(uuid) from public, anon, authenticated;

-- ── 3. what the app reads ────────────────────────────────────
create or replace function public.my_access()
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'status',           public.venue_access_status(a.user_id),
    'trial_started_at', a.trial_started_at,
    'trial_days',       a.trial_days,
    'trial_ends_at',    a.trial_started_at + make_interval(days => a.trial_days),
    'plan',             a.plan,
    'plan_started_at',  a.plan_started_at,
    'plan_ends_at',     public.plan_ends_at(a.plan, a.plan_started_at),
    'claim_plan',       a.payment_claim_plan,
    'claim_until',      case when a.payment_claimed_at is null then null
                             else a.payment_claimed_at + interval '3 days' end,
    'server_time',      now()
  )
  from public.venue_accounts a
  where a.user_id = auth.uid()
$$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- ── 4. reporting a payment ───────────────────────────────────
create or replace function public.claim_payment(p_plan text, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if p_plan not in ('monthly', 'annual') then
    raise exception 'invalid_request: plan' using errcode = '22023';
  end if;
  if coalesce(p_ref, '') !~ '^[A-Za-z0-9 #._-]{4,64}$' then
    raise exception 'invalid_request: reference' using errcode = '22023';
  end if;

  select payment_claimed_at into v_last from public.venue_accounts where user_id = auth.uid();
  if not found then
    raise exception 'invalid_request: no account' using errcode = '22023';
  end if;
  -- one review window per 30 days; a new reference inside the window
  -- updates the claim but does not restart the 3-day clock
  perform set_config('courtside.claim', 'on', true);
  update public.venue_accounts
     set payment_claimed_at = case when v_last is null or v_last < now() - interval '30 days'
                                   then now() else payment_claimed_at end,
         payment_claim_plan = p_plan,
         payment_claim_ref  = btrim(p_ref)
   where user_id = auth.uid();
  perform set_config('courtside.claim', '', true);

  return public.my_access();
end $$;
revoke all on function public.claim_payment(text, text) from public, anon;
grant execute on function public.claim_payment(text, text) to authenticated;

-- ── 5. saving to the cloud needs access ──────────────────────
create or replace function public.push_state(
  p_state jsonb,
  p_expected_rev bigint,
  p_device_id text
) returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_new_rev bigint;
begin
  if public.venue_access_status(auth.uid()) = 'expired' then
    raise exception 'access_expired' using errcode = 'P0001',
      hint = 'The free trial or plan has ended. Renew to keep syncing.';
  end if;

  insert into public.venue_state (user_id, state, rev, device_id)
  values (auth.uid(), p_state, 1, p_device_id)
  on conflict (user_id) do update
    set state      = excluded.state,
        rev        = venue_state.rev + 1,
        device_id  = excluded.device_id,
        updated_at = now()
    where venue_state.rev = p_expected_rev
  returning rev into v_new_rev;

  if v_new_rev is null then
    raise exception 'stale_rev' using errcode = 'P0001';
  end if;
  return v_new_rev;
end $$;

revoke all on function public.push_state(jsonb, bigint, text) from public, anon;
grant execute on function public.push_state(jsonb, bigint, text) to authenticated;

-- ── 6. online booking page: only for venues with access ─────
-- Runs before validate_public_pending_booking (triggers fire in name order).
create or replace function public.check_venue_access_on_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;
  if exists (select 1 from public.venue_accounts where user_id = new.venue_id)
     and public.venue_access_status(new.venue_id) = 'expired' then
    raise exception 'venue_unavailable' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists check_venue_access_on_request on public.public_pending_bookings;
create trigger check_venue_access_on_request
  before insert on public.public_pending_bookings
  for each row execute function public.check_venue_access_on_request();
