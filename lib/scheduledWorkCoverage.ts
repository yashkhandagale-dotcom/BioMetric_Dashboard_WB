import type { SupabaseClient } from '@supabase/supabase-js';
import { timeToMins } from './hoursCalc';

export type ScheduledSession = 'full' | 'AM' | 'PM';
export type ScheduledCoverage = { employee_id: string; start_date: string; end_date: string; session: ScheduledSession };

export async function loadScheduledCoverage(db: SupabaseClient, start: string, end: string, employeeId?: string) {
  const rows: ScheduledCoverage[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const query = db.from('scheduled_work_event_coverage').select('employee_id, start_date, end_date, session')
      .lte('start_date', end).gte('end_date', start);
    if (employeeId) query.eq('employee_id', employeeId);
    const { data, error } = await query.order('employee_id').order('start_date').order('end_date').order('session')
      .range(offset, offset + pageSize - 1).returns<ScheduledCoverage[]>();
    if (error) return { rows, error: ['42P01', 'PGRST205'].includes(error.code) ? null : error };
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < pageSize) return { rows, error: null };
  }
}

export function workingHalfHasPunches(session: 'AM' | 'PM', inTime?: string | null, outTime?: string | null) {
  const start = timeToMins(inTime);
  const end = timeToMins(outTime);
  if (start < 0 || end <= start) return false;
  return session === 'AM' ? start >= 14 * 60 : end <= 13 * 60;
}

export function scheduledSessionForDate(rows: Pick<ScheduledCoverage, 'start_date' | 'end_date' | 'session'>[], date: string): ScheduledSession | null {
  const sessions = new Set(rows.filter((row) => row.start_date <= date && row.end_date >= date).map((row) => row.session));
  if (sessions.has('full') || (sessions.has('AM') && sessions.has('PM'))) return 'full';
  return sessions.has('AM') ? 'AM' : sessions.has('PM') ? 'PM' : null;
}
