import type { SupabaseClient } from '@supabase/supabase-js';
import { selectAllRows } from '../attendanceExceptions';
import type { WorkforceEvent, WorkforceEventType } from '../types';

interface WorkforceEventRow {
  event_type: WorkforceEventType;
  event_date: string;
  note: string | null;
  employee: { employee_code: string; office: string };
}

export async function getDashboardWorkforceEvents(supabase: SupabaseClient, start: string, end: string) {
  const { data, error } = await selectAllRows<WorkforceEventRow>((from, to) => supabase
    .from('workforce_events')
    .select('event_type,event_date,note,employee:employees!workforce_events_employee_id_fkey!inner(employee_code,office)')
    .gte('event_date', start)
    .lte('event_date', end)
    .order('id')
    .range(from, to)
    .returns<WorkforceEventRow[]>());

  const events: WorkforceEvent[] = [];
  if (error) return { events, error };

  const seen = new Set<string>();
  for (const row of data) {
    const { employee_code, office } = row.employee;
    const key = `${employee_code}_${row.event_date}_${row.event_type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push({
      employeeCode: employee_code,
      officeCode: office,
      date: row.event_date,
      eventType: row.event_type,
      note: row.note ?? undefined,
    });
  }

  return { events, error: null };
}
