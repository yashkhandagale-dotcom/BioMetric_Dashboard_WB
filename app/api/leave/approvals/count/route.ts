import { NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { getPendingApprovalsCount } from '@/lib/leaveSupabase/getPendingApprovalsCount';

export async function GET() {
  const employee = await getCurrentEmployee();
  if (!employee) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const count = await getPendingApprovalsCount(await createLeaveClient(), employee);
  return NextResponse.json({ count }, { headers: { 'Cache-Control': 'private, no-store' } });
}
