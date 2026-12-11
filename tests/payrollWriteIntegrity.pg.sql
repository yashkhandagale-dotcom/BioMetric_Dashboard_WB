begin;

create function reject_test_write() returns trigger language plpgsql as $$
begin
  raise exception 'Synthetic late write failure';
end;
$$;

do $$
declare
  worker uuid; hr uuid; pl uuid; request_id uuid; correction_id uuid;
  entry jsonb; result jsonb;
begin
  insert into employees(employee_code,full_name,role,department,office)
    values ('WI1','Test Employee','employee','QA','MUM') returning id into worker;
  insert into employees(employee_code,full_name,role,department,office)
    values ('WI2','Test HR','hr_super_admin','QA','MUM') returning id into hr;
  insert into leave_types(code,display_name,annual_quota) values ('PL','Planned Leave',18)
    on conflict (code) do nothing;
  select id into strict pl from leave_types where code='PL';

  insert into fnf_calculations(employee_id,last_working_day,payable_days,payable_leaves,calculation_detail,calculated_by)
    values (worker,'2026-12-17',16.5,0,'{}',hr);
  if (select payable_days from fnf_calculations where employee_id=worker) <> 16.5 then
    raise exception 'Full & Final lost the half day';
  end if;

  perform fn_adjust_balance_manual(worker,'PL',2026,1,'First adjustment',hr);
  perform fn_adjust_balance_manual(worker,'PL',2026,0.5,'Second adjustment',hr);
  create trigger reject_test_balance_audit before insert on balance_transactions
    for each row execute function reject_test_write();
  begin
    perform fn_adjust_balance_manual(worker,'PL',2026,5,'Failed adjustment',hr);
    raise exception 'Adjustment should have failed';
  exception when raise_exception then
    if sqlerrm <> 'Synthetic late write failure' then raise; end if;
  end;
  drop trigger reject_test_balance_audit on balance_transactions;
  if (select manual_adjustment from leave_balances where employee_id=worker and leave_type_id=pl) <> 1.5 then
    raise exception 'Balance adjustment was lost or failed to roll back';
  end if;

  entry := jsonb_build_object('employee_id',worker,'leave_type_id',pl,'start_date','2026-06-03',
    'end_date','2026-06-03','total_days',1,'reason','Test entry','source','hr_manual',
    'status','approved','is_half_day',false,'is_lwp_override',false);
  create trigger reject_test_approval before insert on approval_steps
    for each row execute function reject_test_write();
  begin
    perform fn_record_terminal_leave(entry,hr,'hr',true);
    raise exception 'Leave recording should have failed';
  exception when raise_exception then
    if sqlerrm <> 'Synthetic late write failure' then raise; end if;
  end;
  drop trigger reject_test_approval on approval_steps;
  if exists(select 1 from leave_requests where employee_id=worker)
    or (select used from leave_balances where employee_id=worker and leave_type_id=pl) <> 0 then
    raise exception 'Approved leave or debit leaked after failed recording';
  end if;
  result := fn_record_terminal_leave(entry,hr,'hr',true);
  request_id := (result#>>'{request,id}')::uuid;
  if request_id is null or (select used from leave_balances where employee_id=worker and leave_type_id=pl) <> 1 then
    raise exception 'Direct leave was not recorded and debited';
  end if;

  insert into leave_correction_requests(leave_request_id,kind,status,new_end_date,new_total_days,employee_reason,original_updated_at)
    select request_id,'early_return','hr_review','2026-06-03',0,'Returned early',updated_at
    from leave_requests where id=request_id returning id into correction_id;
  if not exists(select 1 from notifications where leave_request_id=request_id and recipient_employee_id=hr) then
    raise exception 'HR notification was lost';
  end if;
  create trigger reject_test_notification before insert on notifications
    for each row execute function reject_test_write();
  begin
    update leave_correction_requests set status='declined',hr_id=hr,rejection_reason='Test reason' where id=correction_id;
    raise exception 'Correction decision should have failed';
  exception when raise_exception then
    if sqlerrm <> 'Synthetic late write failure' then raise; end if;
  end;
  drop trigger reject_test_notification on notifications;
  if (select status from leave_correction_requests where id=correction_id) <> 'hr_review' then
    raise exception 'Correction decision leaked without its notification';
  end if;
  update leave_correction_requests set status='declined',hr_id=hr,rejection_reason='Test reason' where id=correction_id;
  if not exists(select 1 from notifications where leave_request_id=request_id and recipient_employee_id=worker
    and body like '%Test reason%') then raise exception 'Employee did not receive the rejection reason'; end if;
end;
$$;

rollback;
