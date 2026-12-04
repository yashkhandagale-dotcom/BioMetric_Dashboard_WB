alter table public.leave_requests add column if not exists balance_allocation jsonb,
  add column if not exists attendance_original_days numeric;

-- Move only the difference between the old and new allocations. The caller
-- holds the request lock, and balances are always locked in the same order.
create or replace function public.fn_allocate_leave_balances(
  p_request_id uuid, p_total numeric, p_alternate text
)
returns jsonb language plpgsql set search_path = public as $$
declare
  request leave_requests%rowtype;
  primary_code text;
  cycle_year integer;
  balance record;
  old_allocation jsonb;
  allocation jsonb;
  primary_available numeric := 0;
  primary_days numeric;
  previous_primary numeric;
  previous_alternate numeric;
  alternate_available numeric := 0;
  remaining numeric;
  difference numeric;
begin
  select * into strict request from leave_requests where id = p_request_id;
  select code into strict primary_code from leave_types where id = request.leave_type_id;
  if primary_code not in ('SL', 'CL', 'PL') or p_total < 0 then
    raise exception 'Invalid paid leave allocation.';
  end if;
  if p_alternate is not null and (p_alternate not in ('SL', 'CL', 'PL') or p_alternate = primary_code) then
    raise exception 'Choose a different eligible paid leave balance.';
  end if;

  cycle_year := extract(year from request.start_date)::integer
    - case when to_char(request.start_date, 'MMDD') < '0325' then 1 else 0 end;
  old_allocation := coalesce(request.balance_allocation, '{}'::jsonb);

  for balance in
    select lb.id, lb.closing_balance, lt.code
    from leave_balances lb join leave_types lt on lt.id = lb.leave_type_id
    where lb.employee_id = request.employee_id and lb.fy_start_year = cycle_year
      and (lt.code in (primary_code, p_alternate) or old_allocation ? lt.code)
    order by lb.id for update of lb
  loop
    if balance.code = primary_code then
      primary_available := greatest(0, balance.closing_balance);
    elsif balance.code = p_alternate then
      alternate_available := greatest(0, balance.closing_balance);
    end if;
  end loop;

  previous_primary := coalesce((old_allocation ->> primary_code)::numeric, 0);
  previous_alternate := coalesce((old_allocation ->> p_alternate)::numeric, 0);
  primary_days := least(previous_primary, p_total)
    + least(primary_available, greatest(0, p_total - previous_primary - previous_alternate));
  remaining := p_total - primary_days;
  alternate_available := alternate_available + previous_alternate;
  if remaining > 0 and p_alternate is null then
    raise exception 'The requested balance is short by % day(s). Choose another paid leave balance to cover the remainder.', remaining;
  end if;
  if remaining > alternate_available then
    raise exception 'The selected balance has % day(s) available, but % day(s) are needed.', alternate_available, remaining;
  end if;

  allocation := jsonb_build_object(primary_code, primary_days);
  if p_alternate is not null then
    allocation := allocation || jsonb_build_object(p_alternate, remaining);
  end if;
  for balance in
    select lb.id, lt.code
    from leave_balances lb join leave_types lt on lt.id = lb.leave_type_id
    where lb.employee_id = request.employee_id and lb.fy_start_year = cycle_year
      and (allocation ? lt.code or old_allocation ? lt.code)
    order by lb.id
  loop
    difference := coalesce((allocation ->> balance.code)::numeric, 0) - coalesce((old_allocation ->> balance.code)::numeric, 0);
    if difference <> 0 then
      update leave_balances set used = used + difference, updated_at = now() where id = balance.id;
      insert into balance_transactions (leave_balance_id, delta, reason, reference_id, note)
      values (balance.id, -difference,
        case when p_total = 0 then 'leave_cancelled'
             when old_allocation = '{}'::jsonb then 'leave_approved'
             else 'attendance_half_day_adjustment' end,
        p_request_id, format('Leave balance allocation for %s', balance.code));
    end if;
  end loop;
  return allocation;
end;
$$;

create or replace function public.fn_approve_leave_with_balance_allocation(
  p_request_id uuid, p_alternate text, p_approver_id uuid, p_approver_role text, p_comment text
)
returns jsonb language plpgsql set search_path = public as $$
declare
  request leave_requests%rowtype;
  selected_code text;
  allocation jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select * into strict request from leave_requests where id = p_request_id for update;
  if request.status <> 'pending' then
    raise exception 'Only pending leave requests can be approved.';
  end if;
  if p_approver_id is null or request.employee_id = p_approver_id then
    raise exception 'An approver cannot approve their own leave.';
  end if;
  select code into strict selected_code from leave_types where id = request.leave_type_id;

  update leave_requests
  set status = 'approved', updated_at = now(),
      balance_allocation = case when selected_code in ('SL', 'CL', 'PL') then '{}'::jsonb end,
      attendance_original_days = request.total_days
  where id = p_request_id;
  if selected_code in ('SL', 'CL', 'PL') then
    perform fn_reconcile_allocated_leave_attendance_days(p_request_id);
    select total_days into request.total_days from leave_requests where id = p_request_id;
    allocation := fn_allocate_leave_balances(p_request_id, request.total_days, p_alternate);
    update leave_requests set balance_allocation = allocation where id = p_request_id;
  else
    if p_alternate is not null then
      raise exception 'An alternate paid balance is only available for paid leave requests.';
    end if;
    perform fn_debit_leave_on_approval(p_request_id);
  end if;

  insert into approval_steps (leave_request_id, approver_id, approver_role, sequence_order, status, comment, acted_on)
  values (p_request_id, p_approver_id, p_approver_role, 1, 'approved', p_comment, now());
  return allocation;
end;
$$;

create or replace function public.fn_reverse_allocated_leave(
  p_request_id uuid, p_corrected_by uuid, p_reason text
)
returns void language plpgsql set search_path = public as $$
declare
  request leave_requests%rowtype;
  primary_code text;
  alternate_code text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select * into strict request from leave_requests where id = p_request_id for update;
  if request.status <> 'approved' or request.balance_allocation is null then
    raise exception 'Only approved leave with a balance allocation can be reversed.';
  end if;
  if p_corrected_by is null and request.start_date <= (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'This leave has already started.';
  end if;
  select code into strict primary_code from leave_types where id = request.leave_type_id;
  select key into alternate_code from jsonb_object_keys(request.balance_allocation) as key where key <> primary_code;
  perform fn_allocate_leave_balances(p_request_id, 0, alternate_code);

  update leave_requests
  set status = 'cancelled', updated_at = now(),
      corrected_by = p_corrected_by, correction_reason = p_reason,
      corrected_at = case when p_corrected_by is not null then now() end
  where id = p_request_id;
end;
$$;

revoke all on function public.fn_allocate_leave_balances(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.fn_approve_leave_with_balance_allocation(uuid, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.fn_reverse_allocated_leave(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fn_allocate_leave_balances(uuid, numeric, text) to service_role;
grant execute on function public.fn_approve_leave_with_balance_allocation(uuid, text, uuid, text, text) to service_role;
grant execute on function public.fn_reverse_allocated_leave(uuid, uuid, text) to service_role;

create or replace function public.fn_reconcile_allocated_leave_attendance_days(p_leave_request_id uuid)
returns table(
  adjusted boolean,
  previous_total numeric,
  total_days numeric,
  short_dates date[]
) language plpgsql set search_path = public as $$
declare
  v_req record;
  v_employee_code text;
  v_previous numeric;
  v_total numeric;
  v_date date;
  v_rec record;
  v_minutes integer;
  v_short_dates date[] := '{}';
  v_delta numeric;
  v_alternate text;
begin
  -- Serialize reconciliation for this request so repeated CSV uploads or
  -- concurrent approval/upload events cannot double-adjust the balance.
  perform pg_advisory_xact_lock(hashtextextended(p_leave_request_id::text, 0));

  select lr.*, lt.code as leave_type_code, lt.is_directly_applicable
    into v_req
  from leave_requests lr
  join leave_types lt on lt.id = lr.leave_type_id
  where lr.id = p_leave_request_id;

  if not found then
    raise exception 'leave_requests row % not found', p_leave_request_id;
  end if;

  v_previous := v_req.total_days;

  -- Explicit half-day requests are already authoritative. Pending/rejected/
  -- cancelled rows are not balance-bearing and therefore are not reconciled.
  if v_req.is_half_day or v_req.status <> 'approved' or v_req.balance_allocation is null then
    return query select false, v_previous, v_previous, v_short_dates;
    return;
  end if;

  select employee_code into v_employee_code from employees where id = v_req.employee_id;
  if v_employee_code is null then
    raise exception 'Employee % has no employee_code', v_req.employee_id;
  end if;

  v_total := 0;
  v_date := v_req.start_date;
  while v_date <= v_req.end_date loop
    select ar.status, ar.duration, ar.in_time, ar.out_time, ar.is_short_day
      into v_rec
    from attendance_records ar
    where ar.employee_code = v_employee_code
      and ar.date = v_date::text
    order by ar.updated_at desc
    limit 1;

    -- Only a valid present day with a measurable duration <=5 hours is
    -- evidence strong enough to reduce leave. Missed/single punches remain
    -- Possible Half Day for the existing HR workflow.
    v_minutes := 0;
    if found
       and coalesce(lower(v_rec.status), '') like '%present%'
       and coalesce(lower(v_rec.status), '') not like '%absent%'
       and v_rec.duration is not null
       and v_rec.duration ~ '^[0-9]+:[0-9]{1,2}$' then
      v_minutes := split_part(v_rec.duration, ':', 1)::integer * 60
                   + split_part(v_rec.duration, ':', 2)::integer;
    end if;

    if v_minutes > 0 and v_minutes <= 300
       and extract(isodow from v_date) < 6 then
      v_total := v_total + 0.5;
      v_short_dates := array_append(v_short_dates, v_date);
    else
      v_total := v_total + 1;
    end if;

    v_date := v_date + 1;
  end loop;

  -- Preserve the approved request’s working-day basis.
  v_total := greatest(0.5, coalesce(v_req.attendance_original_days, v_previous) - cardinality(v_short_dates) * 0.5);
  v_delta := v_total - v_previous;

  if v_delta <> 0 then
    if v_req.balance_allocation <> '{}'::jsonb then
      select key into v_alternate from jsonb_object_keys(v_req.balance_allocation) as key where key <> v_req.leave_type_code;
      update leave_requests
         set balance_allocation = fn_allocate_leave_balances(p_leave_request_id, v_total, v_alternate)
       where id = p_leave_request_id;
    end if;
    update leave_requests set total_days = v_total, updated_at = now() where id = p_leave_request_id;
  end if;

  -- If the Possible Half Day queue already has an exception row for one of
  -- these dates, resolve it automatically against the approved leave. This
  -- prevents HR from seeing the same biometric short day and accidentally
  -- recording a second half-day leave manually.
  if array_length(v_short_dates, 1) is not null then
    update attendance_exceptions
       set exception_type = 'possible_half_day',
           resolution = 'leave_recorded',
           resolution_note = format('Automatically reconciled with approved %s leave request %s from biometric short-day evidence.', v_req.leave_type_code, p_leave_request_id),
           leave_request_id = p_leave_request_id,
           resolved_at = now(),
           updated_at = now()
     where employee_id = v_req.employee_id
       and exception_date = any(v_short_dates)
       and resolution in ('pending', 'ignored');
  end if;

  return query select (v_delta <> 0), v_previous, v_total, v_short_dates;
end;
$$;

revoke all on function public.fn_reconcile_allocated_leave_attendance_days(uuid) from public, anon, authenticated;
grant execute on function public.fn_reconcile_allocated_leave_attendance_days(uuid) to service_role;
