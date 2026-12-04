create or replace function public.fn_hr_approve_leave_as_lwp(
  p_request_id uuid,
  p_approver_id uuid,
  p_reason text
)
returns void
language plpgsql
set search_path = public
as $$
declare
  request leave_requests%rowtype;
  lwp_type_id uuid;
begin
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Enter a reason for approving this request as Leave Without Pay.';
  end if;
  if not exists (
    select 1 from employees
    where id = p_approver_id and role in ('hr', 'hr_super_admin')
  ) then
    raise exception 'Only HR can approve a request as Leave Without Pay using this action.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
  select * into strict request from leave_requests where id = p_request_id for update;
  if request.status <> 'pending' then
    raise exception 'Only pending leave requests can be approved.';
  end if;
  if request.employee_id = p_approver_id then
    raise exception 'You cannot approve your own leave request.';
  end if;
  select id into strict lwp_type_id from leave_types where code = 'LWP';
  if request.leave_type_id = lwp_type_id then
    raise exception 'This request is already for Leave Without Pay. Use Approve.';
  end if;

  update leave_requests
  set leave_type_id = lwp_type_id, is_lwp_override = true,
      lwp_override_reason = btrim(p_reason), updated_at = now()
  where id = p_request_id;

  perform fn_approve_leave_with_balance_allocation(
    p_request_id, null, p_approver_id, 'hr', btrim(p_reason)
  );
end;
$$;

revoke all on function public.fn_hr_approve_leave_as_lwp(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.fn_hr_approve_leave_as_lwp(uuid, uuid, text) to service_role;
