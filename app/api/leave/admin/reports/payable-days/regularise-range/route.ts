import { payrollToday } from '@/lib/payrollPeriod';
import { ADMINISTRATIVE_EMPLOYEE_CODE } from '@/lib/adminAccount';
import { NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { insertLeaveNotification } from '@/lib/leaveSupabase/notifyLeaveEvent';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getHolidayDateSet, isWeekend } from '@/lib/workingDaysCalculator';

function parseDate(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const timestamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN;
}

export async function POST(request: Request) {
  const actor = await getCurrentEmployee();
  if (actor?.role !== 'hr_super_admin') {
    return NextResponse.json({ error: 'Only HR Super Admin can regularise an employee’s date range.' }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const { employeeId, from, to } = body ?? {};
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  const first = parseDate(from);
  const last = parseDate(to);
  if (typeof employeeId !== 'string' || !reason || !Number.isFinite(first) || !Number.isFinite(last) || last < first) {
    return NextResponse.json({ error: 'Select an employee, enter a valid From and To date, and provide a reason.' }, { status: 400 });
  }

  if (to > payrollToday().today) {
    return NextResponse.json({ error: 'Future attendance cannot be regularised.' }, { status: 400 });
  }
  const db = createLeaveServiceClient();
  const { data: employee, error: employeeError } = await db.from('employees').select('office')
    .eq('id', employeeId).neq('employee_code', ADMINISTRATIVE_EMPLOYEE_CODE).eq('is_deleted', false).maybeSingle();
  if (employeeError || !employee) return NextResponse.json({ error: 'Could not find this employee.' }, { status: 404 });

  const [holidays, approved, regularised] = await Promise.all([
    db.from('custom_holidays').select('date').eq('office_code', employee.office).gte('date', from).lte('date', to),
    db.from('leave_requests').select('start_date, end_date, is_half_day, half_day_session')
      .eq('employee_id', employeeId).in('status', ['approved', 'auto_lwp']).lte('start_date', to).gte('end_date', from),
    db.from('leave_regularisations').select('regularised_date')
      .eq('employee_id', employeeId).eq('status', 'approved').gte('regularised_date', from).lte('regularised_date', to),
  ]);
  if (holidays.error || approved.error || regularised.error) {
    return NextResponse.json({ error: 'Could not check holidays, leave, and existing regularisations.' }, { status: 500 });
  }

  const customDates = new Set((holidays.data ?? []).map((row) => row.date));
  const alreadyRegularised = new Set((regularised.data ?? []).map((row) => row.regularised_date));
  const predefined = new Map<number, Set<string>>();
  const dates: string[] = [];
  let skipped = 0;
  for (let cursor = first; cursor <= last; cursor += 86_400_000) {
    const day = new Date(cursor);
    const date = day.toISOString().slice(0, 10);
    const year = day.getUTCFullYear();
    if (!predefined.has(year)) predefined.set(year, getHolidayDateSet(employee.office, [year]));
    const dayLeave = (approved.data ?? []).filter((row) => row.start_date <= date && row.end_date >= date);
    const sessions = new Set(dayLeave.map((row) => row.half_day_session));
    if (isWeekend(date) || customDates.has(date) || predefined.get(year)?.has(date) || alreadyRegularised.has(date)
      || dayLeave.some((row) => !row.is_half_day) || (sessions.has('AM') && sessions.has('PM'))) {
      skipped++;
      continue;
    }
    dates.push(date);
  }
  if (dates.length === 0) return NextResponse.json({ count: 0, skipped });

  const { error } = await db.from('leave_regularisations').upsert(dates.map((date) => ({
    employee_id: employeeId,
    regularised_date: date,
    regularised_by: actor.id,
    status: 'approved',
    reason,
  })), { onConflict: 'employee_id,regularised_date' });
  if (error) return NextResponse.json({ error: 'Could not regularise this date range.' }, { status: 500 });

  await insertLeaveNotification(db, {
    recipient_employee_id: employeeId,
    type: 'leave_reminder',
    title: 'Your attendance was regularised',
    body: dates.length + ' working day(s) regularised from ' + from + ' to ' + to + '. Reason: ' + reason,
    leave_request_id: null,
  });
  return NextResponse.json({ count: dates.length, skipped });
}
