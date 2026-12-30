import { reportPublicError } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { applyLeavePolicyAndMutateBalance } from '@/lib/leaveSupabase/applyLeavePolicyAndMutateBalance';
import { getEffectiveApproverId, getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';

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
    return NextResponse.json({ error: 'Only a manager, lead, or HR can reject leave requests' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const comment: string | undefined = body?.comment;
  if (typeof comment !== 'string' || !comment.trim()) {
    return NextResponse.json({ error: 'A comment is required to reject a leave request' }, { status: 400 });
  }

  const service = createLeaveServiceClient();
  const { data: request } = await service
    .from('leave_requests')
    .select('id, employee_id, updated_at, employees!leave_requests_employee_id_fkey!inner(department, reporting_lead_id)')
    .eq('id', id)
    .maybeSingle();
  if (!request) {
    return NextResponse.json({ error: 'Leave request not found' }, { status: 404 });
  }
  const requestEmployee = Array.isArray(request.employees) ? request.employees[0] : request.employees;
  const { approverId } = await getEffectiveApproverId(service, {
    department: requestEmployee?.department ?? null,
    reporting_lead_id: requestEmployee?.reporting_lead_id ?? null,
  });

  if (body.requestVersion !== undefined && body.requestVersion !== request.updated_at) {
    return NextResponse.json({ error: 'This request was edited. Refresh and review it again.' }, { status: 409 });
  }
  const isEffectiveApprover = approverId === actingEmployee.id || requestEmployee?.reporting_lead_id === actingEmployee.id;
  const isHr = actingEmployee.role === 'hr_super_admin';
  let isManaged = false;
  if (!isEffectiveApprover && !isHr) {
    const { employeeIds: managedIds } = await getManagedEmployeeIds(service, actingEmployee.id);
    isManaged = managedIds.includes(request.employee_id);
  }

  if (!isEffectiveApprover && !isHr && !isManaged) {
    return NextResponse.json({ error: 'You can only reject requests from employees in your management hierarchy' }, { status: 403 });
  }

  const result = await applyLeavePolicyAndMutateBalance({
    employeeId: request.employee_id,
    leaveTypeCode: 'SL',
    startDate: '',
    isHalfDay: false,
    reason: '',
    source: 'manager_reject',
    existingRequestId: id,
    actingEmployeeId: actingEmployee.id,
    rejectionComment: comment,
    expectedUpdatedAt: request.updated_at,
    approverRole: isHr ? 'hr' : actingEmployee.role === 'lead' ? 'lead' : 'manager',
  });

  if (result.violation) {
    return NextResponse.json({ error: reportPublicError(result.violation.reason, "app/api/leave/approvals/[id]/reject") }, { status: 400 });
  }

  return NextResponse.json({ leave_request: result.leaveRequest });
}
