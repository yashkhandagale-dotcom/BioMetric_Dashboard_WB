import { reportPublicError } from '@/lib/serverErrors';
import { NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getEffectiveApproverId } from '@/lib/leaveSupabase/organization';
import { approveEmployeeRegularisationRequest } from '@/lib/leaveSupabase/regularisation';
import { createLeaveClient } from '@/lib/leaveSupabase/server';

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const [actor, db, { id }] = await Promise.all([getCurrentEmployee(), createLeaveClient(), params]);
  if (!actor) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
  if (actor.role !== 'manager' && actor.role !== 'lead') {
    return NextResponse.json({ error: 'Only the assigned manager or lead can approve this request.' }, { status: 403 });
  }

  const { data: request, error } = await db.from('leave_regularisations')
    .select('employee_id, employees!leave_regularisations_employee_id_fkey!inner(department, reporting_lead_id)')
    .eq('id', id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: 'Could not load the request.' }, { status: 500 });
  if (!request) return NextResponse.json({ error: 'Regularisation request not found.' }, { status: 404 });
  const employee = Array.isArray(request.employees) ? request.employees[0] : request.employees;
  const { approverId } = await getEffectiveApproverId(db, {
    department: employee?.department ?? null,
    reporting_lead_id: employee?.reporting_lead_id ?? null,
  });
  if (request.employee_id === actor.id || approverId !== actor.id) {
    return NextResponse.json({ error: 'This request is assigned to another approver.' }, { status: 403 });
  }

  const result = await approveEmployeeRegularisationRequest(db, id, actor.id);
  if (result.error) return NextResponse.json({ error: reportPublicError(result.error, "app/api/leave/regularisations/[id]/approve") }, { status: 409 });
  return NextResponse.json({ id: result.id });
}
