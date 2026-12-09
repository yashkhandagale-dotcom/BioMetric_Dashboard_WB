begin;
set local lock_timeout = '10s';
lock table public.leave_requests, public.leave_balances, public.balance_transactions in share row exclusive mode;

create temporary table fy27_calendar_fix_result(employee_code text, leave_dates text, pl_restored numeric, closing_balance numeric) on commit drop;

do $fix$
declare
  item record;
  request public.leave_requests%rowtype;
  balance public.leave_balances%rowtype;
  type_id uuid;
  prior_debit numeric;
  new_closing numeric;
  fix_note constant text := 'FY27 correction: remove weekly off, Mumbai Dussehra, or unmarked absence from PL';
begin
  select id into strict type_id from public.leave_types where code = 'PL';

  for item in select * from (values
    ('204', '435c422a-50fe-4960-a5d7-208bcc7857d6'::uuid, date '2026-09-15', date '2026-09-19', 5, 4, 14::numeric, 5::numeric, 5::numeric, true),
    ('306', 'bc089af8-93e1-43aa-9060-1e28e0ef9949'::uuid, date '2026-10-19', date '2026-10-20', 2, 1, 18.5::numeric, 0.25::numeric, 0.25::numeric, true),
    ('268', '1e351b32-9f45-44a3-becc-aa367d2d287d'::uuid, date '2026-10-20', date '2026-10-20', 1, 0, 12.5::numeric, 6.5::numeric, 7.5::numeric, false),
    ('268', 'f418de67-33ef-4cc0-990e-5b37ebd70fed'::uuid, date '2026-10-21', date '2026-10-21', 1, 0, 11.5::numeric, 7.5::numeric, 7.5::numeric, false)
  ) as x(employee_code, request_id, old_start, old_end, old_days, keep_days, expected_used, expected_closing, target, logged_debit)
  loop
    select * into request from public.leave_requests where id = item.request_id for update;
    if not found then
      raise exception 'Expected leave request was not found for employee % on % (%).',
        item.employee_code, item.old_end, item.request_id;
    end if;
    if request.leave_type_id <> type_id or not exists (select 1 from public.employees e where e.id=request.employee_id and e.employee_code=item.employee_code) then
      raise exception 'Leave identity mismatch for employee %.', item.employee_code;
    end if;
    select * into strict balance from public.leave_balances
    where employee_id=request.employee_id and leave_type_id=type_id and fy_start_year=2026 for update;

    if request.correction_reason = fix_note
       and ((item.keep_days = 0 and request.status = 'cancelled')
            or (item.keep_days > 0 and request.status = 'approved' and request.start_date = item.old_start
                and request.end_date = item.old_start + (item.keep_days - 1) and request.total_days = item.keep_days)) then
      insert into fy27_calendar_fix_result values (item.employee_code, item.old_end::text || ' already corrected', 0, balance.closing_balance);
      continue;
    end if;
    if request.status <> 'approved' or request.start_date <> item.old_start or request.end_date <> item.old_end
      or request.total_days <> item.old_days or request.is_half_day or request.balance_allocation is not null
      or balance.used <> item.expected_used or balance.closing_balance <> item.expected_closing then
      raise exception 'Live leave or balance changed for employee % on %.', item.employee_code, item.old_end;
    end if;

    select -coalesce(sum(tx.delta),0) into prior_debit from public.balance_transactions tx
    where tx.reference_id=request.id and tx.leave_balance_id=balance.id;
    if (item.logged_debit and prior_debit <> item.old_days)
       or (not item.logged_debit and (prior_debit <> 0 or balance.used <> (
      select coalesce(sum(coalesce((r.balance_allocation->>'PL')::numeric, r.total_days)),0)
      from public.leave_requests r where r.employee_id=request.employee_id and r.leave_type_id=type_id
       and r.status='approved' and r.start_date>=date '2026-03-25' and r.start_date<date '2027-03-25'
    ))) then
      raise exception 'The original PL debit did not reconcile for employee %.', item.employee_code;
    end if;

    update public.leave_balances set used=used-1, updated_at=now() where id=balance.id;
    insert into public.balance_transactions(leave_balance_id,delta,reason,reference_id,note)
    values(balance.id,1,'leave_cancelled',request.id,fix_note);

    if item.target <> item.expected_closing + 1 then
      update public.leave_balances set manual_adjustment=manual_adjustment+item.target-item.expected_closing-1, updated_at=now()
      where id=balance.id;
      insert into public.balance_transactions(leave_balance_id,delta,reason,reference_id,note)
      values(balance.id,item.target-item.expected_closing-1,'hr_manual_adjustment',request.id,
        'FY27 tracker reconciliation: removed PL charge was already excluded from the verified closing target');
    end if;

    if item.keep_days > 0 then
      update public.leave_requests set end_date=item.old_start+(item.keep_days-1), total_days=item.keep_days,
        balance_allocation=jsonb_build_object('PL',item.keep_days), attendance_original_days=item.keep_days,
        correction_reason=fix_note, corrected_at=now(), updated_at=now() where id=request.id;
    else
      update public.leave_requests set status='cancelled',correction_reason=fix_note,corrected_at=now(),updated_at=now() where id=request.id;
    end if;

    update public.attendance_exceptions set resolution='pending', leave_request_id=null, resolution_note=null,
      resolved_at=null, resolved_by=null, updated_at=now()
    where leave_request_id=request.id and exception_date=item.old_end and resolution='leave_recorded';

    select closing_balance into strict new_closing from public.leave_balances where id=balance.id;
    if new_closing <> item.target then raise exception 'PL closing balance mismatch for employee %.',item.employee_code;end if;
    insert into fy27_calendar_fix_result values(item.employee_code,item.old_end::text,1,new_closing);
  end loop;
end;
$fix$;

select * from fy27_calendar_fix_result order by employee_code,leave_dates;
commit;
