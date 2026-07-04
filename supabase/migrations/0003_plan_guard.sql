-- ── 0003: plan column guard ──────────────────────────────────
-- The "accounts_own_update" policy's WITH CHECK clause
-- (plan is not distinct from plan) is a tautology — RLS cannot compare
-- OLD vs NEW, so venues could update their own plan and self-activate
-- a subscription. A BEFORE UPDATE trigger CAN compare, so guard the
-- billing-sensitive columns here: only app owners (or the service role)
-- may change plan / plan_started_at / trial columns.

create or replace function public.guard_plan_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.plan            is distinct from old.plan
   or new.plan_started_at is distinct from old.plan_started_at
   or new.trial_days      is distinct from old.trial_days
   or new.trial_started_at is distinct from old.trial_started_at)
   and coalesce(auth.role(), '') <> 'service_role'
   and not public.is_app_owner()
  then
    raise exception 'plan_guard: only app owners may change plan or trial columns';
  end if;
  return new;
end $$;

drop trigger if exists guard_plan_columns on public.venue_accounts;
create trigger guard_plan_columns
  before update on public.venue_accounts
  for each row execute function public.guard_plan_columns();
