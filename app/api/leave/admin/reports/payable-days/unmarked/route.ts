import { reportPublicError } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getApprovedRegularisedDays, getAttendanceExceptionsRange, selectAllRows } from '@/lib/attendanceExceptions';
import { getEmployeeBalancesByFY } from '@/lib/leaveSupabase/getEmployeeBalances';
import { getFYStartYear, formatFYLabel } from '@/lib/leaveSupabase/fyHelpers';
import { getPaidLeaveLockReason } from '@/lib/leavePolicy';
import { getLeavePolicyConfig } from '@/lib/leaveSupabase/leaveConfig';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

interface UnmarkedItem {
  date: string;
  kind: 'absent' | 'half_day';
  detail: string;
  firstPunch?: string | null;
  lastPunch?: string | null;
  dayCount: number;
  uncoveredSession?: 'AM' | 'PM';
  paidLeaveUnavailableReason?: string;
  rejectedHalfDay?: boolean;
}

type RejectedHalfDay = {
  employee_id: string;
  exception_date: string;
  first_punch: string | null;
  last_punch: string | null;
  employee: { full_name: string; employee_code: string; department: string; office: string; date_of_joining: string | null };
};

interface GroupedUnmarkedEmployee {
  employeeId: string;
  name: string;
  employeeCode: string;
  department: string;
  office: string;
  balances: {
    sl: number;
    cl: number;
    pl: number;
    totalPaid: number;
  };
  unmarkedItems: UnmarkedItem[];
  totalUnmarkedDays: number;
  canCoverWithPaidBalance: boolean;
}

export async function GET(req: NextRequest) {
  try {
    const requester = await getCurrentEmployee();
    if (!requester || (requester.role !== 'hr_super_admin')) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 });
    }

    const { searchParams } = req.nextUrl;
    const employeeId = searchParams.get('employeeId');
    const now = new Date();
    const year = parseInt(searchParams.get('year') ?? String(now.getUTCFullYear()), 10);
    const month = parseInt(searchParams.get('month') ?? String(now.getUTCMonth() + 1), 10);

    if (isNaN(year) || isNaN(month) || month < 1 || month > 12) {
      return NextResponse.json({ error: 'Valid year and month (1-12) are required' }, { status: 400 });
    }

    // Leave cycle window: 25th of month M-1 to 24th of month M
    const lwpStartDate = new Date(Date.UTC(year, month - 2, 25));
    const lwpWindowStart = lwpStartDate.toISOString().slice(0, 10);
    const lwpEndDate = new Date(Date.UTC(year, month - 1, 24));
    const lwpWindowEnd = lwpEndDate.toISOString().slice(0, 10);

    const supabase = await createLeaveClient();

    // 1. Fetch biometric attendance exceptions (absentees & half days) in this cycle
    const { absentees, halfDayCandidates } = await getAttendanceExceptionsRange(
      supabase,
      lwpWindowStart,
      lwpWindowEnd,
      { payrollAbsenceCoverage: true, includePendingRegularisations: true },
    );

    // 2. Fetch employee balances for current FY
    const fyStartYear = getFYStartYear(new Date(year, month - 1, 15));
    const { rows: balanceRows } = await getEmployeeBalancesByFY(supabase, fyStartYear, employeeId ?? undefined, { includeLwp: false });
    const balanceMap = new Map<string, { sl: number; cl: number; pl: number; totalPaid: number }>();
    for (const b of balanceRows ?? []) {
      const sl = Number((b.SL ?? 0).toFixed(2));
      const cl = Number((b.CL ?? 0).toFixed(2));
      const pl = Number((b.PL ?? 0).toFixed(2));
      balanceMap.set(b.employeeId, {
        sl,
        cl,
        pl,
        totalPaid: Number((sl + cl + pl).toFixed(2)),
      });
    }

    // 3. Group by employee
    const employeeMap = new Map<string, GroupedUnmarkedEmployee>();

    // Process full-day absentees
    for (const a of absentees ?? []) {
      if (employeeId && a.employeeId !== employeeId) continue;
      if (!employeeMap.has(a.employeeId)) {
        const bal = balanceMap.get(a.employeeId) ?? { sl: 0, cl: 0, pl: 0, totalPaid: 0 };
        employeeMap.set(a.employeeId, {
          employeeId: a.employeeId,
          name: a.employeeName,
          employeeCode: a.employeeCode,
          department: a.department || 'General',
          office: a.office || 'WonderBiz',
          balances: bal,
          unmarkedItems: [],
          totalUnmarkedDays: 0,
          canCoverWithPaidBalance: false,
        });
      }
      const entry = employeeMap.get(a.employeeId)!;
      const dayCount = a.dayCount ?? 1;
      entry.unmarkedItems.push({
        date: a.date,
        kind: dayCount === 0.5 ? 'half_day' : 'absent',
        detail: dayCount === 0.5
          ? `No punches on the uncovered half-day${a.uncoveredSession ? ` (${a.uncoveredSession})` : ''}`
          : 'Full day absent (no punches recorded)',
        dayCount,
        uncoveredSession: a.uncoveredSession,
      });
      entry.totalUnmarkedDays += dayCount;
    }

    // Process half-day candidates
    for (const h of halfDayCandidates ?? []) {
      if (employeeId && h.employeeId !== employeeId) continue;
      if (!employeeMap.has(h.employeeId)) {
        const bal = balanceMap.get(h.employeeId) ?? { sl: 0, cl: 0, pl: 0, totalPaid: 0 };
        employeeMap.set(h.employeeId, {
          employeeId: h.employeeId,
          name: h.employeeName,
          employeeCode: h.employeeCode,
          department: h.department || 'General',
          office: h.office || 'WonderBiz',
          balances: bal,
          unmarkedItems: [],
          totalUnmarkedDays: 0,
          canCoverWithPaidBalance: false,
        });
      }
      const entry = employeeMap.get(h.employeeId)!;
      entry.unmarkedItems.push({
        date: h.date,
        kind: 'half_day',
        detail: h.reason || 'Under 5 hours worked / single punch',
        firstPunch: h.firstPunch,
        lastPunch: h.lastPunch,
        dayCount: 0.5,
      });
      entry.totalUnmarkedDays = Number((entry.totalUnmarkedDays + 0.5).toFixed(2));
    }

    // A rejected attendance-linked request remains unresolved until HR records
    // the final outcome. Prior automatic LWP records are already resolved.
    const rejected = await selectAllRows<RejectedHalfDay>((from, to) => {
      const query = supabase.from('attendance_exceptions')
        .select('employee_id, exception_date, first_punch, last_punch, employee:employees!attendance_exceptions_employee_id_fkey!inner(full_name, employee_code, department, office, date_of_joining), request:leave_requests!attendance_exceptions_leave_request_id_fkey!inner(status)')
        .eq('employee_choice', 'half_day').eq('resolution', 'pending').eq('request.status', 'rejected')
        .eq('employee.is_deleted', false).gte('exception_date', lwpWindowStart).lte('exception_date', lwpWindowEnd);
      if (employeeId) query.eq('employee_id', employeeId);
      return query.order('id').range(from, to).returns<RejectedHalfDay[]>();
    });
    if (rejected.error) throw new Error(rejected.error.message);
    if (rejected.data.length) {
      const ids = [...new Set(rejected.data.map((row) => row.employee_id))];
      const [approved, regularised] = await Promise.all([
        selectAllRows<{ employee_id: string; start_date: string; end_date: string }>((from, to) =>
          supabase.from('leave_requests').select('employee_id, start_date, end_date')
            .in('employee_id', ids).in('status', ['approved', 'auto_lwp']).lte('start_date', lwpWindowEnd)
            .gte('end_date', lwpWindowStart).order('id').range(from, to)),
        getApprovedRegularisedDays(supabase, lwpWindowStart, lwpWindowEnd, employeeId ?? undefined),
      ]);
      if (approved.error || regularised.error) throw new Error('Could not check final decisions for rejected half-days.');
      const regularisedKeys = new Set(regularised.data.map((row) => row.employee_id + '__' + row.regularised_date));
      for (const row of rejected.data) {
        const { employee, employee_id: id, exception_date: date } = row;
        if ((employee.date_of_joining && date < employee.date_of_joining) || regularisedKeys.has(id + '__' + date)
          || approved.data.some((leave) => leave.employee_id === id && leave.start_date <= date && leave.end_date >= date)) continue;
        const group = employeeMap.get(id) ?? {
          employeeId: id, name: employee.full_name, employeeCode: employee.employee_code,
          department: employee.department, office: employee.office,
          balances: balanceMap.get(id) ?? { sl: 0, cl: 0, pl: 0, totalPaid: 0 },
          unmarkedItems: [], totalUnmarkedDays: 0, canCoverWithPaidBalance: false,
        };
        group.unmarkedItems.push({
          date, kind: 'half_day', dayCount: 0.5, rejectedHalfDay: true,
          detail: 'Half-day request rejected · Awaiting HR decision',
          firstPunch: row.first_punch, lastPunch: row.last_punch,
        });
        group.totalUnmarkedDays += 0.5;
        employeeMap.set(id, group);
      }
    }

    const [profiles, { config }] = await Promise.all([
      employeeMap.size > 0
        ? supabase.from('employees').select('id, role, date_of_joining, probation_months').in('id', [...employeeMap.keys()])
        : { data: [], error: null },
      getLeavePolicyConfig(supabase),
    ]);
    if (profiles.error) throw new Error('Could not verify paid leave eligibility.');
    const profileById = new Map((profiles.data ?? []).map((profile) => [profile.id, profile]));
    const employees = Array.from(employeeMap.values()).map((emp) => {
      const profile = profileById.get(emp.employeeId);
      for (const item of emp.unmarkedItems) {
        item.paidLeaveUnavailableReason = profile
          ? getPaidLeaveLockReason(profile, item.date, profile.probation_months ?? config.probationUnlockMonths) ?? undefined
          : 'Could not verify paid leave eligibility.';
        if (!item.paidLeaveUnavailableReason && Math.max(emp.balances.sl, emp.balances.cl, emp.balances.pl) < item.dayCount) {
          item.paidLeaveUnavailableReason = 'No paid leave type has enough balance for this date.';
        }
      }
      emp.unmarkedItems.sort((x, y) => x.date.localeCompare(y.date));
      emp.canCoverWithPaidBalance = emp.balances.totalPaid >= emp.totalUnmarkedDays;
      return emp;
    }).sort((a, b) => b.totalUnmarkedDays - a.totalUnmarkedDays || a.name.localeCompare(b.name));

    const totalUnmarkedDays = employees.reduce((sum, e) => sum + e.totalUnmarkedDays, 0);
    const staffWithSufficientBalanceCount = employees.filter((e) => e.canCoverWithPaidBalance).length;
    const staffWithZeroBalanceCount = employees.filter((e) => e.balances.totalPaid === 0).length;

    return NextResponse.json({
      success: true,
      year,
      month,
      monthLabel: `${MONTH_NAMES[month - 1]} ${year}`,
      fyLabel: formatFYLabel(fyStartYear),
      lwpWindow: { start: lwpWindowStart, end: lwpWindowEnd },
      summary: {
        totalStaffCount: employees.length,
        totalUnmarkedDays: Number(totalUnmarkedDays.toFixed(2)),
        staffWithSufficientBalanceCount,
        staffWithZeroBalanceCount,
      },
      employees,
    });
  } catch (err: any) {
    console.error('Error fetching unmarked absences report:', err);
    return NextResponse.json({ error: reportPublicError(err.message || 'Internal server error', "app/api/leave/admin/reports/payable-days/unmarked") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const requester = await getCurrentEmployee();
    if (!requester || (requester.role !== 'hr_super_admin')) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const { year, month, employeeId, remindAll, excludedEmployeeIds, includedEmployeeIds } = body;

    if (!year || !month) {
      return NextResponse.json({ error: 'year and month are required' }, { status: 400 });
    }

    const lwpStartDate = new Date(Date.UTC(year, month - 2, 25));
    const lwpWindowStart = lwpStartDate.toISOString().slice(0, 10);
    const lwpEndDate = new Date(Date.UTC(year, month - 1, 24));
    const lwpWindowEnd = lwpEndDate.toISOString().slice(0, 10);
    const monthLabel = `${MONTH_NAMES[month - 1]} ${year}`;

    const supabase = await createLeaveClient();

    // 1. Fetch unmarked absences in cycle
    const { absentees, halfDayCandidates } = await getAttendanceExceptionsRange(
      supabase,
      lwpWindowStart,
      lwpWindowEnd,
      { payrollAbsenceCoverage: true, includePendingRegularisations: true },
    );

    // 2. Fetch balances
    const fyStartYear = getFYStartYear(new Date(year, month - 1, 15));
    const { rows: balanceRows } = await getEmployeeBalancesByFY(supabase, fyStartYear, undefined, { includeLwp: false });
    const balanceMap = new Map<string, { sl: number; cl: number; pl: number; totalPaid: number }>();
    for (const b of balanceRows ?? []) {
      const sl = Number((b.SL ?? 0).toFixed(2));
      const cl = Number((b.CL ?? 0).toFixed(2));
      const pl = Number((b.PL ?? 0).toFixed(2));
      balanceMap.set(b.employeeId, { sl, cl, pl, totalPaid: Number((sl + cl + pl).toFixed(2)) });
    }

    // 3. Group by employee
    const employeeItems = new Map<string, { name: string; items: { date: string; type: string }[] }>();

    for (const a of absentees ?? []) {
      if (!employeeItems.has(a.employeeId)) {
        employeeItems.set(a.employeeId, { name: a.employeeName, items: [] });
      }
      employeeItems.get(a.employeeId)!.items.push({ date: a.date, type: a.dayCount === 0.5 ? 'Half Day Absent' : 'Full Day Absent' });
    }

    for (const h of halfDayCandidates ?? []) {
      if (!employeeItems.has(h.employeeId)) {
        employeeItems.set(h.employeeId, { name: h.employeeName, items: [] });
      }
      employeeItems.get(h.employeeId)!.items.push({ date: h.date, type: 'Half Day (< 5h)' });
    }

    // 4. Determine target employees
    const targetEmployeeIds: string[] = [];
    if (remindAll) {
      const excluded = new Set(Array.isArray(excludedEmployeeIds) ? excludedEmployeeIds : []);
      const included = Array.isArray(includedEmployeeIds) ? new Set(includedEmployeeIds) : null;
      targetEmployeeIds.push(...Array.from(employeeItems.keys()).filter((id) =>
        !excluded.has(id) && (!included || included.has(id))));
    } else if (employeeId && employeeItems.has(employeeId)) {
      targetEmployeeIds.push(employeeId);
    } else {
      return NextResponse.json({ error: 'No matching employee found with unmarked absences' }, { status: 400 });
    }

    if (targetEmployeeIds.length === 0) {
      return NextResponse.json({ success: true, message: 'No unmarked absences found to remind.', remindedCount: 0 });
    }

    const notificationsToInsert: any[] = [];

    for (const empId of targetEmployeeIds) {
      const data = employeeItems.get(empId);
      if (!data) continue;

      const balances = balanceMap.get(empId) ?? { sl: 0, cl: 0, pl: 0, totalPaid: 0 };
      const dateListStr = data.items.map((i) => `• ${i.date} (${i.type})`).join('\n');

      const title = `Action Required: ${data.items.length} Unmarked Absence(s) for ${monthLabel} Payroll`;
      const bodyText =
        `Dear ${data.name},\n\n` +
        `Our biometric attendance logs indicate unmarked absence(s) for the ${monthLabel} payroll cycle (${lwpWindowStart} to ${lwpWindowEnd}):\n\n` +
        `${dateListStr}\n\n` +
        `Your Available Paid Balance:\n` +
        `• Sick Leave (SL): ${balances.sl} days\n` +
        `• Casual Leave (CL): ${balances.cl} days\n` +
        `• Privilege Leave (PL): ${balances.pl} days\n` +
        `Total Paid Leave Available: ${balances.totalPaid} days.\n\n` +
        `IMPORTANT: Please submit your leave application or attendance regularisation in the portal before the 24th payroll cutoff.\n` +
        `Your reviewer will decide how to record any unresolved dates. Approved Leave Without Pay (LWP) reduces your paid days.`;

      notificationsToInsert.push({
        recipient_employee_id: empId,
        type: 'leave_reminder',
        title,
        body: bodyText,
        created_at: new Date().toISOString(),
      });
    }

    if (notificationsToInsert.length > 0) {
      const { error: notifErr } = await supabase.from('notifications').insert(notificationsToInsert);
      if (notifErr) {
        return NextResponse.json({ error: reportPublicError(notifErr, "app/api/leave/admin/reports/payable-days/unmarked") }, { status: 500 });
      }
    }

    return NextResponse.json({
      success: true,
      remindedCount: notificationsToInsert.length,
      message: `Successfully sent reminders to ${notificationsToInsert.length} employee(s) with their unmarked dates and available leave balances.`,
    });
  } catch (err: any) {
    console.error('Error sending unmarked absences reminder:', err);
    return NextResponse.json({ error: reportPublicError(err.message || 'Internal server error', "app/api/leave/admin/reports/payable-days/unmarked") }, { status: 500 });
  }
}

