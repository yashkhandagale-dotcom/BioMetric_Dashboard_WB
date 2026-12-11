-- Keep dated components as leave records so attendance, payroll, F&F, and
-- balance reports continue to read the same approved/cancelled rows.
alter table public.leave_requests add column mixed_leave_group_id uuid references public.leave_requests(id);
create index leave_requests_mixed_leave_group_idx on public.leave_requests(mixed_leave_group_id)
  where mixed_leave_group_id is not null;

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

create or replace function public.fn_cancel_mixed_unpaid_day(p_id uuid, p_actor uuid)
returns void language plpgsql set search_path = public as $$
declare
  req leave_requests%rowtype;
  employee_key uuid;
  balance_key uuid;
  cycle_year integer;
begin
  select employee_id into strict employee_key from leave_requests where id = p_id;
  perform pg_advisory_xact_lock(hashtextextended(employee_key::text, 0));
  select * into strict req from leave_requests where id = p_id for update;
  if req.employee_id is distinct from p_actor and not exists (
    select 1 from employees where id = p_actor and role = 'hr_super_admin'
  ) then raise exception 'You cannot cancel this leave.'; end if;
  if req.mixed_leave_group_id is null or req.status <> 'approved' or req.start_date <> req.end_date
    or not exists (select 1 from leave_types where id = req.leave_type_id and code = 'LWP') then
    raise exception 'This unpaid day is no longer available to cancel.';
  end if;
  if req.start_date <= (clock_timestamp() at time zone 'Asia/Kolkata')::date then
    raise exception 'This unpaid day has already started. Request a correction instead.';
  end if;
  cycle_year := extract(year from req.start_date)::integer - case when to_char(req.start_date,'MMDD') < '0325' then 1 else 0 end;
  update leave_balances set used = used - req.total_days, updated_at = now()
  where employee_id = req.employee_id and leave_type_id = req.leave_type_id and fy_start_year = cycle_year
  returning id into strict balance_key;
  insert into balance_transactions(leave_balance_id, delta, reason, reference_id, note)
  values (balance_key, req.total_days, 'leave_cancelled', req.id, 'Cancelled an unpaid component of mixed leave.');
  update leave_requests set status = 'cancelled', updated_at = now() where id = req.id;
end;
$$;

revoke all on function public.fn_approve_mixed_leave(uuid, uuid, text, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.fn_approve_mixed_leave(uuid, uuid, text, timestamptz, text, jsonb) to service_role;
revoke all on function public.fn_cancel_mixed_unpaid_day(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_cancel_mixed_unpaid_day(uuid, uuid) to service_role;
