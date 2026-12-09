import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getMyUnmarkedAttendanceExceptions } from '@/lib/leaveSupabase/attendanceEscalation';
import { selectAllRows } from '@/lib/attendanceExceptions';
import { getBulkRegularisationRules, groupFullAbsences, hasBulkRegularisationSchema } from '@/lib/bulkRegularisation';

export type SubmittedAttendanceRequest = {
  id: string;
  exceptionDate: string;
  exceptionType: string;
  employeeChoice: 'missed_punch' | 'half_day' | 'regularise';
  employeeNote: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'resolved';
  submittedAt: string;
  leaveRequestId?: string | null;
  regularisationId?: string | null;
  dates?: string[];
  decisionNote?: string | null;
};

// Part C, §C.2 — the employee's own unmarked attendance days + their submitted requests
export async function GET(_req: NextRequest) {
  const supabase = await createLeaveClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const { data: actingEmployee, error: employeeError } = await supabase
    .from('employees').select('id, employee_code, office').eq('auth_user_id', user.id).maybeSingle();
  if (employeeError) return NextResponse.json({ error: 'Could not load employee record' }, { status: 500 });
  if (!actingEmployee) return NextResponse.json({ error: 'Employee record not found for this account' }, { status: 403 });

  const service = createLeaveServiceClient();
  const bulkAvailable = await hasBulkRegularisationSchema(service).catch(() => false);
  const [{ exceptions, error }, { data: exceptionRows, error: requestsError }, existingRegularisations] = await Promise.all([
    getMyUnmarkedAttendanceExceptions(service, actingEmployee),
    selectAllRows<RawExceptionRow>((from, to) => service
      .from('attendance_exceptions')
      .select(`
        id, exception_date, exception_type, employee_choice, employee_note, updated_at,
        regularisation_id, leave_request_id,
        leave_regularisations:regularisation_id ( id, status${bulkAvailable ? ', bulk_dates, bulk_decision_note' : ''} ),
        leave_requests:leave_request_id ( id, status )
      `)
      .eq('employee_id', actingEmployee.id)
      .not('employee_choice', 'is', null)
      .order('exception_date', { ascending: false }).order('id').range(from, to).returns<RawExceptionRow[]>()),
    bulkAvailable ? selectAllRows<{ regularised_date: string }>((from, to) => service.from('leave_regularisations')
      .select('regularised_date').eq('employee_id', actingEmployee.id).order('id').range(from, to)) : { data: [], error: null },
  ]);
  if (error || requestsError || existingRegularisations.error) return NextResponse.json({ error: 'Could not load attendance exceptions.' }, { status: 500 });

  type Regularisation = { id: string; status: string; bulk_dates: string[] | null; bulk_decision_note: string | null };
  type RawExceptionRow = {
    id: string;
    exception_date: string;
    exception_type: string;
    employee_choice: string;
    employee_note: string | null;
    updated_at: string;
    regularisation_id: string | null;
    leave_request_id: string | null;
    leave_regularisations: Regularisation | Regularisation[] | null;
    leave_requests: { id: string; status: string } | { id: string; status: string }[] | null;
  };

  const firstOf = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);

  const submittedRequests: SubmittedAttendanceRequest[] = exceptionRows.flatMap((r) => {
    const reg = firstOf(r.leave_regularisations);
    if (reg?.bulk_dates && r.exception_date !== reg.bulk_dates[0]) return [];
    let status: SubmittedAttendanceRequest['status'] = 'pending';
    if (r.employee_choice === 'missed_punch') {
      status = 'resolved';
    } else if (r.employee_choice === 'regularise') {
      status = (reg?.status as SubmittedAttendanceRequest['status']) || 'pending';
    } else if (r.employee_choice === 'half_day') {
      const req = firstOf(r.leave_requests);
      status = (req?.status as SubmittedAttendanceRequest['status']) || 'pending';
    }

    return {
      id: r.id,
      exceptionDate: r.exception_date,
      exceptionType: r.exception_type,
      employeeChoice: r.employee_choice as SubmittedAttendanceRequest['employeeChoice'],
      employeeNote: r.employee_note,
      status,
      submittedAt: r.updated_at,
      leaveRequestId: r.leave_request_id,
      regularisationId: r.regularisation_id,
      dates: reg?.bulk_dates ?? undefined,
      decisionNote: reg?.bulk_decision_note,
    };
  });

  const alreadyRequested = new Set(existingRegularisations.data.map(row => row.regularised_date));
  const fullDates = exceptions.filter(row => row.kind === 'absent' && !alreadyRequested.has(row.date))
    .map(row => row.date).sort();
  let bulkGroups: string[][] = [];
  if (bulkAvailable && fullDates.length >= 2) {
    try {
      const { holidays, isOnLeave } = await getBulkRegularisationRules(service, actingEmployee, fullDates[0], fullDates.at(-1)!);
      bulkGroups = groupFullAbsences(fullDates.filter(date => !isOnLeave(date)), actingEmployee.office, holidays);
    } catch (err) {
      console.error('Could not load bulk regularisation groups', err);
      return NextResponse.json({ error: 'Could not check full-day absence ranges.' }, { status: 500 });
    }
  }
  return NextResponse.json({ exceptions, submittedRequests, bulkGroups });
}

