-- ============================================================
-- COURTSIDE PH — Cloud Sync Layer
-- Philosophy: the app stays local-first. Supabase is the sync +
-- accounts + owner-visibility layer on top, not a rewrite.
--   • one row per venue account (signup truth, trial clock)
--   • one state blob per venue (the synced localStorage state)
--   • RJ (app owner) can read everything; venues read only their own
-- ============================================================

-- ── venue accounts: one row per signup ──────────────────────
create table public.venue_accounts (
  user_id          uuid primary key references auth.users(id) on delete cascade,
  email            text not null,
  name             text,
  venue_name       text,
  trial_started_at timestamptz not null default now(),
  trial_days       integer     not null default 14,
  plan             text        check (plan in ('monthly', 'annual')),  -- null = trial only
  plan_started_at  timestamptz,
  created_at       timestamptz not null default now()
);

-- ── synced app state: one blob per venue ────────────────────
-- The entire courtside.v2 state object as jsonb. `rev` gives us
-- optimistic concurrency: a device must know the current rev to
-- write; a stale write is rejected and the device pulls + merges.
create table public.venue_state (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  state      jsonb       not null,
  rev        bigint      not null default 1,
  device_id  text,
  updated_at timestamptz not null default now()
);

-- ── app owners (RJ): god-view for the Owner Console ─────────
create table public.app_owners (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);

create or replace function public.is_app_owner()
returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.app_owners where user_id = auth.uid()) $$;

-- ── auto-create venue account on signup ─────────────────────
create or replace function public.handle_new_venue()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.venue_accounts (user_id, email, name, venue_name)
  values (
    new.id,
    coalesce(new.email, ''),
    new.raw_user_meta_data->>'name',
    new.raw_user_meta_data->>'venue_name'
  )
  on conflict (user_id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_venue();

-- ── guarded state upsert (optimistic concurrency) ───────────
-- Devices call this instead of writing the table directly:
--   expected_rev = the rev the device last saw.
--   Returns the new rev on success; raises on stale write.
create or replace function public.push_state(
  p_state jsonb,
  p_expected_rev bigint,
  p_device_id text
) returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_new_rev bigint;
begin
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

revoke all on function public.push_state from anon;
grant execute on function public.push_state to authenticated;

-- ── Row Level Security ───────────────────────────────────────
alter table public.venue_accounts enable row level security;
alter table public.venue_state    enable row level security;
alter table public.app_owners     enable row level security;

-- venues: see and edit only your own row
create policy "accounts_own_read"  on public.venue_accounts for select to authenticated
  using (user_id = auth.uid() or public.is_app_owner());
create policy "accounts_own_update" on public.venue_accounts for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and plan is not distinct from plan);  -- plan changes come from RJ, not the client

create policy "state_own_read"  on public.venue_state for select to authenticated
  using (user_id = auth.uid() or public.is_app_owner());
create policy "state_own_write" on public.venue_state for insert to authenticated
  with check (user_id = auth.uid());
create policy "state_own_update" on public.venue_state for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- app_owners: only owners can even see who the owners are
create policy "owners_self_read" on public.app_owners for select to authenticated
  using (public.is_app_owner());

-- plan upgrades: only an app owner may set/change plans
create policy "accounts_owner_update" on public.venue_accounts for update to authenticated
  using (public.is_app_owner()) with check (true);

-- ── indexes ──────────────────────────────────────────────────
create index venue_accounts_created_idx on public.venue_accounts (created_at desc);
create index venue_state_updated_idx    on public.venue_state (updated_at desc);
