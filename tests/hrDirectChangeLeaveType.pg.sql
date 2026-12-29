begin;

do $$
declare
  worker uuid;
  hr uuid;
  cl uuid;
  sl uuid;
  pl uuid;
  lwp uuid;
  req uuid;
  version timestamptz;
  res jsonb;
begin
  insert into employees(employee_code,full_name,role,department,office)
    values ('HCT1','Type Change Employee','employee','QA','MUM') returning id into worker;
  insert into employees(employee_code,full_name,role,department,office)
    values ('HCT2','Type Change HR','hr_super_admin','QA','MUM') returning id into hr;
  insert into leave_types(code,display_name,annual_quota,is_directly_applicable)
    values ('CL','Casual Leave',5,true),('SL','Sick Leave',5,true),('PL','Planned Leave',18,true),('LWP','Unpaid',0,false)
    on conflict (code) do nothing;
  select id into strict cl from leave_types where code='CL';
  select id into strict sl from leave_types where code='SL';
  select id into strict pl from leave_types where code='PL';
  select id into strict lwp from leave_types where code='LWP';

  insert into leave_balances(employee_id,leave_type_id,fy_start_year,opening_balance,used)
    values (worker,cl,2026,2,1),(worker,sl,2026,0,0),(worker,pl,2026,2,0);
  insert into leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,reason,status,source,balance_allocation)
    values (worker,cl,'2026-12-10','2026-12-10',1,'Marked CL in error','approved','hr_manual','{"CL":1}'::jsonb)
    returning id,updated_at into req,version;

  -- 1. Fails cleanly when target paid balance is insufficient
  begin
    perform fn_hr_change_leave_type(req, hr, version, 'SL', 'Employee was sick');
    raise exception 'Direct type change succeeded without enough SL balance';
  exception when raise_exception then
    if sqlerrm not like 'The requested balance is short%' then raise; end if;
  end;
  if not exists(select 1 from leave_requests where id=req and leave_type_id=cl and status='approved')
    or (select used from leave_balances where employee_id=worker and leave_type_id=cl) <> 1 then
    raise exception 'Failed type change mutated the original leave or balance';
  end if;

  -- 2. CL -> SL succeeds and transfers balance atomically
  update leave_balances set opening_balance=2 where employee_id=worker and leave_type_id=sl;
  res := fn_hr_change_leave_type(req, hr, version, 'SL', 'Employee submitted medical note');
  if (res->>'previousLeaveTypeCode') <> 'CL' or (res->>'leaveTypeCode') <> 'SL'
    or not exists(select 1 from leave_requests where id=req and leave_type_id=sl and status='approved' and total_days=1 and is_lwp_override=false)
    or (select used from leave_balances where employee_id=worker and leave_type_id=cl) <> 0
    or (select used from leave_balances where employee_id=worker and leave_type_id=sl) <> 1 then
    raise exception 'CL -> SL transfer failed';
  end if;

  -- 3. SL -> LWP creates missing LWP balance row and records explicit override reason
  select updated_at into version from leave_requests where id=req;
  perform fn_hr_change_leave_type(req, hr, version, 'LWP', 'No paid leave approved');
  if not exists(select 1 from leave_requests where id=req and leave_type_id=lwp and status='approved'
      and is_lwp_override=true and lwp_override_reason='No paid leave approved')
    or (select used from leave_balances where employee_id=worker and leave_type_id=sl) <> 0
    or (select used from leave_balances where employee_id=worker and leave_type_id=lwp) <> 1 then
    raise exception 'SL -> LWP transfer failed';
  end if;

  -- 4. LWP -> PL clears override flags and debits PL
  select updated_at into version from leave_requests where id=req;
  perform fn_hr_change_leave_type(req, hr, version, 'PL', 'Approved retroactively as PL');
  if not exists(select 1 from leave_requests where id=req and leave_type_id=pl and status='approved'
      and is_lwp_override=false and lwp_override_reason is null)
    or (select used from leave_balances where employee_id=worker and leave_type_id=lwp) <> 0
    or (select used from leave_balances where employee_id=worker and leave_type_id=pl) <> 1 then
    raise exception 'LWP -> PL transfer failed';
  end if;
end;
$$;

rollback;
