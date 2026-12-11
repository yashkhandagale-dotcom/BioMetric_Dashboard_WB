-- Run on a disposable PostgreSQL database with the app migrations applied.
begin;

do $$
declare
  worker uuid; lead_id uuid; former_manager uuid; next_manager uuid; hr uuid; pl uuid;
  old_pending uuid; at_start uuid; reminded_manually uuid; original uuid; correction uuid;
  current_time_fixture timestamptz := '2027-02-24 18:29:59Z';
  next_day timestamptz := '2027-02-24 18:30:00Z';
begin
  insert into employees(employee_code,full_name,role,department,office)
    values ('AN1','Test Lead','lead','Approval QA','MUM') returning id into lead_id;
  insert into employees(employee_code,full_name,role,department,office,reporting_lead_id)
    values ('AN2','Test Employee','employee','Approval QA','MUM',lead_id) returning id into worker;
  insert into employees(employee_code,full_name,role,department,office)
    values ('AN3','Former Manager','manager','Approval QA','MUM') returning id into former_manager;
  insert into employees(employee_code,full_name,role,department,office)
    values ('AN4','New Manager','manager','Approval QA','MUM') returning id into next_manager;
  insert into employees(employee_code,full_name,role,department,office)
    values ('AN5','Test HR','hr_super_admin','Approval QA','MUM') returning id into hr;
  insert into department_managers(department,manager_id) values ('Approval QA',former_manager);
  select id into pl from leave_types where code='PL';
  if pl is null then insert into leave_types(code,display_name,annual_quota) values ('PL','Planned Leave',5) returning id into pl; end if;

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,applied_on)
    values(worker,pl,'2027-02-27','2027-02-27',1,'Pending for 48 hours',current_time_fixture-interval '48 hours')
    returning id into old_pending;
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,applied_on)
    values(worker,pl,'2027-02-25','2027-02-25',1,'Starting tomorrow in India',current_time_fixture)
    returning id into at_start;
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,applied_on)
    values(worker,pl,'2027-02-26','2027-02-26',1,'Existing manual reminder',current_time_fixture-interval '49 hours')
    returning id into reminded_manually;
  insert into notifications(recipient_employee_id,type,title,body,leave_request_id,created_at)
    values(former_manager,'leave_reminder','Manual reminder','Existing',reminded_manually,current_time_fixture);

  if fn_send_daily_pending_leave_reminders(current_time_fixture) <> 1 then raise exception 'Daily eligibility or manual dedup failed'; end if;
  if (select count(*) from notifications where leave_request_id=old_pending and type='leave_reminder'
    and recipient_employee_id in (worker,former_manager,lead_id)) <> 3 then raise exception 'Recipients did not match'; end if;
  if fn_send_daily_pending_leave_reminders(current_time_fixture) <> 0 then raise exception 'Repeat reminder was sent'; end if;
  if fn_send_daily_pending_leave_reminders(next_day) <> 3 then raise exception 'India date rollover or leave-start eligibility failed'; end if;
  if fn_alert_hr_for_started_pending_leave(next_day) <> 1 then raise exception 'The separate HR start alert was affected'; end if;
  if fn_alert_hr_for_started_pending_leave(next_day) <> 0 then raise exception 'One-time HR alert was duplicated'; end if;

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status)
    values(worker,pl,'2027-02-21','2027-02-21',1,'Approved original','approved') returning id into original;
  insert into leave_correction_requests(leave_request_id,kind,status,new_end_date,new_total_days,employee_reason,original_updated_at,manager_id)
    select original,'extra_leave','manager_review','2027-02-22',2,'Extra leave',updated_at,former_manager
    from leave_requests where id=original returning id into correction;
  update department_managers set manager_id=next_manager where department='Approval QA';
  if fn_reroute_pending_leave_corrections(next_day) <> 1 then raise exception 'New manager was not assigned'; end if;
  if not exists (select 1 from leave_correction_requests where id=correction and manager_id=next_manager and status='manager_review')
    or not exists (select 1 from notifications where recipient_employee_id=next_manager and leave_request_id=original
      and title='Leave correction requested') then raise exception 'Reassignment or its notification is missing'; end if;
  if fn_reroute_pending_leave_corrections(next_day) <> 0 then raise exception 'Reassignment was repeated'; end if;

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status,is_half_day,half_day_session)
    values(next_manager,pl,'2027-02-25','2027-02-25',0.5,'Morning off','approved',true,'AM');
  if fn_available_correction_manager(worker,next_day) is distinct from next_manager then
    raise exception 'One half-day incorrectly made the manager unavailable all day';
  end if;
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status,is_half_day,half_day_session)
    values(next_manager,pl,'2027-02-25','2027-02-25',0.5,'Afternoon off','approved',true,'PM');
  if fn_reroute_pending_leave_corrections(next_day) <> 1 then raise exception 'Unavailable manager did not fall back to HR'; end if;
  if not exists (select 1 from leave_correction_requests where id=correction and manager_id is null and status='hr_review')
    or not exists (select 1 from notifications where recipient_employee_id=hr and leave_request_id=original
      and title='Leave correction ready for HR') then raise exception 'HR fallback or its notification is missing'; end if;
  if fn_reroute_pending_leave_corrections(next_day) <> 0 then raise exception 'HR fallback notification was repeated'; end if;
  raise notice 'Daily eligibility, recipients, dedup, HR alert independence, reassignment, and HR fallback passed';
end;
$$;

rollback;
