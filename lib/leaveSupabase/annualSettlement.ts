import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmployeeBalances } from './getEmployeeBalances';
import { selectAllRows } from '../attendanceExceptions';
import { reportPublicError } from '../serverErrors';

export type PostedAnnualSettlement = {
  employee_id: string;
  carry_forward_days: number;
  encashment_days: number;
  lapsed_days: number;
  employee: { full_name: string; employee_code: string; department: string; office: string };
};

export function getAnnualSettlementReportEmployees(balances: EmployeeBalances[], posted: PostedAnnualSettlement[]) {
  const employees = new Map<string, Omit<EmployeeBalances, 'SL' | 'CL' | 'PL' | 'LWP'> & {
    SL: number | null; CL: number | null; PL: number | null;
  }>(balances.map(balance => [balance.employeeId, balance]));
  for (const settlement of posted) {
    const { employee_id: id, employee } = settlement;
    if (employees.has(id)) continue;
    employees.set(id, {
      employeeId: id,
      name: employee.full_name,
      code: employee.employee_code,
      department: employee.department,
      office: employee.office,
      SL: null,
      CL: null,
      PL: null,
    });
  }
  return [...employees.values()];
}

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
      confirmed: Number(data?.confirmed ?? 0), review: Number(data?.review ?? 0),
      error: error ? reportPublicError(error, 'annual leave settlement', 'Could not settle leave for this employee.') : undefined,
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
