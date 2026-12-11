import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import LeaveCorrectionQueue from '@/components/leave/LeaveCorrectionQueue';
import AdvancePlReviewQueue from '@/components/leave/AdvancePlReviewQueue';
import { ClipboardCheck, AlertCircle } from 'lucide-react';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import type { ApprovalRequestSummary } from '@/components/leave/ApprovalsList';
import ApprovalsList from '@/components/leave/ApprovalsList';
import LeavePageHeader from '@/components/leave/LeavePageHeader';
import { PendingWfhRequest } from '@/components/leave/WfhApprovalCard';
import { PendingRegularisationRequest } from '@/components/leave/RegularisationApprovalCard';
import { PendingMissedPunchRequest } from '@/components/leave/MissedPunchApprovalCard';
import { hasBulkRegularisationSchema } from '@/lib/bulkRegularisation';

// Always fetch fresh — pending requests must appear the moment they're
// submitted, no cached version is acceptable here.
export const dynamic = 'force-dynamic';

type PendingRow = {
  id: string;
  start_date: string;
  end_date: string;
  is_half_day: boolean;
  half_day_session: string | null;
  total_days: number;
  employees: { full_name: string; employee_code: string; department: string; reporting_lead_id: string | null } | null;
  leave_types: { code: string; display_name: string } | null;
};

type PendingWfhRow = {
  id: string;
  start_date: string;
  end_date: string;
  is_half_day: boolean;
  half_day_session: string | null;
  reason: string;
  applied_on: string;
  employees: { full_name: string; employee_code: string; department: string; reporting_lead_id: string | null } | null;
};

type RawMissedPunchRow = {
  id: string;
  employee_id: string;
  exception_date: string;
  exception_type: string;
  first_punch: string | null;
  last_punch: string | null;
  employee_note: string | null;
  updated_at: string;
  employees: { full_name: string; employee_code: string; department: string; reporting_lead_id: string | null } | null;
};

// B1 — real approval queue: one card per pending request from the
// logged-in manager's DIRECT reports only (reporting_manager_id, no
// recursive walk — same `.eq('employees.reporting_manager_id', ...)`
// filter the Sprint A scaffold already proved out, just with the full
// card data now). HR/HR-super-admin can also land here to review across
// all managers (mirrors the approve/reject routes' own HR-override
// authorization) — everyone else is redirected home.
const PAGE_SIZE = 9;
const KINDS = ['leave', 'wfh', 'regularisation', 'missed_punch'] as const;
type QueueKind = (typeof KINDS)[number];
type RegularisationQueueRow = {
  id: string;
  regularised_date: string;
  bulk_dates: string[] | null;
  reason: string;
  created_at: string;
  employees: { full_name: string; employee_code: string } | null;
};

export default async function LeaveApprovalsHome({ searchParams }: {
  searchParams: Promise<{ page?: string; kind?: string; search?: string; department?: string; correctionPage?: string; leaveRequestId?: string }>;
}) {
  const params = await searchParams;
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? '', 10) || 1);
  const focusedLeaveId = typeof params.leaveRequestId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.leaveRequestId)
    ? params.leaveRequestId : undefined;
  const selectedKind = focusedLeaveId ? 'leave' : KINDS.find((kind) => kind === params.kind) ?? 'all';
  const employee = await getCurrentEmployee();
  if (!employee) {
    redirect('/leave/login');
  }
  const isHr = employee.role === 'hr_super_admin';
  const isHrSuperAdmin = employee.role === 'hr_super_admin';
  const isLead = employee.role === 'lead';
  const isManager = employee.role === 'manager';
  const canApprove = !isHrSuperAdmin;
  const canRemind = isHr;
  if (!isManager && !isLead && !isHr) {
    redirect('/leave/me');
  }

  const supabase = await createLeaveClient();
  // Use service role for the actual data queries so RLS never hides a
  // pending request from HR (even if an RLS policy on leave_requests
  // doesn't cover all auth.uid() combinations for the HR user's session).
  // Authorization scoping (which employees a manager/lead/HR can see) is
  // enforced below in the application layer, not via RLS.
  const queryClient = isHr ? createLeaveServiceClient() : supabase;


  const search = isHr && typeof params.search === 'string' ? params.search.trim().slice(0, 80) : '';
  const department = isHr && typeof params.department === 'string' ? params.department : '';
  const term = search.replace(/[^\p{L}\p{N} '\-]/gu, '').trim();
  const [managed, departmentRows, bulkAvailable] = await Promise.all([
    isManager ? getManagedEmployeeIds(supabase, employee.id) : null,
    isHr ? queryClient.from('employees').select('department').eq('is_deleted', false) : null,
    hasBulkRegularisationSchema(queryClient).catch(() => false),
  ]);
  const departments = Array.from(new Set((departmentRows?.data ?? []).map((row) => row.department).filter(Boolean))).sort();
  const managedIds = managed?.employeeIds ?? [];
  const emptyTeamId = '00000000-0000-0000-0000-000000000000';

  function scopedQueries(head: boolean) {
    const options = { head, count: head ? 'exact' as const : undefined };
    const queries = {
      leave: queryClient.from('leave_requests')
        .select('id, start_date, end_date, is_half_day, half_day_session, total_days, employees!leave_requests_employee_id_fkey!inner(full_name, employee_code, department), leave_types!inner(code, display_name)', options)
        .eq('status', 'pending').order('start_date').order('id'),
      wfh: queryClient.from('wfh_requests')
        .select('id, start_date, end_date, is_half_day, half_day_session, reason, applied_on, employees!wfh_requests_employee_id_fkey!inner(full_name, employee_code, department)', options)
        .eq('status', 'pending').order('start_date').order('id'),
      regularisation: queryClient.from('leave_regularisations')
        .select(`id, regularised_date, reason, created_at, employees!leave_regularisations_employee_id_fkey!inner(full_name, employee_code, department)${bulkAvailable ? ', bulk_dates' : ''}`, options)
        .eq('status', 'pending').order('regularised_date', { ascending: false }).order('id'),
      missed_punch: queryClient.from('attendance_exceptions')
        .select('id, employee_id, exception_date, exception_type, first_punch, last_punch, employee_note, updated_at, employees!attendance_exceptions_employee_id_fkey!inner(full_name, employee_code, department)', options)
        .eq('employee_choice', 'missed_punch').order('exception_date', { ascending: false }).order('id'),
    };
    if (focusedLeaveId) queries.leave.eq('id', focusedLeaveId);
    if (bulkAvailable) queries.regularisation.is('bulk_parent_id', null);
    for (const kind of KINDS) {
      const query = queries[kind];
      if (isLead) query.eq('employees.reporting_lead_id', employee!.id);
      if (isManager) query.in('employee_id', managedIds.length ? managedIds : [emptyTeamId]);
      if (department) query.eq('employees.department', department);
      if (term) query.or('full_name.ilike.*' + term + '*,employee_code.ilike.*' + term + '*', { referencedTable: 'employees' });
    }
    return queries;
  }

  const countQueries = scopedQueries(true);
  const countResults = await Promise.all(KINDS.map((kind) => countQueries[kind]));
  const counts = { leave: countResults[0].count ?? 0, wfh: countResults[1].count ?? 0,
    regularisation: countResults[2].count ?? 0, missed_punch: countResults[3].count ?? 0 };
  const kinds: readonly QueueKind[] = selectedKind === 'all' ? KINDS : [selectedKind];
  const totalRows = kinds.reduce((total, kind) => total + counts[kind], 0);
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(totalRows / PAGE_SIZE)));
  const ranges = new Map<QueueKind, [number, number]>();
  let skip = (page - 1) * PAGE_SIZE;
  let remaining = PAGE_SIZE;
  for (const kind of kinds) {
    if (skip >= counts[kind]) { skip -= counts[kind]; continue; }
    if (remaining === 0) break;
    const length = Math.min(counts[kind] - skip, remaining);
    ranges.set(kind, [skip, skip + length - 1]);
    remaining -= length;
    skip = 0;
  }

  const queries = scopedQueries(false);
  const leaveRange = ranges.get('leave');
  const wfhRange = ranges.get('wfh');
  const regRange = ranges.get('regularisation');
  const punchRange = ranges.get('missed_punch');
  const [leaveResult, wfhResult, regResult, punchResult] = await Promise.all([
    leaveRange ? queries.leave.range(...leaveRange).returns<PendingRow[]>() : null,
    wfhRange ? queries.wfh.range(...wfhRange).returns<PendingWfhRow[]>() : null,
    regRange ? queries.regularisation.range(...regRange).returns<RegularisationQueueRow[]>() : null,
    punchRange ? queries.missed_punch.range(...punchRange).returns<RawMissedPunchRow[]>() : null,
  ]);
  const pending = leaveResult?.data;
  const pendingWfh = wfhResult?.data;
  const rawMissedPunches = punchResult?.data;
  const error = leaveResult?.error ?? countResults[0].error;
  const wfhError = wfhResult?.error ?? countResults[1].error;
  const otherError = managed?.error || regResult?.error || punchResult?.error || countResults[2].error || countResults[3].error;

  const rows = (pending ?? []).filter((r) => r.employees && r.leave_types);

  const wfhRequests: PendingWfhRequest[] = (pendingWfh ?? [])
    .filter((r) => r.employees)
    .map((r) => ({
      id: r.id,
      employeeName: r.employees!.full_name,
      employeeCode: r.employees!.employee_code,
      department: r.employees!.department,
      startDate: r.start_date,
      endDate: r.end_date,
      isHalfDay: r.is_half_day,
      halfDaySession: r.half_day_session,
      reason: r.reason,
      appliedOn: r.applied_on,
    }));

  const regularisationRequests: PendingRegularisationRequest[] = (regResult?.data ?? [])
    .filter((r) => r.employees)
    .map((r) => ({
      id: r.id,
      employeeName: r.employees!.full_name,
      employeeCode: r.employees!.employee_code,
      date: r.regularised_date,
      dates: r.bulk_dates ?? undefined,
      reason: r.reason,
      createdAt: r.created_at,
    }));

  const requests: ApprovalRequestSummary[] = rows.map((r) => {
    return {
      id: r.id,
      employeeName: r.employees!.full_name,
      employeeCode: r.employees!.employee_code,
      department: r.employees!.department,
      leaveTypeCode: r.leave_types!.code,
      leaveTypeLabel: r.leave_types!.display_name,
      startDate: r.start_date,
      endDate: r.end_date,
      isHalfDay: r.is_half_day,
      halfDaySession: r.half_day_session,
      totalDays: r.total_days,
    };
  });

  // Missed Punch entries (self-resolved exceptions) — mapped from parallel query result
  const missedPunchRequests: PendingMissedPunchRequest[] = (rawMissedPunches ?? [])
    .filter((r) => r.employees)
    .map((r) => ({
      id: r.id,
      employeeId: r.employee_id,
      employeeName: r.employees!.full_name,
      employeeCode: r.employees!.employee_code,
      department: r.employees!.department,
      exceptionDate: r.exception_date,
      exceptionType: r.exception_type,
      firstPunch: r.first_punch,
      lastPunch: r.last_punch,
      note: r.employee_note ?? '',
      submittedAt: r.updated_at,
    }));

  const totalPending = counts.leave + counts.wfh + counts.regularisation;

  // Raw Postgres/PostgREST error text (relationship names, constraint
  // names, etc.) is an implementation detail, not something a manager
  // reading this page should see — log it server-side for debugging and
  // show a plain, actionable message in the UI instead.
  if (error) console.error('[LeaveApprovalsHome] leave_requests query failed:', error);
  if (wfhError) console.error('[LeaveApprovalsHome] wfh_requests query failed:', wfhError);
  if (otherError) console.error('[LeaveApprovalsHome] attendance query failed:', otherError);
  const anyLoadError = error || wfhError || otherError;

  return (
    <div className="max-w-5xl space-y-6">
      <LeavePageHeader
        icon={<ClipboardCheck className="h-5 w-5" />}
        title={
          <span className="flex items-center gap-2">
            Pending Approvals
            {totalPending > 0 && (
              <span className="inline-flex items-center justify-center bg-amber-500 text-white text-xs font-bold rounded-full min-w-[1.4rem] h-[1.4rem] px-1.5">
                {totalPending}
              </span>
            )}
          </span>
        }
        description={isHr ? 'All pending requests org-wide.' : 'Your direct reports\u2019 pending requests.'}
      />

      {anyLoadError && (
        <div className="flex items-start gap-2 text-sm rounded-xl px-4 py-3 border bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <p>
            {error && wfhError
              ? 'Could not load some pending leave and WFH requests. Please refresh, or contact support if this persists.'
              : error
                ? 'Could not load pending leave requests. Please refresh, or contact support if this persists.'
                : wfhError
                  ? 'Could not load pending WFH requests. Please refresh to try again.'
                  : 'Could not load attendance requests. Please refresh to try again.'}
          </p>
        </div>
      )}

      {!focusedLeaveId && <Suspense fallback={null}>
        {isHr && <AdvancePlReviewQueue />}
        <LeaveCorrectionQueue employee={employee} page={Math.max(1, Number.parseInt(params.correctionPage ?? '', 10) || 1)} />
      </Suspense>}
      <ApprovalsList
        key={JSON.stringify([selectedKind, page, search, department, focusedLeaveId])}
        queue={{ kind: selectedKind, page, totalRows, counts, search, department, departments, pageSize: PAGE_SIZE }}
        requests={requests}
        wfhRequests={wfhRequests}
        regularisationRequests={regularisationRequests}
        missedPunchRequests={missedPunchRequests}
        isHr={isHr}
        canApprove={canApprove}
        canApproveAsHrSuperAdmin={isHrSuperAdmin}
        canRemind={canRemind}
        focusedLeaveId={focusedLeaveId}
      />
    </div>
  );
}
