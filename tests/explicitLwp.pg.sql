begin;

do $$
declare
  worker uuid; manager uuid; lead uuid; hr uuid; unrelated uuid; lwp uuid; pl uuid;
  pending uuid; marked uuid; version timestamptz; data jsonb;
begin
  insert into employees(employee_code,full_name,role,department,office)
    values ('LWLead','Assigned Lead','lead','LWP QA','MUM') returning id into lead;
  insert into employees(employee_code,full_name,role,department,office,reporting_lead_id)
    values ('LWWorker','Employee','employee','LWP QA','MUM',lead) returning id into worker;
  insert into employees(employee_code,full_name,role,department,office)
    values ('LWManager','Assigned Manager','manager','LWP QA','MUM') returning id into manager;
  insert into employees(employee_code,full_name,role,department,office)
    values ('LWOther','Other Manager','manager','Other QA','MUM') returning id into unrelated;
  insert into employees(employee_code,full_name,role,department,office)
    values ('LWHR','HR','hr_super_admin','HR','MUM') returning id into hr;
  insert into department_managers(department,manager_id) values ('LWP QA',manager);
  insert into leave_types(code,display_name,annual_quota,is_directly_applicable) values
    ('LWP','Unpaid',0,false),('PL','Planned',18,true) on conflict (code) do nothing;
  select id into strict lwp from leave_types where code = 'LWP';
  select id into strict pl from leave_types where code = 'PL';

  if fn_lwp_reviewer_role(manager,worker) is distinct from 'manager'
    or fn_lwp_reviewer_role(lead,worker) is distinct from 'lead'
    or fn_lwp_reviewer_role(hr,worker) is distinct from 'hr'
    or fn_lwp_reviewer_role(unrelated,worker) is not null
    or fn_lwp_reviewer_role(hr,hr) is not null then raise exception 'Wrong reviewer scope'; end if;

  begin
    insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status)
      values (worker,lwp,'2026-12-01','2026-12-01',1,'Old conversion','auto_lwp');
    raise exception 'Automatic LWP was inserted';
  exception when raise_exception then
    if sqlerrm <> 'Choose Mark LWP and enter a reason.' then raise; end if;
  end;
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status)
    values (worker,lwp,'2026-12-02','2026-12-02',1,'Employee request','pending') returning id,updated_at into pending,version;
  begin
    perform fn_review_leave_request(pending,manager,'manager',version,'approved',null,null,null,null);
    raise exception 'Plain approval marked LWP';
  exception when raise_exception then
    if sqlerrm <> 'Enter a reason for approving this request as Leave Without Pay.' then raise; end if;
  end;
  perform fn_review_leave_request(pending,lead,'lead',version,'approved',null,null,null,'Explicit review');
  if not exists (select 1 from leave_requests where id=pending and status='approved' and lwp_override_reason='Explicit review')
    or not exists (select 1 from approval_steps where leave_request_id=pending and approver_id=lead and approver_role='lead')
    then raise exception 'Explicit lead decision was not recorded'; end if;

  data := jsonb_build_object('employee_id',worker,'leave_type_id',lwp,'start_date','2026-12-03',
    'end_date','2026-12-03','total_days',0.5,'reason','Attendance review','lwp_override_reason','Attendance review',
    'source','hr_manual','status','approved','is_half_day',true,'half_day_session','PM','is_lwp_override',true);
  begin
    perform fn_record_terminal_leave(data,unrelated,'manager',false);
    raise exception 'Unassigned manager marked LWP';
  exception when raise_exception then
    if sqlerrm <> 'Only an assigned reviewer can mark Leave Without Pay.' then raise; end if;
  end;
  begin
    perform fn_record_terminal_leave(data - 'lwp_override_reason',manager,'manager',false);
    raise exception 'LWP was marked without a reason';
  exception when raise_exception then
    if sqlerrm <> 'Enter a reason for marking Leave Without Pay.' then raise; end if;
  end;
  marked := (fn_record_terminal_leave(data,manager,'manager',false)#>>'{request,id}')::uuid;
  if not exists (select 1 from approval_steps where leave_request_id=marked and approver_id=manager and approver_role='manager')
    then raise exception 'Explicit manager decision was not recorded'; end if;

  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status)
    values (worker,pl,'2026-12-04','2026-12-04',1,'Employee request','pending') returning id,updated_at into pending,version;
  perform fn_review_leave_request(pending,manager,'manager',version,'rejected','Rejected',null,null,null);
  if exists(select 1 from leave_requests where employee_id=worker and start_date='2026-12-04' and status <> 'rejected')
    then raise exception 'A rejection created LWP'; end if;

  insert into leave_balances(employee_id,leave_type_id,fy_start_year,opening_balance)
    values (worker,pl,2026,1);
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status)
    values (worker,pl,'2026-12-07','2026-12-08',2,'Mixed leave','pending') returning id,updated_at into pending,version;
  data := '[{"date":"2026-12-07","days":1,"unpaid":false},{"date":"2026-12-08","days":1,"unpaid":true}]';
  begin
    perform fn_approve_mixed_leave(pending,unrelated,'manager',version,'Explicit split',data);
    raise exception 'Unassigned manager approved mixed leave';
  exception when raise_exception then
    if sqlerrm <> 'Only an assigned reviewer can mark Leave Without Pay.' then raise; end if;
  end;
  perform fn_approve_mixed_leave(pending,manager,'manager',version,'Explicit split',data);
  if not exists (select 1 from leave_requests where mixed_leave_group_id=pending and leave_type_id=lwp
    and status='approved' and total_days=1 and lwp_override_reason='Explicit split') then
    raise exception 'Explicit mixed decision did not record the unpaid date';
  end if;
end;
$$;

rollback;
