alter table public.leave_requests add column last_scheduled_reminder_on date;

create or replace function public.fn_send_daily_pending_leave_reminders(p_as_of timestamptz)
returns integer language plpgsql set search_path = public as $$
declare
  local_day date := (p_as_of at time zone 'Asia/Kolkata')::date;
  since timestamptz := local_day::timestamp at time zone 'Asia/Kolkata';
  req record;
  sent integer := 0;
begin
  for req in
    select lr.id, lr.employee_id, lr.start_date, lr.end_date, e.full_name,
      e.reporting_lead_id, dm.manager_id
    from leave_requests lr join employees e on e.id = lr.employee_id
      left join department_managers dm on dm.department = e.department
    where lr.status = 'pending'
      and (lr.last_scheduled_reminder_on is null or lr.last_scheduled_reminder_on < local_day)
      and (lr.start_date <= local_day or lr.applied_on <= p_as_of - interval '48 hours')
    order by lr.start_date, lr.id for update of lr
  loop
    if exists (select 1 from notifications where leave_request_id = req.id
      and type = 'leave_reminder' and created_at >= since and created_at < since + interval '24 hours') then continue; end if;
    insert into notifications(recipient_employee_id, type, title, body, leave_request_id, created_at)
    select recipient.id, 'leave_reminder',
      case when recipient.id = req.employee_id then 'Reminder: your leave request is still pending'
        else format('Reminder: %s''s leave request is waiting on you', req.full_name) end,
      case when recipient.id = req.employee_id
        then format('Your leave request for %s to %s is still awaiting approval.', req.start_date, req.end_date)
        else format('%s''s leave request for %s to %s is still pending your approval.', req.full_name, req.start_date, req.end_date) end,
      req.id, p_as_of
    from (select distinct id from unnest(array[req.employee_id, req.manager_id, req.reporting_lead_id]) as ids(id)
      where id is not null) recipient;
    update leave_requests set last_scheduled_reminder_on = local_day where id = req.id;
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;

create or replace function public.fn_available_correction_manager(p_employee uuid, p_as_of timestamptz)
returns uuid language sql stable set search_path = public as $$
  select manager.id
  from employees e
  join department_managers dm on dm.department = e.department
  join employees manager on manager.id = dm.manager_id
  cross join (select (p_as_of at time zone 'Asia/Kolkata')::date as today) local_date
  where e.id = p_employee and manager.id <> e.id and manager.role = 'manager'
    and not manager.is_deleted and manager.employment_status <> 'exited'
    and (manager.date_of_exit is null or manager.date_of_exit >= local_date.today)
    and not exists (
      select 1 from leave_requests lr
      where lr.employee_id = manager.id and lr.status in ('approved', 'auto_lwp')
        and local_date.today between lr.start_date and lr.end_date
      having bool_or(not lr.is_half_day) or count(distinct lr.half_day_session) >= 2
    );
$$;

create or replace function public.fn_reroute_leave_correction(p_id uuid, p_as_of timestamptz)
returns boolean language plpgsql set search_path = public as $$
declare
  correction leave_correction_requests%rowtype;
  employee_id uuid;
  employee_name text;
  next_manager uuid;
begin
  select * into correction from leave_correction_requests where id = p_id for update;
  if not found or correction.status <> 'manager_review' then return false; end if;
  select req.employee_id, e.full_name into strict employee_id, employee_name
    from leave_requests req join employees e on e.id = req.employee_id where req.id = correction.leave_request_id;
  next_manager := fn_available_correction_manager(employee_id, p_as_of);
  if next_manager is not null and next_manager = correction.manager_id then return false; end if;

  update leave_correction_requests set manager_id = next_manager,
    status = case when next_manager is null then 'hr_review' else 'manager_review' end
  where id = p_id;
  insert into notifications(recipient_employee_id, type, title, body, leave_request_id, created_at)
  select e.id,
    case when next_manager is null then 'leave_approved' else 'leave_submitted' end,
    case when next_manager is null then 'Leave correction ready for HR' else 'Leave correction requested' end,
    case when next_manager is null
      then format('%s''s extra-leave correction needs HR review because no manager is available.', employee_name)
      else format('%s''s extra-leave correction was reassigned to you. Review it in Approvals.', employee_name) end,
    correction.leave_request_id, p_as_of
  from employees e
  where e.id = next_manager or (next_manager is null and e.role = 'hr_super_admin' and e.id <> employee_id
    and not e.is_deleted and e.employment_status <> 'exited');
  return true;
end;
$$;

create or replace function public.fn_reroute_pending_leave_corrections(p_as_of timestamptz)
returns integer language plpgsql set search_path = public as $$
declare
  correction_id uuid;
  routed integer := 0;
begin
  for correction_id in
    select c.id from leave_correction_requests c join leave_requests lr on lr.id = c.leave_request_id
    where c.status = 'manager_review'
      and (c.manager_id is null or c.manager_id is distinct from fn_available_correction_manager(lr.employee_id, p_as_of))
    order by c.id
  loop
    if fn_reroute_leave_correction(correction_id, p_as_of) then routed := routed + 1; end if;
  end loop;
  return routed;
end;
$$;

revoke all on function public.fn_send_daily_pending_leave_reminders(timestamptz) from public, anon, authenticated;
grant execute on function public.fn_send_daily_pending_leave_reminders(timestamptz) to service_role;
revoke all on function public.fn_available_correction_manager(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_available_correction_manager(uuid, timestamptz) to service_role;
revoke all on function public.fn_reroute_leave_correction(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_reroute_leave_correction(uuid, timestamptz) to service_role;
revoke all on function public.fn_reroute_pending_leave_corrections(timestamptz) from public, anon, authenticated;
grant execute on function public.fn_reroute_pending_leave_corrections(timestamptz) to service_role;
