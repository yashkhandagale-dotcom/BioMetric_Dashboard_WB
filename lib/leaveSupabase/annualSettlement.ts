import type { SupabaseClient } from '@supabase/supabase-js';
import { selectAllRows } from '../attendanceExceptions';

export async function settleAnnualLeave(
  service: SupabaseClient,
  oldFyStartYear: number,
  asOf: Date,
  employeeIds?: string[],
) {
  const ids = employeeIds ?? (await listEmployees(service));
  const results: {
    employeeId: string; success: boolean; posted: boolean; confirmed: number; review: number; error?: string;
  }[] = [];

  for (const employeeId of new Set(ids)) {
    const { data, error } = await service.rpc('fn_settle_leave_cycle', {
      p_employee: employeeId, p_old_year: oldFyStartYear, p_as_of: asOf.toISOString(),
    });
    results.push({
      employeeId, success: !error, posted: data?.posted === true,
      confirmed: Number(data?.confirmed ?? 0), review: Number(data?.review ?? 0), error: error?.message,
    });
  }
  return results;
}

async function listEmployees(service: SupabaseClient): Promise<string[]> {
  const { data, error } = await selectAllRows<{ id: string }>((from, to) =>
    service.from('employees').select('id').eq('is_deleted', false).neq('employment_status', 'exited')
      .order('id').range(from, to));
  if (error) throw new Error(error.message);
  return (data ?? []).map(({ id }) => id);
}
