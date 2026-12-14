begin;

do $$
declare
  worker uuid;
  hr uuid;
  cl uuid;
  sl uuid;
  lwp uuid;
  req uuid;
  correction uuid;
  version timestamptz;
begin
  insert into employees(employee_code,full_name,role,department,office)
    values ('SD1','Correction Employee','employee','QA','MUM') returning id into worker;
  insert into employees(employee_code,full_name,role,department,office)
    values ('SD2','Correction HR','hr_super_admin','QA','MUM') returning id into hr;
  insert into leave_types(code,display_name,annual_quota,is_directly_applicable)
    values ('CL','Casual Leave',5,true),('SL','Sick Leave',5,true),('LWP','Unpaid',0,false)
    on conflict (code) do nothing;
  select id into strict cl from leave_types where code='CL';
  select id into strict sl from leave_types where code='SL';
  select id into strict lwp from leave_types where code='LWP';
  insert into leave_balances(employee_id,leave_type_id,fy_start_year,opening_balance,used)
    values (worker,cl,2026,1,0.5),(worker,sl,2026,0,0);
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status,is_half_day,half_day_session)
    values (worker,cl,'2026-12-10','2026-12-10',0.5,'Recorded AM','approved',true,'AM')
    returning id,updated_at into req,version;

  insert into leave_correction_requests(leave_request_id,kind,status,new_end_date,new_total_days,new_half_day_session,employee_reason,original_updated_at)
    values (req,'half_day_session','hr_review','2026-12-10',0.5,'PM','It was the second half',version) returning id into correction;
  perform fn_apply_requested_leave_correction(correction,hr,null);
  if not exists(select 1 from leave_requests where id=req and half_day_session='PM' and total_days=0.5 and corrected_by=hr)
    or (select used from leave_balances where employee_id=worker and leave_type_id=cl) <> 0.5
    or exists(select 1 from balance_transactions where reference_id=req) then
    raise exception 'Switching sessions affected the leave duration or ledger';
  end if;

  select updated_at into version from leave_requests where id=req;
  insert into leave_correction_requests(leave_request_id,kind,status,new_end_date,new_total_days,new_leave_type_code,employee_reason,original_updated_at)
    values (req,'leave_type','hr_review','2026-12-10',0.5,'SL','Use sick leave',version) returning id into correction;
  begin
    perform fn_apply_requested_leave_correction(correction,hr,null);
    raise exception 'Type correction succeeded without enough balance';
  exception when raise_exception then
    if sqlerrm not like 'The requested balance is short%' then raise; end if;
  end;
  if not exists(select 1 from leave_requests where id=req and leave_type_id=cl and status='approved')
    or (select used from leave_balances where employee_id=worker and leave_type_id=cl) <> 0.5 then
    raise exception 'Failed correction changed the original leave or balance';
  end if;
  update leave_balances set opening_balance=1 where employee_id=worker and leave_type_id=sl;
  perform fn_apply_requested_leave_correction(correction,hr,null);
  if not exists(select 1 from leave_requests where id=req and leave_type_id=sl and status='approved'
      and total_days=0.5 and half_day_session='PM')
    or (select used from leave_balances where employee_id=worker and leave_type_id=cl) <> 0
    or (select used from leave_balances where employee_id=worker and leave_type_id=sl) <> 0.5 then
    raise exception 'Paid leave correction did not transfer the charge';
  end if;

  select updated_at into version from leave_requests where id=req;
  insert into leave_correction_requests(leave_request_id,kind,status,new_end_date,new_total_days,new_leave_type_code,employee_reason,original_updated_at)
    values (req,'leave_type','hr_review','2026-12-10',0.5,'LWP','Unpaid review requested',version) returning id into correction;
  begin
    perform fn_apply_requested_leave_correction(correction,hr,null);
    raise exception 'LWP correction succeeded without an HR reason';
  exception when raise_exception then
    if sqlerrm <> 'Enter a reason for marking Leave Without Pay.' then raise; end if;
  end;
  perform fn_apply_requested_leave_correction(correction,hr,'Attendance verified. Marked unpaid.');
  if not exists(select 1 from leave_requests where id=req and leave_type_id=lwp and status='approved'
      and total_days=0.5 and lwp_override_reason='Attendance verified. Marked unpaid.')
    or (select used from leave_balances where employee_id=worker and leave_type_id=sl) <> 0
    or (select used from leave_balances where employee_id=worker and leave_type_id=lwp) <> 0.5 then
    raise exception 'LWP correction did not record the explicit unpaid decision';
  end if;
end;
$$;

rollback;
