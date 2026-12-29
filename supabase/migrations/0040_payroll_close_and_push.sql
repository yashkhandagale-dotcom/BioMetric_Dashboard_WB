begin;
create table public.payroll_closes (
  period date primary key check (extract(day from period) = 1),
  previous date references public.payroll_closes(period),
  closed_by uuid not null references public.employees(id),
  closed_at timestamptz not null default now(),
  snapshot jsonb not null,
  ledger jsonb not null,
  check (previous is null or period = (previous + interval '1 month')::date)
);
-- One opening baseline and one successor per close, including concurrent submissions.
create unique index payroll_one_baseline on public.payroll_closes ((true)) where previous is null;
create unique index payroll_one_successor on public.payroll_closes(previous);
create table public.payroll_push_keys (
  singleton boolean primary key default true check(singleton),
  public_key text not null, private_key text not null
);
create table public.payroll_subscriptions (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  endpoint text unique not null, keys jsonb not null
);
create table public.payroll_reminders (
  cycle date not null, employee_id uuid not null references public.employees(id),
  kind text not null check(kind in ('attendance','approvals','review')),
  claimed_at timestamptz not null default now(), delivered_at timestamptz,
  primary key(cycle, employee_id, kind)
);
alter table public.payroll_closes enable row level security;
alter table public.payroll_push_keys enable row level security;
alter table public.payroll_subscriptions enable row level security;
alter table public.payroll_reminders enable row level security;
revoke all on public.payroll_closes, public.payroll_push_keys, public.payroll_subscriptions, public.payroll_reminders from public, anon, authenticated, service_role;
grant select, insert on public.payroll_closes, public.payroll_push_keys to service_role;
grant select, insert, update, delete on public.payroll_subscriptions to service_role;
grant select, insert, update(delivered_at) on public.payroll_reminders to service_role;
notify pgrst, 'reload schema';
commit;
