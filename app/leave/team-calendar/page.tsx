import LeavePageHeader from '@/components/leave/LeavePageHeader';
import LeaveShell from '@/components/leave/LeaveShell';
import { selectAllRows } from '@/lib/attendanceExceptions';
import { formatOrdinalDate, formatOrdinalDateRange, formatOrdinalDateWithWeekday } from '@/lib/dateFormat';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { requireLeaveAccess } from '@/lib/leaveSupabase/requireLeaveAccess';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { isNonWorkingDay, getHolidayDateSet } from '@/lib/workingDaysCalculator';

interface TeamLeaveRow {
  id: string;
  start_date: string;
  end_date: string;
  is_half_day: boolean;
  half_day_session: string | null;
  teammate: { full_name: string; office: string };
}

export default async function TeamCalendarPage() {
  const [{ employee, pendingApprovalsCount }, supabase] = await Promise.all([
    requireLeaveAccess(),
    createLeaveClient(),
  ]);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  let rows: TeamLeaveRow[] = [];
  let error = false;

  const managed = employee.role === 'manager' ? await getManagedEmployeeIds(supabase, employee.id) : null;
  const leadId = employee.role === 'lead' ? employee.id : employee.reporting_lead_id;
  const department = employee.department?.trim();
  const hasDepartment = department && !['default', 'unassigned'].includes(department.toLowerCase());

  if (managed?.error) {
    error = true;
  } else if (managed?.employeeIds.length || leadId || hasDepartment) {
    const result = await selectAllRows<TeamLeaveRow>((from, to) => {
      const query = supabase
        .from('leave_requests')
        .select(`id, start_date, end_date, is_half_day, half_day_session,
          teammate:employees!leave_requests_employee_id_fkey!inner(full_name, office)`)
        .eq('status', 'approved')
        .gte('end_date', today)
        .neq('employee_id', employee.id)
        .eq('teammate.is_deleted', false)
        .neq('teammate.employment_status', 'exited');

      if (managed?.employeeIds.length) {
        query.in('employee_id', managed.employeeIds);
      } else if (leadId) {
        query.or(`reporting_lead_id.eq.${leadId},id.eq.${leadId}`, { referencedTable: 'teammate' });
      } else if (hasDepartment) {
        query.eq('teammate.department', department);
      }

      return query.order('start_date').order('id').range(from, to).returns<TeamLeaveRow[]>();
    });
    error = Boolean(result.error);
    rows = result.data ?? [];
  }

  const holidaySets = new Map<string, Set<string>>();
  const onLeaveToday = rows.filter((row) => {
    if (row.start_date > today) return false;
    const office = row.teammate.office;
    if (!holidaySets.has(office)) {
      holidaySets.set(office, getHolidayDateSet(office, [Number(today.slice(0, 4))]));
    }
    return !isNonWorkingDay(today, office, holidaySets.get(office));
  });
  const upcoming = rows.filter((row) => row.start_date > today);

  return (
    <LeaveShell employeeName={employee.full_name} role={employee.role} pendingApprovalsCount={pendingApprovalsCount}>
      <div className="mx-auto max-w-5xl space-y-6">
        <LeavePageHeader title="Team Leave" description="Approved time off for your teammates." />
        {error ? (
          <p role="alert" className="rounded-xl border border-[var(--border)] p-4 text-sm">
            Team leave could not be loaded. Refresh to try again.
          </p>
        ) : (
          <div className="grid items-start gap-5 md:grid-cols-2">
            <TeamLeaveList title="On leave today" date={formatOrdinalDateWithWeekday(today)} rows={onLeaveToday} empty="No teammates are on approved leave today." />
            <TeamLeaveList title="Upcoming approved leave" rows={upcoming} empty="No upcoming approved leave." />
          </div>
        )}
      </div>
    </LeaveShell>
  );
}

function TeamLeaveList({ title, date, rows, empty }: {
  title: string;
  date?: string;
  rows: TeamLeaveRow[];
  empty: string;
}) {
  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)]">
      <header className="border-b border-[var(--border)] px-5 py-4">
        <h2 className="font-semibold text-[var(--text-primary)]">{title}</h2>
        {date && <p className="mt-1 text-sm text-[var(--text-muted)]">{date}</p>}
      </header>
      {rows.length === 0 ? (
        <p className="px-5 py-4 text-sm text-[var(--text-muted)]">{empty}</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
              <span className="font-medium text-[var(--text-primary)]">{row.teammate.full_name}</span>
              <span className="text-[var(--text-muted)]">
                {row.start_date === row.end_date
                  ? formatOrdinalDate(row.start_date)
                  : formatOrdinalDateRange(row.start_date, row.end_date)}
                {row.is_half_day && ` · Half day${row.half_day_session ? ` (${row.half_day_session})` : ''}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
