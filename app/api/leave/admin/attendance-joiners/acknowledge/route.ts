import { NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';

export async function POST(request: Request) {
  const actor = await getCurrentEmployee();
  if (actor?.role !== 'hr_super_admin') {
    return NextResponse.json({ error: 'Only HR Super Admin can acknowledge new employees.' }, { status: 403 });
  }

  const { employeeId, joiningDate, department, probationMonths } = await request.json().catch(() => ({}));
  const date = typeof joiningDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(joiningDate)
    ? new Date(joiningDate + 'T00:00:00Z') : null;
  if (typeof employeeId !== 'string' || !date || Number.isNaN(date.getTime())
    || date.toISOString().slice(0, 10) !== joiningDate || typeof department !== 'string' || !department.trim()
    || !Number.isSafeInteger(probationMonths) || probationMonths < 0) {
    return NextResponse.json({ error: 'Enter a valid joining date, team, and probation period in months.' }, { status: 400 });
  }

  const db = createLeaveServiceClient();
  const { data: result, error } = await db.rpc('fn_acknowledge_attendance_joiner', {
    p_employee_id: employeeId,
    p_joining_date: joiningDate,
    p_department: department.trim(),
    p_probation_months: probationMonths,
  });
  if (error) return NextResponse.json({ error: 'Could not save the employee profile and leave entitlement.' }, { status: 500 });
  if (result === 'missing') return NextResponse.json({ error: 'Employee not found.' }, { status: 404 });
  if (result === 'already_acknowledged') return NextResponse.json({ error: 'This employee was already acknowledged.' }, { status: 409 });
  if (result === 'manager_required') return NextResponse.json({ error: 'Assign an active manager to this team in Organization first.' }, { status: 400 });
  if (result !== 'acknowledged') return NextResponse.json({ error: 'Check the joining date, team, and probation period.' }, { status: 400 });
  return NextResponse.json({ ok: true });
}
