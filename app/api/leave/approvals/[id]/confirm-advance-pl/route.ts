import { reportPublicError } from '@/lib/serverErrors';
import { NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const [employee, { id }] = await Promise.all([getCurrentEmployee(), params]);
  if (employee?.role !== 'hr_super_admin') {
    return NextResponse.json({ error: 'Only HR can confirm this paid balance.' }, { status: 403 });
  }
  const { error } = await createLeaveServiceClient().rpc('fn_confirm_advance_pl_review', { p_id: id, p_hr: employee.id });
  if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/approvals/[id]/confirm-advance-pl") }, { status: 409 });
  return NextResponse.json({ ok: true });
}
