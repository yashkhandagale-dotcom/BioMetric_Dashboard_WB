import type { SupabaseClient } from '@supabase/supabase-js';

export async function getLeaveOverlapWarning(
  db: SupabaseClient,
  employeeId: string,
  start: string,
  end: string,
  halfDaySession?: string | null,
  excludeId?: string,
): Promise<string | null> {
  let query = db.from('leave_requests')
    .select('start_date, end_date, is_half_day, half_day_session, status')
    .eq('employee_id', employeeId)
    .in('status', ['pending', 'approved', 'auto_lwp'])
    .lte('start_date', end)
    .gte('end_date', start)
    .order('start_date');
  if (excludeId) query = query.neq('id', excludeId);
  const { data, error } = await query;
  if (error) return 'Existing leave could not be checked for overlapping dates.';

  const conflicts = (data ?? []).filter((row) => !(
    halfDaySession && row.is_half_day && row.start_date === row.end_date &&
    row.half_day_session && row.half_day_session !== halfDaySession
  )).map((row) => {
    const first = row.start_date > start ? row.start_date : start;
    const last = row.end_date < end ? row.end_date : end;
    return `${first === last ? first : `${first} to ${last}`} (${row.status === 'pending' ? 'pending' : 'approved'})`;
  });
  return conflicts.length
    ? `Existing leave covers ${[...new Set(conflicts)].join(', ')}. The approver should review these dates before approving.`
    : null;
}
