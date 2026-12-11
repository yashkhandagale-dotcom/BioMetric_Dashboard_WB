create table public.leave_correction_requests (
  id uuid primary key default gen_random_uuid(),
  leave_request_id uuid not null references public.leave_requests(id),
  kind text not null check (kind in ('early_return', 'extra_leave')),
  status text not null check (status in ('manager_review', 'hr_review', 'applied', 'declined')),
  new_end_date date not null,
  new_total_days numeric not null,
  new_half_day_session text check (new_half_day_session in ('AM', 'PM')),
  employee_reason text not null,
  original_updated_at timestamptz not null,
  requested_at timestamptz not null default now(),
  manager_id uuid references public.employees(id),
  hr_id uuid references public.employees(id),
  manager_note text,
  rejection_reason text,
  internal_note text
);
create unique index leave_correction_one_open on public.leave_correction_requests(leave_request_id)
  where status in ('manager_review', 'hr_review');
alter table public.leave_correction_requests enable row level security;
revoke all on table public.leave_correction_requests from anon, authenticated;
grant select, insert, update on table public.leave_correction_requests to service_role;

create or replace function public.fn_apply_requested_leave_correction(
  p_id uuid, p_hr_id uuid, p_note text
) returns void language plpgsql set search_path = public as $$
declare
  correction leave_correction_requests%rowtype;
  req leave_requests%rowtype;
  employee_key uuid;
  type_code text;
  cycle_year integer;
  alternate text;
  allocation jsonb;
begin
  if not exists (select 1 from employees where id = p_hr_id and role = 'hr_super_admin') then
    raise exception 'Only HR can apply this correction.';
  end if;
  select * into strict correction from leave_correction_requests where id = p_id for update;
  if correction.status <> 'hr_review' then raise exception 'This correction is no longer awaiting HR review.'; end if;
  select employee_id into strict employee_key from leave_requests where id = correction.leave_request_id;
  perform pg_advisory_xact_lock(hashtextextended(employee_key::text, 0));
  select * into strict req from leave_requests where id = correction.leave_request_id for update;
  if req.status not in ('approved', 'auto_lwp') or req.updated_at <> correction.original_updated_at then
    raise exception 'The original leave changed. Decline this correction and ask the employee to resubmit.';
  end if;
  if correction.new_total_days > 0 and exists (
    select 1 from leave_requests other where other.employee_id = req.employee_id and other.id <> req.id
      and other.status in ('approved', 'auto_lwp')
      and other.start_date <= correction.new_end_date and other.end_date >= req.start_date
      and (correction.kind = 'extra_leave' or other.start_date > req.end_date)
  ) then
    raise exception 'Another approved leave overlaps the corrected dates.';
  end if;
  select code into strict type_code from leave_types where id = req.leave_type_id;
  allocation := req.balance_allocation;
  if type_code in ('PL', 'CL', 'SL') then
    if req.balance_allocation is null then
      -- Older approvals debited the complete request from the selected balance.
      update leave_requests set balance_allocation = jsonb_build_object(type_code, req.total_days)
      where id = req.id;
    end if;
    cycle_year := extract(year from req.start_date)::integer
      - case when to_char(req.start_date, 'MMDD') < '0325' then 1 else 0 end;
    if not exists (select 1 from leave_balances where employee_id = req.employee_id
        and fy_start_year = cycle_year and leave_type_id = req.leave_type_id) then
      raise exception 'The original leave balance could not be found.';
    end if;
    select code into alternate from jsonb_object_keys(req.balance_allocation) as codes(code) where code <> type_code;
    allocation := fn_allocate_leave_balances(req.id, correction.new_total_days, alternate);
  end if;
  update leave_requests set
    status = case when correction.new_total_days = 0 then 'cancelled' else status end,
    total_days = case when correction.new_total_days = 0 then total_days else correction.new_total_days end,
    end_date = case when correction.new_total_days = 0 then end_date else correction.new_end_date end,
    is_half_day = case when correction.new_total_days = 0 then is_half_day else correction.new_total_days = 0.5 end,
    half_day_session = case when correction.new_total_days = 0 then half_day_session else correction.new_half_day_session end,
    balance_allocation = allocation,
    attendance_original_days = null,
    corrected_at = now(), corrected_by = p_hr_id, correction_reason = correction.employee_reason, updated_at = now()
  where id = req.id;
  update leave_correction_requests set status = 'applied', hr_id = p_hr_id, internal_note = nullif(btrim(p_note), '')
  where id = p_id;
end;
$$;
revoke all on function public.fn_apply_requested_leave_correction(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fn_apply_requested_leave_correction(uuid, uuid, text) to service_role;
