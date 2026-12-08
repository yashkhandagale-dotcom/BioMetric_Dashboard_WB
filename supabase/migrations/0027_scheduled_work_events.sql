create table if not exists public.scheduled_work_events (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.employees(id),
  employee_ids uuid[] not null check (cardinality(employee_ids) > 0),
  event_type text not null check (event_type in ('meeting', 'office_trip')),
  title text not null check (length(btrim(title)) > 0),
  start_date date not null,
  end_date date not null,
  session text not null check (session in ('full', 'AM', 'PM')),
  updated_at timestamptz not null default now(),
  check (start_date <= end_date and (session = 'full' or start_date = end_date))
);

create index if not exists scheduled_work_events_dates_idx
  on public.scheduled_work_events (start_date, end_date);
create index if not exists scheduled_work_events_creator_idx
  on public.scheduled_work_events (created_by);

alter table public.scheduled_work_events enable row level security;
revoke all on public.scheduled_work_events from public, anon, authenticated;
grant all on public.scheduled_work_events to service_role;

-- Attendance readers only need coverage, never event titles or participant lists.
create or replace view public.scheduled_work_event_coverage as
select participant.employee_id, event.start_date, event.end_date, event.session
from public.scheduled_work_events event
cross join lateral unnest(event.employee_ids) as participant(employee_id);

revoke all on public.scheduled_work_event_coverage from public, anon, authenticated;
grant select on public.scheduled_work_event_coverage to service_role;
