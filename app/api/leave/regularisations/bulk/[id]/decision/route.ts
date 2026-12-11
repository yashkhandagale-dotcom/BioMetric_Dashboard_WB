import { reportPublicError } from '@/lib/serverErrors';
import { NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getEffectiveApproverId } from '@/lib/leaveSupabase/organization';
import { insertLeaveNotification } from '@/lib/leaveSupabase/notifyLeaveEvent';
import { validateBulkAbsences } from '@/lib/bulkRegularisation';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const [actor, { id }, body] = await Promise.all([getCurrentEmployee(), params, request.json().catch(() => null)]);
  if (!actor) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
  if (actor.role !== 'manager' && actor.role !== 'lead') return NextResponse.json({ error: 'Only the assigned approver can review this request.' }, { status: 403 });
  const approve = body?.decision === 'approve';
  const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';
  if (!approve && (body?.decision !== 'reject' || !comment)) return NextResponse.json({ error: 'Choose a decision and enter a reason if rejecting.' }, { status: 400 });
  const db = createLeaveServiceClient();
  const { data: row, error } = await db.from('leave_regularisations')
    .select('status,bulk_dates,employee:employees!leave_regularisations_employee_id_fkey!inner(id,employee_code,office,department,reporting_lead_id)')
    .eq('id', id).not('bulk_dates', 'is', null).maybeSingle();
  if (error) return NextResponse.json({ error: 'Could not load this request.' }, { status: 500 });
  if (!row) return NextResponse.json({ error: 'Bulk request not found.' }, { status: 404 });
  const employee = Array.isArray(row.employee) ? row.employee[0] : row.employee;
  const { approverId } = await getEffectiveApproverId(db, employee);
  if (actor.id === employee.id || actor.id !== approverId) return NextResponse.json({ error: 'This request is assigned to another approver.' }, { status: 403 });
  if (row.status !== 'pending') return NextResponse.json({ error: 'This request is no longer pending.' }, { status: 409 });
  try {
    if (approve && !await validateBulkAbsences(db, employee, row.bulk_dates, true)) {
      return NextResponse.json({ error: 'Attendance or leave changed on one or more dates. The request has not been approved.' }, { status: 409 });
    }
    const { error: decisionError } = await db.rpc('decide_bulk_regularisation', {
      p_request: id, p_actor: actor.id, p_approve: approve, p_comment: comment,
    });
    if (decisionError) return NextResponse.json({ error: reportPublicError(decisionError, "app/api/leave/regularisations/bulk/[id]/decision") }, { status: 409 });
    await insertLeaveNotification(db, {
      recipient_employee_id: employee.id, type: 'leave_reminder',
      title: approve ? 'Your bulk regularisation was approved' : 'Your bulk regularisation was rejected',
      body: approve ? `${row.bulk_dates.length} attendance days were regularised.` : comment,
      leave_request_id: null,
    }).catch(err => console.error('Bulk regularisation decision notification failed', err));
    return NextResponse.json({ id });
  } catch (err) {
    console.error('Bulk regularisation decision failed', err);
    return NextResponse.json({ error: 'Could not verify this request. Try again.' }, { status: 500 });
  }
}
