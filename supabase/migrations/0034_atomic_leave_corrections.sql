create or replace function public.fn_correct_approved_leave(
  p_id uuid, p_hr uuid, p_expected_update timestamptz, p_days numeric,
  p_start date, p_end date, p_session text, p_reason text
) returns jsonb language plpgsql set search_path = public as $$
declare
  req leave_requests%rowtype;
  emp_id uuid;
  type_code text;
  old_year integer;
  old_days numeric;
  start_on date;
  end_on date;
  charged_lwp numeric;
  lwp_delta numeric;
  audit_balance uuid;
  allocation jsonb;
  alternate text;
begin
  if not exists (select 1 from employees where id = p_hr and role = 'hr_super_admin') then
    raise exception 'Only HR can correct approved leave.';
  end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'Enter a correction reason.'; end if;
  if p_days is null or p_days < 0 or p_days * 2 <> trunc(p_days * 2) then
    raise exception 'Enter a duration in half-day increments.';
  end if;
  select employee_id into strict emp_id from leave_requests where id = p_id;
  perform pg_advisory_xact_lock(hashtextextended(emp_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  select * into strict req from leave_requests where id = p_id for update;
  if req.status not in ('approved', 'auto_lwp') or req.updated_at is distinct from p_expected_update then
    raise exception 'The approved leave changed. Refresh before correcting it.';
  end if;
  if req.advance_pl_state in ('reserved', 'needs_review') then
    raise exception 'Review the advance paid balance before correcting this request.';
  end if;

  old_days := req.total_days;
  old_year := extract(year from req.start_date)::integer - (to_char(req.start_date,'MMDD') < '0325')::integer;
  start_on := coalesce(p_start, req.start_date);
  end_on := coalesce(p_end, req.end_date);
  select code into strict type_code from leave_types where id = req.leave_type_id;
  if p_days > 0 then
    if end_on < start_on or p_days > end_on - start_on + 1
       or (p_days = 0.5 and (start_on <> end_on or p_session is null or p_session not in ('AM','PM')))
       or (req.mixed_leave_group_id is not null and (start_on <> req.start_date or end_on <> start_on)) then
      raise exception 'Check the corrected dates, day count, and half-day session.';
    end if;
    if p_days < old_days and p_days = trunc(p_days) and start_on = req.start_date and end_on = req.end_date then
      raise exception 'Update the dates to remove the full days that were not taken.';
    end if;
    if type_code in ('PL','CL','SL') and
      (start_on < make_date(old_year,3,25) or end_on >= make_date(old_year+1,3,25)) then
      raise exception 'The correction crosses the March 25 leave-year cutoff. Record the dates in each leave year separately.';
    end if;
    if (start_on < req.start_date or end_on > req.end_date or p_days > old_days
       or (p_days = 0.5 and p_session is distinct from req.half_day_session)) and exists (
      select 1 from leave_requests other where other.employee_id = emp_id and other.id <> p_id
        and other.status in ('approved','auto_lwp') and other.start_date <= end_on and other.end_date >= start_on
        and not (p_days = 0.5 and other.is_half_day and other.start_date = other.end_date
          and other.half_day_session is not null and other.half_day_session <> p_session)
    ) then raise exception 'Another approved leave overlaps the corrected dates.'; end if;
  end if;

  select id into audit_balance from leave_balances
    where employee_id = emp_id and leave_type_id = req.leave_type_id and fy_start_year = old_year;
  allocation := req.balance_allocation;
  if type_code in ('PL','CL','SL') then
    allocation := coalesce(allocation, jsonb_build_object(type_code, old_days));
    if (select coalesce(sum(value::numeric),0) from jsonb_each_text(allocation)) <> old_days then
      raise exception 'The existing allocation differs from the leave duration. Reconcile the original balance before correcting it.';
    end if;
    perform lb.id from leave_balances lb join leave_types lt on lt.id = lb.leave_type_id
      where lb.employee_id = emp_id and lb.fy_start_year = old_year
        and (lb.leave_type_id = req.leave_type_id or allocation ? lt.code)
      order by lb.id for update of lb;
    if audit_balance is null or exists (
      select 1 from jsonb_each_text(allocation) charge where charge.value::numeric > 0 and not exists (
        select 1 from leave_balances lb join leave_types lt on lt.id = lb.leave_type_id
        where lb.employee_id = emp_id and lb.fy_start_year = old_year and lt.code = charge.key
          and lb.used >= charge.value::numeric
      )
    ) then raise exception 'A balance is missing or no longer holds the original charge. Reconcile it before correcting the leave.'; end if;
    select key into alternate from jsonb_object_keys(allocation) as key where key <> type_code;
    update leave_requests set balance_allocation = allocation where id = p_id;
    allocation := fn_allocate_leave_balances(p_id, p_days, alternate);
  elsif type_code = 'LWP' and audit_balance is not null then
    -- Older imported LWP can be represented solely by the request. Only
    -- adjust a ledger charge when the request actually posted one.
    perform id from leave_balances where id = audit_balance for update;
    select -sum(delta) into charged_lwp from balance_transactions
      where reference_id = p_id and leave_balance_id = audit_balance;
    if charged_lwp is not null and charged_lwp > 0 then
      if p_days > 0 and (start_on < make_date(old_year,3,25) or end_on >= make_date(old_year+1,3,25)) then
        raise exception 'The correction crosses the March 25 leave-year cutoff. Record the dates in each leave year separately.';
      end if;
      lwp_delta := charged_lwp - p_days;
      if lwp_delta <> 0 then
        update leave_balances set used = used - lwp_delta, updated_at = now()
          where id = audit_balance and (lwp_delta < 0 or used >= lwp_delta);
        if not found then raise exception 'Reconcile the original LWP charge before correcting it.'; end if;
        insert into balance_transactions(leave_balance_id, delta, reason, reference_id, created_by, note)
        values(audit_balance, lwp_delta, case when p_days = 0 then 'leave_cancelled' else 'hr_manual_adjustment' end,
          p_id, p_hr, btrim(p_reason));
      end if;
    end if;
  end if;

  if audit_balance is not null and coalesce(lwp_delta,0) = 0 then
    insert into balance_transactions(leave_balance_id, delta, reason, reference_id, created_by, note)
    values(audit_balance, 0, 'hr_manual_adjustment', p_id, p_hr,
      format('HR corrected leave from %s to %s days. %s', old_days, p_days, btrim(p_reason)));
  end if;
  update leave_requests set
    status = case when p_days = 0 then 'cancelled' else status end,
    total_days = case when p_days = 0 then total_days else p_days end,
    start_date = case when p_days = 0 then start_date else start_on end,
    end_date = case when p_days = 0 then end_date else end_on end,
    is_half_day = case when p_days = 0 then is_half_day else p_days = 0.5 end,
    half_day_session = case when p_days = 0 then half_day_session when p_days = 0.5 then p_session else null end,
    balance_allocation = allocation, attendance_original_days = null,
    corrected_at = now(), corrected_by = p_hr, correction_reason = btrim(p_reason), updated_at = clock_timestamp()
  where id = p_id returning * into req;
  return jsonb_build_object('previousDays', old_days, 'leaveTypeCode', type_code, 'request', to_jsonb(req));
end;
$$;

create or replace function public.fn_apply_requested_leave_correction(p_id uuid, p_hr_id uuid, p_note text)
returns void language plpgsql set search_path = public as $$
declare
  correction leave_correction_requests%rowtype;
begin
  select * into strict correction from leave_correction_requests where id = p_id for update;
  if correction.status <> 'hr_review' then raise exception 'This correction is no longer awaiting HR review.'; end if;
  perform fn_correct_approved_leave(correction.leave_request_id, p_hr_id, correction.original_updated_at,
    correction.new_total_days, null, correction.new_end_date, correction.new_half_day_session, correction.employee_reason);
  update leave_correction_requests set status = 'applied', hr_id = p_hr_id, internal_note = nullif(btrim(p_note), '')
  where id = p_id;
end;
$$;

revoke all on function public.fn_correct_approved_leave(uuid, uuid, timestamptz, numeric, date, date, text, text)
  from public, anon, authenticated;
grant execute on function public.fn_correct_approved_leave(uuid, uuid, timestamptz, numeric, date, date, text, text)
  to service_role;
