import { reportPublicError } from '@/lib/serverErrors';
﻿import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { applyLeavePolicyAndMutateBalance } from '@/lib/leaveSupabase/applyLeavePolicyAndMutateBalance';
import { notifyLeaveEvent } from '@/lib/leaveSupabase/notifyLeaveEvent';

// B2 — Cancellation. "Employee or HR can cancel a pending or
// not-yet-started approved request." Manager is deliberately NOT given
// a separate cancel authorization here — the plan never lists cancel as
// a manager action (only apply/approve/reject), so this route checks
// exactly the two roles the prompt names: the request's own employee,
// or HR/HR-super-admin.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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
  if (!actingEmployee) {
    return NextResponse.json({ error: 'No employee record linked to this account' }, { status: 403 });
  }

  const { data: request } = await sessionClient
    .from('leave_requests')
    .select('id, employee_id, status, start_date, total_days, is_half_day, half_day_session, mixed_leave_group_id, leave_types(code)')
    .eq('id', id)
    .maybeSingle();
  if (!request) {
    return NextResponse.json({ error: 'Leave request not found' }, { status: 404 });
  }

  const isOwnRequest = request.employee_id === actingEmployee.id;
  const isHr = actingEmployee.role === 'hr_super_admin';
  if (!isOwnRequest && !isHr) {
    return NextResponse.json({ error: 'You can only cancel your own leave requests' }, { status: 403 });
  }

  const leaveType = Array.isArray(request.leave_types) ? request.leave_types[0] : request.leave_types;
  if (request.mixed_leave_group_id && leaveType?.code === 'LWP') {
    const db = createLeaveServiceClient();
    const { error } = await db.rpc('fn_cancel_mixed_unpaid_day', { p_id: id, p_actor: actingEmployee.id });
    if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/requests/[id]/cancel") }, { status: 409 });
    await notifyLeaveEvent(db, {
      type: 'cancelled', source: 'cancellation', requestId: request.mixed_leave_group_id,
      employeeId: request.employee_id, leaveTypeCode: 'LWP', startDate: request.start_date,
      endDate: request.start_date, isHalfDay: request.is_half_day, decidedById: actingEmployee.id,
      cancelledUnpaidDay: {
        date: request.start_date, days: Number(request.total_days),
        session: request.half_day_session === 'AM' || request.half_day_session === 'PM' ? request.half_day_session : null,
        unpaid: true,
      },
    });
    return NextResponse.json({ leave_request: { ...request, status: 'cancelled' } });
  }

  if (request.status !== 'pending' && request.status !== 'approved' && request.status !== 'auto_lwp') {
    return NextResponse.json({ error: `Request is already '${request.status}' — nothing to cancel.` }, { status: 400 });
  }

  const today = new Date().toISOString().slice(0, 10);
  const alreadyStarted = request.status !== 'pending' && request.start_date <= today;
  if (alreadyStarted) {
    return NextResponse.json(
      { error: 'This leave has already started — it can no longer be cancelled.' },
      { status: 400 }
    );
  }

  const result = await applyLeavePolicyAndMutateBalance({
    employeeId: request.employee_id,
    leaveTypeCode: 'SL',
    startDate: '',
    isHalfDay: false,
    reason: '',
    source: 'cancellation',
    existingRequestId: id,
    actingEmployeeId: actingEmployee.id,
  });

  if (result.violation) {
    return NextResponse.json({ error: reportPublicError(result.violation.reason, "app/api/leave/requests/[id]/cancel") }, { status: 400 });
  }

  return NextResponse.json({ leave_request: result.leaveRequest });
}
