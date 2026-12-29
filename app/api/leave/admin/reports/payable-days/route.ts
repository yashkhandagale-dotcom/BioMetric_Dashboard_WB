import { createHash } from 'node:crypto';
import { adjustedDays, nextCycle, type Ledger, type SettlementReview } from '@/lib/payrollLedger';
import { reviewLedger } from '@/lib/leaveSupabase/payrollClose';
import { mumbaiPayrollMonths, payrollPeriod, payrollToday } from '@/lib/payrollPeriod';
import { reportPublicError } from '@/lib/serverErrors';
import { ADMINISTRATIVE_EMPLOYEE_CODE } from '@/lib/adminAccount';
import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getLwpDaysForEmployees } from '@/lib/leaveSupabase/lwpDayCount';
import { getSavedFnFPayrollDays } from '@/lib/leaveSupabase/fnfCalculator';
import { buildHolidayLookup, getAttendanceExceptionsRange, selectAllRows } from '@/lib/attendanceExceptions';
import { getMissingPayrollAttendance } from '@/lib/payrollAttendanceCoverage';
import { getEmployeeBalancesByFY } from '@/lib/leaveSupabase/getEmployeeBalances';
import { getFYStartYear } from '@/lib/leaveSupabase/fyHelpers';
import { getJoiningMonthPay, netPayDays } from '@/lib/leaveSupabase/newJoinerPay';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

interface EmployeeRow {
  id: string;
  employee_code: string;
  full_name: string;
  department: string | null;
  office: string | null;
  employment_status: string;
  date_of_joining: string | null;
  date_of_exit: string | null;
  is_deleted: boolean;
}

export async function GET(req: NextRequest) {
  return handleReport(req);
}

export async function POST(req: NextRequest) {
  return handleReport(req);
}

async function handleReport(req: NextRequest) {
  const requester = await getCurrentEmployee();
  if (!requester || (requester.role !== 'hr_super_admin')) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 });
  }

  const clock = payrollToday();
  let closeVersion = '';
  let recordedOnly = false;
  let year: number;
  let month: number; // 1-12
  let clampNewJoiners = false; // default: full month (spec requirement)
  let excludeExited = true;     // default: exclude exited/F&F employees
  const searchParams = req.nextUrl.searchParams;

  if (req.method === 'POST') {
    try {
      const body = await req.json();
      if (body.action === 'finalise') {
        if (!body.version || typeof body.version !== 'string') return NextResponse.json({ error: 'Refresh the report.' }, { status: 409 });
        closeVersion = body.version;
        recordedOnly = body.recordedOnly === true;
      }
      year = Number(body.year);
      month = Number(body.month);
      if (typeof body.clampNewJoiners === 'boolean') clampNewJoiners = body.clampNewJoiners;
      if (typeof body.excludeExited === 'boolean') excludeExited = body.excludeExited;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }
  } else {
    year = Number(searchParams.get('year') ?? clock.year);
    month = Number(searchParams.get('month') ?? clock.month);
    if (searchParams.has('clampNewJoiners')) {
      clampNewJoiners = searchParams.get('clampNewJoiners') === 'true';
    }
    if (searchParams.has('excludeExited')) {
      excludeExited = searchParams.get('excludeExited') !== 'false';
    }
  }

  const period = payrollPeriod(year, month, clock);
  if (period.error) return NextResponse.json({ error: period.error }, { status: 400 });
  const preview = searchParams.get('allowUnreconciledPreview') === 'true';
  if (period.provisional && !preview) {
    return NextResponse.json({ error: 'Provisional payroll. Exports open on the 25th at 00:00 IST.' }, { status: 409 });
  }

  // Universal Indian Payroll Standard: all months are computed on a fixed 30-day base
  const STANDARD_MONTH_BASE = 30;

  // Days in calendar month M (kept for reference and calendar boundary filtering)
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthStartISO = `${year}-${String(month).padStart(2, '0')}-01`;
  const monthEndISO = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;

  // LWP window: fixed [25th of month M-1, 24th of month M]
  const lwpStartDate = new Date(Date.UTC(year, month - 2, 25));
  const lwpWindowStart = lwpStartDate.toISOString().slice(0, 10);
  const lwpWindowEnd = period.end;

  const db = createLeaveServiceClient();
  const conflict = (error: string) => NextResponse.json({ error }, { status: 409 });
  // Each upload is grouped by calendar month. Ignore empty containers created before a failed import.
  if (req.method === 'GET' && searchParams.get('periods') === 'true') {
    const uploads = await db.from('uploaded_months')
      .select('attendance_records!inner(office_code,date)')
      .eq('attendance_records.office_code', 'MUM')
      .lte('attendance_records.date', clock.today)
      .limit(1, { referencedTable: 'attendance_records' });
    if (uploads.error) return conflict('Could not load Mumbai biometric months.');
    return NextResponse.json({ months: mumbaiPayrollMonths(uploads.data, clock) },
      { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const saved = await db.from('payroll_closes').select('snapshot').eq('period', monthStartISO).maybeSingle();
  const unavailable = saved.error?.code === 'PGRST205' || saved.error?.code === '42P01';
  if (saved.error && !unavailable) return conflict('Could not verify payroll history. Retry before exporting.');
  if (saved.data) {
    const snapshot = saved.data.snapshot;
    // Older snapshots kept source dates only in the ledger. Never infer them from live leave.
    if (snapshot.employees.some((e: { lwpDays: number; lwpDates?: string[] }) => e.lwpDays && !e.lwpDates)) {
      const archived = await db.from('payroll_closes').select('ledger').eq('period', monthStartISO).single();
      const entries = (archived.data?.ledger as Ledger | undefined)?.[monthStartISO];
      for (const row of snapshot.employees) {
        const entry = entries?.[row.employeeId];
        if (entry && entry.days === row.lwpDays) row.lwpDates ??= entry.dates;
      }
    }
    return NextResponse.json(snapshot);
  }
  const mumbai = await db.from('attendance_records').select('date').eq('office_code', 'MUM')
    .gte('date', monthStartISO).lte('date', monthEndISO < clock.today ? monthEndISO : clock.today).limit(1);
  if (mumbai.error) return conflict('Could not verify Mumbai biometric attendance.');
  if (!mumbai.data.length) return conflict('Upload Mumbai biometric attendance for this month before generating payroll.');
  const latest = unavailable ? null : await db.from('payroll_closes').select('period,ledger')
    .order('period', { ascending: false }).limit(1).maybeSingle();
  if (latest?.error) return conflict('Could not verify previous payroll.');
  const previous: string | null = latest?.data?.period ?? null;
  const expected = previous ? nextCycle(previous) : null;
  const blocked = unavailable ? 'Finalisation needs database migration 0040.'
    : expected && expected !== monthStartISO ? 'Next open payroll is ' + expected.slice(0, 7) + '. Other months are view only.'
    : excludeExited ? 'Include exited employees to finalise the full roster.' : '';
  if (closeVersion && (blocked || preview || period.provisional)) return conflict(blocked || 'Cannot finalise a preview.');
  const supabase = await createLeaveClient();

  // 2. Fetch non-deleted employees
  const { data: employees, error: empErr } = await supabase
    .from('employees')
    .select('id, employee_code, full_name, department, office, employment_status, date_of_joining, date_of_exit, is_deleted')
    .neq('employee_code', ADMINISTRATIVE_EMPLOYEE_CODE)
    .eq('is_deleted', false)
    .order('full_name', { ascending: true }).order('id');

  if (empErr) {
    return NextResponse.json({ error: reportPublicError(empErr, "app/api/leave/admin/reports/payable-days") }, { status: 500 });
  }

  // 2. Query F&F calculations for exited employees to obtain exact settlement payable days
  const fnfMap = new Map<string, Parameters<typeof getSavedFnFPayrollDays>[0]>();
  const { data: fnfRows, error: fnfError } = await supabase
    .from('fnf_calculations')
    .select('employee_id, last_working_day, payable_days, calculation_detail')
    .gte('last_working_day', monthStartISO)
    .lte('last_working_day', monthEndISO)
    .order('calculated_at', { ascending: false })
    .order('id', { ascending: false });

  if (fnfError) {
    return NextResponse.json({ error: reportPublicError(fnfError, 'load Full & Final payroll calculations') }, { status: 500 });
  }
  for (const r of fnfRows ?? []) {
    if (r.employee_id && !fnfMap.has(r.employee_id)) fnfMap.set(r.employee_id, r);
  }

  // 3. Filter and categorize employees (Onboard, Notice, FF Exited)
  interface CategorizedEmployee {
    emp: EmployeeRow;
    category: 'ONBOARD' | 'NOTICE' | 'FF_EXITED';
  }

  const eligibleEmployees: CategorizedEmployee[] = [];
  for (const emp of (employees as EmployeeRow[] ?? [])) {
    // Skip ghost cards: blank name, pure numbers, or name equals employee code
    const name = (emp.full_name || '').trim();
    const code = (emp.employee_code || '').trim();
    if (!name || name.toLowerCase() === code.toLowerCase() || !/[a-zA-Z]/.test(name)) {
      continue;
    }

    // Only include employee if they joined on or before the end of this month
    if (emp.date_of_joining && emp.date_of_joining > monthEndISO) {
      continue;
    }

    const isExited = emp.employment_status === 'exited' || (emp.date_of_exit && emp.date_of_exit <= monthEndISO);
    const hasFnf = fnfMap.has(emp.id);

    if (isExited || hasFnf) {
      // If excludeExited is explicitly toggled by user, skip
      if (excludeExited) continue;

      // Only include exited employee if their exit date / last working day falls in this pay cycle
      const exitDate = emp.date_of_exit || fnfMap.get(emp.id)?.last_working_day;
      if (exitDate && (exitDate < monthStartISO || exitDate > monthEndISO)) {
        continue; // Exited prior to this cycle or far in the future
      }
      eligibleEmployees.push({ emp, category: 'FF_EXITED' });
    } else if (emp.employment_status === 'notice_period') {
      eligibleEmployees.push({ emp, category: 'NOTICE' });
    } else {
      eligibleEmployees.push({ emp, category: 'ONBOARD' });
    }
  }

  const years = [...new Set([lwpWindowStart.slice(0, 4), lwpWindowEnd.slice(0, 4)])];
  const [attendance, holidays] = await Promise.all([
    selectAllRows<{ office_code: string; date: string }>((from, to) =>
      supabase.from('attendance_records').select('office_code,date')
        .gte('date', lwpWindowStart).lte('date', lwpWindowEnd).order('id').range(from, to)),
    selectAllRows<{ office_code: string; date: string }>((from, to) =>
      supabase.from('custom_holidays').select('office_code,date')
        .gte('date', lwpWindowStart).lte('date', lwpWindowEnd).order('id').range(from, to)),
  ]);
  const coverageError = attendance.error ?? holidays.error;
  if (coverageError) {
    return NextResponse.json({ error: reportPublicError(coverageError, 'verify payroll attendance', 'Could not verify attendance for this payroll cycle.') }, { status: 500 });
  }
  const attendanceEmployees = eligibleEmployees.filter(({ emp, category }) =>
    category !== 'FF_EXITED' || !fnfMap.has(emp.id));
  const ranges = attendanceEmployees.map(({ emp }) => ({
    office: emp.office ?? 'WonderBiz',
    start: emp.date_of_joining && emp.date_of_joining > lwpWindowStart ? emp.date_of_joining : lwpWindowStart,
    end: emp.date_of_exit && emp.date_of_exit < lwpWindowEnd ? emp.date_of_exit : lwpWindowEnd,
  }));
  const holidayLookup = buildHolidayLookup(attendanceEmployees.map(({ emp }) => ({ office: emp.office ?? 'WonderBiz' })), years, holidays.data);
  const missingAttendance = getMissingPayrollAttendance(ranges, attendance.data, holidayLookup);
  const attendanceRecordsCount = attendance.data.length;
  const hasAttendance = missingAttendance.length === 0;
  if (!hasAttendance && !preview) {
    const examples = missingAttendance.slice(0, 5).join(', ');
    return NextResponse.json({
      error: `Attendance is missing for ${missingAttendance.length} office work date(s), including ${examples}. Upload the missing attendance before exporting.`,
      hasAttendance, attendanceRecordsCount, year, month,
      monthLabel: MONTH_NAMES[month - 1] + ' ' + year,
      lwpWindow: { start: lwpWindowStart, end: lwpWindowEnd },
    }, { status: 400 });
  }

  // 4. Batch count approved LWP days in [lwpWindowStart, lwpWindowEnd]
  const employeeIds = eligibleEmployees.map((e) => e.emp.id);
  const joiningDates = new Map(eligibleEmployees.flatMap(({ emp }) =>
    emp.date_of_joining ? [[emp.id, emp.date_of_joining] as const] : []));
  const sources = new Map<string, string[]>();
  const { countMap: lwpCountMap, error: lwpErr } = await getLwpDaysForEmployees(
    supabase,
    employeeIds,
    lwpWindowStart,
    lwpWindowEnd,
    joiningDates, sources,
  );

  if (lwpErr) {
    return NextResponse.json({ error: reportPublicError(lwpErr, 'verify payroll LWP', 'Could not verify LWP deductions. Review requests that cross the payroll cutoff before exporting.') }, { status: 500 });
  }

  // 4b. Detect unmarked/unapplied absences directly from biometric attendance exceptions in [lwpWindowStart, lwpWindowEnd]
  const unmarkedAbsentCountMap = new Map<string, number>();
  const previousMonthEnd = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const previousWindowStart = new Date(Date.UTC(year, month - 3, 25)).toISOString().slice(0, 10);
  const previousWindowEnd = new Date(Date.UTC(year, month - 2, 24)).toISOString().slice(0, 10);
  const priorJoiners = eligibleEmployees.flatMap(({ emp }) => {
    const joining = getJoiningMonthPay(emp.date_of_joining, previousMonthEnd, STANDARD_MONTH_BASE);
    // Joining-month exits use the existing full-and-final calculation.
    return joining?.defer && (!emp.date_of_exit || emp.date_of_exit > previousMonthEnd)
      ? [{ id: emp.id, grossDays: joining.grossDays }] : [];
  });
  const carrySources = new Map<string, string[]>();
  const carryLwp = new Map<string, number>();
  const priorCarry = new Map<string, number>();
  try {
    const options = { includePendingRegularisations: true, payrollAbsenceCoverage: true };
    const priorIds = priorJoiners.filter(({ id }) => joiningDates.get(id)! <= previousWindowEnd).map(({ id }) => id);
    const [{ absentees, halfDayCandidates }, previousLwp] = await Promise.all([
      getAttendanceExceptionsRange(supabase, lwpWindowStart, period.attendanceEnd, options),
      priorIds.length ? getLwpDaysForEmployees(supabase, priorIds, previousWindowStart, previousWindowEnd, joiningDates, carrySources) : null,
    ]);
    if (previousLwp?.error) throw new Error(previousLwp.error);
    for (const a of absentees ?? []) {
      const current = unmarkedAbsentCountMap.get(a.employeeId) ?? 0;
      unmarkedAbsentCountMap.set(a.employeeId, current + (a.dayCount ?? 1));
    }
    for (const h of halfDayCandidates) {
      unmarkedAbsentCountMap.set(h.employeeId, (unmarkedAbsentCountMap.get(h.employeeId) ?? 0) + 0.5);
    }
    for (const { id, grossDays } of priorJoiners) {
      carryLwp.set(id, previousLwp?.countMap.get(id) ?? 0);
      priorCarry.set(id, netPayDays(grossDays, previousLwp?.countMap.get(id) ?? 0));
    }
  } catch (err) {
    console.warn('Could not fetch attendance exceptions for cycle:', err);
    return NextResponse.json({ error: 'Could not verify attendance exceptions and approved regularisations for this payroll cycle.' }, { status: 500 });
  }

  // 4c. Fetch current FY leave balances so HR knows if unmarked absentees have Paid Leave (SL/CL/PL) available
  const fyStartYear = getFYStartYear(new Date(year, month - 1, 15));
  const { rows: balanceRows } = await getEmployeeBalancesByFY(supabase, fyStartYear, undefined, { includeLwp: false });
  const balanceMap = new Map<string, { SL: number; CL: number; PL: number }>();
  for (const b of balanceRows ?? []) {
    balanceMap.set(b.employeeId, { SL: b.SL, CL: b.CL, PL: b.PL });
  }

  // 5. Calculate payable days per employee using fixed 30-day base
  let totalPayableDaysSum = 0;
  let totalLwpDaysSum = 0;
  let totalUnmarkedAbsentDaysSum = 0;
  let onboardCount = 0;
  let noticeCount = 0;
  let ffExitedCount = 0;

  const resultRows = eligibleEmployees.map(({ emp, category }) => {
    let employeeGrossDays = STANDARD_MONTH_BASE;
    let note = '';
    let lwpDays = lwpCountMap.get(emp.id) ?? 0;
    let unmarkedAbsentDays = unmarkedAbsentCountMap.get(emp.id) ?? 0;
    const balances = balanceMap.get(emp.id) ?? { SL: 0, CL: 0, PL: 0 };
    const paidBalanceAvailable = Number((balances.SL + balances.CL + balances.PL).toFixed(2));
    let totalDeductedDays = lwpDays;
    const joining = getJoiningMonthPay(emp.date_of_joining, monthEndISO, STANDARD_MONTH_BASE);
    let payableDays = 0;

    if (category === 'FF_EXITED') {
      ffExitedCount++;
      const fnf = fnfMap.get(emp.id);
      if (fnf) {
        const saved = getSavedFnFPayrollDays(fnf, STANDARD_MONTH_BASE);
        payableDays = saved.payableDays;
        employeeGrossDays = saved.grossDays;
        lwpDays = saved.lwpDays;
        unmarkedAbsentDays = saved.unmarkedAbsentDays;
        totalDeductedDays = saved.deductedDays;
        note = `F&F Settlement: LWD ${fnf.last_working_day}, ${payableDays} payable days (pre-computed).`;
      } else {
        const exitDay = emp.date_of_exit ? parseInt(emp.date_of_exit.slice(8, 10), 10) : STANDARD_MONTH_BASE;
        employeeGrossDays = Math.min(exitDay, STANDARD_MONTH_BASE);
        payableDays = Math.max(0, Math.round((employeeGrossDays - totalDeductedDays) * 100) / 100);
        note = `Exited on ${emp.date_of_exit ?? 'this month'}. Gross clamped to ${employeeGrossDays} days.`;
      }
    } else if (category === 'NOTICE' && !joining?.defer) {
      noticeCount++;
      payableDays = Math.max(0, Math.round((employeeGrossDays - totalDeductedDays) * 100) / 100);
      note = `Notice period (exit: ${emp.date_of_exit ?? 'TBD'}). Standard 30-day base.`;
    } else {
      if (category === 'NOTICE') noticeCount++;
      else onboardCount++;
      // Check if new joiner mid-month and clamping is requested
      if (joining && (clampNewJoiners || joining.defer)) {
        employeeGrossDays = joining.grossDays;
        note = `New joiner on ${emp.date_of_joining}. Prorated from DOJ: ${employeeGrossDays} gross days.`;
      }
      payableDays = Math.max(0, Math.round((employeeGrossDays - totalDeductedDays) * 100) / 100);
    }

    if (unmarkedAbsentDays > 0) {
      if (paidBalanceAvailable >= unmarkedAbsentDays) {
        const unmarkedNote = `${unmarkedAbsentDays} unmarked absence day(s) detected. Has ${paidBalanceAvailable} paid balance available (${balances.SL} SL, ${balances.CL} CL, ${balances.PL} PL) — can be marked as Paid Leave in Absentees panel.`;
        note = note ? `${note} • ${unmarkedNote}` : unmarkedNote;
      } else {
        const unmarkedNote = `${unmarkedAbsentDays} unmarked absence day(s) detected. Insufficient paid balance (${paidBalanceAvailable} available) — review and mark LWP explicitly if applicable.`;
        note = note ? `${note} • ${unmarkedNote}` : unmarkedNote;
      }
    }

    const deferredDays = category !== 'FF_EXITED' && joining?.defer ? payableDays : 0;
    const carriedDays = priorCarry.get(emp.id) ?? 0;
    const currentPayableDays = netPayDays(payableDays, deferredDays);
    const totalDaysToPay = Math.round((currentPayableDays + carriedDays) * 100) / 100;
    if (deferredDays > 0) note += ` • ${deferredDays} day(s) deferred to next salary (joined with ${joining?.calendarDays} calendar day(s) left).`;
    if (carriedDays > 0) note += ` • Includes ${carriedDays} day(s) carried from the prior salary month.`;
    totalPayableDaysSum += totalDaysToPay;
    totalLwpDaysSum += lwpDays;
    totalUnmarkedAbsentDaysSum += unmarkedAbsentDays;

    return {
      employeeId: emp.id,
      employeeCode: emp.employee_code,
      name: emp.full_name,
      department: emp.department ?? 'General',
      office: emp.office ?? 'WonderBiz',
      category,
      employmentStatus: emp.employment_status,
      dateOfJoining: emp.date_of_joining,
      dateOfExit: emp.date_of_exit,
      standardBaseDays: STANDARD_MONTH_BASE,
      totalDaysInMonth: employeeGrossDays,
      lwpDays,
      lwpDates: category === 'FF_EXITED' && fnfMap.has(emp.id) ? [] : sources.get(emp.id) ?? [],
      unmarkedAbsentDays,
      totalDeductedDays,
      availableBalances: {
        sl: balances.SL,
        cl: balances.CL,
        pl: balances.PL,
        totalPaid: paidBalanceAvailable,
      },
      payableDays: totalDaysToPay,
      currentPayableDays,
      carriedDays,
      deferredDays,
      notes: note,
    };
  });

  let review;
  try {
    review = await reviewLedger(db, expected === monthStartISO ? latest?.data?.ledger as Ledger : {}, joiningDates);
  } catch {
    return conflict('Previous LWP could not be reconciled. Check the original leave dates.');
  }
  const { ledger, changes } = review;
  const settlement: SettlementReview[] = [];
  const names = new Map((employees ?? []).map(e => [e.id, e.full_name]));
  ledger[monthStartISO] = {};
  const adjusted = resultRows.map(row => {
    const id = row.employeeId;
    const exited = row.category === 'FF_EXITED';
    const adjustments = exited ? [] : changes.get(id) ?? [];
    if (!exited) changes.delete(id);
    // Joining-month deferrals are already netted from live LWP on carry-in.
    if (!exited && !getJoiningMonthPay(row.dateOfJoining, monthEndISO, STANDARD_MONTH_BASE)?.defer) {
      ledger[monthStartISO][id] = { days: row.lwpDays, dates: sources.get(id) ?? [] };
    }
    if (previous && ledger[previous] && carryLwp.has(id)) {
      ledger[previous][id] = { days: carryLwp.get(id)!, dates: carrySources.get(id) ?? [] };
    }
    const delta = adjustedDays(row.payableDays, adjustments);
    totalPayableDaysSum += delta.payableDays - row.payableDays;
    return { ...row, ...delta, totalDeductedDays: row.totalDeductedDays + delta.priorDebits - delta.priorCredits };
  });
  for (const [employeeId, entries] of changes) {
    for (const entry of entries) settlement.push({ ...entry, employeeId, name: names.get(employeeId) ?? employeeId });
  }
  const needsReview = adjusted.some(e => e.payableDays < 0 || (e.category !== 'FF_EXITED' && e.lwpDays > e.totalDaysInMonth));
  const report = {
    previous, settlement,
    exportBlocked: needsReview || Boolean(expected && expected !== monthStartISO),
    blocked: needsReview ? 'Review deductions exceeding available pay before closing.' : blocked,
    year,
    month,
    monthLabel: `${MONTH_NAMES[month - 1]} ${year}`,
    provisional: period.provisional,
    hasAttendance,
    attendanceRecordsCount,
    standardBaseDays: STANDARD_MONTH_BASE,
    daysInMonth,
    lwpWindow: {
      start: lwpWindowStart,
      end: lwpWindowEnd,
    },
    options: {
      clampNewJoiners,
      excludeExited,
    },
    summary: {
      totalEmployees: resultRows.length,
      onboardCount,
      noticeCount,
      ffExitedCount,
      totalGrossDays: resultRows.length * STANDARD_MONTH_BASE,
      totalPayableDays: Math.round(totalPayableDaysSum * 100) / 100,
      totalLwpDays: Math.round(totalLwpDaysSum * 100) / 100,
      totalUnmarkedAbsentDays: Math.round(totalUnmarkedAbsentDaysSum * 100) / 100,
      unmarkedAbsentEmployeeCount: resultRows.filter((r) => (r.unmarkedAbsentDays ?? 0) > 0).length,
    },
    employees: adjusted,
  };
  const version = createHash('sha256').update(JSON.stringify([report, ledger])).digest('hex');
  if (!closeVersion) return NextResponse.json({ ...report, version });
  if (version !== closeVersion) return conflict('Payroll changed. Refresh and review the latest figures before finalising.');
  if (needsReview || !hasAttendance || !adjusted.length) return conflict('Check attendance and deductions before closing.');
  if (totalUnmarkedAbsentDaysSum && !recordedOnly) return conflict('Confirm recorded LWP only before finalising.');
  const snapshot = { ...report, version, finalisedAt: new Date().toISOString(), recordedOnly };
  const { error } = await db.from('payroll_closes').insert({
    period: monthStartISO, previous, closed_by: requester.id, snapshot, ledger,
  });
  if (error) return conflict('Payroll could not be closed. Refresh to check for a concurrent close.');
  return NextResponse.json(snapshot);
}
