import { reportPublicError } from '@/lib/serverErrors';
import { NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { notifyEmployeeRegularisationRequest } from '@/lib/leaveSupabase/regularisation';
import { hasBulkRegularisationSchema, validateBulkAbsences } from '@/lib/bulkRegularisation';
import { getEffectiveApproverId } from '@/lib/leaveSupabase/organization';

export async function POST(request: Request) {
  const employee = await getCurrentEmployee();
  if (!employee) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
  if (employee.role === 'hr_super_admin') return NextResponse.json({ error: 'This account has no personal attendance.' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const dates = body?.dates;
  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  if (!Array.isArray(dates) || dates.length < 2 || !note || dates.some((date, index) =>
    typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date
    || (index > 0 && dates[index - 1] >= date)
  )) {
    return NextResponse.json({ error: 'Choose at least two consecutive full-day absences and enter a reason.' }, { status: 400 });
  }
  const db = createLeaveServiceClient();
  try {
    if (!await hasBulkRegularisationSchema(db)) {
      return NextResponse.json({ error: 'Bulk regularisation is not available yet.' }, { status: 503 });
    }
    const { approverId } = await getEffectiveApproverId(db, employee);
    if (!approverId || approverId === employee.id) {
      return NextResponse.json({ error: 'Ask HR to assign an approver before submitting this request.' }, { status: 409 });
    }
    if (!await validateBulkAbsences(db, employee, dates)) {
      return NextResponse.json({ error: 'This range no longer contains only consecutive full-day absences. Refresh Attendance and try again.' }, { status: 409 });
    }
    const { data: id, error } = await db.rpc('submit_bulk_regularisation', { p_employee: employee.id, p_dates: dates, p_note: note });
    if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/regularisations/bulk") }, { status: 409 });
    await notifyEmployeeRegularisationRequest(db, { employeeId: employee.id, date: dates[0], dates, reason: note, requestId: id })
      .catch(err => console.error('Bulk regularisation notification failed', err));
    return NextResponse.json({ id });
  } catch (error) {
    console.error('Bulk regularisation validation failed', error);
    return NextResponse.json({ error: 'Could not check your attendance. Try again.' }, { status: 500 });
  }
}
