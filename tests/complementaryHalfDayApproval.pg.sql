begin;

do $$
declare
  worker uuid;
  hr uuid;
  cl uuid;
  pm_request uuid;
  full_request uuid;
  version timestamptz;
begin
  insert into employees(employee_code,full_name,role,department,office)
    values ('HA1','Half-day Employee','employee','QA','MUM') returning id into worker;
  insert into employees(employee_code,full_name,role,department,office)
    values ('HA2','Half-day HR','hr_super_admin','HR','MUM') returning id into hr;
  insert into leave_types(code,display_name,annual_quota) values ('CL','Casual Leave',5)
    on conflict (code) do nothing;
  select id into strict cl from leave_types where code='CL';
  insert into leave_balances(employee_id, leave_type_id, fy_start_year, opening_balance, used)
    values (worker,cl,2026,5,0.5);
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status,is_half_day,half_day_session,source)
    values (worker,cl,'2026-12-10','2026-12-10',0.5,'AM recorded by HR','approved',true,'AM','hr_manual');
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,is_half_day,half_day_session)
    values (worker,cl,'2026-12-10','2026-12-10',0.5,'PM requested by employee',true,'PM')
    returning id,updated_at into pm_request,version;
  perform fn_review_leave_request(pm_request,hr,'hr',version,'approved',null,null,null,null);
  if (select used from leave_balances where employee_id=worker and leave_type_id=cl) <> 1
    or (select count(*) from leave_requests where employee_id=worker and status='approved' and is_half_day and total_days=0.5) <> 2
    or not exists(select 1 from approval_steps where leave_request_id=pm_request and approver_id=hr)
    then raise exception 'Approval failed to preserve the two sessions, balance, and attribution'; end if;

  begin
    insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status,is_half_day,half_day_session)
      values (worker,cl,'2026-12-10','2026-12-10',0.5,'Duplicate PM','approved',true,'PM');
    raise exception 'Same-session duplicate was accepted';
  exception when unique_violation then null;
  end;

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason)
    values (worker,cl,'2026-12-10','2026-12-10',1,'Overlapping full-day request') returning id, updated_at into full_request,version;
  begin
    perform fn_review_leave_request(full_request,hr,'hr',version,'approved',null,null,null,null);
    raise exception 'Overlapping full day was approved';
  exception when raise_exception then
    if sqlerrm <> 'An approved leave already covers these dates. Correct the overlap before approving.' then raise; end if;
  end;
end;
$$;

rollback;
