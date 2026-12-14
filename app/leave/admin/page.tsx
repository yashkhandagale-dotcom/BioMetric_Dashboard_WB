import { ADMINISTRATIVE_EMPLOYEE_CODE } from '@/lib/adminAccount';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getFYStartYear, formatFYLabel } from '@/lib/leaveSupabase/fyHelpers';
import { getEmployeeBalancesByFY } from '@/lib/leaveSupabase/getEmployeeBalances';
import EmployeeGrid from '@/components/leave/EmployeeGrid';
import type { EmployeeWithBalances } from '@/components/leave/EmployeeCard';
import PolicyInfoButton from '@/components/leave/PolicyInfoButton';
import BulkEventsButton from '@/components/leave/BulkEventsButton';
import BulkMarkAttendanceButton from '@/components/leave/BulkMarkAttendanceButton';
import LeavePageHeader from '@/components/leave/LeavePageHeader';
// AddEmployeeButton is deliberately not imported/rendered here anymore
// — HR asked to hide it now that the "Acknowledge & Set Up" flow
// (NewJoinersPanel, below) covers the normal case. The component and
// its backing route (POST /api/leave/employees) are untouched and still
// fully working — NewJoinersPanel's Ack modal reuses that exact same
// form (see app/leave/admin/employees/AddEmployeeForm.tsx), so it can't
// be removed outright without breaking Ack too. If a bare
// pre-registration need comes up again (e.g. an employee without a
// Google account), re-add `<AddEmployeeButton />` to the actions list
// below — nothing else needs to change.
import NewJoinersPanel from '@/components/leave/NewJoinersPanel';
import AttendanceJoinersPanel from '@/components/leave/AttendanceJoinersPanel';
import { getLeavePolicyConfig } from '@/lib/leaveSupabase/leaveConfig';
import { addMonths } from '@/lib/leavePolicy';

// This page used to show a plain balances-only table (Code/Name/Dept/
// Office/SL/CL/PL/LWP + an Adjust button) and link out to a separate
// /leave/admin/employees page for anything more detailed. Folded together
// now: this IS the employee page. Reasons for the merge:
//   - Employees are auto-onboarded from biometric CSV uploads now (see
//     lib/employeeStore.ts's ensureEmployeesFromAttendance), so the old
//     "Add Employee" form doesn't have a job to do anymore — nobody
//     manually creates a row here.
//   - The Adjust button (AdjustBalanceButton) grew a "Details" tab that
//     covers what the Add Employee form used to (status, role, reporting
//     lead / manager) — the only things a CSV can't supply — so
//     there's no remaining reason to keep a second page around for it.
//   - "Record Leave" and "Manage Employees" nav links here used to point
//     to the exact same URL (/leave/admin/employees) under two different
//     labels — a leftover, confusing duplicate, removed.
//   - "Seed Balances" is no longer triggered from the UI at all — leave
//     balance seeding now runs as a DB script directly, not a page action.
async function loadEmployeeDirectory(supabase: Awaited<ReturnType<typeof createLeaveClient>>, fyStartYear: number) {
  const [
    { data: employees, error: employeesError },
    { rows: balances, error: balancesError },
    { data: deptManagers, error: deptManagersError },
    { config },
  ] = await Promise.all([
    supabase
      .from('employees')
      .select(
        'id, employee_code, full_name, department, office, role, employment_status, notice_period_days, date_of_joining, probation_months, reporting_lead_id, reporting_manager_id, auth_user_id, email, auth_provider, last_login_at, is_deleted'
      )
      .neq('employee_code', ADMINISTRATIVE_EMPLOYEE_CODE)
      .eq('is_deleted', false)
      .neq('employment_status', 'exited')
      .order('full_name'),
    getEmployeeBalancesByFY(supabase, fyStartYear),
    supabase.from('department_managers').select('department, manager_id'),
    getLeavePolicyConfig(supabase),
  ]);

  const balancesById = new Map(balances.map((b) => [b.employeeId, b]));
  const employeesById = new Map((employees ?? []).map((e) => [e.id, e]));
  const managerIdByDept = new Map((deptManagers ?? []).map((d) => [d.department, d.manager_id]));
  // Every department a given manager currently manages — the
  // "auto-updated everywhere" hierarchy is entirely driven off
  // department_managers.manager_id, so this is the single source of
  // truth both for a manager's card and for every department member's
  // effective-manager lookup below
  const departmentsByManagerId = new Map<string, string[]>();
  for (const d of deptManagers ?? []) {
    if (!d.manager_id) continue;
    const list = departmentsByManagerId.get(d.manager_id) ?? [];
    list.push(d.department);
    departmentsByManagerId.set(d.manager_id, list);
  }

  const merged: EmployeeWithBalances[] = (employees ?? [])
    .filter((e) => {
      if ((e as any).is_deleted) return false;
      const name = (e.full_name || '').trim();
      const code = (e.employee_code || '').trim();
      if (!name || name.toLowerCase() === code.toLowerCase() || !/[a-zA-Z]/.test(name)) return false;
      return true;
    })
    .map((e) => {
    const b = balancesById.get(e.id);
    const effectiveManagerId = managerIdByDept.get(e.department) ?? null;
    const effectiveManager = effectiveManagerId ? employeesById.get(effectiveManagerId) : undefined;
    const lead = e.reporting_lead_id ? employeesById.get(e.reporting_lead_id) : undefined;
    const reportingManager = e.reporting_manager_id ? employeesById.get(e.reporting_manager_id) : undefined;
    const unlock = e.date_of_joining ? addMonths(e.date_of_joining, e.probation_months ?? config.probationUnlockMonths) : null;
    const awaitingAcknowledgement = e.role === 'employee' && !e.date_of_joining;

    return {
      id: e.id,
      code: e.employee_code,
      name: e.full_name,
      department: e.department,
      office: e.office,
      role: e.role,
      employmentStatus: e.employment_status,
      noticePeriodDays: e.notice_period_days,
      dateOfJoining: e.date_of_joining,
      paidLeaveLockedUntil: unlock && unlock > new Date() ? unlock.toISOString().slice(0, 10) : null,
      awaitingAcknowledgement,
      hasLogin: !!e.auth_user_id,
      email: e.email,
      authProvider: e.auth_provider ?? 'password',
      lastLoginAt: e.last_login_at ?? null,
      // Derived, not stored — reassigning a department's manager changes
      // this for every member automatically, with no per-employee write.
      effectiveManagerName: e.role === 'manager' ? null : effectiveManager?.full_name ?? null,
      reportingLeadId: e.reporting_lead_id,
      leadName: e.role === 'employee' ? lead?.full_name ?? null : null,
      reportingManagerId: e.reporting_manager_id,
      reportingManagerName: e.role === 'manager' ? reportingManager?.full_name ?? null : null,
      managedDepartments: e.role === 'manager' ? departmentsByManagerId.get(e.id) ?? [] : [],
      SL: b?.SL ?? 0,
      CL: b?.CL ?? 0,
      PL: b?.PL ?? 0,
      LWP: b?.LWP ?? 0,
    };
  });

  const teams = (deptManagers ?? []).flatMap(team => {
    const manager = employeesById.get(team.manager_id);
    return manager ? [{ department: team.department, manager: manager.full_name }] : [];
  }).sort((a, b) => a.department.localeCompare(b.department));
  return { merged, teams, config, error: employeesError ?? balancesError ?? deptManagersError };
}

async function reloadEmployeeDirectory() {
  'use server';
  const viewer = await getCurrentEmployee();
  if (viewer?.role !== 'hr_super_admin') throw new Error('Only HR can view the employee directory.');
  const result = await loadEmployeeDirectory(await createLeaveClient(), getFYStartYear());
  if (result.error) {
    reportPublicError(result.error, 'reload employee directory');
    throw new Error('Could not update the employee directory.');
  }
  return result.merged;
}

export default async function LeaveAdminHome() {
  const [employee, supabase] = await Promise.all([getCurrentEmployee(), createLeaveClient()]);
  const fyStartYear = getFYStartYear();
  const { merged, teams, config, error } = await loadEmployeeDirectory(supabase, fyStartYear);

  return (
    <div className="space-y-6">
      {/* Section-to-section navigation (Approvals, Analytics, Leave
          Tracker, Violations, Organization, Create Login, Change
          Password) lives in the persistent LeaveShell sidebar/tab strip
          — this header keeps only this page's own title and the two
          actions that are modals, not destinations (Bulk Events,
          Policy Info), so they don't get lost in a nav rail. */}
      <LeavePageHeader
        title={`Leave Balances — ${formatFYLabel(fyStartYear)}`}
        description={employee?.email ? `Signed in as ${employee.email}` : undefined}
        actions={
          <>
            <BulkMarkAttendanceButton />
            <BulkEventsButton />
            <PolicyInfoButton />
          </>
        }
      />

      {employee?.role === 'hr_super_admin' && (
        <AttendanceJoinersPanel
          defaultProbation={config.probationUnlockMonths}
          employees={merged.filter((row) => row.awaitingAcknowledgement)}
          teams={teams}
        />
      )}
      <NewJoinersPanel />

      {error && (
        <div className="bg-red-900/30 border border-red-500/30 text-red-700 dark:text-red-300 text-xs rounded-lg px-3 py-2">
          {reportPublicError(error, 'load leave administration', 'Could not load the employee leave overview. Please refresh and try again.')}
        </div>
      )}

      {/* Today's Absentees / Half Days moved to the Leave Tracker page
          (/leave/admin/history) as tabs alongside Leave History — see
          that page's header comment. This page stays focused on
          balances + read-only employee info. */}

      <EmployeeGrid employees={merged} fyStartYear={fyStartYear} reloadEmployees={reloadEmployeeDirectory} />
    </div>
  );
}
import { reportPublicError } from '@/lib/serverErrors';
