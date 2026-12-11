alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'leave_submitted', 'leave_approved', 'leave_rejected', 'leave_cancelled',
    'leave_reminder', 'leave_corrected', 'leave_start_pending',
    'wfh_submitted', 'wfh_approved', 'wfh_rejected', 'wfh_cancelled'
  ));

alter table public.leave_requests add column pending_start_hr_alerted_at timestamptz;
create index leave_requests_pending_hr_start_idx on public.leave_requests(start_date, id)
  where status = 'pending' and pending_start_hr_alerted_at is null;

create or replace function public.fn_alert_hr_for_started_pending_leave(p_as_of timestamptz)
returns integer language plpgsql set search_path = public as $$
declare
  sent_count integer;
begin
  with recipients as materialized (
    select id from employees
    where role = 'hr_super_admin' and not is_deleted and employment_status <> 'exited'
  ), pending as materialized (
    select request.id, request.start_date, employee.full_name
    from leave_requests request join employees employee on employee.id = request.employee_id
    where request.status = 'pending'
      and request.pending_start_hr_alerted_at is null
      and request.start_date <= (p_as_of at time zone 'Asia/Kolkata')::date
      and exists (select 1 from recipients)
    order by request.start_date, request.id
    for update of request skip locked
  ), sent as (
    insert into notifications (recipient_employee_id, type, title, body, leave_request_id, created_at)
    select recipients.id, 'leave_start_pending', 'Leave has started and is still pending',
      format('%s''s leave starting on %s is still awaiting approval. Review the request in Approvals.',
        pending.full_name, pending.start_date), pending.id, p_as_of
    from pending cross join recipients
    returning leave_request_id
  )
  update leave_requests request set pending_start_hr_alerted_at = p_as_of
  where request.id in (select sent.leave_request_id from sent);
  get diagnostics sent_count = row_count;
  return sent_count;
end;
$$;

revoke all on function public.fn_alert_hr_for_started_pending_leave(timestamptz) from public, anon, authenticated;
grant execute on function public.fn_alert_hr_for_started_pending_leave(timestamptz) to service_role;
