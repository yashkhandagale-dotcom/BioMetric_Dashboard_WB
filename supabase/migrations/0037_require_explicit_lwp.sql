create function public.fn_lwp_reviewer_role(p_actor uuid, p_employee uuid)
returns text language sql stable set search_path = public as $$
  select case actor.role when 'hr_super_admin' then 'hr' else actor.role end
  from employees actor cross join employees target
  where actor.id = p_actor and target.id = p_employee and actor.id <> target.id
    and not actor.is_deleted and actor.employment_status <> 'exited' and not target.is_deleted
    and (
      actor.role = 'hr_super_admin'
      or (actor.role = 'lead' and actor.id = target.reporting_lead_id)
      or (actor.role = 'manager' and (
        actor.id = target.reporting_manager_id
        or exists (select 1 from department_managers dm where dm.department = target.department and dm.manager_id = actor.id)
      ))
    );
$$;
revoke all on function public.fn_lwp_reviewer_role(uuid,uuid) from public, anon, authenticated;
grant execute on function public.fn_lwp_reviewer_role(uuid,uuid) to service_role;

create function public.fn_stop_new_automatic_lwp() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status = 'auto_lwp' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    raise exception 'Choose Mark LWP and enter a reason.';
  end if;
  if new.status = 'approved'
    and (tg_op = 'INSERT' or old.status is distinct from new.status or old.leave_type_id is distinct from new.leave_type_id)
    and exists (select 1 from leave_types where id = new.leave_type_id and code = 'LWP') then
    if current_user in ('anon', 'authenticated') or nullif(btrim(new.lwp_override_reason), '') is null then
      raise exception 'Choose Mark LWP and enter a reason.';
    end if;
  end if;
  return new;
end;
$$;
create trigger stop_new_automatic_lwp before insert or update of status, leave_type_id on public.leave_requests
  for each row execute function public.fn_stop_new_automatic_lwp();

create or replace function public.fn_hr_approve_leave_as_lwp(
  p_request_id uuid,
  p_approver_id uuid,
  p_reason text
)
returns void
language plpgsql
set search_path = public
as $$
declare
  request leave_requests%rowtype;
  lwp_type_id uuid;
  reviewer_role text;
begin
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Enter a reason for approving this request as Leave Without Pay.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select * into strict request from leave_requests where id = p_request_id for update;
  reviewer_role := fn_lwp_reviewer_role(p_approver_id, request.employee_id);
  if reviewer_role is null then raise exception 'Only an assigned reviewer can mark Leave Without Pay.'; end if;
  if request.status <> 'pending' then
    raise exception 'Only pending leave requests can be approved.';
  end if;
  if request.employee_id = p_approver_id then
    raise exception 'You cannot approve your own leave request.';
  end if;
  select id into strict lwp_type_id from leave_types where code = 'LWP';

  update leave_requests
  set leave_type_id = lwp_type_id, is_lwp_override = true,
      lwp_override_reason = btrim(p_reason), updated_at = now()
  where id = p_request_id;

  perform fn_approve_leave_with_balance_allocation(
    p_request_id, null, p_approver_id, reviewer_role, btrim(p_reason)
  );
end;
$$;

revoke all on function public.fn_hr_approve_leave_as_lwp(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.fn_hr_approve_leave_as_lwp(uuid, uuid, text) to service_role;

create or replace function public.fn_review_leave_request(
  p_request_id uuid, p_approver_id uuid, p_role text, p_expected_update timestamptz,
  p_decision text, p_comment text, p_alternate text, p_override jsonb, p_lwp_reason text
) returns jsonb
language plpgsql set search_path = public as $$
declare
  req leave_requests%rowtype;
  employee_key uuid;
  selected_type uuid;
  cycle_year integer;
begin
  select employee_id into strict employee_key from leave_requests where id = p_request_id;
  perform pg_advisory_xact_lock(hashtextextended(employee_key::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select * into strict req from leave_requests where id = p_request_id for update;
  if req.status <> 'pending' or req.updated_at is distinct from p_expected_update then
    raise exception 'The leave request changed. Refresh and review it again.';
  end if;
  if req.employee_id = p_approver_id then
    raise exception 'You cannot decide your own leave request.';
  end if;

  if p_decision = 'rejected' then
    if nullif(btrim(p_comment), '') is null then raise exception 'Enter a rejection reason.'; end if;
    update leave_requests set status = 'rejected', updated_at = now() where id = p_request_id;
    insert into approval_steps(leave_request_id, approver_id, approver_role, sequence_order, status, comment, acted_on)
    values (p_request_id, p_approver_id, p_role, 1, 'rejected', btrim(p_comment), now());
    return null;
  end if;
  if p_decision <> 'approved' then raise exception 'Invalid leave decision.'; end if;

  if p_override is not null then
    if nullif(btrim(p_comment), '') is null then raise exception 'Enter a reason for the override.'; end if;
    if p_override ? 'leaveType' then
      select id into strict selected_type from leave_types where code = p_override->>'leaveType';
    end if;
    update leave_requests set
      start_date = coalesce((p_override->>'startDate')::date, start_date),
      end_date = coalesce((p_override->>'endDate')::date, end_date),
      total_days = coalesce((p_override->>'totalDays')::numeric, total_days),
      leave_type_id = coalesce(selected_type, leave_type_id),
      is_lwp_override = case when selected_type is not null then p_override->>'leaveType' = 'LWP' else is_lwp_override end,
      lwp_override_reason = case when p_override->>'leaveType' = 'LWP' then btrim(p_comment)
        when selected_type is not null then null else lwp_override_reason end,
      is_half_day = coalesce((p_override->>'isHalfDay')::boolean, is_half_day),
      half_day_session = case when coalesce((p_override->>'isHalfDay')::boolean, is_half_day)
        then coalesce(p_override->>'session', half_day_session) else null end
    where id = p_request_id returning * into req;
  end if;
  if req.end_date < req.start_date or req.total_days <= 0 or req.total_days * 2 <> trunc(req.total_days * 2)
    or req.total_days > req.end_date - req.start_date + 1
    or (req.is_half_day and (req.end_date <> req.start_date or req.total_days <> 0.5 or req.half_day_session is null)) then
    raise exception 'Check the dates, day count, and half-day session before approving.';
  end if;
  if exists (
    select 1 from leave_requests other
    where other.employee_id = req.employee_id and other.id <> req.id
      and other.status in ('approved', 'auto_lwp')
      and other.start_date <= req.end_date and other.end_date >= req.start_date
      and not (req.is_half_day and other.is_half_day
        and other.start_date = other.end_date and req.half_day_session is not null
        and other.half_day_session is not null and req.half_day_session <> other.half_day_session)
  ) then
    raise exception 'An approved leave already covers these dates. Correct the overlap before approving.';
  end if;
  if exists (select 1 from leave_types where id = req.leave_type_id and code = 'LWP') then
    if fn_lwp_reviewer_role(p_approver_id, req.employee_id) is null then
      raise exception 'Only an assigned reviewer can mark Leave Without Pay.';
    end if;
    if nullif(btrim(p_lwp_reason), '') is null and not coalesce(p_override->>'leaveType' = 'LWP', false) then
      raise exception 'Enter a reason for approving this request as Leave Without Pay.';
    end if;
  end if;
  cycle_year := extract(year from req.start_date)::integer - case when to_char(req.start_date, 'MMDD') < '0325' then 1 else 0 end;
  insert into leave_balances (employee_id, leave_type_id, fy_start_year, opening_balance)
  select req.employee_id, lt.id, cycle_year, 0
  from leave_types lt where lt.code = 'LWP' and (p_lwp_reason is not null or lt.id = req.leave_type_id)
    and not exists (select 1 from leave_balances lb where lb.employee_id = req.employee_id
      and lb.leave_type_id = lt.id and lb.fy_start_year = cycle_year)
  on conflict do nothing;
  if p_lwp_reason is not null then
    perform fn_hr_approve_leave_as_lwp(p_request_id, p_approver_id, p_lwp_reason);
    return null;
  end if;
  return fn_approve_leave_with_balance_allocation(p_request_id, p_alternate, p_approver_id, p_role, p_comment);
end;
$$;

revoke all on function public.fn_review_leave_request(uuid, uuid, text, timestamptz, text, text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.fn_review_leave_request(uuid, uuid, text, timestamptz, text, text, text, jsonb, text)
  to service_role;

-- Keep dated components as leave records so attendance, payroll, F&F, and
-- balance reports continue to read the same approved/cancelled rows.
create or replace function public.fn_approve_mixed_leave(
  p_request_id uuid, p_approver_id uuid, p_role text, p_expected_update timestamptz,
  p_reason text, p_parts jsonb
) returns void language plpgsql set search_path = public as $$
declare
  req leave_requests%rowtype;
  employee_key uuid;
  primary_code text;
  lwp_type uuid;
  part record;
  entry_id uuid;
  cycle_year integer;
  available numeric;
  paid_total numeric;
  unpaid_total numeric;
  root_saved boolean := false;
begin
  if nullif(btrim(p_reason), '') is null then raise exception 'Enter a reason for unpaid leave.'; end if;
  select employee_id into strict employee_key from leave_requests where id = p_request_id;
  perform pg_advisory_xact_lock(hashtextextended(employee_key::text, 0));
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select * into strict req from leave_requests where id = p_request_id for update;
  if p_role is null or fn_lwp_reviewer_role(p_approver_id, req.employee_id) is distinct from p_role then
    raise exception 'Only an assigned reviewer can mark Leave Without Pay.';
  end if;
  if req.status <> 'pending' or req.updated_at is distinct from p_expected_update then
    raise exception 'The leave request changed. Refresh and review it again.';
  end if;
  if req.employee_id = p_approver_id then raise exception 'You cannot decide your own leave request.'; end if;
  select code into strict primary_code from leave_types where id = req.leave_type_id;
  if primary_code not in ('PL', 'CL', 'SL') then raise exception 'Choose a paid leave request.'; end if;
  select id into strict lwp_type from leave_types where code = 'LWP';

  if jsonb_typeof(p_parts) is distinct from 'array' then raise exception 'Choose the dates to approve.'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_parts) as v(date date, days numeric, session text, unpaid boolean)
    where v.date is null or v.date not between req.start_date and req.end_date
      or v.unpaid is null or v.days is null or v.days not in (0.5, 1)
      or (v.days = 0.5 and (v.session is null or v.session not in ('AM', 'PM')))
      or (v.days = 1 and v.session is not null)
  ) or exists (
    select 1 from jsonb_to_recordset(p_parts) as v(date date, days numeric, session text)
    group by v.date having sum(v.days) > 1 or count(distinct coalesce(v.session,'')) <> count(*)
  ) then raise exception 'Check the dates and half-day sessions before approving.'; end if;

  select coalesce(sum(v.days) filter (where not v.unpaid), 0), coalesce(sum(v.days) filter (where v.unpaid), 0)
  into paid_total, unpaid_total
  from jsonb_to_recordset(p_parts) as v(days numeric, unpaid boolean);
  if paid_total <= 0 or unpaid_total <= 0 or paid_total + unpaid_total <> req.total_days then
    raise exception 'Paid and unpaid days must add up to the requested duration.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_parts) as v(date date, days numeric, session text)
    join leave_requests other on other.employee_id = req.employee_id and other.id <> req.id
      and other.status in ('approved', 'auto_lwp') and v.date between other.start_date and other.end_date
      and not (v.days = 0.5 and other.is_half_day and other.start_date = other.end_date
        and other.half_day_session is not null and v.session <> other.half_day_session)
  ) then raise exception 'An approved leave already covers these dates. Correct the overlap before approving.'; end if;

  -- Recheck the shortfall with the affected FY balances locked. A changed
  -- balance sends the approver back to review instead of silently adding LWP.
  for part in
    select extract(year from v.date)::integer - case when to_char(v.date,'MMDD') < '0325' then 1 else 0 end as fy,
      sum(v.days) as requested, coalesce(sum(v.days) filter (where not v.unpaid), 0) as paid
    from jsonb_to_recordset(p_parts) as v(date date, days numeric, unpaid boolean)
    group by 1 order by 1
  loop
    select closing_balance into available from leave_balances where employee_id = req.employee_id
      and leave_type_id = req.leave_type_id and fy_start_year = part.fy for update;
    if part.paid <> least(part.requested, floor(greatest(0, coalesce(available, 0)) * 2) / 2) then
      raise exception 'The paid balance differs from this split. Refresh and review the unpaid dates again.';
    end if;
  end loop;

  for part in
    select * from jsonb_to_recordset(p_parts) as v(date date, days numeric, session text, unpaid boolean)
    order by unpaid, date, session
  loop
    if not root_saved then
      update leave_requests set mixed_leave_group_id = req.id, status = 'approved',
        start_date = part.date, end_date = part.date, total_days = part.days,
        is_half_day = part.days = 0.5, half_day_session = part.session, balance_allocation = '{}'::jsonb,
        attendance_original_days = null, updated_at = now() where id = req.id;
      entry_id := req.id;
      root_saved := true;
    else
      insert into leave_requests (mixed_leave_group_id, employee_id, leave_type_id, start_date, end_date, total_days,
        is_half_day, half_day_session, reason, action_plan, status, source, applied_on, medical_certificate_url,
        balance_allocation, is_lwp_override, lwp_override_reason)
      values (req.id, req.employee_id, case when part.unpaid then lwp_type else req.leave_type_id end,
        part.date, part.date, part.days, part.days = 0.5, part.session, req.reason, req.action_plan, 'approved', req.source,
        req.applied_on, req.medical_certificate_url, case when not part.unpaid then '{}'::jsonb end, part.unpaid,
        case when part.unpaid then btrim(p_reason) end)
      returning id into entry_id;
    end if;
    if part.unpaid then
      cycle_year := extract(year from part.date)::integer - case when to_char(part.date,'MMDD') < '0325' then 1 else 0 end;
      insert into leave_balances(employee_id, leave_type_id, fy_start_year, opening_balance)
      select req.employee_id, lwp_type, cycle_year, 0 where not exists (
        select 1 from leave_balances where employee_id = req.employee_id and leave_type_id = lwp_type
          and fy_start_year = cycle_year
      ) on conflict do nothing;
      perform fn_debit_leave_on_approval(entry_id);
    else
      update leave_requests set balance_allocation = fn_allocate_leave_balances(entry_id, part.days, null)
      where id = entry_id;
    end if;
  end loop;

  insert into approval_steps(leave_request_id, approver_id, approver_role, sequence_order, status, acted_on)
  values (req.id, p_approver_id, p_role, 1, 'approved', now());
end;
$$;

create or replace function public.fn_record_terminal_leave(
  p_values jsonb, p_actor uuid, p_approver_role text, p_check_attendance boolean
) returns jsonb language plpgsql set search_path = public as $$
declare
  input leave_requests%rowtype;
  recorded leave_requests%rowtype;
  attendance_checked boolean := true;
begin
  input := jsonb_populate_record(null::leave_requests, p_values);
  if input.source is distinct from 'hr_manual' or input.status is null or input.status <> 'approved' then
    raise exception 'Only terminal HR leave can be recorded here';
  end if;
  if exists (select 1 from leave_types where id = input.leave_type_id and code = 'LWP') then
    if p_approver_role is null or fn_lwp_reviewer_role(p_actor, input.employee_id) is distinct from p_approver_role then
      raise exception 'Only an assigned reviewer can mark Leave Without Pay.';
    end if;
    if nullif(btrim(input.lwp_override_reason), '') is null then
      raise exception 'Enter a reason for marking Leave Without Pay.';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(input.employee_id::text, 0));
    if exists (
      select 1 from leave_requests r where r.employee_id = input.employee_id
        and r.status in ('approved', 'auto_lwp')
        and r.start_date <= input.end_date and r.end_date >= input.start_date
        and not (input.is_half_day and r.is_half_day and input.half_day_session is not null
          and r.half_day_session is not null and input.half_day_session <> r.half_day_session)
    ) then raise exception 'An approved leave already covers these dates.'; end if;
    insert into leave_balances(employee_id,leave_type_id,fy_start_year,opening_balance)
      select input.employee_id,input.leave_type_id,fy,0
      from (select extract(year from input.start_date)::int - (to_char(input.start_date,'MMDD') < '0325')::int as fy) cycle
      where not exists(select 1 from leave_balances lb where lb.employee_id=input.employee_id
        and lb.leave_type_id=input.leave_type_id and lb.fy_start_year=cycle.fy)
      on conflict do nothing;
  end if;
  insert into leave_requests(employee_id, leave_type_id, start_date, end_date, is_half_day,
      half_day_session, total_days, reason, action_plan, status, source, is_lwp_override, lwp_override_reason)
    values(input.employee_id, input.leave_type_id, input.start_date, input.end_date, input.is_half_day,
      input.half_day_session, input.total_days, input.reason, input.action_plan, input.status,
      input.source, input.is_lwp_override, input.lwp_override_reason)
    returning * into recorded;
  if p_check_attendance then
    begin
      perform fn_reconcile_leave_attendance_days(recorded.id);
    exception when others then
      attendance_checked := false;
      raise log 'Attendance reconciliation failed for leave % (%): %', recorded.id, sqlstate, sqlerrm;
    end;
  end if;
  perform fn_debit_leave_on_approval(recorded.id);
  if p_actor is not null then
    insert into approval_steps(leave_request_id, approver_id, approver_role, sequence_order, status, comment, acted_on)
      values(recorded.id, p_actor, p_approver_role, 1, 'approved', 'Recorded directly by HR (hr_manual) — no approval chain run.', now());
  end if;
  select * into strict recorded from leave_requests where id = recorded.id;
  return jsonb_build_object('request', to_jsonb(recorded), 'attendanceChecked', attendance_checked);
end;
$$;
revoke all on function public.fn_record_terminal_leave(jsonb,uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.fn_record_terminal_leave(jsonb,uuid,text,boolean) to service_role;


notify pgrst, 'reload schema';
