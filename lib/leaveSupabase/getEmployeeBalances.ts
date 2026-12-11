import { ADMINISTRATIVE_EMPLOYEE_CODE } from '../adminAccount';
import type { SupabaseClient } from '@supabase/supabase-js';
import { selectAllRows } from '../attendanceExceptions';
import { getIndiaLeaveFY } from './fyHelpers';
import { getLwpDaysForEmployees } from './lwpDayCount';

// Single source of truth for "pivot leave_balances into one row per
// employee with SL/CL/PL/LWP columns".
//
// SL / CL / PL are balance-based and come from leave_balances.
//
// LWP is NOT balance-based in this system. LWP usage is calculated
// directly from approved leave_requests because LWP does not have
// a leave_balances row.

export type EmployeeBalances = {
  employeeId: string;
  name: string;
  code: string;
  department: string;
  office: string;
  SL: number;
  CL: number;
  PL: number;
  LWP: number;
};

type BalanceRow = {
  employee_id: string;
  closing_balance: number;
  leave_types: { code: string }[] | { code: string } | null;
  employees: {
    full_name: string;
    employee_code: string;
    department: string;
    office: string;
  } | null;
};

function getLeaveTypeCode(
  leaveTypes: BalanceRow['leave_types']
): string | null {
  if (!leaveTypes) return null;

  if (Array.isArray(leaveTypes)) {
    return leaveTypes[0]?.code ?? null;
  }

  return leaveTypes.code;
}

// ---------------------------------------------------------------------
// Employee Overview
//
// SL / CL / PL come from leave_balances.
// LWP is calculated from approved leave_requests.
// ---------------------------------------------------------------------

async function getLeaveYearLwp(supabase: SupabaseClient, employeeIds: string[], fy: number) {
  const totals = new Map<string, number>();
  for (let offset = 0; offset < employeeIds.length; offset += 100) {
    const { countMap, error } = await getLwpDaysForEmployees(
      supabase, employeeIds.slice(offset, offset + 100), fy + '-03-25', (fy + 1) + '-03-24',
    );
    if (error) return { totals, error };
    for (const [id, days] of countMap) totals.set(id, days);
  }
  return { totals, error: null };
}

export async function getEmployeeBalancesByFY(
  supabase: SupabaseClient,
  fyStartYear: number = getIndiaLeaveFY(),
  employeeId?: string,
  { includeLwp = true }: { includeLwp?: boolean } = {},
): Promise<{
  rows: EmployeeBalances[];
  error: { message: string } | null;
}> {
  const { data: balances, error } = await selectAllRows<BalanceRow>((from, to) => {
    let query = supabase
      .from('leave_balances')
      .select(
        `
        employee_id,
        closing_balance,
        leave_types ( code ),
        employees (
          full_name,
          employee_code,
          department,
          office,
          is_deleted,
          employment_status
        )
      `
      )
      .eq('fy_start_year', fyStartYear);

    if (employeeId) {
      query = query.eq('employee_id', employeeId);
    }
    return query.order('id').range(from, to).returns<BalanceRow[]>();
  });

  if (error) {
    return {
      rows: [],
      error: { message: error.message },
    };
  }

  // ---------------------------------------------------------------
  // First build the employee map from leave_balances.
  // ---------------------------------------------------------------

  const byEmployee = new Map<string, EmployeeBalances>();

  for (const row of balances ?? []) {
    if (!row.employees || !row.leave_types) continue;
    if ((row.employees as any).is_deleted) continue;
    if ((row.employees as any).employment_status === 'exited') continue;
    const name = (row.employees.full_name || '').trim();
    const empCode = (row.employees.employee_code || '').trim();
    if (empCode === ADMINISTRATIVE_EMPLOYEE_CODE) continue;
    if (!name || name.toLowerCase() === empCode.toLowerCase() || !/[a-zA-Z]/.test(name)) continue;

    const key = row.employee_id;

    if (!byEmployee.has(key)) {
      byEmployee.set(key, {
        employeeId: row.employee_id,
        name: row.employees.full_name,
        code: row.employees.employee_code,
        department: row.employees.department,
        office: row.employees.office,
        SL: 0,
        CL: 0,
        PL: 0,
        LWP: 0,
      });
    }

    const entry = byEmployee.get(key)!;
    const code = getLeaveTypeCode(row.leave_types);

    if (
      code === 'SL' ||
      code === 'CL' ||
      code === 'PL' ||
      code === 'LWP'
    ) {
      entry[code] = Number(row.closing_balance ?? 0);
    }
  }

  // ---------------------------------------------------------------
  // LWP does not use leave_balances.
  //
  // Calculate approved LWP directly from leave_requests.
  // ---------------------------------------------------------------

  if (includeLwp) {
    const { totals, error: lwpError } = await getLeaveYearLwp(supabase, [...byEmployee.keys()], fyStartYear);
    if (lwpError) return { rows: [], error: { message: lwpError } };
    for (const [id, days] of totals) byEmployee.get(id)!.LWP = days;
  }

  return {
    rows: Array.from(byEmployee.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    ),
    error: null,
  };
}

// ---------------------------------------------------------------------
// A3 — Leave Balance Cards
//
// SL / CL / PL:
//   entitled = opening + accrued + manual adjustment
//   used      = leave_balances.used
//   remaining = leave_balances.closing_balance
//
// LWP:
//   entitled = 0
//   used      = SUM(approved leave_requests.total_days)
//   remaining = 0
//
// LWP intentionally does NOT require a leave_balances row.
// ---------------------------------------------------------------------

export type LeaveBalanceBreakdown = {
  code: 'SL' | 'CL' | 'PL' | 'LWP';
  label: string;
  entitled: number;
  used: number;
  remaining: number;
};

type BreakdownRow = {
  opening_balance: number;
  accrued: number;
  used: number;
  manual_adjustment: number;
  closing_balance: number;
  leave_types:
    | {
        code: string;
        display_name: string;
      }[]
    | {
        code: string;
        display_name: string;
      }
    | null;
};

function getBreakdownLeaveType(
  leaveTypes: BreakdownRow['leave_types']
): {
  code: string;
  display_name: string;
} | null {
  if (!leaveTypes) return null;

  if (Array.isArray(leaveTypes)) {
    return leaveTypes[0] ?? null;
  }

  return leaveTypes;
}

export async function getEmployeeBalanceBreakdown(
  supabase: SupabaseClient,
  employeeId: string,
  fyStartYear: number = getIndiaLeaveFY()
): Promise<{
  rows: LeaveBalanceBreakdown[];
  error: { message: string } | null;
}> {
  // ---------------------------------------------------------------
  // Normal balance-based leaves: SL / CL / PL
  // ---------------------------------------------------------------

  const { data, error } = await selectAllRows<BreakdownRow>((from, to) => supabase
    .from('leave_balances')
    .select(
      `
      opening_balance,
      accrued,
      used,
      manual_adjustment,
      closing_balance,
      leave_types (
        code,
        display_name
      )
    `
    )
    .eq('employee_id', employeeId)
    .eq('fy_start_year', fyStartYear)
    .order('id').range(from, to).returns<BreakdownRow[]>());

  if (error) {
    return {
      rows: [],
      error: { message: error.message },
    };
  }

  const rows: LeaveBalanceBreakdown[] = [];

  for (const r of data ?? []) {
    const leaveType = getBreakdownLeaveType(r.leave_types);

    if (!leaveType) continue;

    const code = leaveType.code as
      | 'SL'
      | 'CL'
      | 'PL'
      | 'LWP';

    // LWP is handled separately below.
    if (code === 'LWP') continue;

    rows.push({
      code,
      label: leaveType.display_name,
      entitled:
        Number(r.opening_balance ?? 0) +
        Number(r.accrued ?? 0) +
        Number(r.manual_adjustment ?? 0),
      used: Number(r.used ?? 0),
      remaining: Number(r.closing_balance ?? 0),
    });
  }

  // ---------------------------------------------------------------
  // LWP
  //
  // Do NOT look for an LWP balance row.
  // Read approved LWP directly from leave_requests.
  // ---------------------------------------------------------------

  const { totals, error: lwpError } = await getLeaveYearLwp(supabase, [employeeId], fyStartYear);
  if (lwpError) return { rows, error: { message: lwpError } };
  const lwpUsed = totals.get(employeeId) ?? 0;

  // Only show an LWP row when the employee has actually used LWP.
  if (lwpUsed > 0) {
    rows.push({
      code: 'LWP',
      label: 'Leave Without Pay',
      entitled: 0,
      used: lwpUsed,
      remaining: 0,
    });
  }

  // Keep the original ordering.
  rows.sort(
    (a, b) =>
      ['PL', 'CL', 'SL', 'LWP'].indexOf(a.code) -
      ['PL', 'CL', 'SL', 'LWP'].indexOf(b.code)
  );

  return {
    rows,
    error: null,
  };
}
