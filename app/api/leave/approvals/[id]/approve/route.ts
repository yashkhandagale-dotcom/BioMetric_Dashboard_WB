import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { applyLeavePolicyAndMutateBalance } from '@/lib/leaveSupabase/applyLeavePolicyAndMutateBalance';
import { getEffectiveApproverId, getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { getPaidLeaveLockReason } from '@/lib/leavePolicy';
import { getLeavePolicyConfig } from '@/lib/leaveSupabase/leaveConfig';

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

  const { data: request } = await sessionClient
    .from('leave_requests')
    .select('id, employee_id, start_date, action_plan, leave_types(code), employees!leave_requests_employee_id_fkey!inner(department, reporting_lead_id, role, date_of_joining, probation_months)')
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
  const { approverId, via } = await getEffectiveApproverId(sessionClient, {
    department: requestEmployee?.department ?? null,
    reporting_lead_id: requestEmployee?.reporting_lead_id ?? null,
  });

  const isEffectiveApprover = !!approverId && approverId === actingEmployee.id;
  const isHr = actingEmployee.role === 'hr_super_admin';
  let isManaged = false;
  if (!isEffectiveApprover && !isHr) {
    const { employeeIds: managedIds } = await getManagedEmployeeIds(sessionClient, actingEmployee.id);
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
  } = body || {};

  if (alternateLeaveTypeCode !== undefined && !['SL', 'CL', 'PL'].includes(alternateLeaveTypeCode)) {
    return NextResponse.json({ error: 'Choose an eligible paid leave balance.' }, { status: 400 });
  }

  if (convertToLwpReason !== undefined) {
    if (!isHr) return NextResponse.json({ error: 'Only HR can use this LWP approval action.' }, { status: 403 });
    if (typeof convertToLwpReason !== 'string' || !convertToLwpReason.trim()) {
      return NextResponse.json({ error: 'Enter a reason for approving this request as Leave Without Pay.' }, { status: 400 });
    }
    if (alternateLeaveTypeCode || overrideLeaveTypeCode || overrideStartDate || overrideEndDate ||
        overrideTotalDays !== undefined || overrideIsHalfDay !== undefined || overrideHalfDaySession) {
      return NextResponse.json({ error: 'Approve as LWP without changing the request dates or selecting a paid balance.' }, { status: 400 });
    }
  }

  const requestedType = Array.isArray(request.leave_types) ? request.leave_types[0] : request.leave_types;
  const approvalType = overrideLeaveTypeCode ?? requestedType?.code;
  if (!convertToLwpReason && approvalType !== 'LWP' && requestEmployee) {
    const { config } = await getLeavePolicyConfig(sessionClient);
    const lock = getPaidLeaveLockReason(requestEmployee, overrideStartDate ?? request.start_date,
      requestEmployee.probation_months ?? config.probationUnlockMonths);
    if (lock) return NextResponse.json({ error: `${lock}. Use Leave Without Pay for this date.` }, { status: 400 });
  }

  // Discretionary manager override: allow updating leave type, dates, or total days prior to debit
  if (overrideLeaveTypeCode || overrideStartDate || overrideEndDate || overrideTotalDays !== undefined) {
    const updatePayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (overrideLeaveTypeCode) {
      const { data: lt } = await sessionClient
        .from('leave_types')
        .select('id')
        .eq('code', overrideLeaveTypeCode)
        .maybeSingle();
      if (lt) {
        updatePayload.leave_type_id = lt.id;
      }
    }
    if (overrideStartDate) updatePayload.start_date = overrideStartDate;
    if (overrideEndDate) updatePayload.end_date = overrideEndDate;
    if (overrideTotalDays !== undefined && Number(overrideTotalDays) > 0) {
      updatePayload.total_days = Number(overrideTotalDays);
    }
    if (typeof overrideIsHalfDay === 'boolean') {
      updatePayload.is_half_day = overrideIsHalfDay;
    }
    if (overrideHalfDaySession) {
      updatePayload.half_day_session = overrideHalfDaySession;
    }
    if (managerNote) {
      updatePayload.action_plan = request.action_plan
        ? `${request.action_plan}\n[Manager Override: ${managerNote}]`
        : `[Manager Override: ${managerNote}]`;
    }

    const { data, error } = await sessionClient.from('leave_requests').update(updatePayload)
      .eq('id', id).eq('status', 'pending').select('id').maybeSingle();
    if (error || !data) return NextResponse.json({ error: error?.message ?? 'Only pending requests can be edited.' }, { status: 400 });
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
    approvalComment: managerNote,
    alternateLeaveTypeCode,
    convertToLwpReason: convertToLwpReason?.trim(),
    approverRole: isHr && !isEffectiveApprover ? 'hr' : via === 'lead' ? 'lead' : 'manager',
  });

  if (result.violation) {
    return NextResponse.json({ error: result.violation.reason }, { status: 400 });
  }

  return NextResponse.json({
    leave_request: result.leaveRequest,
    converted_to_lwp: result.convertedToLwp,
    policy_notes: result.policyNotes,
  });
}
