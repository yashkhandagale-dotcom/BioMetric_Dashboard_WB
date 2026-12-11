import { reportPublicError } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getEffectiveApproverId } from '@/lib/leaveSupabase/organization';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getFYStartYear } from '@/lib/leaveSupabase/fyHelpers';
import { getCorrectionWindow, getSelfCorrectionBlock } from '@/lib/leaveCorrectionEligibility';

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: NextRequest) {
  const employee = await getCurrentEmployee();
  if (!employee) return NextResponse.json({ error: 'Sign in to request a correction.' }, { status: 401 });
  const { requestId, kind, endDate, totalDays, reason, session } = await req.json().catch(() => ({}));
  const end = typeof endDate === 'string' && isoDate.test(endDate) ? new Date(`${endDate}T00:00:00Z`) : null;
  if (typeof requestId !== 'string' || !['early_return', 'extra_leave'].includes(kind) ||
      typeof reason !== 'string' || !reason.trim() || reason.trim().length > 1000 ||
      !end || !Number.isFinite(end.getTime()) || end.toISOString().slice(0, 10) !== endDate ||
      typeof totalDays !== 'number' || totalDays < 0 || !Number.isInteger(totalDays * 2) ||
      (totalDays === 0.5 && !['AM', 'PM'].includes(session))) {
    return NextResponse.json({ error: 'Enter valid corrected dates, days, and a reason.' }, { status: 400 });
  }
  const db = createLeaveServiceClient();
  const { data: original } = await db.from('leave_requests')
    .select('id, start_date, end_date, total_days, is_half_day, half_day_session, status, updated_at, advance_pl_state')
    .eq('id', requestId).eq('employee_id', employee.id).in('status', ['approved', 'auto_lwp']).maybeSingle();
  if (!original) return NextResponse.json({ error: 'Approved leave was not found.' }, { status: 404 });
  const block = getSelfCorrectionBlock({
    startDate: original.start_date, endDate: original.end_date, totalDays: Number(original.total_days),
    isHalfDay: original.is_half_day, halfDaySession: original.half_day_session,
    status: original.status, advancePlState: original.advance_pl_state,
  }, getCorrectionWindow());
  if (block === 'unavailable') {
    return NextResponse.json({ error: 'The paid balance is still under review for this advance request.' }, { status: 409 });
  }
  if (block === 'future') {
    return NextResponse.json({ error: 'You can request a correction after the approved leave starts.' }, { status: 409 });
  }
  if (block === 'closed') {
    return NextResponse.json({ error: 'The payroll period for this leave has closed. Check My Leave for your correction options.' }, { status: 409 });
  }
  const originalDays = Number(original.total_days);
  if (totalDays > 0 && getFYStartYear(new Date(`${original.start_date}T12:00:00`)) !==
    getFYStartYear(new Date(`${endDate}T12:00:00`))) {
    return NextResponse.json({ error: 'This correction crosses the March 25 leave-year cutoff. Record the dates in each leave year separately.' }, { status: 400 });
  }
  const duration = (end.getTime() - Date.parse(original.start_date)) / 86400000 + 1;
  if (duration < 1 || totalDays > duration || (totalDays === 0.5 && duration !== 1) ||
      (kind === 'early_return' && (totalDays >= originalDays || endDate > original.end_date)) ||
      (kind === 'extra_leave' && (totalDays <= originalDays || endDate < original.end_date))) {
    return NextResponse.json({ error: 'Check that the revised dates and days match the correction you selected.' }, { status: 400 });
  }
  let managerId: string | null;
  if (kind === 'extra_leave') {
    const { data, error } = await db.rpc('fn_available_correction_manager', {
      p_employee: employee.id, p_as_of: new Date().toISOString(),
    });
    if (error) return NextResponse.json({ error: 'Could not find the correction approver.' }, { status: 503 });
    managerId = data;
  } else {
    const { approverId, via } = await getEffectiveApproverId(db, employee);
    managerId = via === 'manager' && approverId !== employee.id ? approverId : null;
  }
  const status = kind === 'extra_leave' && managerId ? 'manager_review' : 'hr_review';
  const { error } = await db.from('leave_correction_requests').insert({
    leave_request_id: original.id,
    kind,
    status,
    new_end_date: endDate,
    new_total_days: totalDays,
    new_half_day_session: totalDays === 0.5 ? session : null,
    employee_reason: reason.trim(),
    original_updated_at: original.updated_at,
    manager_id: managerId,
  });
  if (error) {
    return NextResponse.json({ error: error.code === '23505'
      ? 'There is already an open correction for this leave.'
      : 'Could not submit the leave correction.' }, { status: error.code === '23505' ? 409 : 500 });
  }
  const { data: hr } = status === 'hr_review'
    ? await db.from('employees').select('id').eq('role', 'hr_super_admin').eq('is_deleted', false)
    : { data: [] };
  const recipients = new Set([managerId, ...(hr ?? []).map(({ id }) => id)]);
  const targetIds = [...recipients].filter((id): id is string => !!id && id !== employee.id);
  if (targetIds.length) {
    await db.from('notifications').insert(targetIds.map((recipient_employee_id) => ({
      recipient_employee_id,
      type: 'leave_submitted',
      title: 'Leave correction requested',
      body: `${employee.full_name} requested a correction to leave starting ${original.start_date}. Review it in Approvals.`,
      leave_request_id: original.id,
    })));
  }
  return NextResponse.json({ status }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const employee = await getCurrentEmployee();
  if (!employee) return NextResponse.json({ error: 'Sign in to review corrections.' }, { status: 401 });
  if (!['manager', 'hr_super_admin'].includes(employee.role)) {
    return NextResponse.json({ error: 'Only managers and HR can review corrections.' }, { status: 403 });
  }
  const { id, decision, attendanceVerified, note, rejectionReason } = await req.json().catch(() => ({}));
  if (typeof id !== 'string' || !['approve', 'apply', 'decline'].includes(decision) ||
      (note != null && (typeof note !== 'string' || note.length > 1000))) {
    return NextResponse.json({ error: 'Invalid correction decision.' }, { status: 400 });
  }
  const db = createLeaveServiceClient();
  const { data: correction } = await db.from('leave_correction_requests')
    .select('status, manager_id, leave_request_id, leave_requests(employee_id)')
    .eq('id', id).maybeSingle();
  const original = Array.isArray(correction?.leave_requests) ? correction.leave_requests[0] : correction?.leave_requests;
  if (!correction || !original) return NextResponse.json({ error: 'Correction unavailable.' }, { status: 404 });
  if (original.employee_id === employee.id) return NextResponse.json({ error: 'You cannot review your own correction.' }, { status: 403 });
  if (correction.status === 'manager_review' && (correction.manager_id === employee.id || employee.role === 'hr_super_admin')) {
    const { data: rerouted, error } = await db.rpc('fn_reroute_leave_correction', { p_id: id, p_as_of: new Date().toISOString() });
    if (error) return NextResponse.json({ error: 'Could not verify the current correction approver.' }, { status: 503 });
    if (rerouted) return NextResponse.json({ error: 'The correction moved to a different reviewer. Refresh Approvals.' }, { status: 409 });
  }
  const managerReview = correction.status === 'manager_review' && correction.manager_id === employee.id && employee.role === 'manager';
  const hrReview = correction.status === 'hr_review' && employee.role === 'hr_super_admin';
  if ((!managerReview && !hrReview) || (decision === 'apply' && !hrReview) || (decision === 'approve' && !managerReview)) {
    return NextResponse.json({ error: 'This correction is not available for your review.' }, { status: 403 });
  }
  if (decision === 'apply' && attendanceVerified !== true) {
    return NextResponse.json({ error: 'Verify attendance before applying the correction.' }, { status: 400 });
  }
  if (decision === 'decline' &&
      (typeof rejectionReason !== 'string' || !rejectionReason.trim() || rejectionReason.length > 1000)) {
    return NextResponse.json({ error: 'Enter a reason the employee can see.' }, { status: 400 });
  }
  if (decision === 'apply') {
    const { error } = await db.rpc('fn_apply_requested_leave_correction', {
      p_id: id, p_hr_id: employee.id, p_note: note?.trim() || null,
    });
    if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/correction-requests") }, { status: 409 });
  } else {
    const update = db.from('leave_correction_requests')
      .update({ status: decision === 'approve' ? 'hr_review' : 'declined',
        rejection_reason: decision === 'decline' ? rejectionReason.trim() : null,
        ...(hrReview ? { hr_id: employee.id, internal_note: note?.trim() || null } : { manager_note: note?.trim() || null }) })
      .eq('id', id).eq('status', correction.status);
    if (managerReview) update.eq('manager_id', employee.id);
    const { data, error } = await update.select('id').maybeSingle();
    if (error || !data) return NextResponse.json({ error: 'This correction changed. Refresh and try again.' }, { status: 409 });
  }
  const { data: hr } = decision === 'approve'
    ? await db.from('employees').select('id').eq('role', 'hr_super_admin').eq('is_deleted', false)
    : { data: [] };
  const recipients = decision === 'approve' ? (hr ?? []).map(({ id: hrId }) => hrId) : [original.employee_id];
  if (recipients.length) {
    const message = decision === 'approve' ? 'An approved request for additional leave is ready for attendance verification.'
      : decision === 'apply' ? `Your leave correction was applied by ${employee.full_name}.`
        : `Your leave correction was declined by ${employee.full_name}. Reason: ${rejectionReason.trim()}`;
    await db.from('notifications').insert(recipients.map((recipient_employee_id) => ({
      recipient_employee_id,
      type: decision === 'decline' ? 'leave_rejected' : 'leave_approved',
      title: decision === 'approve' ? 'Leave correction ready for HR' : 'Leave correction update',
      body: message,
      leave_request_id: correction.leave_request_id,
    })));
  }
  return NextResponse.json({ ok: true });
}
