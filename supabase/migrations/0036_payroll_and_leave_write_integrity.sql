alter table public.fnf_calculations alter column payable_days type numeric;

create or replace function public.fn_adjust_balance_manual(
  p_employee_id uuid, p_leave_type_code text, p_fy_start_year integer,
  p_delta numeric, p_reason text, p_created_by uuid
) returns void language plpgsql set search_path = public as $$
declare
  type_id uuid;
  balance_id uuid;
begin
  if p_leave_type_code not in ('SL', 'CL', 'PL') or p_delta is null or p_delta = 0
     or p_delta::text in ('NaN', 'Infinity', '-Infinity') or nullif(btrim(p_reason), '') is null then
    raise exception 'A valid adjustment and reason are required';
  end if;
  select id into strict type_id from leave_types where code = p_leave_type_code;
  perform 1 from employees where id = p_employee_id for update;
  if not found then raise exception 'Employee not found'; end if;
  update leave_balances set manual_adjustment = manual_adjustment + p_delta, updated_at = now()
    where employee_id = p_employee_id and leave_type_id = type_id and fy_start_year = p_fy_start_year
    returning id into balance_id;
  if not found then
    insert into leave_balances(employee_id, leave_type_id, fy_start_year, manual_adjustment)
      values (p_employee_id, type_id, p_fy_start_year, p_delta) returning id into balance_id;
  end if;
  insert into balance_transactions(leave_balance_id, delta, reason, created_by, note)
    values (balance_id, p_delta, 'hr_manual_adjustment', p_created_by, btrim(p_reason));
end;
$$;
revoke all on function public.fn_adjust_balance_manual(uuid,text,integer,numeric,text,uuid) from public, anon, authenticated;
grant execute on function public.fn_adjust_balance_manual(uuid,text,integer,numeric,text,uuid) to service_role;

create function public.fn_record_terminal_leave(
  p_values jsonb, p_actor uuid, p_approver_role text, p_check_attendance boolean
) returns jsonb language plpgsql set search_path = public as $$
declare
  input leave_requests%rowtype;
  recorded leave_requests%rowtype;
  attendance_checked boolean := true;
begin
  input := jsonb_populate_record(null::leave_requests, p_values);
  if input.source is distinct from 'hr_manual' or input.status is null or input.status not in ('approved', 'auto_lwp') then
    raise exception 'Only terminal HR leave can be recorded here';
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

create function public.fn_notify_leave_correction_change() returns trigger
language plpgsql set search_path = public as $$
declare
  employee_id uuid;
  employee_name text;
  leave_start date;
  reviewer_name text;
  event_type text;
  event_title text;
  event_body text;
begin
  if tg_op = 'UPDATE' and (old.status = new.status or
    (new.status = 'hr_review' and old.manager_id is distinct from new.manager_id)) then
    return new;
  end if;
  select r.employee_id, e.full_name, r.start_date into strict employee_id, employee_name, leave_start
    from leave_requests r join employees e on e.id = r.employee_id where r.id = new.leave_request_id;
  if tg_op = 'INSERT' then
    insert into notifications(recipient_employee_id, type, title, body, leave_request_id)
      select e.id, 'leave_submitted', 'Leave correction requested',
        format('%s requested a correction to leave starting %s. Review it in Approvals.', employee_name, leave_start),
        new.leave_request_id
      from employees e where e.id <> employee_id and not e.is_deleted
        and (e.id = new.manager_id or (new.status = 'hr_review' and e.role = 'hr_super_admin'));
  elsif new.status = 'hr_review' then
    insert into notifications(recipient_employee_id, type, title, body, leave_request_id)
      select e.id, 'leave_approved', 'Leave correction ready for HR',
        'An approved request for additional leave is ready for attendance verification.', new.leave_request_id
      from employees e where e.role = 'hr_super_admin' and not e.is_deleted and e.id <> employee_id;
  elsif new.status in ('applied', 'declined') then
    select full_name into reviewer_name from employees where id = coalesce(new.hr_id, new.manager_id);
    event_title := 'Leave correction update';
    if new.status = 'applied' then
      event_type := 'leave_approved';
      event_body := format('Your leave correction was applied by %s.', reviewer_name);
    else
      event_type := 'leave_rejected';
      event_body := format('Your leave correction was declined by %s. Reason: %s', reviewer_name, new.rejection_reason);
    end if;
    insert into notifications(recipient_employee_id, type, title, body, leave_request_id)
      values (employee_id, event_type, event_title, event_body, new.leave_request_id);
  end if;
  return new;
end;
$$;
revoke all on function public.fn_notify_leave_correction_change() from public, anon, authenticated;
create trigger notify_leave_correction_change after insert or update of status on public.leave_correction_requests
  for each row execute function public.fn_notify_leave_correction_change();

notify pgrst, 'reload schema';
