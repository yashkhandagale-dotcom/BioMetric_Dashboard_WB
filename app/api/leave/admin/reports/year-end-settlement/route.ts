import { reportPublicError } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getIndiaLeaveFY, formatFYLabel, getEncashmentSalaryMonth } from '@/lib/leaveSupabase/fyHelpers';
import { getEmployeeBalancesByFY } from '@/lib/leaveSupabase/getEmployeeBalances';
import { getAnnualSettlementReportEmployees, settleAnnualLeave, type PostedAnnualSettlement } from '@/lib/leaveSupabase/annualSettlement';
import { selectAllRows } from '@/lib/attendanceExceptions';

export async function GET(req: NextRequest) {
  try {
    const requester = await getCurrentEmployee();
    if (!requester || (requester.role !== 'hr_super_admin')) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const fyParam = searchParams.get('fyStartYear');
    const fyStartYear = fyParam ? parseInt(fyParam, 10) : getIndiaLeaveFY();

    if (isNaN(fyStartYear) || fyStartYear < 2000 || fyStartYear > 2100) {
      return NextResponse.json({ error: 'Invalid fyStartYear parameter' }, { status: 400 });
    }

    const supabase = await createLeaveClient();
    const db = createLeaveServiceClient();
    const [{ rows, error: balanceError }, { data: posted, error: postedError }] = await Promise.all([
      getEmployeeBalancesByFY(supabase, fyStartYear, undefined, { includeLwp: false }),
      selectAllRows<PostedAnnualSettlement>((from, to) =>
        db.from('leave_year_settlements').select('employee_id, carry_forward_days, encashment_days, lapsed_days, employee:employees!inner(full_name, employee_code, department, office)')
          .eq('old_fy_start_year', fyStartYear).order('employee_id').range(from, to).returns<PostedAnnualSettlement[]>()),
    ]);

    if (balanceError || postedError) {
      return NextResponse.json({ error: reportPublicError((balanceError ?? postedError), "app/api/leave/admin/reports/year-end-settlement") }, { status: 500 });
    }
    const postedByEmployee = new Map((posted ?? []).map((row) => [row.employee_id, row]));

    // Process pooled leave settlement calculation:
    // 1. Total Unused Pool = SL + CL + PL (all remaining leaves add up)
    // 2. First up to 7 days -> Carried Forward to next FY as opening PL
    // 3. Next up to 7 days (days 8-14) -> Encashed via Payroll payout
    // 4. Remainder (> 14 days) -> Lapsed / Trash
    const employees = getAnnualSettlementReportEmployees(rows, posted ?? []).map((emp) => {
      const sl = emp.SL == null ? null : Math.max(0, Number(emp.SL.toFixed(2)));
      const cl = emp.CL == null ? null : Math.max(0, Number(emp.CL.toFixed(2)));
      const pl = emp.PL == null ? null : Math.max(0, Number(emp.PL.toFixed(2)));
      const settled = postedByEmployee.get(emp.employeeId);
      const totalPool = settled
        ? Number(settled.carry_forward_days) + Number(settled.encashment_days) + Number(settled.lapsed_days)
        : Number(((sl ?? 0) + (cl ?? 0) + (pl ?? 0)).toFixed(2));

      const carryForward = settled ? Number(settled.carry_forward_days) : Number(Math.min(totalPool, 7).toFixed(2));
      const encashment = settled ? Number(settled.encashment_days) : Number(Math.min(Math.max(totalPool - 7, 0), 7).toFixed(2));
      const lapsed = settled ? Number(settled.lapsed_days) : Number(Math.max(totalPool - 14, 0).toFixed(2));

      return {
        employeeId: emp.employeeId,
        name: emp.name,
        employeeCode: emp.code,
        department: emp.department || 'General',
        office: emp.office || 'Default',
        sl,
        cl,
        pl,
        totalPool,
        carryForward,
        encashment,
        lapsed,
        isEligibleForEncashment: encashment > 0,
      };
    });

    const summary = employees.reduce(
      (acc, emp) => {
        acc.totalEmployees += 1;
        acc.totalPoolLeaves = Number((acc.totalPoolLeaves + emp.totalPool).toFixed(2));
        acc.totalCarryForward = Number((acc.totalCarryForward + emp.carryForward).toFixed(2));
        acc.totalEncashment = Number((acc.totalEncashment + emp.encashment).toFixed(2));
        acc.totalLapsed = Number((acc.totalLapsed + emp.lapsed).toFixed(2));
        if (emp.isEligibleForEncashment) {
          acc.encashmentEligibleCount += 1;
        }
        return acc;
      },
      {
        totalEmployees: 0,
        totalPoolLeaves: 0,
        totalCarryForward: 0,
        totalEncashment: 0,
        totalLapsed: 0,
        encashmentEligibleCount: 0,
      }
    );

    return NextResponse.json({
      success: true,
      fyStartYear,
      fyLabel: formatFYLabel(fyStartYear),
      salaryMonth: getEncashmentSalaryMonth(fyStartYear),
      policyRule: 'Combined Pooled Leaves (SL+CL+PL): Max 7d Carry-Forward, Next 7d Encashment, Remainder Lapsed',
      summary,
      employees,
    });
  } catch (err: any) {
    console.error('Error calculating year-end settlement:', err);
    return NextResponse.json({ error: reportPublicError(err.message || 'Internal server error', "app/api/leave/admin/reports/year-end-settlement") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const requester = await getCurrentEmployee();
    if (!requester || (requester.role !== 'hr_super_admin')) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const { fyStartYear: inputFy, employeeIds } = body;
    const asOf = new Date();
    const currentFY = getIndiaLeaveFY(asOf);
    const fyStartYear = inputFy == null ? currentFY - 1 : Number(inputFy);

    if (!Number.isInteger(fyStartYear) || fyStartYear < 2000 || fyStartYear > 2100) {
      return NextResponse.json({ error: 'Invalid fyStartYear' }, { status: 400 });
    }
    if (fyStartYear >= currentFY) {
      return NextResponse.json({ error: `Rollover opens on March 25, ${fyStartYear + 1}.` }, { status: 409 });
    }
    const results = await settleAnnualLeave(createLeaveServiceClient(), fyStartYear, asOf,
      Array.isArray(employeeIds) && employeeIds.length > 0 ? employeeIds : undefined);
    const successCount = results.filter((r) => r.success).length;
    const failureCount = results.filter((r) => !r.success).length;
    const postedCount = results.filter((r) => r.posted).length;
    const confirmedCount = results.reduce((sum, r) => sum + r.confirmed, 0);
    const reviewCount = results.reduce((sum, r) => sum + r.review, 0);

    return NextResponse.json({
      success: true,
      message: `${formatFYLabel(fyStartYear)} rollover · ${postedCount} settlements posted, ${confirmedCount} advance requests confirmed, ${reviewCount} sent for HR review, ${failureCount} failed.`,
      successCount,
      failureCount,
      confirmedCount,
      reviewCount,
      results,
    });
  } catch (err: any) {
    console.error('Error executing annual leave reset:', err);
    return NextResponse.json({ error: reportPublicError(err.message || 'Internal server error', "app/api/leave/admin/reports/year-end-settlement") }, { status: 500 });
  }
}
