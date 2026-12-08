import { NextResponse } from 'next/server';
import { getFYStartYear } from '@/lib/leaveSupabase/fyHelpers';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getEmployeeBalanceBreakdown } from '@/lib/leaveSupabase/getEmployeeBalances';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const [employee, session, { id }] = await Promise.all([getCurrentEmployee(), createLeaveClient(), params]);
  if (!employee) return NextResponse.json({ error: 'Sign in to review this request.' }, { status: 401 });
  const isHr = employee.role === 'hr' || employee.role === 'hr_super_admin';
  if (!isHr && employee.role !== 'manager' && employee.role !== 'lead') {
    return NextResponse.json({ error: 'You do not have access to approvals.' }, { status: 403 });
  }

  const db = isHr ? createLeaveServiceClient() : session;
  const query = db.from('leave_requests')
    .select('employee_id, start_date, reason, is_lwp_override, lwp_override_reason, employees!leave_requests_employee_id_fkey!inner(reporting_lead_id)')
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
  const balances = await getEmployeeBalanceBreakdown(db, row.employee_id, fy);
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
    isLwpOverride: row.is_lwp_override,
    lwpOverrideReason: row.lwp_override_reason,
    paidBalances,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
