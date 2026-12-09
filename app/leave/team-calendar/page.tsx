import { ADMINISTRATIVE_EMPLOYEE_CODE } from '@/lib/adminAccount';
import { Building2, CalendarCheck, CalendarDays, Clock3, Users } from 'lucide-react';
import LeavePageHeader from '@/components/leave/LeavePageHeader';
import { selectAllRows } from '@/lib/attendanceExceptions';
import { formatOrdinalDate, formatOrdinalDateRange, formatOrdinalDateWithWeekday } from '@/lib/dateFormat';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { redirect } from 'next/navigation';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { isNonWorkingDay, getHolidayDateSet } from '@/lib/workingDaysCalculator';
import UpcomingLeaveTable from './UpcomingLeaveTable';

interface TeamLeaveRow {
  id: string;
  employee_id: string;
  start_date: string;
  end_date: string;
  is_half_day: boolean;
  half_day_session: string | null;
  teammate: { full_name: string; office: string };
}

export default async function TeamCalendarPage() {
  const [employee, supabase] = await Promise.all([
    getCurrentEmployee(),
    createLeaveClient(),
  ]);
  if (!employee) redirect('/leave/login');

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
        .select(`id, employee_id, start_date, end_date, is_half_day, half_day_session,
          teammate:employees!leave_requests_employee_id_fkey!inner(full_name, office)`)
        .eq('status', 'approved')
        .gte('end_date', today)
        .neq('employee_id', employee.id)
        .eq('teammate.is_deleted', false)
        .neq('teammate.employee_code', ADMINISTRATIVE_EMPLOYEE_CODE)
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
    <div className="mx-auto max-w-6xl">
      <LeavePageHeader
        title="Team Leave"
        description={allOffices
          ? 'See who’s on approved leave today and what’s coming up across all offices.'
          : "See who's away today and when teammates have approved time off coming up."}
        icon={<Users size={20} aria-hidden="true" />}
      />
      {error ? (
        <p role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-400">
          Team leave could not be loaded. Refresh to try again.
        </p>
      ) : (
        <div className="space-y-6">
          <TeamLeaveList today={today} rows={onLeaveToday} showOffice={allOffices} />
          <UpcomingLeaveTable
            showOffice={allOffices}
            entries={upcoming.map((row) => ({
              id: row.id,
              employeeId: row.employee_id,
              name: row.teammate.full_name,
              office: allOffices ? row.teammate.office : undefined,
              startDate: row.start_date,
              endDate: row.end_date,
              isHalfDay: row.is_half_day,
              halfDaySession: row.half_day_session,
            }))}
          />
        </div>
      )}
    </div>
  );
}

const monthLabel = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });

const AVATAR_TONES = [
  'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25',
  'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
  'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25',
  'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/25',
];

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

function avatarTone(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function TeamLeaveList({ today, rows, showOffice }: {
  today: string;
  rows: TeamLeaveRow[];
  showOffice: boolean;
}) {
  return (
    <section
      aria-label="On leave today"
      className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--bg-card)] shadow-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-gradient-to-br from-[var(--accent)]/[0.08] via-transparent to-transparent px-5 py-5 sm:px-6">
        <div className="flex min-w-0 items-center gap-3.5">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent)] text-white shadow-sm">
            <CalendarCheck size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight text-[var(--text-primary)]">On leave today</h2>
            <time dateTime={today} className="mt-0.5 block text-sm text-[var(--text-muted)]">
              {formatOrdinalDateWithWeekday(today)}
            </time>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-card)] py-1.5 pl-2 pr-3.5 shadow-sm">
          <span
            className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${
              rows.length > 0 ? 'bg-amber-500 text-white' : 'bg-emerald-500 text-white'
            }`}
          >
            {rows.length}
          </span>
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            {rows.length === 0 ? 'Everyone is in' : rows.length === 1 ? 'person away' : 'people away'}
          </span>
        </div>
      </header>

      {rows.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <CalendarDays size={26} aria-hidden="true" />
          </div>
          <p className="mt-4 text-sm font-bold text-[var(--text-primary)]">Full team today</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">No approved leave today.</p>
        </div>
      ) : (
        <ul className="grid max-h-[28rem] gap-3 overflow-y-auto p-4 sm:p-5 md:grid-cols-2">
          {rows.map((row) => {
            const lastDay = row.start_date !== row.end_date && row.end_date === today;
            return (
              <li
                key={row.id}
                className="group relative flex items-center gap-3.5 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)]/40 py-3.5 pl-5 pr-4 transition-shadow hover:shadow-md"
              >
                <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-amber-500" />
                <div
                  aria-hidden="true"
                  className={`flex size-11 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${avatarTone(row.teammate.full_name)}`}
                >
                  {initials(row.teammate.full_name)}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="break-words text-sm font-semibold text-[var(--text-primary)]">{row.teammate.full_name}</p>
                    {showOffice && row.teammate.office && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                        <Building2 size={10} aria-hidden="true" />
                        {row.teammate.office}
                      </span>
                    )}
                  </div>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                    <span>
                      {row.start_date === row.end_date
                        ? formatOrdinalDate(row.start_date)
                        : formatOrdinalDateRange(row.start_date, row.end_date)}
                    </span>
                    {row.is_half_day && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/20 bg-[var(--accent)]/10 px-2 py-0.5 font-medium text-[var(--accent)]">
                        <Clock3 size={10} aria-hidden="true" />
                        Half day{row.half_day_session ? ` (${row.half_day_session})` : ''}
                      </span>
                    )}
                    {lastDay && (
                      <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                        Last day today
                      </span>
                    )}
                  </p>
                </div>
                <div
                  aria-hidden="true"
                  className="flex h-14 w-12 shrink-0 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-sm"
                >
                  <span className="bg-[var(--accent)] py-0.5 text-center text-[10px] font-semibold text-white">
                    {monthLabel.format(new Date(`${row.start_date}T00:00:00Z`))}
                  </span>
                  <span className="flex flex-1 items-center justify-center text-base font-bold leading-none tabular-nums text-[var(--text-primary)]">
                    {Number(row.start_date.slice(8, 10))}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}