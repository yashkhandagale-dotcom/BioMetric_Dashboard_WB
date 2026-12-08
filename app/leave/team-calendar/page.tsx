import { CalendarCheck, CalendarDays, CalendarRange, Users } from 'lucide-react';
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
  const [{ employee, pendingApprovalsCountPromise }, supabase] = await Promise.all([
    requireLeaveAccess(),
    createLeaveClient(),
  ]);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  let rows: TeamLeaveRow[] = [];
  let error = false;
  const allOffices = employee.role === 'hr_super_admin';

  const managed = employee.role === 'manager' ? await getManagedEmployeeIds(supabase, employee.id) : null;
  const leadId = employee.role === 'lead' ? employee.id : employee.reporting_lead_id;
  const department = employee.department?.trim();
  const hasDepartment = department && !['default', 'unassigned'].includes(department.toLowerCase());

  if (managed?.error) {
    error = true;
  } else if (allOffices || managed?.employeeIds.length || leadId || hasDepartment) {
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

      if (!allOffices) {
        if (managed?.employeeIds.length) {
          query.in('employee_id', managed.employeeIds);
        } else if (leadId) {
          query.or(`reporting_lead_id.eq.${leadId},id.eq.${leadId}`, { referencedTable: 'teammate' });
        } else if (hasDepartment) {
          query.eq('teammate.department', department);
        }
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
    <LeaveShell employeeName={employee.full_name} role={employee.role} pendingApprovalsCountPromise={pendingApprovalsCountPromise}>
      <div className="mx-auto max-w-6xl">
        <LeavePageHeader
          title="Team Leave"
          description={allOffices
            ? 'See who’s on approved leave today and what’s coming up across all offices.'
            : "See who's away today and when teammates have approved time off coming up."}
          icon={<Users size={20} aria-hidden="true" />}
        />
        {error ? (
          <p role="alert" className="rounded-xl border border-[var(--border)] p-4 text-sm">
            Team leave could not be loaded. Refresh to try again.
          </p>
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <TeamLeaveList today={today} rows={onLeaveToday} showOffice={allOffices} />
            <TeamLeaveList rows={upcoming} showOffice={allOffices} />
          </div>
        )}
      </div>
    </LeaveShell>
  );
}

const monthLabel = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });

function TeamLeaveList({ today, rows, showOffice }: {
  today?: string;
  rows: TeamLeaveRow[];
  showOffice: boolean;
}) {
  const Icon = today ? CalendarCheck : CalendarRange;

  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] shadow-sm">
      <header className="flex items-center gap-3 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-5 py-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent)]/20 bg-[var(--accent)]/10 text-[var(--accent)]">
          <Icon size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
            {today ? 'On leave today' : 'Upcoming approved leave'}
          </h2>
          {today && (
            <time dateTime={today} className="mt-0.5 block text-sm text-[var(--text-muted)]">
              {formatOrdinalDateWithWeekday(today)}
            </time>
          )}
        </div>
      </header>
      {rows.length === 0 ? (
        <div className="flex min-h-36 flex-col items-center justify-center gap-3 px-5 py-7 text-center">
          <span className="flex size-10 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-muted)]">
            <CalendarDays size={18} aria-hidden="true" />
          </span>
          <p className="text-sm text-[var(--text-muted)]">
            {today ? 'No approved leave today.' : 'No upcoming approved leave.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border)] px-5">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center gap-3 py-3.5">
              <div aria-hidden="true" className="flex w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] py-1.5">
                <span className="text-base font-bold leading-none tabular-nums text-[var(--text-primary)]">{Number(row.start_date.slice(8, 10))}</span>
                <span className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  {monthLabel.format(new Date(`${row.start_date}T00:00:00Z`))}
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="break-words text-sm font-semibold text-[var(--text-primary)]">{row.teammate.full_name}</p>
                  {showOffice && row.teammate.office && (
                    <span className="rounded-full border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-0.5 text-xs font-medium text-[var(--text-muted)]">
                      {row.teammate.office}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                  <span>
                    {row.start_date === row.end_date
                      ? formatOrdinalDate(row.start_date)
                      : formatOrdinalDateRange(row.start_date, row.end_date)}
                  </span>
                  {row.is_half_day && (
                    <span className="rounded-full border border-[var(--accent)]/20 bg-[var(--accent)]/10 px-2 py-0.5 font-medium text-[var(--accent)]">
                      Half day{row.half_day_session ? ` (${row.half_day_session})` : ''}
                    </span>
                  )}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
