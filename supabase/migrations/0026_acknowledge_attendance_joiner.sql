create or replace function public.fn_acknowledge_attendance_joiner(
  p_employee_id uuid,
  p_joining_date date,
  p_department text,
  p_probation_months integer
) returns text
language plpgsql
set search_path = public
as $$
declare
  existing_doj date;
begin
  if p_joining_date is null or nullif(btrim(p_department), '') is null
    or p_probation_months is null or p_probation_months < 0 then
    return 'invalid';
  end if;

  select date_of_joining into existing_doj
  from employees
  where id = p_employee_id and role = 'employee'
    and is_deleted = false and employment_status <> 'exited'
  for update;

  if not found then return 'missing'; end if;
  if existing_doj is not null then return 'already_acknowledged'; end if;

  if not exists (
    select 1 from department_managers dm
    join employees manager on manager.id = dm.manager_id
    where dm.department = p_department and manager.is_deleted = false
      and manager.employment_status <> 'exited'
  ) then
    return 'manager_required';
  end if;

  perform fn_prorate_new_joiner(p_employee_id, p_joining_date);

  update employees
  set date_of_joining = p_joining_date, department = p_department,
      probation_months = p_probation_months, updated_at = now()
  where id = p_employee_id;

  return 'acknowledged';
end;
$$;

revoke all on function public.fn_acknowledge_attendance_joiner(uuid, date, text, integer)
  from public, anon, authenticated;
grant execute on function public.fn_acknowledge_attendance_joiner(uuid, date, text, integer)
  to service_role;
