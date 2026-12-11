-- Run against a disposable PostgreSQL database with the app migrations applied.
-- The fixtures and failure-injection trigger are rolled back at the end.
begin;

create function fail_correction_audit() returns trigger language plpgsql as $$
begin
  if new.note like '%Force audit failure%' then raise exception 'Synthetic audit failure'; end if;
  return new;
end;
$$;
create trigger test_correction_rollback before insert on balance_transactions
for each row execute function fail_correction_audit();

do $$
declare
  worker uuid; manager uuid; hr uuid; pl uuid; cl uuid; lwp uuid;
  req uuid; second_req uuid; unpaid uuid; pending uuid; yearend uuid; correction uuid;
  stamp timestamptz; original_stamp timestamptz; result jsonb;
  today date := (clock_timestamp() at time zone 'Asia/Kolkata')::date;
  d date; fy integer; cutoff date;
begin
  fy := extract(year from today)::int + (to_char(today,'MMDD') >= '0325')::int;
  d := make_date(fy,6,1);
  cutoff := make_date(fy+1,3,25);
  insert into employees(employee_code,full_name,role,department,office) values ('CR1','Tester','employee','QA','MUM') returning id into worker;
  insert into employees(employee_code,full_name,role,department,office) values ('CR2','Manager','manager','QA','MUM') returning id into manager;
  insert into employees(employee_code,full_name,role,department,office) values ('CR3','HR','hr_super_admin','QA','MUM') returning id into hr;
  insert into department_managers(department,manager_id) values ('QA',manager);
  select id into pl from leave_types where code='PL';
  if pl is null then insert into leave_types(code,display_name,annual_quota) values ('PL','Planned Leave',5) returning id into pl; end if;
  select id into cl from leave_types where code='CL';
  if cl is null then insert into leave_types(code,display_name,annual_quota) values ('CL','Casual Leave',5) returning id into cl; end if;
  select id into lwp from leave_types where code='LWP';
  if lwp is null then insert into leave_types(code,display_name,annual_quota,is_directly_applicable)
    values ('LWP','Leave Without Pay',0,false) returning id into lwp; end if;
  insert into leave_balances(employee_id,leave_type_id,fy_start_year,opening_balance) values (worker,pl,fy,2),(worker,cl,fy,5);

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason)
    values(worker,pl,d,d+2,3,'Split') returning id,updated_at into req,stamp;
  perform fn_review_leave_request(req,manager,'manager',stamp,'approved',null,'CL',null,null);
  select updated_at into stamp from leave_requests where id=req;
  begin
    perform fn_correct_approved_leave(req,hr,stamp,2,d,d+2,null,'Date mismatch');
    raise exception 'Accepted shorter duration with unchanged dates';
  exception when raise_exception then
    if SQLERRM not like 'Update the dates%' then raise; end if;
  end;
  begin
    perform fn_correct_approved_leave(req,hr,stamp,2,d,d+1,null,'Force audit failure');
    raise exception 'Expected late failure';
  exception when raise_exception then
    if SQLERRM <> 'Synthetic audit failure' then raise; end if;
  end;
  if (select used from leave_balances where employee_id=worker and leave_type_id=cl)<>1
    or (select total_days from leave_requests where id=req)<>3 then raise exception 'Late failure leaked a balance change'; end if;
  result := fn_correct_approved_leave(req,hr,stamp,2,d,d+1,null,'Returned early');
  if result#>>'{request,end_date}' <> (d+1)::text
    or (select balance_allocation from leave_requests where id=req) <> '{"PL":2,"CL":0}'::jsonb
    or not exists (select 1 from balance_transactions where reference_id=req and created_by=hr and note like '%Returned early%')
    then raise exception 'Correction did not update the record, allocation, and audit'; end if;
  begin
    perform fn_correct_approved_leave(req,hr,stamp,0,null,null,null,'Stale edit');
    raise exception 'Accepted a stale correction';
  exception when raise_exception then
    if SQLERRM not like 'The approved leave changed%' then raise; end if;
  end;
  perform fn_reverse_allocated_leave(req,null,null);
  if exists(select 1 from leave_balances where employee_id=worker and used<>0) then raise exception 'Refund exceeded remaining allocation'; end if;

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason)
    values(worker,pl,d+3,d+5,3,'Split reversal') returning id,updated_at into second_req,stamp;
  perform fn_review_leave_request(second_req,manager,'manager',stamp,'approved',null,'CL',null,null);
  select updated_at into stamp from leave_requests where id=second_req;
  perform fn_correct_approved_leave(second_req,hr,stamp,0,null,null,null,'Reverse split');
  if exists(select 1 from leave_balances where employee_id=worker and used<>0) then raise exception 'Split full reversal refunded wrong buckets'; end if;

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,is_half_day,half_day_session)
    values(worker,pl,d+7,d+7,0.5,'Half-day top up',true,'AM') returning id,updated_at into pending,stamp;
  begin
    perform fn_correct_approved_leave(pending,hr,stamp,1,null,null,null,'Pending');
    raise exception 'Pending correction was accepted';
  exception when raise_exception then
    if SQLERRM not like 'The approved leave changed%' then raise; end if;
  end;
  perform fn_review_leave_request(pending,manager,'manager',stamp,'approved',null,null,null,null);
  update leave_balances set opening_balance=1 where employee_id=worker and leave_type_id=pl;
  select updated_at into stamp from leave_requests where id=pending;
  perform fn_correct_approved_leave(pending,hr,stamp,1,null,null,null,'Enough for exactly half a day');
  if not exists(select 1 from leave_balances where employee_id=worker and leave_type_id=pl and used=1 and closing_balance=0)
    then raise exception 'Available balance was not used for the top-up'; end if;

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason)
    values(worker,lwp,d+8,d+8,1,'Unpaid correction') returning id,updated_at into unpaid,stamp;
  perform fn_review_leave_request(unpaid,manager,'manager',stamp,'approved',null,null,null,'Attendance verified as unpaid');
  select updated_at into stamp from leave_requests where id=unpaid;
  insert into leave_correction_requests(leave_request_id,kind,status,new_end_date,new_total_days,new_half_day_session,employee_reason,original_updated_at)
    values(unpaid,'early_return','hr_review',d+8,0.5,'AM','Worked half the day',stamp) returning id into correction;
  perform fn_apply_requested_leave_correction(correction,hr,'Attendance verified');
  if not exists (select 1 from leave_correction_requests where id=correction and status='applied')
    or (select used from leave_balances where employee_id=worker and leave_type_id=lwp)<>0.5
    or (select sum(delta) from balance_transactions where reference_id=unpaid)<>-0.5
    then raise exception 'LWP ledger did not match the corrected request'; end if;

  update leave_balances set opening_balance=3 where employee_id=worker and leave_type_id=pl;
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason)
    values(worker,pl,cutoff-1,cutoff-1,1,'Year cutoff') returning id,updated_at into yearend,stamp;
  perform fn_review_leave_request(yearend,manager,'manager',stamp,'approved',null,null,null,null);
  select updated_at into stamp from leave_requests where id=yearend;
  begin
    perform fn_correct_approved_leave(yearend,hr,stamp,2,null,cutoff,null,'Cross cutoff');
    raise exception 'Allowed cross-year balance charge';
  exception when raise_exception then
    if SQLERRM not like 'The correction crosses the March 25%' then raise; end if;
  end;
  if (select total_days from leave_requests where id=yearend)<>1 then raise exception 'Fiscal rejection changed the request'; end if;
  raise notice 'Corrected allocations, split reversals, extra days, audit rollback, stale edits, pending protection, LWP ledger, and March cutoff passed';
end;
$$;

rollback;
