import { ADMINISTRATIVE_EMPLOYEE_CODE } from '@/lib/adminAccount';
import { NextRequest, NextResponse } from 'next/server';
import { selectAllRows } from '@/lib/attendanceExceptions';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { loadScheduledCoverage } from '@/lib/scheduledWorkCoverage';

type Participant = { id: string; employee_code: string; full_name: string; department: string; office: string; date_of_joining: string | null };

export async function GET(request: NextRequest) {
  const actor = await getCurrentEmployee();
  if (!actor || !['manager', 'lead', 'hr_super_admin'].includes(actor.role)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 });
  }
  const params = request.nextUrl.searchParams;
  const start = params.get('from') || '1900-01-01';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const requestedEnd = params.get('to') || today;
  const end = requestedEnd < today ? requestedEnd : today;
  if (![start, end].every((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))) {
    return NextResponse.json({ error: 'Invalid attendance window.' }, { status: 400 });
  }
  if (end < start) return NextResponse.json({ rows: [] });

  const db = createLeaveServiceClient();
  const managed = actor.role === 'manager' ? await getManagedEmployeeIds(db, actor.id) : null;
  if (managed?.error) return NextResponse.json({ error: 'Could not verify your team.' }, { status: 500 });
  if (managed && !managed.employeeIds.length) return NextResponse.json({ rows: [] });
  const [participants, coverage] = await Promise.all([
    selectAllRows<Participant>((from, to) => {
      const query = db.from('employees').select('id, employee_code, full_name, department, office, date_of_joining').eq('is_deleted', false).neq('employee_code', ADMINISTRATIVE_EMPLOYEE_CODE);
      if (managed) query.in('id', managed.employeeIds);
      if (actor.role === 'lead') query.eq('reporting_lead_id', actor.id);
      const office = params.get('office');
      if (office) query.eq('office', office);
      return query.order('id').range(from, to).returns<Participant[]>();
    }),
    loadScheduledCoverage(db, start, end),
  ]);
  if (participants.error || coverage.error) return NextResponse.json({ error: 'Could not load scheduled attendance coverage.' }, { status: 500 });
  const byId = new Map(participants.data.map((employee) => [employee.id, employee]));
  const rows = coverage.rows.flatMap((row) => {
    const employee = byId.get(row.employee_id);
    if (!employee) return [];
    const first = [row.start_date, start, employee.date_of_joining ?? start].sort().at(-1)!;
    const last = row.end_date < end ? row.end_date : end;
    if (first > last) return [];
    return [{ start_date: first, end_date: last, session: row.session, employee }];
  });
  return NextResponse.json({ rows }, { headers: { 'Cache-Control': 'private, no-store' } });
}
