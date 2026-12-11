import { reportPublicError } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getFYStartYear } from '@/lib/leaveSupabase/fyHelpers';

const ALLOWED_LEAVE_TYPES = ['SL', 'CL', 'PL'] as const;
type AllowedCode = (typeof ALLOWED_LEAVE_TYPES)[number];

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: employeeId } = await params;

  // Verify authentication
  const supabase = await createLeaveClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  // Verify HR / HR Super Admin role
  const requester = await getCurrentEmployee();
  if (!requester || (requester.role !== 'hr_super_admin')) {
    return NextResponse.json({ error: 'Only HR administrators can adjust leave balances.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const { leave_type_code, delta, reason } = body;

  if (!leave_type_code || typeof leave_type_code !== 'string') {
    return NextResponse.json({ error: 'Leave type code is required.' }, { status: 400 });
  }

  const codeUpper = leave_type_code.toUpperCase() as AllowedCode;
  if (!ALLOWED_LEAVE_TYPES.includes(codeUpper)) {
    return NextResponse.json(
      { error: `Invalid leave type code "${leave_type_code}". Must be SL, CL, or PL (LWP cannot be adjusted).` },
      { status: 400 }
    );
  }

  const deltaNum = typeof delta === 'number' || typeof delta === 'string' ? Number(delta) : NaN;
  if (!Number.isFinite(deltaNum) || deltaNum === 0) {
    return NextResponse.json({ error: 'Delta must be a non-zero number (+ to add, - to deduct).' }, { status: 400 });
  }

  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    return NextResponse.json({ error: 'A reason is required for balance adjustment.' }, { status: 400 });
  }

  const service = createLeaveServiceClient();

  // Verify employee exists
  const { data: employee, error: empErr } = await service
    .from('employees')
    .select('id, full_name, employee_code')
    .eq('id', employeeId)
    .maybeSingle();

  if (empErr) {
    return NextResponse.json({ error: reportPublicError(`Failed to fetch employee: ${empErr.message}`, "app/api/leave/employees/[id]/adjust-balance") }, { status: 400 });
  }
  if (!employee) {
    return NextResponse.json({ error: 'Employee not found.' }, { status: 404 });
  }

  // Get leave type ID
  const { data: leaveType, error: ltErr } = await service
    .from('leave_types')
    .select('id, code, display_name')
    .eq('code', codeUpper)
    .single();

  if (ltErr || !leaveType) {
    return NextResponse.json({ error: `Leave type "${codeUpper}" not found.` }, { status: 404 });
  }

  const fyStartYear = getFYStartYear();

  const { error: rpcError } = await service.rpc('fn_adjust_balance_manual', {
    p_employee_id: employeeId,
    p_leave_type_code: codeUpper,
    p_fy_start_year: fyStartYear,
    p_delta: deltaNum,
    p_reason: reason.trim(),
    p_created_by: requester.id,
  });

  if (rpcError) {
    return NextResponse.json({ error: reportPublicError(rpcError, 'adjust leave balance') }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    message: `Successfully adjusted ${codeUpper} balance by ${deltaNum > 0 ? '+' : ''}${deltaNum} for ${employee.full_name}.`,
    employeeId,
    leaveTypeCode: codeUpper,
    delta: deltaNum,
    fyStartYear,
  });
}
