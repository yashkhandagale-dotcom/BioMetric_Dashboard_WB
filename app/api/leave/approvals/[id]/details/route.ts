import { reportPublicError } from '@/lib/serverErrors';
import { NextResponse } from 'next/server';
import { getFYStartYear } from '@/lib/leaveSupabase/fyHelpers';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getEmployeeBalanceBreakdown } from '@/lib/leaveSupabase/getEmployeeBalances';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getLeaveOverlapWarning } from '@/lib/leaveSupabase/leaveOverlap';
import { getMixedLeaveDates, getMixedLeaveFY } from '@/lib/leaveSupabase/mixedLeave';
import { getAdvancePlBalance } from '@/lib/leaveSupabase/applyLeavePolicyAndMutateBalance';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const [employee, session, { id }] = await Promise.all([getCurrentEmployee(), createLeaveClient(), params]);
  if (!employee) return NextResponse.json({ error: 'Sign in to review this request.' }, { status: 401 });
  const isHr = employee.role === 'hr_super_admin';
  if (!isHr && employee.role !== 'manager' && employee.role !== 'lead') {
    return NextResponse.json({ error: 'You do not have access to approvals.' }, { status: 403 });
  }

  const db = isHr ? createLeaveServiceClient() : session;
  const query = db.from('leave_requests')
    .select('employee_id, start_date, end_date, updated_at, is_half_day, half_day_session, total_days, reason, is_lwp_override, lwp_override_reason, leave_types(code, display_name), employees!leave_requests_employee_id_fkey!inner(reporting_lead_id)')
    .eq('id', id)
    .eq('status', 'pending');
  if (employee.role === 'lead') {
    query.eq('employees.reporting_lead_id', employee.id);
  } else if (employee.role === 'manager') {
    const { employeeIds, error } = await getManagedEmployeeIds(session, employee.id);
    if (error) return NextResponse.json({ error: 'Could not load your team.' }, { status: 500 });
    if (employeeIds.length === 0) return NextResponse.json({ error: 'Request unavailable.' }, { status: 404 });
    query.in('employee_id', employeeIds);
  }

  const { data: row, error } = await query.maybeSingle();
  if (error) return NextResponse.json({ error: 'Could not load this request.' }, { status: 500 });
  if (!row) return NextResponse.json({ error: 'Request unavailable. It may have been reviewed already.' }, { status: 404 });

  const fy = getFYStartYear(new Date(`${row.start_date}T12:00:00`));
  const [balances, overlapWarning] = await Promise.all([
    getEmployeeBalanceBreakdown(db, row.employee_id, fy),
    getLeaveOverlapWarning(createLeaveServiceClient(), row.employee_id, row.start_date, row.end_date,
      row.is_half_day ? row.half_day_session : null, id),
  ]);
  const leaveType = Array.isArray(row.leave_types) ? row.leave_types[0] : row.leave_types;
  const advance = leaveType?.code === 'PL'
    ? await getAdvancePlBalance(createLeaveServiceClient(), row.employee_id, row.start_date, row.end_date, id, false)
    : null;
  if (advance?.error) return NextResponse.json({ error: reportPublicError(advance.error, "app/api/leave/approvals/[id]/details") }, { status: 503 });
  const mixedLeaveDates = getMixedLeaveDates(row.start_date, row.end_date, Number(row.total_days));
  const workingDaysByFY = new Map<number, number>();
  for (const date of mixedLeaveDates) {
    const year = getMixedLeaveFY(date);
    workingDaysByFY.set(year, (workingDaysByFY.get(year) ?? 0) + 1);
  }
  const mixedShortfalls = await Promise.all([...workingDaysByFY].map(async ([year, days]) => {
    const result = year === fy ? balances : await getEmployeeBalanceBreakdown(db, row.employee_id, year);
    if (result.error) return null;
    const available = result.rows.find((balance) => balance.code === leaveType?.code)?.remaining ?? 0;
    return { year, days: Math.max(0, days - Math.floor(Math.max(0, available) * 2) / 2) };
  }));
  const paidBalances = [
    { code: 'SL', label: 'Sick Leave' },
    { code: 'CL', label: 'Casual Leave' },
    { code: 'PL', label: 'Planned Leave' },
  ].map(({ code, label }) => {
    const balance = balances.rows.find((item) => item.code === code);
    return { code, label: balance?.label ?? label, remaining: balances.error ? null : balance?.remaining ?? 0 };
  });
  return NextResponse.json({
    reason: row.reason,
    requestVersion: row.updated_at,
    startDate: row.start_date,
    endDate: row.end_date,
    totalDays: row.total_days,
    isHalfDay: row.is_half_day,
    halfDaySession: row.half_day_session,
    leaveTypeCode: leaveType?.code,
    leaveTypeLabel: leaveType?.display_name,
    overlapWarning,
    mixedLeaveDates,
    projectedAdvancePl: advance?.balance ?? null,
    mixedShortfalls: mixedShortfalls.every((item) => item !== null) ? mixedShortfalls : [],
    isLwpOverride: row.is_lwp_override,
    lwpOverrideReason: row.lwp_override_reason,
    paidBalances,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
