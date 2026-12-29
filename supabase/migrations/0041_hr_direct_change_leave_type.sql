-- 0041 Direct HR leave-type correction (SL <-> CL <-> PL <-> LWP)
-- Allows hr_super_admin to change the leave type of an existing approved/auto_lwp
-- leave request atomically in one step, reusing fn_correct_approved_leave and
-- the same transfer logic as migration 0039 (fn_apply_requested_leave_correction).
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.fn_hr_change_leave_type(uuid, uuid, timestamptz, text, text);

create or replace function public.fn_hr_change_leave_type(
  p_id uuid,
  p_hr uuid,
  p_expected_update timestamptz,
  p_new_type text,
  p_reason text
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  req leave_requests%rowtype;
  emp_id uuid;
  old_type text;
  target_type uuid;
  cycle_year integer;
  allocation jsonb;
  trimmed_reason text := nullif(btrim(p_reason), '');
begin
  if not exists (
    select 1 from employees
    where id = p_hr and role = 'hr_super_admin' and not is_deleted and employment_status <> 'exited'
  ) then
    raise exception 'Only HR can correct approved leave.';
  end if;

  if trimmed_reason is null then
    raise exception 'Enter a correction reason.';
  end if;

  if p_new_type is null or p_new_type not in ('SL', 'CL', 'PL', 'LWP') then
    raise exception 'Choose a supported leave type.';
  end if;

  select employee_id into strict emp_id from leave_requests where id = p_id;
  perform pg_advisory_xact_lock(hashtextextended(emp_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));

  select * into strict req from leave_requests where id = p_id for update;
  if req.employee_id = p_hr then
    raise exception 'You cannot change the leave type of your own request.';
  end if;
  if req.status not in ('approved', 'auto_lwp') or req.updated_at is distinct from p_expected_update then
    raise exception 'The approved leave changed. Refresh before correcting it.';
  end if;
  if req.advance_pl_state in ('reserved', 'needs_review') then
    raise exception 'Review the advance paid balance before correcting this request.';
  end if;

  select code into strict old_type from leave_types where id = req.leave_type_id;
  select id into strict target_type from leave_types where code = p_new_type;
  if old_type not in ('SL', 'CL', 'PL', 'LWP') or target_type = req.leave_type_id then
    raise exception 'Choose a different supported leave type.';
  end if;

  if p_new_type = 'LWP' and fn_lwp_reviewer_role(p_hr, req.employee_id) is distinct from 'hr' then
    raise exception 'Only an assigned reviewer can mark Leave Without Pay.';
  end if;

  cycle_year := extract(year from req.start_date)::int - (to_char(req.start_date, 'MMDD') < '0325')::int;
  if req.end_date >= make_date(cycle_year + 1, 3, 25) then
    raise exception 'The correction crosses the March 25 leave-year cutoff. Record the dates in each leave year separately.';
  end if;

  -- Reverse the original balance first. Any failure on the replacement debit
  -- rolls back the entire transaction cleanly.
  perform fn_correct_approved_leave(
    req.id, p_hr, req.updated_at, 0, null, null, null,
    format('Leave type changed from %s to %s. %s', old_type, p_new_type, trimmed_reason)
  );

  update leave_requests set
    leave_type_id = target_type,
    status = 'approved',
    balance_allocation = null,
    is_lwp_override = (p_new_type = 'LWP'),
    lwp_override_reason = case when p_new_type = 'LWP' then trimmed_reason else null end,
    corrected_at = now(),
    corrected_by = p_hr,
    correction_reason = format('Leave type changed from %s to %s. %s', old_type, p_new_type, trimmed_reason),
    updated_at = clock_timestamp()
  where id = req.id;

  if p_new_type = 'LWP' then
    insert into leave_balances(employee_id, leave_type_id, fy_start_year, opening_balance)
      select req.employee_id, target_type, cycle_year, 0
      where not exists (
        select 1 from leave_balances
        where employee_id = req.employee_id
          and leave_type_id = target_type
          and fy_start_year = cycle_year
      )
      on conflict do nothing;
    perform fn_debit_leave_on_approval(req.id);
  else
    allocation := fn_allocate_leave_balances(req.id, req.total_days, null);
    update leave_requests set balance_allocation = allocation where id = req.id;
  end if;

  select * into strict req from leave_requests where id = p_id;
  return jsonb_build_object(
    'previousLeaveTypeCode', old_type,
    'leaveTypeCode', p_new_type,
    'previousDays', req.total_days,
    'request', to_jsonb(req)
  );
end;
$$;

revoke all on function public.fn_hr_change_leave_type(uuid, uuid, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function public.fn_hr_change_leave_type(uuid, uuid, timestamptz, text, text)
  to service_role;

notify pgrst, 'reload schema';
