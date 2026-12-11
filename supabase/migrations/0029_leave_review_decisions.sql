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
