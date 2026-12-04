create or replace function public.respond_to_missed_punch(
  p_employee_id uuid,
  p_exception_id uuid,
  p_note text
)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  target attendance_exceptions%rowtype;
  month_start date;
  punch_id uuid;
  request_id uuid;
begin
  if nullif(btrim(p_note), '') is null then
    raise exception 'A note is required.';
  end if;

  -- Serialize submissions for each employee so simultaneous responses
  -- cannot both use the final self-resolution slot.
  perform 1 from employees where id = p_employee_id for update;

  select * into target
  from attendance_exceptions
  where id = p_exception_id and employee_id = p_employee_id
  for update;

  if not found then
    raise exception 'Attendance exception not found.';
  end if;
  if target.resolution <> 'pending' or target.employee_choice is not null then
    raise exception 'This attendance exception has already been handled.';
  end if;
  if target.exception_type = 'absent' or (
    nullif(btrim(target.first_punch), '') is null and
    nullif(btrim(target.last_punch), '') is null
  ) then
    raise exception 'Missed punch is only available when punches were recorded.';
  end if;

  month_start := date_trunc('month', target.exception_date)::date;
  if (
    select count(*) from attendance_exceptions
    where employee_id = p_employee_id
      and exception_date >= month_start
      and exception_date < month_start + interval '1 month'
      and employee_choice = 'missed_punch'
  ) < 3 then
    insert into missed_punch (
      employee_id, punch_date, first_punch, last_punch, note, recorded_by
    ) values (
      p_employee_id, target.exception_date, target.first_punch, target.last_punch, p_note, p_employee_id
    )
    on conflict (employee_id, punch_date) do update
      set first_punch = excluded.first_punch, last_punch = excluded.last_punch,
          note = excluded.note, recorded_by = excluded.recorded_by
    returning id into punch_id;

    update attendance_exceptions
    set employee_choice = 'missed_punch', employee_note = p_note,
        resolution = 'missed_punch', missed_punch_id = punch_id,
        resolved_by = p_employee_id, resolved_at = now(), updated_at = now()
    where id = target.id;
    return null;
  end if;

  insert into leave_regularisations (
    employee_id, regularised_date, reason, regularised_by, requested_by, status
  ) values (
    p_employee_id, target.exception_date, 'Missed punch: ' || p_note,
    p_employee_id, p_employee_id, 'pending'
  )
  on conflict (employee_id, regularised_date) do nothing
  returning id into request_id;

  if request_id is null then
    select id into request_id from leave_regularisations
    where employee_id = p_employee_id and regularised_date = target.exception_date
      and status = 'pending'
    for update;
    if not found then
      raise exception 'A regularisation decision already exists for this day.';
    end if;
  end if;

  update attendance_exceptions
  set employee_choice = 'regularise', employee_note = p_note,
      regularisation_id = request_id, updated_at = now()
  where id = target.id;
  return request_id;
end;
$$;

revoke all on function public.respond_to_missed_punch(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.respond_to_missed_punch(uuid, uuid, text) to service_role;
