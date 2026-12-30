import { reportPublicError } from '@/lib/serverErrors';
import { after, NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { applyLeavePolicyAndMutateBalance, getAdvancePlBalance } from '@/lib/leaveSupabase/applyLeavePolicyAndMutateBalance';
import { getEffectiveApproverId, getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { getPaidLeaveRestrictionReason } from '@/lib/leavePolicy';
import { getLeavePolicyConfig } from '@/lib/leaveSupabase/leaveConfig';
import { buildMixedLeaveParts, getMixedLeaveDates, type MixedLeaveSession } from '@/lib/leaveSupabase/mixedLeave';
import { notifyLeaveEvent } from '@/lib/leaveSupabase/notifyLeaveEvent';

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
  if (!['manager', 'lead', 'hr_super_admin'].includes(actingEmployee.role)) {
    return NextResponse.json({ error: 'Only a manager, lead, or HR can approve leave requests' }, { status: 403 });
  }

  const service = createLeaveServiceClient();
  const { data: request } = await service
    .from('leave_requests')
    .select('id, employee_id, start_date, end_date, total_days, updated_at, leave_types(code), employees!leave_requests_employee_id_fkey!inner(department, reporting_lead_id, role, date_of_joining, probation_months, employment_status, date_of_exit, notice_period_days)')
    .eq('id', id)
    .maybeSingle();
  if (!request) {
    return NextResponse.json({ error: 'Leave request not found' }, { status: 404 });
  }

  // Prevent self-approval (hard rule: no employee or manager may approve their own leave)
  if (request.employee_id === actingEmployee.id) {
    return NextResponse.json({ error: 'You cannot approve your own leave request.' }, { status: 400 });
  }
  const requestEmployee = Array.isArray(request.employees) ? request.employees[0] : request.employees;
  const { approverId } = await getEffectiveApproverId(service, {
    department: requestEmployee?.department ?? null,
    reporting_lead_id: requestEmployee?.reporting_lead_id ?? null,
  });

  const isEffectiveApprover = approverId === actingEmployee.id || requestEmployee?.reporting_lead_id === actingEmployee.id;
  const isHr = actingEmployee.role === 'hr_super_admin';
  let isManaged = false;
  if (!isEffectiveApprover && !isHr) {
    const { employeeIds: managedIds } = await getManagedEmployeeIds(service, actingEmployee.id);
    isManaged = managedIds.includes(request.employee_id);
  }

  if (!isEffectiveApprover && !isHr && !isManaged) {
    return NextResponse.json({ error: 'You can only approve requests from employees in your management hierarchy' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const {
    overrideLeaveTypeCode,
    overrideStartDate,
    overrideEndDate,
    overrideTotalDays,
    overrideIsHalfDay,
    overrideHalfDaySession,
    managerNote,
    alternateLeaveTypeCode,
    convertToLwpReason,
    requestVersion,
    mixedLeave,
  } = body || {};

  if (requestVersion !== undefined && requestVersion !== request.updated_at) {
    return NextResponse.json({ error: 'This request was edited. Refresh and review it again.' }, { status: 409 });
  }

  if (alternateLeaveTypeCode !== undefined && !['SL', 'CL', 'PL'].includes(alternateLeaveTypeCode)) {
    return NextResponse.json({ error: 'Choose an eligible paid leave balance.' }, { status: 400 });
  }

  if (convertToLwpReason !== undefined) {
    if (typeof convertToLwpReason !== 'string' || !convertToLwpReason.trim() || convertToLwpReason.trim().length > 1000) {
      return NextResponse.json({ error: 'Enter a reason for approving this request as Leave Without Pay.' }, { status: 400 });
    }
    if (alternateLeaveTypeCode || overrideLeaveTypeCode || overrideStartDate || overrideEndDate ||
        overrideTotalDays !== undefined || overrideIsHalfDay !== undefined || overrideHalfDaySession) {
      return NextResponse.json({ error: 'Approve as LWP without changing the request dates or selecting a paid balance.' }, { status: 400 });
    }
  } else if (mixedLeave === undefined) {
    if (typeof managerNote !== 'string' || !managerNote.trim() || managerNote.trim().length > 1000) {
      return NextResponse.json({ error: 'An approval note is required to approve a leave request.' }, { status: 400 });
    }
  }

  const requestedType = Array.isArray(request.leave_types) ? request.leave_types[0] : request.leave_types;
  const approvalType = overrideLeaveTypeCode ?? requestedType?.code;
  const marksLwp = convertToLwpReason !== undefined || approvalType === 'LWP' || mixedLeave !== undefined;
  if (marksLwp) {
    const { data, error } = await createLeaveServiceClient().rpc('fn_lwp_reviewer_role', {
      p_actor: actingEmployee.id, p_employee: request.employee_id,
    });
    if (error) return NextResponse.json({ error: reportPublicError(error, 'verify LWP reviewer') }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'Only an assigned reviewer can mark Leave Without Pay.' }, { status: 403 });
    if (approvalType === 'LWP' && !convertToLwpReason &&
        !(overrideLeaveTypeCode === 'LWP' && typeof managerNote === 'string' && managerNote.trim() && managerNote.trim().length <= 1000)) {
      return NextResponse.json({ error: 'Choose Approve as LWP and enter a reason.' }, { status: 400 });
    }
  }
  if (!convertToLwpReason && approvalType !== 'LWP' && requestEmployee) {
    const { config } = await getLeavePolicyConfig(sessionClient);
    const lock = getPaidLeaveRestrictionReason(requestEmployee, overrideStartDate ?? request.start_date,
      requestEmployee.probation_months ?? config.probationUnlockMonths);
    if (lock) return NextResponse.json({ error: `${lock}. Use Leave Without Pay for this date.` }, { status: 400 });
  }

  const override = {
    leaveType: overrideLeaveTypeCode, startDate: overrideStartDate, endDate: overrideEndDate,
    totalDays: overrideTotalDays, isHalfDay: overrideIsHalfDay, session: overrideHalfDaySession,
  };
  const approverRole = isHr ? 'hr' : actingEmployee.role === 'lead' ? 'lead' : 'manager';
  if ((requestedType?.code === 'PL' || approvalType === 'PL') && !convertToLwpReason) {
    const db = createLeaveServiceClient();
    const advance = await getAdvancePlBalance(db, request.employee_id, request.start_date, request.end_date, id, false)
      ?? (overrideStartDate || overrideEndDate
        ? await getAdvancePlBalance(db, request.employee_id, overrideStartDate ?? request.start_date,
          overrideEndDate ?? request.end_date, id, false)
        : null);
    if (advance?.error) return NextResponse.json({ error: reportPublicError(advance.error, "app/api/leave/approvals/[id]/approve") }, { status: 503 });
    if (advance) {
      if (mixedLeave !== undefined || alternateLeaveTypeCode !== undefined || Object.values(override).some((value) => value !== undefined)) {
        return NextResponse.json({ error: 'Approve the advance dates as requested. Ask the employee to edit the pending request if the dates need to change.' }, { status: 400 });
      }
      const { error } = await db.rpc('fn_reserve_advance_pl', {
        p_id: id, p_approver: actingEmployee.id, p_role: approverRole, p_expected_update: request.updated_at,
      });
      if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/approvals/[id]/approve") }, { status: 409 });
      after(() => notifyLeaveEvent(db, {
        type: 'approved', source: 'manager_approval', requestId: id, employeeId: request.employee_id,
        decidedById: actingEmployee.id, leaveTypeCode: 'PL', startDate: request.start_date, endDate: request.end_date,
        reservedAdvancePl: true, approvalNote: typeof managerNote === 'string' ? managerNote.trim() : null,
      }));
      return NextResponse.json({ policy_notes: ['Dates approved. Paid Planned Leave will be confirmed at rollover.'], reserved_advance_pl: true });
    }
  }

  if (mixedLeave !== undefined) {
    if (alternateLeaveTypeCode !== undefined || convertToLwpReason !== undefined ||
      Object.values(override).some((value) => value !== undefined)) {
      return NextResponse.json({ error: 'Review the mixed leave separately from other approval options.' }, { status: 400 });
    }
    if (!mixedLeave || typeof mixedLeave.reason !== 'string' || !mixedLeave.reason.trim() ||
      mixedLeave.reason.trim().length > 1000 || !Array.isArray(mixedLeave.unpaidDates) ||
      !['PL', 'CL', 'SL'].includes(requestedType?.code)) {
      return NextResponse.json({ error: 'Select the unpaid dates and enter an explanation for the employee.' }, { status: 400 });
    }
    const dates = getMixedLeaveDates(request.start_date, request.end_date, Number(request.total_days));
    const allowed = new Set(dates);
    const selections = new Map<string, 'full' | MixedLeaveSession>();
    for (const item of mixedLeave.unpaidDates) {
      if (!item || !allowed.has(item.date) || !['full', 'AM', 'PM'].includes(item.session) || selections.has(item.date)) {
        return NextResponse.json({ error: 'Choose each unpaid date and session from this request.' }, { status: 400 });
      }
      selections.set(item.date, item.session);
    }
    const parts = buildMixedLeaveParts(dates, selections);
    const db = createLeaveServiceClient();
    const reason = mixedLeave.reason.trim();
    const { error } = await db.rpc('fn_approve_mixed_leave', {
      p_request_id: id, p_approver_id: actingEmployee.id, p_role: approverRole,
      p_expected_update: request.updated_at, p_reason: reason, p_parts: parts,
    });
    if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/approvals/[id]/approve") }, { status: 409 });
    after(() => notifyLeaveEvent(db, {
      type: 'approved', source: 'manager_approval', requestId: id, employeeId: request.employee_id,
      decidedById: actingEmployee.id, leaveTypeCode: requestedType.code, startDate: request.start_date,
      endDate: request.end_date, lwpReason: reason, mixedLeave: parts,
    }));
    return NextResponse.json({ policy_notes: [], converted_to_lwp: false });
  }

  const result = await applyLeavePolicyAndMutateBalance({
    employeeId: request.employee_id,
    leaveTypeCode: 'SL',
    startDate: '',
    isHalfDay: false,
    reason: '',
    source: 'manager_approval',
    existingRequestId: id,
    actingEmployeeId: actingEmployee.id,
    deferApprovalNotification: after,
    approvalComment: typeof managerNote === 'string' ? managerNote.trim() : undefined,
    expectedUpdatedAt: request.updated_at,
    reviewOverride: Object.values(override).some((value) => value !== undefined) ? override : undefined,
    alternateLeaveTypeCode,
    convertToLwpReason: convertToLwpReason?.trim(),
    approverRole,
  });

  if (result.violation) {
    return NextResponse.json({ error: reportPublicError(result.violation.reason, "app/api/leave/approvals/[id]/approve") }, { status: 400 });
  }

  return NextResponse.json({
    leave_request: result.leaveRequest,
    converted_to_lwp: result.convertedToLwp,
    policy_notes: result.policyNotes,
  });
}
