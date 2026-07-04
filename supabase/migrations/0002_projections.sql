-- ============================================================
-- COURTSIDE PH — 0002: Proper relational projections
--
-- Architecture: the app syncs ONE jsonb blob per venue (simple,
-- conflict-safe transport — see 0001). This migration adds the
-- "proper database" on top: a trigger shreds every pushed blob
-- into real, typed, indexed relational tables. The blob is the
-- write model; these tables are the read model. Never write to
-- projection tables directly — they are rebuilt on every sync.
-- ============================================================

-- ── 0. Fix from 0001: the plan-change guard was a no-op ─────
-- (the WITH CHECK compared a column to itself). Enforce properly
-- with a trigger: only app owners may change plan fields.
drop policy if exists "accounts_own_update"   on public.venue_accounts;
drop policy if exists "accounts_owner_update" on public.venue_accounts;

create policy "accounts_update" on public.venue_accounts for update to authenticated
  using (user_id = auth.uid() or public.is_app_owner())
  with check (user_id = auth.uid() or public.is_app_owner());

create or replace function public.guard_plan_changes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.plan is distinct from old.plan
      or new.plan_started_at is distinct from old.plan_started_at
      or new.trial_started_at is distinct from old.trial_started_at
      or new.trial_days is distinct from old.trial_days)
     and not public.is_app_owner() then
    raise exception 'plan and trial fields can only be changed by the app owner';
  end if;
  return new;
end $$;

drop trigger if exists guard_plan_changes on public.venue_accounts;
create trigger guard_plan_changes
  before update on public.venue_accounts
  for each row execute function public.guard_plan_changes();

-- ── 1. Projection tables ─────────────────────────────────────

create table public.courts (
  venue_id   uuid not null references auth.users(id) on delete cascade,
  court_id   text not null,
  name       text not null default '',
  location   text,
  rate       numeric(10,2) not null default 0,
  sport      text,
  primary key (venue_id, court_id)
);

create table public.bookings (
  venue_id       uuid not null references auth.users(id) on delete cascade,
  booking_id     text not null,
  court_id       text,
  date           date,
  start_time     time,
  end_time       time,
  type           text,                 -- 'game' | 'practice'
  title          text,
  team           text,
  home           text,
  away           text,
  coach          text,
  customer_name  text,
  customer_phone text,
  customer_email text,
  payment_status text,                 -- paid | pending | cash | no_show ...
  source         text,                 -- walkin | public | admin
  primary key (venue_id, booking_id)
);
create index bookings_venue_date_idx  on public.bookings (venue_id, date);
create index bookings_venue_phone_idx on public.bookings (venue_id, customer_phone);

create table public.teams (
  venue_id uuid not null references auth.users(id) on delete cascade,
  team_id  text not null,
  name     text not null default '',
  color    text,
  primary key (venue_id, team_id)
);

create table public.pending_requests (
  venue_id   uuid not null references auth.users(id) on delete cascade,
  request_id text not null,
  court_id   text,
  date       date,
  start_time time,
  end_time   time,
  customer_name  text,
  customer_phone text,
  status     text,
  has_proof  boolean default false,
  primary key (venue_id, request_id)
);

-- customers: aggregated from bookings, mirroring the app's CRM logic
create table public.customers (
  venue_id     uuid not null references auth.users(id) on delete cascade,
  customer_key text not null,           -- phone, else lowercased name
  name         text,
  phone        text,
  email        text,
  visits       integer not null default 0,
  total_hours  numeric(10,2) not null default 0,
  total_spend  numeric(12,2) not null default 0,
  first_seen   date,
  last_seen    date,
  primary key (venue_id, customer_key)
);
create index customers_venue_lastseen_idx on public.customers (venue_id, last_seen desc);

-- ── 2. Safe scalar extractors ────────────────────────────────
create or replace function public.j_date(j jsonb, k text)
returns date language sql immutable as
$$ select case when j->>k ~ '^\d{4}-\d{2}-\d{2}$' then (j->>k)::date end $$;

create or replace function public.j_time(j jsonb, k text)
returns time language sql immutable as
$$ select case when j->>k ~ '^\d{1,2}:\d{2}$' then (j->>k)::time end $$;

create or replace function public.j_num(j jsonb, k text)
returns numeric language sql immutable as
$$ select case when j->>k ~ '^-?\d+(\.\d+)?$' then (j->>k)::numeric end $$;

-- ── 3. The shredder: blob → tables on every sync ────────────
create or replace function public.project_venue_state()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v uuid := new.user_id;
  s jsonb := new.state;
begin
  -- courts
  delete from courts where venue_id = v;
  insert into courts (venue_id, court_id, name, location, rate, sport)
  select v, c->>'id', coalesce(c->>'name',''), c->>'loc',
         coalesce(public.j_num(c,'rate'), 0), c->>'sport'
  from jsonb_array_elements(coalesce(s->'courts', '[]'::jsonb)) c
  where c->>'id' is not null
  on conflict (venue_id, court_id) do nothing;

  -- bookings (live only — the app keeps deleted ones in state.trash)
  delete from bookings where venue_id = v;
  insert into bookings (venue_id, booking_id, court_id, date, start_time, end_time,
                        type, title, team, home, away, coach,
                        customer_name, customer_phone, customer_email,
                        payment_status, source)
  select v, b->>'id', b->>'court',
         public.j_date(b,'date'), public.j_time(b,'start'), public.j_time(b,'end'),
         b->>'type', b->>'title', b->>'team', b->>'home', b->>'away', b->>'coach',
         coalesce(b->>'customerName', b->>'coach'),
         b->>'customerPhone', b->>'customerEmail',
         b->>'paymentStatus', b->>'source'
  from jsonb_array_elements(coalesce(s->'bookings', '[]'::jsonb)) b
  where b->>'id' is not null
  on conflict (venue_id, booking_id) do nothing;

  -- teams
  delete from teams where venue_id = v;
  insert into teams (venue_id, team_id, name, color)
  select v, t->>'id', coalesce(t->>'name',''), t->>'color'
  from jsonb_array_elements(coalesce(s->'teams', '[]'::jsonb)) t
  where t->>'id' is not null
  on conflict (venue_id, team_id) do nothing;

  -- pending requests
  delete from pending_requests where venue_id = v;
  insert into pending_requests (venue_id, request_id, court_id, date, start_time, end_time,
                                customer_name, customer_phone, status, has_proof)
  select v, p->>'id', p->>'court',
         public.j_date(p,'date'), public.j_time(p,'start'), public.j_time(p,'end'),
         p->>'customerName', p->>'customerPhone', p->>'status',
         coalesce((p->>'hasProof')::boolean, false)
  from jsonb_array_elements(coalesce(s->'pendingBookings', '[]'::jsonb)) p
  where p->>'id' is not null
  on conflict (venue_id, request_id) do nothing;

  -- customers: aggregate like the app's CRM (key = phone, else name)
  delete from customers where venue_id = v;
  insert into customers (venue_id, customer_key, name, phone, email,
                         visits, total_hours, total_spend, first_seen, last_seen)
  select v,
         coalesce(nullif(b.customer_phone, ''), lower(coalesce(nullif(b.customer_name,''), 'unknown'))),
         max(b.customer_name),
         max(b.customer_phone),
         max(b.customer_email),
         count(*)::int,
         coalesce(sum(extract(epoch from (b.end_time - b.start_time)) / 3600.0), 0),
         coalesce(sum(extract(epoch from (b.end_time - b.start_time)) / 3600.0 * c.rate), 0),
         min(b.date),
         max(b.date)
  from bookings b
  left join courts c on c.venue_id = b.venue_id and c.court_id = b.court_id
  where b.venue_id = v
    and (nullif(b.customer_phone,'') is not null or nullif(b.customer_name,'') is not null)
  group by 2;

  -- keep the account's venue/brand names fresh from config
  update venue_accounts a
     set venue_name = coalesce(s->'config'->>'venueName', a.venue_name),
         name       = coalesce(a.name, s->'config'->>'brandName')
   where a.user_id = v;

  return new;
end $$;

drop trigger if exists project_on_sync on public.venue_state;
create trigger project_on_sync
  after insert or update on public.venue_state
  for each row execute function public.project_venue_state();

-- ── 4. RLS: read own (or app owner); nobody writes directly ──
alter table public.courts           enable row level security;
alter table public.bookings         enable row level security;
alter table public.teams            enable row level security;
alter table public.pending_requests enable row level security;
alter table public.customers        enable row level security;

create policy "courts_read"   on public.courts           for select to authenticated using (venue_id = auth.uid() or public.is_app_owner());
create policy "bookings_read" on public.bookings         for select to authenticated using (venue_id = auth.uid() or public.is_app_owner());
create policy "teams_read"    on public.teams            for select to authenticated using (venue_id = auth.uid() or public.is_app_owner());
create policy "pending_read"  on public.pending_requests for select to authenticated using (venue_id = auth.uid() or public.is_app_owner());
create policy "customers_read" on public.customers       for select to authenticated using (venue_id = auth.uid() or public.is_app_owner());
-- no insert/update/delete policies: only the security-definer trigger writes

-- ── 5. The owner dashboard view (RJ's mission control) ───────
create or replace view public.owner_dashboard
with (security_invoker = on) as
select
  a.user_id,
  a.email,
  a.name,
  a.venue_name,
  a.plan,
  a.trial_started_at::date                                   as trial_started,
  greatest(0, a.trial_days - extract(day from now() - a.trial_started_at)::int) as trial_days_left,
  vs.updated_at                                              as last_sync,
  (select count(*) from public.bookings b where b.venue_id = a.user_id)  as bookings,
  (select count(*) from public.courts c  where c.venue_id = a.user_id)   as courts,
  (select count(*) from public.customers cu where cu.venue_id = a.user_id) as customers,
  (select coalesce(sum(extract(epoch from (b.end_time - b.start_time)) / 3600.0 * c.rate), 0)
     from public.bookings b
     left join public.courts c on c.venue_id = b.venue_id and c.court_id = b.court_id
    where b.venue_id = a.user_id)                            as lifetime_revenue
from public.venue_accounts a
left join public.venue_state vs on vs.user_id = a.user_id
order by a.created_at desc;

comment on view  public.owner_dashboard is 'One row per venue: trial countdown, sync freshness, business size. RLS-respecting (owners see all, venues see self).';
comment on table public.venue_state     is 'WRITE MODEL: the synced app state blob. Projection tables are derived from it by trigger.';
comment on table public.bookings        is 'READ MODEL: derived from venue_state on every sync. Do not write directly.';
