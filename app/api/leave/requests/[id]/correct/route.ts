import { reportPublicError } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { notifyLeaveEvent } from '@/lib/leaveSupabase/notifyLeaveEvent';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const [employee, { id }] = await Promise.all([getCurrentEmployee(), params]);
  if (!employee) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (employee.role !== 'hr_super_admin') {
    return NextResponse.json({ error: 'Only HR can correct or reverse leave records.' }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  const { action = 'adjust', reason, newTotalDays, newStartDate, newEndDate, firstDayHalfDay, firstDaySession, requestVersion, newLeaveTypeCode } = body ?? {};
  if (typeof reason !== 'string' || !reason.trim() || !['reverse', 'adjust', 'change_type'].includes(action)) {
    return NextResponse.json({ error: 'Choose a correction and enter a reason.' }, { status: 400 });
  }
  if (action === 'change_type' && !['SL', 'CL', 'PL', 'LWP'].includes(newLeaveTypeCode)) {
    return NextResponse.json({ error: 'Choose a valid leave type (SL, CL, PL, or LWP).' }, { status: 400 });
  }
  const targetDays = action === 'reverse' ? 0 : Number(newTotalDays);
  if (action === 'adjust' &&
      ((typeof newTotalDays !== 'number' && !(typeof newTotalDays === 'string' && newTotalDays.trim())) ||
       !Number.isFinite(targetDays) || targetDays < 0 || !Number.isInteger(targetDays * 2))) {
    return NextResponse.json({ error: 'Enter a duration in half-day increments.' }, { status: 400 });
  }

  const service = createLeaveServiceClient();
  const { data: original, error: fetchError } = await service.from('leave_requests')
    .select('updated_at').eq('id', id).maybeSingle();
  if (fetchError) return NextResponse.json({ error: 'Could not load the leave request.' }, { status: 500 });
  if (!original) return NextResponse.json({ error: 'Leave request not found.' }, { status: 404 });
  if (requestVersion && requestVersion !== original.updated_at) {
    return NextResponse.json({ error: 'The leave changed. Refresh before correcting it.' }, { status: 409 });
  }

  if (action === 'change_type') {
    const { data, error } = await service.rpc('fn_hr_change_leave_type', {
      p_id: id, p_hr: employee.id, p_expected_update: original.updated_at,
      p_new_type: newLeaveTypeCode, p_reason: reason.trim(),
    });
    if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/requests/[id]/correct") }, { status: 409 });

    const { request, previousLeaveTypeCode, leaveTypeCode, previousDays } = data;
    await notifyLeaveEvent(service, {
      type: 'corrected',
      requestId: id,
      employeeId: request.employee_id,
      source: 'hr_correction',
      decidedById: employee.id,
      leaveTypeCode,
      isHalfDay: request.is_half_day,
      startDate: request.start_date,
      endDate: request.end_date,
      correctionReason: `Leave type changed from ${previousLeaveTypeCode} to ${leaveTypeCode}. ${reason.trim()}`,
      correctionReversed: false,
    });
    return NextResponse.json({
      ok: true,
      mode: 'change_type',
      previousLeaveTypeCode,
      newLeaveTypeCode: leaveTypeCode,
      totalDays: previousDays,
      leaveRequest: request,
      message: `Leave type changed from ${previousLeaveTypeCode} to ${leaveTypeCode}.`,
    });
  }

  const correctionReason = firstDayHalfDay === true && targetDays > 0.5
    ? `${reason.trim()} (First day recorded as a half-day${['AM', 'PM'].includes(firstDaySession) ? ` · ${firstDaySession}` : ''}.)`
    : reason.trim();
  const { data, error } = await service.rpc('fn_correct_approved_leave', {
    p_id: id, p_hr: employee.id, p_expected_update: original.updated_at, p_days: targetDays,
    p_start: targetDays ? newStartDate || null : null, p_end: targetDays ? newEndDate || null : null,
    p_session: targetDays === 0.5 ? firstDaySession ?? 'AM' : null, p_reason: correctionReason,
  });
  if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/requests/[id]/correct") }, { status: 409 });

  const { request, previousDays, leaveTypeCode } = data;
  const reverse = targetDays === 0;
  await notifyLeaveEvent(service, {
    type: 'corrected',
    requestId: id,
    employeeId: request.employee_id,
    source: 'hr_correction',
    decidedById: employee.id,
    leaveTypeCode,
    isHalfDay: request.is_half_day,
    startDate: request.start_date,
    endDate: request.end_date,
    correctionReason: reason.trim(),
    correctionReversed: reverse,
  });
  if (reverse) return NextResponse.json({
    ok: true, mode: 'reverse', refundedDays: leaveTypeCode === 'LWP' ? 0 : previousDays, message: 'Leave reversed.',
  });
  return NextResponse.json({
    ok: true, mode: 'adjust', previousTotalDays: previousDays, newTotalDays: targetDays,
    deltaDays: previousDays - targetDays, leaveRequest: request, message: 'Leave corrected.',
  });
}
