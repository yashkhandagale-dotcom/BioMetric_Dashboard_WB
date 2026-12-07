-- PL entitlements are granted through the annual balance setup.
-- Keep legacy callers compatible without posting monthly credits.
create or replace function public.fn_apply_probation_month_accrual(
  p_employee_id uuid,
  p_completed_month integer
)
returns void
language plpgsql
set search_path = public
as $$
begin
  return;
end;
$$;
