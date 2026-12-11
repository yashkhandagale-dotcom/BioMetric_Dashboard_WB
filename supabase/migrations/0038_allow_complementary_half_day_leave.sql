-- Some installations use a same-period uniqueness rule which predates
-- separate AM/PM requests. Keep its existing keys and active-status scope.
do $$
declare
  old_index oid := to_regclass('public.leave_requests_no_dup_period');
  key_columns text;
  row_predicate text;
  constraint_name text;
  table_id oid := 'public.leave_requests'::regclass;
begin
  if old_index is null then return; end if;

  select string_agg(pg_get_indexdef(i.indexrelid, key_no, true), ', ' order by key_no),
         pg_get_expr(i.indpred, i.indrelid)
  into key_columns, row_predicate
  from pg_index i cross join lateral generate_series(1, i.indnkeyatts) as keys(key_no)
  where i.indexrelid = old_index and i.indrelid = table_id and i.indisunique
  group by pg_get_expr(i.indpred, i.indrelid);

  if key_columns is null then
    raise exception 'Could not identify the existing leave period uniqueness rule.';
  end if;
  if position('half_day_session' in key_columns) > 0 then return; end if;

  execute format(
    'create unique index leave_requests_no_dup_period_by_session on public.leave_requests (%s, (case when is_half_day then coalesce(half_day_session, ''unknown'') else ''full'' end))%s',
    key_columns, case when row_predicate is null then '' else ' where ' || row_predicate end
  );

  select conname into constraint_name from pg_constraint
    where conindid = old_index and conrelid = table_id and contype = 'u';
  if constraint_name is null then
    drop index public.leave_requests_no_dup_period;
  else
    execute format('alter table public.leave_requests drop constraint %I', constraint_name);
  end if;
  alter index public.leave_requests_no_dup_period_by_session rename to leave_requests_no_dup_period;
end;
$$;
