alter table public.leave_regularisations
  add column if not exists bulk_parent_id uuid references public.leave_regularisations(id) on delete cascade,
  add column if not exists bulk_dates date[],
  add column if not exists bulk_decision_note text;

create index if not exists idx_regularisations_bulk_parent
  on public.leave_regularisations(bulk_parent_id) where bulk_parent_id is not null;

-- Existing per-day regularisation upserts must not split a grouped decision.
create or replace function public.guard_bulk_regularisation()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() = 1 and (old.bulk_parent_id is not null or old.bulk_dates is not null) then
      raise exception 'Grouped regularisation days cannot be deleted individually.';
    end if;
    return old;
  end if;
  if current_setting('app.bulk_regularisation', true) is distinct from 'allowed'
    and (new.bulk_parent_id is not null or new.bulk_dates is not null
      or (tg_op = 'UPDATE' and (old.bulk_parent_id is not null or old.bulk_dates is not null))) then
    raise exception 'Review this request as a group in Approvals.';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_bulk_regularisation on public.leave_regularisations;
create trigger guard_bulk_regularisation before insert or update or delete on public.leave_regularisations
for each row execute function public.guard_bulk_regularisation();

create or replace function public.submit_bulk_regularisation(p_employee uuid, p_dates date[], p_note text)
returns uuid language plpgsql set search_path = public as $$
declare
  request_id uuid := gen_random_uuid();
  first_day date;
  eligible integer;
begin
  if coalesce(cardinality(p_dates), 0) < 2 or nullif(btrim(p_note), '') is null then
    raise exception 'Select at least two full-day absences and provide a reason.';
  end if;
  select min(day) into first_day from unnest(p_dates) as days(day);
  perform id from attendance_exceptions where employee_id = p_employee and exception_date = any(p_dates)
    order by exception_date for update;
  select count(*) into eligible from attendance_exceptions
    where employee_id = p_employee and exception_date = any(p_dates)
      and exception_type = 'absent' and resolution = 'pending' and employee_choice is null;
  if eligible <> cardinality(p_dates) then
    raise exception 'One or more days already have a response. Refresh Attendance and try again.';
  end if;
  if exists (select 1 from leave_regularisations where employee_id = p_employee and regularised_date = any(p_dates)) then
    raise exception 'One or more days already have a regularisation record.';
  end if;
  if exists (
    select 1 from leave_requests lr cross join unnest(p_dates) as days(day)
    where lr.employee_id = p_employee and lr.status in ('approved', 'auto_lwp')
      and days.day between lr.start_date and lr.end_date
  ) then
    raise exception 'Leave now covers one or more dates.';
  end if;

  perform set_config('app.bulk_regularisation', 'allowed', true);
  insert into leave_regularisations(id, employee_id, regularised_date, reason, regularised_by, requested_by, status, bulk_dates)
    values(request_id, p_employee, first_day, btrim(p_note), p_employee, p_employee, 'pending', p_dates);
  insert into leave_regularisations(employee_id, regularised_date, reason, regularised_by, requested_by, status, bulk_parent_id)
    select p_employee, day, btrim(p_note), p_employee, p_employee, 'pending', request_id
      from unnest(p_dates) as days(day) where day <> first_day;
  update attendance_exceptions set employee_choice = 'regularise', employee_note = btrim(p_note),
    regularisation_id = request_id, updated_at = now()
    where employee_id = p_employee and exception_date = any(p_dates);
  return request_id;
end;
$$;

create or replace function public.decide_bulk_regularisation(p_request uuid, p_actor uuid, p_approve boolean, p_comment text)
returns void language plpgsql set search_path = public as $$
declare
  request leave_regularisations%rowtype;
  affected integer;
  next_status text := case when p_approve then 'approved' else 'rejected' end;
begin
  select * into request from leave_regularisations
    where id = p_request and bulk_dates is not null for update;
  if not found or request.status <> 'pending' or request.employee_id = p_actor then
    raise exception 'This bulk request is no longer available for review.';
  end if;
  if not p_approve and nullif(btrim(p_comment), '') is null then
    raise exception 'A rejection reason is required.';
  end if;
  if p_approve then
    perform id from attendance_exceptions where employee_id = request.employee_id
      and exception_date = any(request.bulk_dates) order by exception_date for update;
    select count(*) into affected from attendance_exceptions
      where employee_id = request.employee_id and exception_date = any(request.bulk_dates)
        and exception_type = 'absent' and resolution = 'pending' and employee_choice = 'regularise'
        and regularisation_id = p_request;
    if affected <> cardinality(request.bulk_dates) then
      raise exception 'Attendance changed on one or more dates. The request was not approved.';
    end if;
  end if;
  if p_approve and exists (
    select 1 from leave_requests lr cross join unnest(request.bulk_dates) as days(day)
    where lr.employee_id = request.employee_id and lr.status in ('approved', 'auto_lwp')
      and days.day between lr.start_date and lr.end_date
  ) then
    raise exception 'Leave now covers one or more dates. Review the request before proceeding.';
  end if;

  perform set_config('app.bulk_regularisation', 'allowed', true);
  update leave_regularisations set status = next_status, regularised_by = p_actor,
    bulk_decision_note = case when id = p_request then nullif(btrim(p_comment), '') end
    where (id = p_request or bulk_parent_id = p_request) and status = 'pending';
  get diagnostics affected = row_count;
  if affected <> cardinality(request.bulk_dates) then
    raise exception 'One or more days changed while the request was pending.';
  end if;
end;
$$;

revoke all on function public.submit_bulk_regularisation(uuid, date[], text) from public, anon, authenticated;
revoke all on function public.decide_bulk_regularisation(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.submit_bulk_regularisation(uuid, date[], text) to service_role;
grant execute on function public.decide_bulk_regularisation(uuid, uuid, boolean, text) to service_role;
