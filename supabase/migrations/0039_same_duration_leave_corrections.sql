alter table public.leave_correction_requests
  drop constraint leave_correction_requests_kind_check,
  add constraint leave_correction_requests_kind_check
    check (kind in ('early_return', 'extra_leave', 'leave_type', 'half_day_session')),
  add column new_leave_type_code text check (new_leave_type_code in ('SL', 'CL', 'PL', 'LWP')),
  add column original_leave_type_code text,
  add column original_half_day_session text check (original_half_day_session in ('AM', 'PM')),
  add constraint leave_correction_new_type_matches_kind
    check ((kind = 'leave_type') = (new_leave_type_code is not null));

create or replace function public.fn_apply_requested_leave_correction(p_id uuid, p_hr_id uuid, p_note text)
returns void language plpgsql set search_path = public as $$
declare
  correction leave_correction_requests%rowtype;
  req leave_requests%rowtype;
  target_type uuid;
  old_type text;
  cycle_year integer;
  allocation jsonb;
begin
  select * into strict correction from leave_correction_requests where id = p_id for update;
  if correction.status <> 'hr_review' then raise exception 'This correction is no longer awaiting HR review.'; end if;

  if correction.kind in ('leave_type', 'half_day_session') then
    if not exists (select 1 from employees where id = p_hr_id and role = 'hr_super_admin' and not is_deleted) then
      raise exception 'Only HR can correct approved leave.';
    end if;
    select * into strict req from leave_requests where id = correction.leave_request_id;
    perform pg_advisory_xact_lock(hashtextextended(req.employee_id::text, 0));
    perform pg_advisory_xact_lock(hashtextextended(req.id::text, 0));
    select * into strict req from leave_requests where id = correction.leave_request_id for update;
    if req.employee_id = p_hr_id then raise exception 'You cannot review your own correction.'; end if;
    if req.status not in ('approved', 'auto_lwp') or req.updated_at is distinct from correction.original_updated_at then
      raise exception 'The approved leave changed. Refresh before correcting it.';
    end if;
    if req.advance_pl_state in ('reserved', 'needs_review') then
      raise exception 'Review the advance paid balance before correcting this request.';
    end if;
    if req.total_days <> correction.new_total_days or req.end_date <> correction.new_end_date then
      raise exception 'Keep the dates and number of days the same for this correction.';
    end if;
  end if;

  if correction.kind = 'leave_type' then
    select code into strict old_type from leave_types where id = req.leave_type_id;
    select id into strict target_type from leave_types where code = correction.new_leave_type_code;
    if old_type not in ('SL', 'CL', 'PL', 'LWP') or target_type = req.leave_type_id then
      raise exception 'Choose a different supported leave type.';
    end if;
    if correction.new_leave_type_code = 'LWP' and fn_lwp_reviewer_role(p_hr_id, req.employee_id) is distinct from 'hr' then
      raise exception 'Only an assigned reviewer can mark Leave Without Pay.';
    end if;
    if correction.new_leave_type_code = 'LWP' and nullif(btrim(p_note), '') is null then
      raise exception 'Enter a reason for marking Leave Without Pay.';
    end if;
    cycle_year := extract(year from req.start_date)::int - (to_char(req.start_date, 'MMDD') < '0325')::int;
    if req.end_date >= make_date(cycle_year + 1, 3, 25) then
      raise exception 'The correction crosses the March 25 leave-year cutoff. Record the dates in each leave year separately.';
    end if;

    -- Reverse the original allocation first. All changes roll back if the
    -- replacement charge, same-period constraint, or audit write fails.
    perform fn_correct_approved_leave(req.id, p_hr_id, req.updated_at, 0, null, null, null,
      format('Leave type corrected from %s to %s. %s', old_type, correction.new_leave_type_code, correction.employee_reason));
    update leave_requests set leave_type_id = target_type, status = 'approved',
      balance_allocation = null, is_lwp_override = correction.new_leave_type_code = 'LWP',
      lwp_override_reason = case when correction.new_leave_type_code = 'LWP' then btrim(p_note) end,
      correction_reason = btrim(correction.employee_reason), updated_at = clock_timestamp()
    where id = req.id;

    if correction.new_leave_type_code = 'LWP' then
      insert into leave_balances(employee_id, leave_type_id, fy_start_year, opening_balance)
        select req.employee_id, target_type, cycle_year, 0
        where not exists (select 1 from leave_balances where employee_id = req.employee_id
          and leave_type_id = target_type and fy_start_year = cycle_year)
        on conflict do nothing;
      perform fn_debit_leave_on_approval(req.id);
    else
      allocation := fn_allocate_leave_balances(req.id, req.total_days, null);
      update leave_requests set balance_allocation = allocation where id = req.id;
    end if;
  elsif correction.kind = 'half_day_session' then
    if not req.is_half_day or req.total_days <> 0.5 or req.start_date <> req.end_date
      or correction.new_half_day_session is null
      or correction.new_half_day_session is not distinct from req.half_day_session then
      raise exception 'Choose a different AM or PM session for this half-day leave.';
    end if;
    if nullif(btrim(correction.employee_reason), '') is null then raise exception 'Enter a correction reason.'; end if;
    if exists (
      select 1 from leave_requests other where other.employee_id = req.employee_id and other.id <> req.id
        and other.status in ('approved', 'auto_lwp') and req.start_date between other.start_date and other.end_date
        and not (other.is_half_day and other.start_date = other.end_date
          and other.half_day_session is not null and other.half_day_session <> correction.new_half_day_session)
    ) then raise exception 'Another approved leave overlaps the corrected dates.'; end if;
    update leave_requests set half_day_session = correction.new_half_day_session,
      corrected_at = now(), corrected_by = p_hr_id, correction_reason = btrim(correction.employee_reason),
      updated_at = clock_timestamp()
    where id = req.id;
  else
    perform fn_correct_approved_leave(correction.leave_request_id, p_hr_id, correction.original_updated_at,
      correction.new_total_days, null, correction.new_end_date, correction.new_half_day_session, correction.employee_reason);
  end if;
  update leave_correction_requests set status = 'applied', hr_id = p_hr_id, internal_note = case when correction.new_leave_type_code = 'LWP' then null else nullif(btrim(p_note), '') end
  where id = p_id;
end;
$$;

notify pgrst, 'reload schema';
