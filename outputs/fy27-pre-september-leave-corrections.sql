begin;
set local lock_timeout = '10s';
lock table public.leave_requests, public.leave_balances, public.balance_transactions in share row exclusive mode;

create temporary table historical_leave_input on commit drop as select $historical${"rows":[{"code":"149","date":"2026-08-17","employee_id":"aa9402a7-2a00-463f-bd6c-43a8710e9a02","type":"CL","days":1,"session":null,"old":null},{"code":"207","date":"2026-06-26","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","type":"CL","days":0.5,"session":"PM","old":{"id":"91fbd015-f30e-4468-82f3-9fc6dc311f09","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","start_date":"2026-06-26","end_date":"2026-06-26","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":1}},{"code":"207","date":"2026-07-10","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","type":"CL","days":0.5,"session":"PM","old":{"id":"57c7584d-b74d-4d88-83a4-0c9f9ea9981a","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","start_date":"2026-07-10","end_date":"2026-07-10","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":1}},{"code":"207","date":"2026-08-07","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","type":"CL","days":0.5,"session":"PM","old":{"id":"2b6ad841-b9b4-444b-a24a-61cd9be585b1","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","start_date":"2026-08-07","end_date":"2026-08-07","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":1}},{"code":"207","date":"2026-08-28","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","type":"CL","days":0.5,"session":"PM","old":{"id":"794befb3-a9b0-4d09-9cf4-01075b546b53","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","start_date":"2026-08-28","end_date":"2026-08-28","is_half_day":true,"half_day_session":null,"total_days":0.5,"status":"approved","balance_allocation":null,"leave_types":{"code":"LWP"},"delta":0}},{"code":"218","date":"2026-08-28","employee_id":"8508c1ae-5c1e-40d2-8012-4143939e2ae1","type":"CL","days":0.5,"session":"PM","old":null},{"code":"239","date":"2026-03-25","employee_id":"dffd8bed-b5b0-47b1-bca7-0040624b9658","type":"SL","days":0.5,"session":"AM","old":{"id":"b9a7e888-51ae-4e6f-b534-3298d84a3ee5","employee_id":"dffd8bed-b5b0-47b1-bca7-0040624b9658","start_date":"2026-03-25","end_date":"2026-03-25","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"SL"},"delta":1}},{"code":"247","date":"2026-04-22","employee_id":"bf9ee432-8e28-4e87-b60d-85ea8bb5a1e6","type":"PL","days":0.5,"session":"PM","old":{"id":"d9c1e477-8c7f-4077-8b74-5d8b10115e3c","employee_id":"bf9ee432-8e28-4e87-b60d-85ea8bb5a1e6","start_date":"2026-04-22","end_date":"2026-04-22","is_half_day":false,"half_day_session":null,"total_days":1,"status":"pending","balance_allocation":null,"leave_types":{"code":"PL"},"delta":0}},{"code":"262","date":"2026-04-20","employee_id":"e0725550-b0ff-451d-8c5e-bf86af715c81","type":"CL","days":1,"session":null,"old":{"id":"98b74c64-13f0-4c40-b8df-ccb02977f055","employee_id":"e0725550-b0ff-451d-8c5e-bf86af715c81","start_date":"2026-04-20","end_date":"2026-04-20","is_half_day":true,"half_day_session":null,"total_days":0.5,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":0.5}},{"code":"262","date":"2026-08-18","employee_id":"e0725550-b0ff-451d-8c5e-bf86af715c81","type":"CL","days":1,"session":null,"old":{"id":"0efd5cbd-6106-4b57-8fed-7e685f7f9b0d","employee_id":"e0725550-b0ff-451d-8c5e-bf86af715c81","start_date":"2026-08-18","end_date":"2026-08-18","is_half_day":true,"half_day_session":null,"total_days":0.5,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":0.5}},{"code":"262","date":"2026-08-28","employee_id":"e0725550-b0ff-451d-8c5e-bf86af715c81","type":"CL","days":0.5,"session":"PM","old":null},{"code":"286","date":"2026-05-07","employee_id":"d25dad04-f813-4bd3-9bca-5db9cc602c72","type":"SL","days":1,"session":null,"old":null},{"code":"303","date":"2026-07-31","employee_id":"bc2f6c76-c95c-4e16-b519-67227f31140e","type":"CL","days":0.5,"session":"PM","old":{"id":"bf8724d7-56ad-4e20-947f-227e46073a66","employee_id":"bc2f6c76-c95c-4e16-b519-67227f31140e","start_date":"2026-07-31","end_date":"2026-07-31","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":1}},{"code":"303","date":"2026-08-05","employee_id":"bc2f6c76-c95c-4e16-b519-67227f31140e","type":"CL","days":0.5,"session":"PM","old":{"id":"ca9ffb77-14ab-45ea-89a3-371f5852fc88","employee_id":"bc2f6c76-c95c-4e16-b519-67227f31140e","start_date":"2026-08-05","end_date":"2026-08-05","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":1}},{"code":"303","date":"2026-08-11","employee_id":"bc2f6c76-c95c-4e16-b519-67227f31140e","type":"SL","days":0.5,"session":"AM","other":{"id":"abba3377-3f30-4ea8-bfdb-441ca0da8e1f","employee_id":"bc2f6c76-c95c-4e16-b519-67227f31140e","start_date":"2026-08-11","end_date":"2026-08-11","is_half_day":true,"half_day_session":null,"total_days":0.5,"status":"approved","balance_allocation":null,"leave_types":{"code":"LWP"}}},{"code":"305","date":"2026-06-17","employee_id":"ed8cca2a-05b8-4122-8bfd-ba8ee9255f9e","type":"CL","days":1,"session":null,"old":{"id":"0a21fc5f-20a5-4d6c-bef8-7844f81bce4b","employee_id":"ed8cca2a-05b8-4122-8bfd-ba8ee9255f9e","start_date":"2026-06-17","end_date":"2026-06-17","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"PL"},"delta":1}},{"code":"309","date":"2026-08-27","employee_id":"851218ba-85d3-41da-9fec-de931005bae0","type":"REMOVE","days":0,"session":null,"old":{"id":"1538ac9f-df74-48d2-8eac-eb7c55b7cb8c","employee_id":"851218ba-85d3-41da-9fec-de931005bae0","start_date":"2026-08-27","end_date":"2026-08-27","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"PL"},"delta":1}},{"code":"309","date":"2026-08-28","employee_id":"851218ba-85d3-41da-9fec-de931005bae0","type":"PL","days":1,"session":null,"old":{"id":"34fba9c1-8e59-4dde-a6cb-e37079319155","employee_id":"851218ba-85d3-41da-9fec-de931005bae0","start_date":"2026-08-28","end_date":"2026-08-28","is_half_day":true,"half_day_session":null,"total_days":0.5,"status":"approved","balance_allocation":null,"leave_types":{"code":"PL"},"delta":0.5}},{"code":"316","date":"2026-07-22","employee_id":"4c82da41-6602-4298-b7f3-0d95d1a59b1d","type":"SL","days":1,"session":null,"old":{"id":"8a9777b2-846e-4bed-8f7d-b09b21d5ee12","employee_id":"4c82da41-6602-4298-b7f3-0d95d1a59b1d","start_date":"2026-07-22","end_date":"2026-07-22","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"PL"},"delta":1}},{"code":"321","date":"2026-08-27","employee_id":"f11f88e1-168a-4ae2-a2f6-1227796883ad","type":"SL","days":1,"session":null,"old":null},{"code":"322","date":"2026-08-26","employee_id":"fbb549cc-9bc6-4f64-9f56-77270674b934","type":"PL","days":1,"session":null,"old":null},{"code":"322","date":"2026-08-27","employee_id":"fbb549cc-9bc6-4f64-9f56-77270674b934","type":"PL","days":1,"session":null,"old":null},{"code":"322","date":"2026-08-28","employee_id":"fbb549cc-9bc6-4f64-9f56-77270674b934","type":"PL","days":1,"session":null,"old":null},{"code":"322","date":"2026-08-31","employee_id":"fbb549cc-9bc6-4f64-9f56-77270674b934","type":"PL","days":1,"session":null,"old":null},{"code":"340","date":"2026-08-06","employee_id":"f481ee65-ef04-4b0d-99df-c1ff7fa91795","type":"CL","days":0.5,"session":"PM","old":{"id":"9b12e315-a28e-4cd7-932f-305acf43611c","employee_id":"f481ee65-ef04-4b0d-99df-c1ff7fa91795","start_date":"2026-08-06","end_date":"2026-08-06","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":1}},{"code":"340","date":"2026-08-21","employee_id":"f481ee65-ef04-4b0d-99df-c1ff7fa91795","type":"CL","days":0.5,"session":"PM","old":{"id":"ad7d49dc-1f6c-4211-877a-4f94dc949ec1","employee_id":"f481ee65-ef04-4b0d-99df-c1ff7fa91795","start_date":"2026-08-21","end_date":"2026-08-21","is_half_day":false,"half_day_session":null,"total_days":1,"status":"approved","balance_allocation":null,"leave_types":{"code":"CL"},"delta":1}},{"code":"369","date":"2026-08-26","employee_id":"916e78d5-b7fe-453d-ad61-5f4b2d18ef2b","type":"LWP","days":0.5,"session":"PM","old":null},{"code":"369","date":"2026-08-31","employee_id":"916e78d5-b7fe-453d-ad61-5f4b2d18ef2b","type":"LWP","days":0.5,"session":"PM","old":null},{"code":"370","date":"2026-08-25","employee_id":"2a23c0d6-5449-47f8-aa12-70d2bf6244a0","type":"LWP","days":1,"session":null,"old":null}],"balances":[{"id":"12896187-28be-435b-947a-81e4f8addee0","employee_id":"8508c1ae-5c1e-40d2-8012-4143939e2ae1","leave_type_id":"3d1b0236-e471-4f59-a512-ac51c02b8a44","used":0,"closing_balance":4.5,"leave_types":{"code":"CL"}},{"id":"124e1b2b-0f3e-4392-ac79-e48748390506","employee_id":"916e78d5-b7fe-453d-ad61-5f4b2d18ef2b","leave_type_id":"428b9239-0dfb-4f83-a56d-91b301a612c1","used":0.5,"closing_balance":-0.5,"leave_types":{"code":"LWP"}},{"id":"8fdd8de2-1fe1-4620-8024-3e70d69bd5ea","employee_id":"bc2f6c76-c95c-4e16-b519-67227f31140e","leave_type_id":"69210a55-d4ba-4b68-9360-f7e2e46dd542","used":4.5,"closing_balance":0,"leave_types":{"code":"SL"}},{"id":"b56387c5-9e35-47bb-aeea-55516db56e0d","employee_id":"4c82da41-6602-4298-b7f3-0d95d1a59b1d","leave_type_id":"8079a6e4-60b3-40d1-bdcd-1add5cac720c","used":13,"closing_balance":6,"leave_types":{"code":"PL"}},{"id":"56bf07d2-21fe-40a7-9869-87c828d76982","employee_id":"851218ba-85d3-41da-9fec-de931005bae0","leave_type_id":"8079a6e4-60b3-40d1-bdcd-1add5cac720c","used":14,"closing_balance":4.5,"leave_types":{"code":"PL"}},{"id":"4c7bd368-b6cd-41df-825b-305db85e52b7","employee_id":"4c82da41-6602-4298-b7f3-0d95d1a59b1d","leave_type_id":"69210a55-d4ba-4b68-9360-f7e2e46dd542","used":3,"closing_balance":1,"leave_types":{"code":"SL"}},{"id":"4d75172b-8ff7-4a0b-8eed-b37d571efc84","employee_id":"bc2f6c76-c95c-4e16-b519-67227f31140e","leave_type_id":"3d1b0236-e471-4f59-a512-ac51c02b8a44","used":6,"closing_balance":0,"leave_types":{"code":"CL"}},{"id":"e5b40519-013a-4ec1-900e-edbfa4f7c7bf","employee_id":"aa9402a7-2a00-463f-bd6c-43a8710e9a02","leave_type_id":"3d1b0236-e471-4f59-a512-ac51c02b8a44","used":4,"closing_balance":0,"leave_types":{"code":"CL"}},{"id":"32a4d9df-0ae0-44f5-808c-3d84e1c74ba9","employee_id":"bf9ee432-8e28-4e87-b60d-85ea8bb5a1e6","leave_type_id":"8079a6e4-60b3-40d1-bdcd-1add5cac720c","used":11,"closing_balance":1,"leave_types":{"code":"PL"}},{"id":"5997c71f-8b30-4cd0-aee5-5c3669ca51e8","employee_id":"d25dad04-f813-4bd3-9bca-5db9cc602c72","leave_type_id":"69210a55-d4ba-4b68-9360-f7e2e46dd542","used":4,"closing_balance":1,"leave_types":{"code":"SL"}},{"id":"4fd3689d-9ee9-4cb5-a54f-8f7e627c6efd","employee_id":"dffd8bed-b5b0-47b1-bca7-0040624b9658","leave_type_id":"69210a55-d4ba-4b68-9360-f7e2e46dd542","used":5.5,"closing_balance":0,"leave_types":{"code":"SL"}},{"id":"541a453c-b9a1-415c-b37b-4d4fef8a639b","employee_id":"e3213fdf-6d42-42ff-ad11-6700d39b9f05","leave_type_id":"3d1b0236-e471-4f59-a512-ac51c02b8a44","used":6,"closing_balance":0,"leave_types":{"code":"CL"}},{"id":"e7636df8-2d11-4982-b192-f3768397e0c6","employee_id":"ed8cca2a-05b8-4122-8bfd-ba8ee9255f9e","leave_type_id":"3d1b0236-e471-4f59-a512-ac51c02b8a44","used":3.5,"closing_balance":0.5,"leave_types":{"code":"CL"}},{"id":"a6412ffc-0d2a-4b5e-9159-c74c03db7743","employee_id":"ed8cca2a-05b8-4122-8bfd-ba8ee9255f9e","leave_type_id":"8079a6e4-60b3-40d1-bdcd-1add5cac720c","used":13,"closing_balance":0,"leave_types":{"code":"PL"}},{"id":"95768b98-af53-4e21-9f1b-63a46378fa99","employee_id":"f11f88e1-168a-4ae2-a2f6-1227796883ad","leave_type_id":"69210a55-d4ba-4b68-9360-f7e2e46dd542","used":2,"closing_balance":2,"leave_types":{"code":"SL"}},{"id":"1f65b41b-d985-4c1c-b0b8-758c65da8327","employee_id":"fbb549cc-9bc6-4f64-9f56-77270674b934","leave_type_id":"8079a6e4-60b3-40d1-bdcd-1add5cac720c","used":16,"closing_balance":0,"leave_types":{"code":"PL"}},{"id":"ba386945-6706-461a-9955-7728fcc05b33","employee_id":"e0725550-b0ff-451d-8c5e-bf86af715c81","leave_type_id":"3d1b0236-e471-4f59-a512-ac51c02b8a44","used":4,"closing_balance":0.5,"leave_types":{"code":"CL"}},{"id":"7fc4d3ae-5a70-4549-afed-88905d191c30","employee_id":"f481ee65-ef04-4b0d-99df-c1ff7fa91795","leave_type_id":"3d1b0236-e471-4f59-a512-ac51c02b8a44","used":3,"closing_balance":3,"leave_types":{"code":"CL"}}]}$historical$::jsonb as data;
create temporary table historical_leave_results (action text, records integer, days numeric) on commit drop;

do $fix$
declare
  batch jsonb := (select data from historical_leave_input);
  item record;
  old_request public.leave_requests%rowtype;
  existing_half public.leave_requests%rowtype;
  balance public.leave_balances%rowtype;
  leave_type uuid;
  request_id uuid;
  old_id uuid;
  old_debit numeric;
  use_delta numeric;
  prescribed numeric;
  note_text constant text := 'FY27 HR tracker historical corrections through August 2026';
begin
  if exists (select 1 from public.balance_transactions where note = note_text || ': preserve reconciled closing balance') then
    insert into historical_leave_results values ('batch already applied', 29, null);
    return;
  end if;
  if jsonb_array_length(batch->'rows') <> 29 then raise exception 'Unexpected batch size.'; end if;

  for item in select * from jsonb_to_recordset(batch->'balances') as x(id uuid, used numeric, closing_balance numeric)
  loop
    select * into strict balance from public.leave_balances where id=item.id for update;
    if balance.used is distinct from item.used or balance.closing_balance is distinct from item.closing_balance then
      raise exception 'A live balance changed since the historical review (balance %).', item.id;
    end if;
  end loop;

  for item in
    select * from jsonb_to_recordset(batch->'rows')
      as x(code text, date date, employee_id uuid, type text, days numeric, session text, old jsonb, other jsonb)
    order by date, code
  loop
    if not exists (select 1 from public.employees e where e.id=item.employee_id and e.employee_code=item.code
      and e.is_deleted is not true and e.employment_status<>'exited') then
      raise exception 'Employee record changed for %.', item.code;
    end if;
    old_id := (item.old->>'id')::uuid;
    if old_id is not null then
      select * into strict old_request from public.leave_requests where id=old_id for update;
      if old_request.employee_id<>item.employee_id or old_request.start_date<>item.date or old_request.end_date<>item.date
        or old_request.status<>item.old->>'status' or old_request.total_days<>(item.old->>'total_days')::numeric
        or old_request.leave_type_id<>(select id from public.leave_types where code=item.old->'leave_types'->>'code')
        or old_request.balance_allocation is distinct from nullif(item.old->'balance_allocation','null'::jsonb)
        or old_request.half_day_session is distinct from item.old->>'half_day_session' then
        raise exception 'The existing request changed for % on %.',item.code,item.date;
      end if;
      select -coalesce(sum(tx.delta),0) into old_debit
      from public.balance_transactions tx where tx.reference_id=old_id;
      if old_debit<>(item.old->>'delta')::numeric then
        raise exception 'The existing request debit changed for % on %.',item.code,item.date;
      end if;
      if old_debit>0 then
        select * into strict balance from public.leave_balances
          where employee_id=item.employee_id and leave_type_id=old_request.leave_type_id and fy_start_year=2026 for update;
        if balance.used<old_debit then raise exception 'Cannot reverse original usage for % on %.',item.code,item.date;end if;
        update public.leave_balances set used=used-old_debit,updated_at=now() where id=balance.id;
        insert into public.balance_transactions(leave_balance_id,delta,reason,reference_id,note)
        values(balance.id,old_debit,'leave_cancelled',old_id,note_text || ': reverse original charge');
      end if;
    end if;

    if item.other is not null and item.other <> 'null'::jsonb then
      select * into strict existing_half from public.leave_requests where id=(item.other->>'id')::uuid for update;
      if existing_half.employee_id<>item.employee_id or existing_half.start_date<>item.date or existing_half.end_date<>item.date
        or existing_half.status<>'approved' or not existing_half.is_half_day or existing_half.total_days<>0.5
        or existing_half.leave_type_id<>(select id from public.leave_types where code='LWP')
        or existing_half.half_day_session not in ('PM') then
        raise exception 'The existing LWP half changed for % on %.',item.code,item.date;
      end if;
      update public.leave_requests set half_day_session='PM',updated_at=now() where id=existing_half.id and half_day_session is null;
    end if;

    if exists (select 1 from public.leave_requests r where r.employee_id=item.employee_id
      and item.date between r.start_date and r.end_date and r.status in ('pending','approved','auto_lwp')
      and r.id is distinct from old_id and r.id is distinct from (item.other->>'id')::uuid) then
      raise exception 'Unexpected leave overlap for % on %.', item.code,item.date;
    end if;

    if item.type='REMOVE' then
      update public.leave_requests set status='cancelled',correction_reason=note_text,corrected_at=now(),updated_at=now() where id=old_id;
      update public.attendance_exceptions set resolution='pending', leave_request_id=null, resolution_note=null,
        resolved_at=null,resolved_by=null,updated_at=now()
      where leave_request_id=old_id and resolution='leave_recorded';
      insert into historical_leave_results values ('reversed extra leave',1,old_request.total_days);
      continue;
    end if;

    select id into strict leave_type from public.leave_types where code=item.type;
    if item.type='LWP' and not exists(select 1 from public.leave_balances
      where employee_id=item.employee_id and leave_type_id=leave_type and fy_start_year=2026) then
      insert into public.leave_balances(employee_id,leave_type_id,fy_start_year,opening_balance)
      values(item.employee_id,leave_type,2026,0);
    end if;
    select * into strict balance from public.leave_balances
      where employee_id=item.employee_id and leave_type_id=leave_type and fy_start_year=2026 for update;

    if old_id is not null then
      update public.leave_requests set leave_type_id=leave_type,total_days=item.days,is_half_day=item.days=0.5,
        half_day_session=item.session,status='approved',
        is_lwp_override=false,lwp_override_reason=null,
        balance_allocation=case when item.type<>'LWP' then jsonb_build_object(item.type,item.days) end,
        attendance_original_days=item.days,correction_reason=note_text,corrected_at=now(),updated_at=now()
      where id=old_id returning id into request_id;
      insert into historical_leave_results values ('corrected existing leave',1,item.days);
    else
      insert into public.leave_requests(employee_id,leave_type_id,start_date,end_date,total_days,is_half_day,
        half_day_session,status,source,reason,balance_allocation,attendance_original_days)
      values(item.employee_id,leave_type,item.date,item.date,item.days,item.days=0.5,item.session,'approved','hr_manual',
        note_text,case when item.type<>'LWP' then jsonb_build_object(item.type,item.days) end,item.days)
      returning id into request_id;
      insert into historical_leave_results values ('recorded missing leave',1,item.days);
    end if;
    update public.leave_balances set used=used+item.days,updated_at=now() where id=balance.id;
    insert into public.balance_transactions(leave_balance_id,delta,reason,reference_id,note)
    values(balance.id,-item.days,'leave_approved',request_id,note_text || ': corrected charge');
  end loop;

  for item in select * from jsonb_to_recordset(batch->'balances') as x(id uuid, used numeric, closing_balance numeric, leave_types jsonb)
  loop
    if item.leave_types->>'code'='LWP' then continue; end if;
    select * into strict balance from public.leave_balances where id=item.id for update;
    prescribed := item.closing_balance-balance.closing_balance;
    use_delta := balance.used-item.used;
    if prescribed <> use_delta then raise exception 'Unexpected movement in paid balance %.',item.id;end if;
    if prescribed <> 0 then
      update public.leave_balances set manual_adjustment=manual_adjustment+prescribed,updated_at=now() where id=balance.id;
      insert into public.balance_transactions(leave_balance_id,delta,reason,note)
      values(balance.id,prescribed,'hr_manual_adjustment',note_text || ': preserve reconciled closing balance');
      insert into historical_leave_results values ('reconciled paid balance',1,prescribed);
    end if;
  end loop;
end;
$fix$;

select action,sum(records) as records,sum(days) as days from historical_leave_results group by action order by action;
commit;
