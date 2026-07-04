-- ── 0008: booking page view count for venue owners ─────────────
-- Allows venue owners to query how many times their /book?v=userId
-- page was visited in the last N days. Security definer so the owner
-- can read page_views rows that match their own user ID without
-- needing SELECT access to the full table (which is owner-only).

create or replace function public.get_booking_page_views(days_back integer default 30)
returns bigint
language sql security definer stable
as $$
  select count(*)
  from public.page_views
  where query like '%v=' || auth.uid()::text || '%'
    and ts >= now() - make_interval(days => days_back);
$$;

revoke all on function public.get_booking_page_views(integer) from public;
grant execute on function public.get_booking_page_views(integer) to authenticated;

comment on function public.get_booking_page_views is
  'Returns the number of /book page visits for the calling venue in the last N days.';
