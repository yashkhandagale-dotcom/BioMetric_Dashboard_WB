import { Suspense } from 'react';
import { LeaveCardsSkeleton, LeaveTableSkeleton } from '@/components/leave/LeavePageSkeleton';
import { redirect } from 'next/navigation';
import { addMonths } from '@/lib/leavePolicy';
import { getLeavePolicyConfig } from '@/lib/leaveSupabase/leaveConfig';
import { Info, ShieldCheck, UserCheck, Users } from 'lucide-react';
import { getCurrentEmployee, type CurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getEmployeeBalanceBreakdown } from '@/lib/leaveSupabase/getEmployeeBalances';
import { selectAllRows } from '@/lib/attendanceExceptions';
import PersonalAttendanceReport from '@/components/leave/PersonalAttendanceReport';
import { MyLeaveBalanceSection, MyLeaveHistorySection } from '@/components/leave/MyLeaveSections';
import type { LeaveHistoryRow } from '@/components/leave/LeaveHistoryTable';
import WfhPanel from '@/components/leave/WfhPanel';
import { getCorrectionAction, getCorrectionWindow, isCorrectableApproval, type LeavePunch } from '@/lib/leaveCorrectionEligibility';
import { reportPublicError } from '@/lib/serverErrors';

type HistoryRow = {
  id: string;
  start_date: string;
  end_date: string;
  is_half_day: boolean;
  half_day_session: string | null;
  total_days: number;
  status: string;
  source: string;
  is_lwp_override: boolean;
  applied_on: string;
  updated_at: string;
  correction_reason: string | null;
  balance_allocation: Record<string, number> | null;
  reason: string;
  action_plan: string | null;
  lwp_override_reason: string | null;
  mixed_leave_group_id: string | null;
  advance_pl_state: LeaveHistoryRow['advancePlState'];
  approval_steps: { status: string; acted_on: string | null; comment: string | null; approver: { full_name: string } | null }[];
  employees: { id: string; full_name: string; employee_code: string; department: string; office: string } | null;
  leave_types: { code: string; display_name: string } | null;
  corrector: { full_name: string } | null;
};

// A6 — Server Component that assembles Part A: personal attendance
// report on the left, balance cards top-right, leave history
// full-width at the bottom, Apply for Leave button in the navbar
// (MeNavbar, the one client island on this page — see its own comment).
//
// History (A4) reuses LeaveHistoryTable.tsx directly, scoped to
// employee_id = the logged-in user, by querying leave_requests the
// exact same way app/api/leave/history/route.ts does — same table,
// same shape, same "recordedBy" derivation — rather than round-tripping
// through that route from a server component. All statuses
// (pending/approved/rejected/cancelled/auto_lwp) are included; there's
// no server-side status filter, LeaveHistoryTable renders whatever it's
// given and the Status column already color-codes each one.
type LeaveClient = Awaited<ReturnType<typeof createLeaveClient>>;

async function loadHistory(supabase: LeaveClient, employee: CurrentEmployee) {
  const { data: historyRaw, error: historyError } = await selectAllRows<HistoryRow>((from, to) =>
      supabase
        .from('leave_requests')
        .select(
          `
          id, start_date, end_date, is_half_day, half_day_session, total_days,
          status, source, is_lwp_override, applied_on, updated_at, correction_reason, balance_allocation, reason, action_plan, lwp_override_reason, mixed_leave_group_id, advance_pl_state,
          approval_steps ( status, acted_on, comment, approver:employees!approval_steps_approver_id_fkey ( full_name ) ),
          employees!leave_requests_employee_id_fkey ( id, full_name, employee_code, department, office ),
          leave_types ( code, display_name ),
          corrector:employees!leave_requests_corrected_by_fkey ( full_name )
        `
        )
        .eq('employee_id', employee.id)
        .order('start_date', { ascending: false }).order('id')
        .range(from, to)
        .returns<HistoryRow[]>()
    );
  if (historyError) {
    reportPublicError(historyError, "load My Leave history");
    throw new Error("Could not load leave history.");
  }
  const history: LeaveHistoryRow[] = (historyRaw ?? [])
    .filter((r) => r.employees && r.leave_types)
    .map((r) => ({
      id: r.id,
      employeeId: r.employees!.id,
      employeeName: r.employees!.full_name,
      employeeCode: r.employees!.employee_code,
      department: r.employees!.department,
      office: r.employees!.office,
      leaveTypeCode: r.leave_types!.code,
      leaveTypeLabel: r.leave_types!.display_name,
      startDate: r.start_date,
      endDate: r.end_date,
      isHalfDay: r.is_half_day,
      halfDaySession: r.half_day_session,
      totalDays: r.total_days,
      status: r.status,
      isLwpOverride: r.is_lwp_override,
      appliedOn: r.applied_on,
      recordedBy: r.source === 'hr_manual' ? 'HR (manual entry)' : 'Self-applied',
      correctedByName: (Array.isArray(r.corrector) ? r.corrector[0] : r.corrector)?.full_name ?? null,
      correctionReason: r.correction_reason,
      balanceAllocation: r.balance_allocation,
      mixedLeaveGroupId: r.mixed_leave_group_id,
      advancePlState: r.advance_pl_state,
      lwpReason: r.lwp_override_reason,
      pendingDetails: r.status === 'pending' && r.source === 'employee_apply'
        ? { reason: r.reason, actionPlan: r.action_plan ?? '', requestVersion: r.updated_at } : undefined,
      decision: (r.approval_steps ?? []).filter((step) => step.status === 'approved' || step.status === 'rejected')
        .sort((a, b) => (b.acted_on ?? '').localeCompare(a.acted_on ?? '')).map((step) => ({
          status: step.status, at: step.acted_on ?? r.updated_at, by: step.approver?.full_name ?? null,
          reason: step.status === 'rejected'
            ? step.comment
            : (step.comment || r.lwp_override_reason || (r.leave_types?.code === 'LWP' ? r.reason : null)),
        }))[0],
    }));

  const correctionWindow = getCorrectionWindow();
  const firstClosedDate = history.filter((row) => row.startDate < correctionWindow.openStart && isCorrectableApproval(row))
    .reduce<string | null>((first, row) => !first || row.startDate < first ? row.startDate : first, null);
  let punches: LeavePunch[] = [];
  if (firstClosedDate) {
    const result = await selectAllRows<LeavePunch>((from, to) => supabase.from('attendance_records')
      .select('date, in_time, out_time').eq('employee_code', employee.employee_code)
      .gte('date', firstClosedDate).lt('date', correctionWindow.openStart)
      .order('date').order('id').range(from, to));
    if (result.error) reportPublicError(result.error, 'check closed leave against attendance');
    else punches = result.data ?? [];
  }
  return history.map(row => ({
    ...row, correctionAction: getCorrectionAction(row, correctionWindow, punches, row.office),
  }));
}

async function loadBalances(supabase: LeaveClient, employee: CurrentEmployee) {
  const [{ rows: balances, error: balanceError }, { config }] = await Promise.all([
    getEmployeeBalanceBreakdown(supabase, employee.id),
    getLeavePolicyConfig(supabase),
  ]);
  const unlock = employee.date_of_joining
    ? addMonths(employee.date_of_joining, employee.probation_months ?? config.probationUnlockMonths)
    : null;
  const paidLeaveLock = employee.role === 'employee' && !employee.date_of_joining
    ? 'Paid leave is locked until HR confirms your joining details.'
    : unlock && unlock > new Date() ? 'Paid leave unlocks on ' + unlock.toISOString().slice(0, 10) + '.' : null;

  return { balances: paidLeaveLock ? balances.filter(balance => balance.code === 'LWP') : balances,
    paidLeaveLock, unavailable: !!balanceError };
}

async function refreshMyLeaveHistory() {
  'use server';
  const employee = await getCurrentEmployee();
  if (!employee) throw new Error('Sign in to load your leave history.');
  return loadHistory(await createLeaveClient(), employee);
}

async function refreshMyLeaveBalances() {
  'use server';
  const employee = await getCurrentEmployee();
  if (!employee) throw new Error('Sign in to load your leave balances.');
  return loadBalances(await createLeaveClient(), employee);
}

async function MyLeaveHistory({ supabase, employee }: { supabase: LeaveClient; employee: CurrentEmployee }) {
  const rows = await loadHistory(supabase, employee).catch(() => null);
  return <MyLeaveHistorySection initialRows={rows} load={refreshMyLeaveHistory} />;
}

async function MyLeaveBalances({ supabase, employee }: { supabase: LeaveClient; employee: CurrentEmployee }) {
  return <MyLeaveBalanceSection initialData={await loadBalances(supabase, employee)} load={refreshMyLeaveBalances} />;
}

async function loadAssignedApprovers(employee: CurrentEmployee) {
  const db = createLeaveServiceClient();
  const [deptRes, leadRes, directMgrRes] = await Promise.all([
    employee.department
      ? db
          .from('department_managers')
          .select('manager:employees!department_managers_manager_id_fkey(id, full_name, employee_code, employment_status, is_deleted)')
          .eq('department', employee.department)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    employee.reporting_lead_id
      ? db
          .from('employees')
          .select('id, full_name, employee_code, employment_status, is_deleted')
          .eq('id', employee.reporting_lead_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    employee.reporting_manager_id && employee.role !== 'employee'
      ? db
          .from('employees')
          .select('id, full_name, employee_code, employment_status, is_deleted')
          .eq('id', employee.reporting_manager_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const rawDeptMgr = deptRes.data
    ? Array.isArray((deptRes.data as any).manager)
      ? (deptRes.data as any).manager[0]
      : (deptRes.data as any).manager
    : null;
  const activeDeptMgr =
    rawDeptMgr && !rawDeptMgr.is_deleted && rawDeptMgr.employment_status !== 'exited' && rawDeptMgr.id !== employee.id
      ? { full_name: rawDeptMgr.full_name as string, employee_code: rawDeptMgr.employee_code as string }
      : null;

  const rawDirectMgr = directMgrRes.data;
  const activeDirectMgr =
    rawDirectMgr && !rawDirectMgr.is_deleted && rawDirectMgr.employment_status !== 'exited' && rawDirectMgr.id !== employee.id
      ? { full_name: rawDirectMgr.full_name, employee_code: rawDirectMgr.employee_code }
      : null;

  const rawLead = leadRes.data;
  const activeLead =
    rawLead && !rawLead.is_deleted && rawLead.employment_status !== 'exited' && rawLead.id !== employee.id
      ? { full_name: rawLead.full_name, employee_code: rawLead.employee_code }
      : null;

  const manager = activeDeptMgr ?? activeDirectMgr;
  const approverSource: 'manager' | 'lead' | 'hr' = manager ? 'manager' : activeLead ? 'lead' : 'hr';

  return { manager, lead: activeLead, approverSource };
}

export default async function LeaveMeHome() {
  const employee = await getCurrentEmployee();
  if (!employee) {
    redirect('/leave/login');
  }

  const [supabase, approvers] = await Promise.all([
    createLeaveClient(),
    loadAssignedApprovers(employee).catch(() => ({ manager: null, lead: null, approverSource: 'hr' as const })),
  ]);

  return (
    <div className="max-w-6xl space-y-6">
      {/* ── Welcome hero banner ─────────────────────────────────────── */}
      <div
        className="relative overflow-hidden rounded-2xl border border-[var(--border)] px-6 py-5 shadow-lg"
        style={{
          background: 'linear-gradient(135deg, var(--bg-card) 0%, var(--bg-elevated) 60%, var(--accent-subtle) 100%)',
        }}
      >
        {/* Decorative orb */}
        <div
          className="absolute -top-10 -right-10 w-48 h-48 rounded-full opacity-10 pointer-events-none"
          style={{ background: 'radial-gradient(circle, var(--accent) 0%, transparent 70%)' }}
        />
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent)] mb-1">My Leave Portal</p>
            <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
              {employee.full_name}
            </h1>
            <p className="text-sm text-[var(--text-muted)] mt-0.5">
              {employee.employee_code} · {employee.department} · {employee.office}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Active
            </span>
            <span className="inline-flex items-center px-3 py-1.5 rounded-full text-xs font-semibold border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)] capitalize">
              {employee.role?.replace(/_/g, ' ')}
            </span>
          </div>
        </div>

        {/* Assigned Manager & Lead strip */}
        <div className="mt-4 pt-3.5 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]/80 px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                <UserCheck size={14} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Reporting Manager</p>
                <p className="truncate font-semibold text-[var(--text-primary)]">
                  {approvers.manager ? `${approvers.manager.full_name} (${approvers.manager.employee_code})` : 'Not assigned'}
                </p>
              </div>
            </div>
            {approvers.approverSource === 'manager' && (
              <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Approver
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]/80 px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/10 text-violet-600 dark:text-violet-400">
                <Users size={14} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Reporting Lead</p>
                <p className="truncate font-semibold text-[var(--text-primary)]">
                  {approvers.lead ? `${approvers.lead.full_name} (${approvers.lead.employee_code})` : 'Not assigned'}
                </p>
              </div>
            </div>
            {approvers.approverSource === 'lead' && (
              <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Approver
              </span>
            )}
          </div>

          {approvers.approverSource === 'hr' && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 sm:col-span-2 lg:col-span-1">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300">
                <ShieldCheck size={14} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">Leave Approvals</p>
                <p className="truncate font-semibold text-[var(--text-primary)]">Handled by HR Super Admin</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Policy Reminder: Paid Days & Cycle Rules (Handbook Reference) ──── */}
      <div className="rounded-2xl border border-blue-500/25 bg-blue-500/5 p-4 text-xs space-y-2">
        <div className="flex items-center gap-2 font-bold text-blue-700 dark:text-blue-300">
          <Info size={16} className="shrink-0" />
          <span>Handbook Policy Reminder: Paid Days &amp; Leave Cycle Basis</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[var(--text-muted)] text-[11px] leading-relaxed">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]/70 p-3">
            <strong className="text-[var(--text-primary)] block mb-1">Universal 30-Day Pay Basis:</strong>
            Paid days are always calculated on a standard denominator of <strong>30 days for every calendar month</strong> (including 31-day months and February).
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]/70 p-3">
            <strong className="text-[var(--text-primary)] block mb-1">25th to 24th Leave Cycle:</strong>
            The leave cycle runs from the <strong>25th of the previous month to the 24th of the current month</strong>. Any LWP within this window directly reduces the 30 paid days for that salary run.
          </div>
        </div>
      </div>

      {/* ── Main grid: Attendance report + balance cards ─────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2">
          <PersonalAttendanceReport />
        </div>
        <div>
          <Suspense fallback={<LeaveCardsSkeleton count={4} cols="grid-cols-2" />}>
            <MyLeaveBalances supabase={supabase} employee={employee} />
          </Suspense>
        </div>
      </div>

      <WfhPanel />

      <Suspense fallback={<LeaveTableSkeleton rows={4} cols={6} />}>
        <MyLeaveHistory supabase={supabase} employee={employee} />
      </Suspense>
    </div>
  );
}