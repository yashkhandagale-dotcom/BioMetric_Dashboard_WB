begin;

alter table public.statutory_leave_records
  alter column event_date drop not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.statutory_leave_records'::regclass
      and conname = 'statutory_leave_records_maternity_event_date_check'
  ) then
    alter table public.statutory_leave_records
      add constraint statutory_leave_records_maternity_event_date_check
      check (leave_category <> 'maternity' or event_date is not null);
  end if;
end $$;

do $$
declare
  employee uuid;
begin
  select id into strict employee from public.employees where employee_code = '214';

  if not exists (
    select 1 from public.statutory_leave_records
    where employee_id = employee and leave_category = 'paternity'
      and start_date = date '2026-07-29' and end_date = date '2026-08-04'
      and days_taken = 5
  ) then
    if exists (
      select 1 from public.statutory_leave_records
      where employee_id = employee and leave_category = 'paternity'
        and start_date <= date '2026-08-04' and end_date >= date '2026-07-29'
    ) then
      raise exception 'An overlapping paternity leave record needs review.';
    end if;

    insert into public.statutory_leave_records
      (employee_id, leave_category, entitled_days, days_taken, start_date, end_date)
    values (employee, 'paternity', 5, 5, date '2026-07-29', date '2026-08-04');
  end if;
end $$;

commit;

select e.employee_code, s.leave_category, s.start_date, s.end_date, s.days_taken
from public.statutory_leave_records s
join public.employees e on e.id = s.employee_id
where e.employee_code = '214' and s.leave_category = 'paternity'
  and s.start_date = date '2026-07-29' and s.end_date = date '2026-08-04';
