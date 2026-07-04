-- ── 0004: lightweight page-view analytics ────────────────────
-- Privacy-light: no cookies, no user ids, no IPs — just path, query
-- (for ?s= source tags in outreach links), referrer, and device class.
-- Anon can INSERT (with size caps so it can't be abused as free
-- storage); only app owners can read. Surfaced in /owner.

create table public.page_views (
  id        bigint generated always as identity primary key,
  ts        timestamptz not null default now(),
  path      text not null,
  query     text,
  referrer  text,
  device    text
);

alter table public.page_views enable row level security;

create policy "pv_insert_public" on public.page_views
  for insert to anon, authenticated
  with check (
    char_length(path) <= 80
    and char_length(coalesce(query, ''))    <= 120
    and char_length(coalesce(referrer, '')) <= 200
    and char_length(coalesce(device, ''))   <= 20
  );

create policy "pv_owner_read" on public.page_views
  for select to authenticated
  using (public.is_app_owner());

create index page_views_ts_idx on public.page_views (ts desc);

comment on table public.page_views is 'Cookieless page-view beacon. Insert-only for the public; owners read via /owner Traffic panel.';
