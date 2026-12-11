import { reportPublicError, publicResult } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { TrackerLeaveTypeCode } from '@/lib/leaveSupabase/leaveTypeMap';
import { applyLeavePolicyAndMutateBalance, previewLeavePolicy } from '@/lib/leaveSupabase/applyLeavePolicyAndMutateBalance';

const VALID_CODES: TrackerLeaveTypeCode[] = ['SL', 'CL', 'PL', 'LWP'];

// HR Super Admin can preview balances or record approved leave here.
export async function POST(req: NextRequest) {
  const sessionClient = await createLeaveClient();
  const { data: { user } } = await sessionClient.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const { data: actingEmployee } = await sessionClient
    .from('employees')
    .select('id, role')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  if (!actingEmployee || !['hr_super_admin', 'manager', 'lead'].includes(actingEmployee.role)) {
    return NextResponse.json({ error: 'You do not have permission to record leave.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const {
    employee_id,
    leave_type_code,
    start_date,
    end_date,
    is_half_day,
    half_day_session,
    reason,
    action_plan,
    preview,
  }: {
    employee_id?: string;
    leave_type_code?: string;
    start_date?: string;
    end_date?: string;
    is_half_day?: boolean;
    half_day_session?: 'AM' | 'PM';
    reason?: string;
    // Additive/optional — supabase/schema.sql already has this
    // column, RecordLeaveForm.tsx just never sent it. Accepting it here
    // is backward compatible: omitted (as today) behaves identically to
    // before (stored as null).
    action_plan?: string;
    preview?: boolean;
  } = body;

  if (!employee_id || !leave_type_code || !start_date || (preview !== true && (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 1000))) {
    return NextResponse.json(
      { error: 'Missing required fields: employee_id, leave_type_code, start_date, reason' },
      { status: 400 }
    );
  }
  if (!VALID_CODES.includes(leave_type_code as TrackerLeaveTypeCode)) {
    return NextResponse.json({ error: `leave_type_code must be one of ${VALID_CODES.join(', ')}` }, { status: 400 });
  }
  let approverRole: 'hr' | 'manager' | 'lead' = 'hr';
  if (leave_type_code === 'LWP') {
    const { data, error } = await createLeaveServiceClient().rpc('fn_lwp_reviewer_role', {
      p_actor: actingEmployee.id,
      p_employee: employee_id,
    });
    if (error) return NextResponse.json({ error: reportPublicError(error, 'verify LWP reviewer') }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'Only an assigned reviewer can mark Leave Without Pay.' }, { status: 403 });
    approverRole = data;
  } else if (actingEmployee.role !== 'hr_super_admin') {
    return NextResponse.json({ error: 'Only HR Super Admin can record paid leave.' }, { status: 403 });
  }
  if (preview === true) {
    const result = await previewLeavePolicy({
      employeeId: employee_id,
      leaveTypeCode: leave_type_code as TrackerLeaveTypeCode,
      startDate: start_date,
      endDate: end_date,
      isHalfDay: !!is_half_day,
    });
    return NextResponse.json(publicResult(result, "app/api/leave/employees/requests"), { status: result.error ? 400 : 200 });
  }
  if (is_half_day && half_day_session !== 'AM' && half_day_session !== 'PM') {
    return NextResponse.json({ error: 'half_day_session (AM or PM) is required when is_half_day is true' }, { status: 400 });
  }

  const result = await applyLeavePolicyAndMutateBalance({
    employeeId: employee_id,
    leaveTypeCode: leave_type_code as TrackerLeaveTypeCode,
    startDate: start_date,
    endDate: end_date ?? null,
    isHalfDay: !!is_half_day,
    halfDaySession: is_half_day ? half_day_session : undefined,
    reason: reason!.trim(),
    actionPlan: action_plan,
    source: 'hr_manual',
    actingEmployeeId: actingEmployee.id,
    approverRole,
  });

  if (result.violation) {
    // 'debit_failed' is the one case the pre-refactor route surfaced
    // policy_notes alongside the error (so HR can see e.g. the notice-
    // period note even though the request that triggered it was rolled
    // back) — every other violation type keeps the plain `{ error }`
    // shape it always had.
    if (result.violation.type === 'debit_failed') {
      return NextResponse.json(
        { error: reportPublicError(result.violation.reason, "app/api/leave/employees/requests"), policy_notes: result.policyNotes },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: reportPublicError(result.violation.reason, "app/api/leave/employees/requests") },
      { status: result.violation.type === 'duplicate_leave' ? 409 : 400 });
  }

  // No write-through sync step: the main attendance dashboard now reads
  // leave data live from this project at render time (see
  // app/api/dashboard/leave-records/route.ts), so there is nothing to
  // push and nothing that can drift.
  return NextResponse.json(
    {
      leave_request: result.leaveRequest,
      converted_to_lwp: result.convertedToLwp,
      policy_notes: result.policyNotes,
    },
    { status: 201 }
  );
}
