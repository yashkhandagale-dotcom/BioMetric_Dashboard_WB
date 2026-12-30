import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { selectAllRows } from '@/lib/attendanceExceptions';
import type { Thresholds } from '@/lib/types';
import { computeProductivityLostMinutes, getLateMinutes } from '@/lib/useDashboardData';
import type { AttendanceRecord } from '@/lib/types';
import { monthBounds } from '@/lib/leaveCalendar';

type TeamEmployee = { id: string; full_name: string; employee_code: string; department: string | null; office: string | null };
type TeamOption = { key: string; label: string };

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function currentMonth() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7);
}

function resolveMonth(question: string, fallbackMonth: string) {
  const q = normalize(question);
  const explicit = q.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
  if (explicit) return `${explicit[1]}-${explicit[2].padStart(2, '0')}`;
  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const found = months.findIndex((month) => q.includes(month));
  if (found >= 0) {
    const year = q.match(/\b20\d{2}\b/)?.[0] ?? fallbackMonth.slice(0, 4);
    return `${year}-${String(found + 1).padStart(2, '0')}`;
  }
  if (/last month|previous month/.test(q)) {
    const date = new Date(`${fallbackMonth}-15T12:00:00`);
    date.setMonth(date.getMonth() - 1);
    return date.toISOString().slice(0, 7);
  }
  return fallbackMonth;
}

function todayIndia() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function dateForQuestion(question: string) {
  const q = normalize(question);
  const iso = q.match(/\b20\d{2}-\d{2}-\d{2}\b/)?.[0];
  if (iso) return iso;
  const today = new Date(`${todayIndia()}T12:00:00`);
  if (/tomorrow/.test(q)) today.setDate(today.getDate() + 1);
  return today.toISOString().slice(0, 10);
}

function classifyTeamQuestion(question: string): 'on_leave' | 'late_rank' | 'short_shift' | 'fallback' {
  const q = normalize(question);
  if (/\b(who|which people|which employees|team member).*(leave|off)|\b(on leave|taking leave)\b/.test(q)) return 'on_leave';
  if (/\b(most late|latest person|late person|who.*late|late.*who|most.*late arrival)\b/.test(q)) return 'late_rank';
  if (/(who|which people|which employees|team member).*(shift|complete|hours|short day)|\b(short shift|shift hours|complete.*shift)\b/.test(q)) return 'short_shift';
  return 'fallback';
}

async function getManagerTeam(supabase: Awaited<ReturnType<typeof createLeaveClient>>, managerId: string, role: string) {
  let employeeIds: string[] = [];
  let departments: string[] = [];

  if (role === 'manager') {
    const managed = await getManagedEmployeeIds(supabase, managerId);
    if (managed.error) return { employees: [] as TeamEmployee[], departments: [] as string[], error: managed.error };
    employeeIds = managed.employeeIds;
    departments = managed.departments;
  } else {
    const { data, error } = await supabase
      .from('employees')
      .select('id, department')
      .eq('reporting_lead_id', managerId)
      .eq('role', 'employee')
      .eq('is_deleted', false)
      .neq('employment_status', 'exited');
    if (error) return { employees: [] as TeamEmployee[], departments: [] as string[], error: error.message };
    employeeIds = (data ?? []).map((row) => row.id);
    departments = (data ?? []).map((row) => row.department).filter((value): value is string => Boolean(value));
  }

  employeeIds = Array.from(new Set(employeeIds)).filter((id) => id !== managerId);
  if (!employeeIds.length) return { employees: [] as TeamEmployee[], departments: Array.from(new Set(departments)).sort(), error: null };

  const { data, error } = await supabase
    .from('employees')
    .select('id, full_name, employee_code, department, office')
    .in('id', employeeIds)
    .eq('is_deleted', false)
    .neq('employment_status', 'exited')
    .order('full_name');
  if (error) return { employees: [] as TeamEmployee[], departments: [], error: error.message };
  const employees = (data ?? []) as TeamEmployee[];
  const actualDepartments = Array.from(new Set([...departments, ...employees.map((employee) => employee.department).filter((value): value is string => Boolean(value))])).sort((a, b) => a.localeCompare(b));
  return { employees, departments: actualDepartments, error: null };
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 500) : '';
  const teamKey = typeof body.teamKey === 'string' ? body.teamKey : undefined;
  const month = typeof body.month === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(body.month) ? body.month : currentMonth();
  if (!question) return NextResponse.json({ error: 'Enter a question to get help.' }, { status: 400 });

  const supabase = await createLeaveClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please sign in again to use team help.' }, { status: 401 });
  const { data: manager } = await supabase.from('employees').select('id, role').eq('auth_user_id', user.id).maybeSingle();
  if (!manager || !['manager', 'lead'].includes(manager.role)) {
    return NextResponse.json({ error: 'Team help is available to manager and lead accounts.' }, { status: 403 });
  }

  const normalizedQuestion = normalize(question);
  if (/(how|what).{0,45}(calculat|formula|mean)|\bcalculation\b|\bformula\b|\bcounts as\b|\bcounted as\b|\bdefinition\b/.test(normalizedQuestion) && /attendance|late|early|hours|productivity/.test(normalizedQuestion)) {
    const answer = /attendance rate/.test(normalizedQuestion)
      ? 'Team attendance rate is present-day equivalents divided by scheduled working days, multiplied by 100. Half-days count as 0.5 present day; approved leave is shown separately and is not removed from the scheduled-day denominator.'
      : /late/.test(normalizedQuestion)
        ? 'A late arrival is counted when a team member’s recorded in-time is later than the configured shift start.'
        : /early/.test(normalizedQuestion)
          ? 'An early exit is counted when a team member’s recorded out-time is earlier than the configured shift end.'
          : /productivity/.test(normalizedQuestion)
            ? 'Productivity lost is the shift-time shortfall across present days compared with the configured shift duration.'
            : 'Average effective hours use valid present-day work durations after the app’s standard lunch deduction. Actual hours include lunch.';
    return NextResponse.json({ answer, kind: 'rule' });
  }

  const intent = classifyTeamQuestion(question);
  if (intent === 'fallback') {
    return NextResponse.json({
      answer: 'I can answer team questions that need a data lookup: who is on leave, who has the most late arrivals, and who has recorded shift shortfalls. Choose a question below.',
      kind: 'fallback',
      suggestions: ['Who is on leave today?', 'Who has the most late arrivals this month?', 'Who has shift shortfalls this month?'],
    });
  }

  const scope = await getManagerTeam(supabase, manager.id, manager.role);
  if (scope.error) return NextResponse.json({ error: 'I could not load your assigned team. Please try again.' }, { status: 503 });
  if (!scope.employees.length) return NextResponse.json({ answer: 'I could not find any active employees assigned to your team.', kind: 'team' });

  const options: TeamOption[] = scope.departments.length > 1
    ? [{ key: 'all', label: 'All assigned team' }, ...scope.departments.map((department) => ({ key: department, label: department }))]
    : scope.departments.length === 1
      ? [{ key: scope.departments[0], label: scope.departments[0] }]
      : [{ key: 'all', label: 'My assigned team' }];

  if (teamKey && teamKey !== 'all' && !scope.departments.includes(teamKey)) {
    return NextResponse.json({ error: 'That team is not assigned to your account.' }, { status: 403 });
  }
  if (!teamKey && options.length > 1) {
    return NextResponse.json({
      answer: 'Which team do you mean?', kind: 'rule', teamOptions: options, pendingTeamQuestion: question,
    });
  }
  const chosenTeamKey = teamKey ?? options[0].key;
  const selectedEmployees = chosenTeamKey === 'all'
    ? scope.employees
    : scope.employees.filter((employee) => employee.department === chosenTeamKey);
  const teamLabel = chosenTeamKey === 'all' ? 'All assigned team' : chosenTeamKey;
  if (!selectedEmployees.length) {
    return NextResponse.json({ answer: `I couldn’t find active team members in ${teamLabel}.`, kind: 'team', teamKey: chosenTeamKey, teamLabel });
  }

  const employeeIds = selectedEmployees.map((employee) => employee.id);
  if (intent === 'on_leave') {
    const date = dateForQuestion(question);
    const { data, error } = await supabase
      .from('leave_requests')
      .select('start_date, end_date, is_half_day, half_day_session, status, employees!leave_requests_employee_id_fkey(full_name, department), leave_types(display_name)')
      .in('employee_id', employeeIds)
      .in('status', ['approved', 'auto_lwp'])
      .lte('start_date', date)
      .gte('end_date', date)
      .order('start_date');
    if (error) return NextResponse.json({ error: 'I could not check team leave for that date. Please try again.' }, { status: 503 });
    const leaveByPerson = new Map<string, Set<string>>();
    for (const row of data ?? []) {
      const person = Array.isArray(row.employees) ? row.employees[0] : row.employees;
      const leaveType = Array.isArray(row.leave_types) ? row.leave_types[0] : row.leave_types;
      const half = row.is_half_day ? ` (half day${row.half_day_session ? `, ${row.half_day_session}` : ''})` : '';
      const name = person?.full_name ?? 'Team member';
      const entries = leaveByPerson.get(name) ?? new Set<string>();
      entries.add(`${leaveType?.display_name ?? 'Leave'}${half}`);
      leaveByPerson.set(name, entries);
    }
    const people = Array.from(leaveByPerson, ([name, entries]) => `${name} — ${Array.from(entries).join(' + ')}`);
    return NextResponse.json({
      answer: people.length ? `On approved leave in ${teamLabel} on ${date}: ${people.join('; ')}.` : `No approved leave found in ${teamLabel} for ${date}.`,
      kind: 'team', teamKey: chosenTeamKey, teamLabel, period: date,
      link: { label: 'Open Team Leave', href: '/leave/team-calendar' },
    });
  }

  if (intent === 'late_rank' || intent === 'short_shift') {
    const resolvedMonth = resolveMonth(question, month);
    const { start, end } = monthBounds(resolvedMonth);
    const employeeByCode = new Map(selectedEmployees.map((employee) => [employee.employee_code, employee]));
    const codes = Array.from(employeeByCode.keys());
    const { data: settings } = await supabase.from('dashboard_settings').select('thresholds').eq('id', 1).maybeSingle();
    const thresholds = (settings?.thresholds ?? {}) as Partial<Thresholds>;
    const { data: attendanceRows, error } = await selectAllRows<{
      employee_code: string; date: string; in_time: string | null; out_time: string | null; duration: string | null; status: string | null; office_code: string;
    }>((from, to) => supabase.from('attendance_records')
      .select('employee_code, date, in_time, out_time, duration, status, office_code')
      .in('employee_code', codes).gte('date', start).lte('date', end)
      .order('employee_code').order('date').range(from, to));
    if (error) return NextResponse.json({ error: 'I could not calculate team attendance for that period. Please try again.' }, { status: 503 });

    const totals = new Map<string, { late: number; short: number; shortMinutes: number }>();
    for (const row of attendanceRows ?? []) {
      const employee = employeeByCode.get(row.employee_code);
      if (!employee) continue;
      const record: AttendanceRecord = {
        date: row.date, employeeCode: row.employee_code, employeeName: employee.full_name, department: employee.department ?? '',
        inTime: row.in_time ?? '', outTime: row.out_time ?? '', status: row.status ?? '', lateBy: '', earlyBy: '',
        duration: row.duration ?? '0:00', officeCode: row.office_code,
      };
      const current = totals.get(employee.id) ?? { late: 0, short: 0, shortMinutes: 0 };
      if (getLateMinutes(record) > 0) current.late += 1;
      const shortfall = computeProductivityLostMinutes(record, thresholds.shiftStartMinutes, thresholds.shiftEndMinutes);
      if (shortfall > 0) {
        current.short += 1;
        current.shortMinutes += shortfall;
      }
      totals.set(employee.id, current);
    }

    if (intent === 'late_rank') {
      const ranked = selectedEmployees.map((employee) => ({ employee, count: totals.get(employee.id)?.late ?? 0 })).sort((a, b) => b.count - a.count || a.employee.full_name.localeCompare(b.employee.full_name));
      const topCount = ranked[0]?.count ?? 0;
      const top = ranked.filter((row) => row.count === topCount && row.count > 0);
      const answer = top.length
        ? `${top.map((row) => `${row.employee.full_name} (${row.count} late day${row.count === 1 ? '' : 's'})`).join(', ')} had the most late arrivals in ${teamLabel} from ${start} to ${end}.`
        : `No late arrivals were recorded in ${teamLabel} from ${start} to ${end}.`;
      return NextResponse.json({ answer, kind: 'team', teamKey: chosenTeamKey, teamLabel, period: `${start} to ${end}`, link: { label: 'Open Dashboard', href: '/' } });
    }

    const rows = selectedEmployees.map((employee) => ({ employee, ...(totals.get(employee.id) ?? { late: 0, short: 0, shortMinutes: 0 }) })).filter((row) => row.short > 0)
      .sort((a, b) => b.short - a.short || b.shortMinutes - a.shortMinutes || a.employee.full_name.localeCompare(b.employee.full_name));
    const answer = rows.length
      ? `Team members with recorded shift shortfall in ${teamLabel} from ${start} to ${end}: ${rows.slice(0, 8).map((row) => `${row.employee.full_name} (${row.short} day${row.short === 1 ? '' : 's'}, ${Math.round(row.shortMinutes / 60 * 10) / 10} hours short)`).join('; ')}.`
      : `No recorded shift shortfalls were found in ${teamLabel} from ${start} to ${end}.`;
    return NextResponse.json({ answer, kind: 'team', teamKey: chosenTeamKey, teamLabel, period: `${start} to ${end}`, link: { label: 'Open Dashboard', href: '/' } });
  }

  return NextResponse.json({
    answer: `I can check who is on leave, rank late arrivals, and find recorded shift shortfalls for ${teamLabel}. I can also answer your own leave and attendance questions in My data mode.`,
    kind: 'fallback', teamKey: chosenTeamKey, teamLabel,
    suggestions: ['Who is on leave today?', 'Who has the most late arrivals this month?', 'Who has shift shortfalls this month?'],
  });
}
