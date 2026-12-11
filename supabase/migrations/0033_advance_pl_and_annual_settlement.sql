alter table public.leave_requests add column advance_pl_state text
  check (advance_pl_state in ('reserved', 'confirmed', 'needs_review'));
create index leave_requests_advance_pl_idx on public.leave_requests(employee_id, start_date)
  where status = 'approved' and advance_pl_state in ('reserved', 'needs_review');

create table public.leave_year_settlements (
  employee_id uuid not null references public.employees(id),
  old_fy_start_year integer not null,
  carry_forward_days numeric not null,
  encashment_days numeric not null,
  lapsed_days numeric not null,
  posted_at timestamptz not null,
  primary key (employee_id, old_fy_start_year)
);
alter table public.leave_year_settlements enable row level security;
revoke all on public.leave_year_settlements from public, anon, authenticated;
grant select, insert on public.leave_year_settlements to service_role;

create or replace function public.fn_reserve_advance_pl(
  p_id uuid, p_approver uuid, p_role text, p_expected_update timestamptz
) returns void language plpgsql set search_path = public as $$
declare
  req leave_requests%rowtype;
  employee_key uuid;
  cycle_year integer;
  cutover date;
  today date := (clock_timestamp() at time zone 'Asia/Kolkata')::date;
  projected numeric;
  reserved numeric;
begin
  select employee_id into strict employee_key from leave_requests where id = p_id;
  perform pg_advisory_xact_lock(hashtextextended(employee_key::text, 0));
  select * into strict req from leave_requests where id = p_id for update;
  if req.status <> 'pending' or req.updated_at is distinct from p_expected_update then
    raise exception 'The leave request changed. Refresh and review it again.';
  end if;
  if req.employee_id = p_approver then raise exception 'You cannot decide your own leave request.'; end if;
  cycle_year := extract(year from today)::integer + case when to_char(today, 'MMDD') >= '0325' then 1 else 0 end;
  cutover := make_date(cycle_year, 3, 25);
  if req.start_date < cutover or req.end_date >= make_date(cycle_year + 1, 3, 25)
    or req.end_date < req.start_date or req.total_days <= 0 or req.total_days * 2 <> trunc(req.total_days * 2)
    or req.total_days > req.end_date - req.start_date + 1
    or (req.is_half_day and (req.start_date <> req.end_date or req.total_days <> 0.5 or req.half_day_session is null))
    or not exists (select 1 from leave_types where id = req.leave_type_id and code = 'PL') then
    raise exception 'Only valid Planned Leave dates wholly in the next leave year can be reserved.';
  end if;
  if exists (
    select 1 from leave_requests other where other.employee_id = req.employee_id and other.id <> req.id
      and other.status in ('approved', 'auto_lwp') and other.start_date <= req.end_date and other.end_date >= req.start_date
      and not (req.is_half_day and other.is_half_day and other.start_date = other.end_date
        and other.half_day_session is not null and req.half_day_session <> other.half_day_session)
  ) then raise exception 'An approved leave already covers these dates. Correct the overlap before approving.'; end if;

  select least(7, coalesce(sum(greatest(lb.closing_balance, 0)), 0)) into projected
  from leave_balances lb join leave_types lt on lt.id = lb.leave_type_id
  where lb.employee_id = employee_key and lb.fy_start_year = cycle_year - 1 and lt.code in ('PL', 'CL', 'SL');
  select coalesce(sum(total_days),0) into reserved from leave_requests
  where employee_id = employee_key and status = 'approved' and advance_pl_state in ('reserved', 'needs_review')
    and start_date >= cutover and start_date < make_date(cycle_year + 1, 3, 25);
  if req.total_days > greatest(0, projected - reserved) then
    raise exception 'Only % projected PL day(s) remain after other advance approvals.',
      greatest(0, projected - reserved);
  end if;

  update leave_requests set status = 'approved', advance_pl_state = 'reserved', updated_at = now() where id = p_id;
  insert into approval_steps(leave_request_id, approver_id, approver_role, sequence_order, status, acted_on)
  values (p_id, p_approver, p_role, 1, 'approved', now());
end;
$$;

create or replace function public.fn_cancel_advance_pl(p_id uuid, p_actor uuid)
returns void language plpgsql set search_path = public as $$
declare
  req leave_requests%rowtype;
  employee_key uuid;
begin
  select employee_id into strict employee_key from leave_requests where id = p_id;
  perform pg_advisory_xact_lock(hashtextextended(employee_key::text, 0));
  select * into strict req from leave_requests where id = p_id for update;
  if req.employee_id is distinct from p_actor and not exists (
    select 1 from employees where id = p_actor and role = 'hr_super_admin'
  ) then raise exception 'You cannot cancel this leave.'; end if;
  if req.status <> 'approved' or coalesce(req.advance_pl_state, '') not in ('reserved', 'needs_review') then
    raise exception 'This advance request has changed. Refresh and try again.';
  end if;
  if req.start_date <= (clock_timestamp() at time zone 'Asia/Kolkata')::date then
    raise exception 'The approved leave has already started.';
  end if;
  update leave_requests set status = 'cancelled', updated_at = now() where id = p_id;
end;
$$;

create or replace function public.fn_settle_leave_cycle(p_employee uuid, p_old_year integer, p_as_of timestamptz)
returns jsonb language plpgsql set search_path = public as $$
declare
  cutoff date := make_date(p_old_year + 1, 3, 25);
  pl_id uuid;
  next_pl_id uuid;
  old_balance_id uuid;
  old_pool numeric;
  carry numeric;
  encashed numeric;
  lapsed numeric;
  available numeric;
  remaining_carry numeric;
  req record;
  posted boolean := false;
  confirmed_count integer := 0;
  review_count integer := 0;
begin
  if (p_as_of at time zone 'Asia/Kolkata')::date < cutoff then
    raise exception 'This leave year closes on March 24. Rollover opens on %.', cutoff;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_employee::text, 0));
  select id into strict pl_id from leave_types where code = 'PL';
  select lb.id into old_balance_id from leave_balances lb join leave_types lt on lt.id = lb.leave_type_id
    where lb.employee_id = p_employee and lb.fy_start_year = p_old_year and lt.code in ('PL','CL','SL')
    order by (lt.code = 'PL') desc, lb.id limit 1;
  if old_balance_id is null then return jsonb_build_object('posted', false, 'confirmed', 0, 'review', 0); end if;
  if not exists (select 1 from employees where id = p_employee and not is_deleted
    and employment_status <> 'exited' and (date_of_exit is null or date_of_exit >= cutoff)) then
    return jsonb_build_object('posted', false, 'confirmed', 0, 'review', 0);
  end if;

  perform lb.id from leave_balances lb where lb.employee_id = p_employee
    and lb.fy_start_year in (p_old_year, p_old_year + 1) order by lb.id for update;
  -- Use configured annual quotas for missing rows and preserve any HR-seeded rows.
  with seeded as (
    insert into leave_balances(employee_id, leave_type_id, fy_start_year, opening_balance)
    select p_employee, lt.id, p_old_year + 1, case when lt.code = 'LWP' then 0 else lt.annual_quota end
    from leave_types lt where lt.code in ('PL','CL','SL','LWP') and not exists (
      select 1 from leave_balances where employee_id = p_employee and leave_type_id = lt.id and fy_start_year = p_old_year + 1
    ) on conflict do nothing returning id
  )
  insert into balance_transactions(leave_balance_id, delta, reason, note)
  select seeded.id, 0, 'opening_balance_seed', 'Configured quota for the new leave year' from seeded;
  select id into strict next_pl_id from leave_balances where employee_id = p_employee
    and leave_type_id = pl_id and fy_start_year = p_old_year + 1 for update;

  select carry_forward_days into carry from leave_year_settlements
    where employee_id = p_employee and old_fy_start_year = p_old_year;
  if not found then
    -- The legacy job did not write a settlement marker. Recover the
    -- amounts from its audit entries instead of posting them again.
    select max(bt.delta) into carry from balance_transactions bt
    where bt.leave_balance_id = next_pl_id and bt.reason = 'carry_forward'
      and bt.note = format('Carried forward from FY%s (max 7)', p_old_year);
    select max(-bt.delta) filter (where bt.reason = 'encashment'),
      max(-bt.delta) filter (where bt.reason = 'lapse') into encashed, lapsed
    from balance_transactions bt join leave_balances lb on lb.id = bt.leave_balance_id
    where lb.employee_id = p_employee and lb.fy_start_year = p_old_year and
      ((bt.reason = 'encashment' and bt.note = format('Encashed at FY%s close (combined SL+CL+PL unused)', p_old_year))
       or (bt.reason = 'lapse' and bt.note = format('Lapsed at FY%s close (combined SL+CL+PL unused)', p_old_year)));
    if carry is not null or encashed is not null or lapsed is not null then
      encashed := coalesce(encashed, 0);
      lapsed := coalesce(lapsed, 0);
    end if;
    select coalesce(sum(greatest(lb.closing_balance, 0)), 0) into old_pool
    from leave_balances lb join leave_types lt on lt.id = lb.leave_type_id
    where lb.employee_id = p_employee and lb.fy_start_year = p_old_year and lt.code in ('PL','CL','SL');
    if carry is null then
      carry := case when encashed > 0 or lapsed > 0 then 7 else least(7, old_pool) end;
      if carry > 0 then
        update leave_balances set opening_balance = opening_balance + carry, updated_at = now() where id = next_pl_id;
        insert into balance_transactions(leave_balance_id, delta, reason, note)
        values (next_pl_id, carry, 'carry_forward', format('Carried forward from FY%s (max 7)', p_old_year));
      end if;
      posted := true;
    end if;
    if encashed is null then
      encashed := least(7, greatest(0, old_pool - 7));
      if encashed > 0 then
        insert into balance_transactions(leave_balance_id, delta, reason, note)
        values (old_balance_id, -encashed, 'encashment', format('Encashed at FY%s close (combined SL+CL+PL unused)', p_old_year));
      end if;
    end if;
    if lapsed is null then
      lapsed := greatest(0, old_pool - 14);
      if lapsed > 0 then
        insert into balance_transactions(leave_balance_id, delta, reason, note)
        values (old_balance_id, -lapsed, 'lapse', format('Lapsed at FY%s close (combined SL+CL+PL unused)', p_old_year));
      end if;
    end if;
    carry := coalesce(carry, 0);
    insert into leave_year_settlements values
      (p_employee, p_old_year, carry, coalesce(encashed, 0), coalesce(lapsed, 0), p_as_of);
  end if;

  select greatest(0, carry - coalesce(sum(total_days),0)) into remaining_carry from leave_requests
    where employee_id = p_employee and status = 'approved' and advance_pl_state = 'confirmed'
      and start_date >= cutoff and start_date < make_date(p_old_year + 2, 3, 25);
  for req in
    select r.id, r.total_days, r.start_date, r.end_date from leave_requests r
    where r.employee_id = p_employee and r.status = 'approved' and r.advance_pl_state = 'reserved'
      and r.start_date >= cutoff and r.start_date < make_date(p_old_year + 2, 3, 25)
    order by (select max(acted_on) from approval_steps where leave_request_id = r.id), r.id for update of r
  loop
    select closing_balance into available from leave_balances where id = next_pl_id;
    if req.total_days <= least(remaining_carry, available) then
      update leave_requests set balance_allocation = fn_allocate_leave_balances(req.id, req.total_days, null),
        advance_pl_state = 'confirmed', updated_at = now() where id = req.id;
      remaining_carry := remaining_carry - req.total_days;
      confirmed_count := confirmed_count + 1;
      insert into notifications(recipient_employee_id, type, title, body, leave_request_id)
      values (p_employee, 'leave_approved', 'Advance Planned Leave confirmed',
        format('%s paid Planned Leave day(s) for %s to %s are confirmed and deducted from your new leave year.', req.total_days, req.start_date, req.end_date), req.id);
    else
      update leave_requests set advance_pl_state = 'needs_review', updated_at = now() where id = req.id;
      review_count := review_count + 1;
      insert into notifications(recipient_employee_id, type, title, body, leave_request_id)
      select e.id, 'leave_reminder', 'Advance Planned Leave needs HR review',
        format('Leave on %s to %s is approved, but carry-forward did not cover %s day(s). HR will review the paid balance before any unpaid days are recorded.', req.start_date, req.end_date, req.total_days), req.id
      from employees e where e.id = p_employee or (e.role = 'hr_super_admin' and not e.is_deleted and e.employment_status <> 'exited');
    end if;
  end loop;
  return jsonb_build_object('posted', posted, 'confirmed', confirmed_count, 'review', review_count);
end;
$$;

create or replace function public.fn_confirm_advance_pl_review(p_id uuid, p_hr uuid)
returns void language plpgsql set search_path = public as $$
declare
  req leave_requests%rowtype;
  employee_key uuid;
  cycle_year integer;
begin
  if not exists (select 1 from employees where id = p_hr and role = 'hr_super_admin') then
    raise exception 'Only HR can resolve the advance Planned Leave review.';
  end if;
  select employee_id into strict employee_key from leave_requests where id = p_id;
  if employee_key = p_hr then raise exception 'You cannot confirm your own leave.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(employee_key::text, 0));
  select * into strict req from leave_requests where id = p_id for update;
  if req.status <> 'approved' or req.advance_pl_state is distinct from 'needs_review' then
    raise exception 'This leave is no longer awaiting HR review.';
  end if;
  cycle_year := extract(year from req.start_date)::integer
    - case when to_char(req.start_date,'MMDD') < '0325' then 1 else 0 end;
  if not exists (select 1 from leave_year_settlements where employee_id = employee_key
    and old_fy_start_year = cycle_year - 1) then raise exception 'Post the annual rollover first.'; end if;
  update leave_requests set balance_allocation = fn_allocate_leave_balances(req.id, req.total_days, null),
    advance_pl_state = 'confirmed', updated_at = now() where id = req.id;
  insert into notifications(recipient_employee_id, type, title, body, leave_request_id)
  select req.employee_id, 'leave_approved', 'Advance Planned Leave confirmed',
    format('%s confirmed %s paid Planned Leave day(s) for %s to %s using the new leave balance.',
      e.full_name, req.total_days, req.start_date, req.end_date), req.id
    from employees e where e.id = p_hr;
end;
$$;

create or replace function public.fn_annual_leave_reset(p_employee_id uuid, p_old_fy_start_year integer)
returns void language plpgsql set search_path = public as $$
begin
  perform fn_settle_leave_cycle(p_employee_id, p_old_fy_start_year, now());
end;
$$;

revoke all on function public.fn_reserve_advance_pl(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_reserve_advance_pl(uuid, uuid, text, timestamptz) to service_role;
revoke all on function public.fn_cancel_advance_pl(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_cancel_advance_pl(uuid, uuid) to service_role;
revoke all on function public.fn_confirm_advance_pl_review(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_confirm_advance_pl_review(uuid, uuid) to service_role;
revoke all on function public.fn_settle_leave_cycle(uuid, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_settle_leave_cycle(uuid, integer, timestamptz) to service_role;
revoke all on function public.fn_annual_leave_reset(uuid, integer) from public, anon, authenticated;
grant execute on function public.fn_annual_leave_reset(uuid, integer) to service_role;
