import type { SupabaseClient } from '@supabase/supabase-js';
import { getHolidayDateSet, isNonWorkingDay } from '../workingDaysCalculator';
import { selectAllRows } from '../attendanceExceptions';

/**
 * Calculates the number of leave days in a request that fall within
 * [windowStartStr, windowEndStr] inclusive.
 * A partial window needs the request's actual day weights when its
 * approved duration differs from the length of its calendar span.
 */
export function countDaysInWindow(
  startDateStr: string,
  endDateStr: string,
  totalDays: number,
  windowStartStr: string,
  windowEndStr: string,
  dateWeights?: ReadonlyMap<string, number>,
): number {
  if (startDateStr > windowEndStr || endDateStr < windowStartStr) return 0;

  // Single-day request (e.g. 1.0 or 0.5)
  if (startDateStr === endDateStr) {
    if (startDateStr >= windowStartStr && startDateStr <= windowEndStr) {
      return totalDays;
    }
    return 0;
  }

  // Multi-day request entirely within window
  if (startDateStr >= windowStartStr && endDateStr <= windowEndStr) {
    return totalDays;
  }

  const dates = datesInRange(startDateStr, endDateStr);
  if (dateWeights && dates.reduce((sum, date) => sum + (dateWeights.get(date) ?? 0), 0) === totalDays) {
    return dates.reduce((sum, date) => date >= windowStartStr && date <= windowEndStr
      ? sum + (dateWeights.get(date) ?? 0) : sum, 0);
  }
  if (totalDays === dates.length) return dates.filter(date => date >= windowStartStr && date <= windowEndStr).length;
  throw new Error('A leave without pay request crosses the payroll cutoff and its dates need review.');
}

function datesInRange(start: string, end: string) {
  const dates: string[] = [];
  for (let day = Date.parse(start); day <= Date.parse(end); day += 86_400_000) {
    dates.push(new Date(day).toISOString().slice(0, 10));
  }
  return dates;
}

type LwpRow = {
  total_days: number;
  start_date: string;
  end_date: string;
  employee_id: string;
  employee: { office: string; employee_code: string };
};

const LWP_COLUMNS = 'employee_id,total_days,start_date,end_date,leave_types!inner(code),employee:employees!leave_requests_employee_id_fkey!inner(office,employee_code)';

async function countRequest(db: SupabaseClient, row: LwpRow, start: string, end: string) {
  const total = Number(row.total_days);
  const dates = datesInRange(row.start_date, row.end_date);
  if (row.start_date > end || row.end_date < start || (row.start_date >= start && row.end_date <= end)
    || total === dates.length) return countDaysInWindow(row.start_date, row.end_date, total, start, end);

  const { office, employee_code } = row.employee;
  const [holidays, punches] = await Promise.all([
    selectAllRows<{ date: string }>((from, to) => db.from('custom_holidays').select('date').eq('office_code', office)
      .gte('date', row.start_date).lte('date', row.end_date).order('id').range(from, to)),
    selectAllRows<{ date: string; status: string | null; duration: string | null }>((from, to) =>
      db.from('attendance_records').select('date,status,duration').eq('employee_code', employee_code)
        .gte('date', row.start_date).lte('date', row.end_date).order('updated_at', { ascending: false }).order('id').range(from, to)),
  ]);
  if (holidays.error || punches.error) throw new Error('Could not verify the dates of a leave without pay request.');
  const holidaySet = getHolidayDateSet(office, [...new Set(dates.map(date => Number(date.slice(0, 4))))]);
  for (const holiday of holidays.data) holidaySet.add(holiday.date);
  const workingDates = dates.filter(date => !isNonWorkingDay(date, office, holidaySet));
  const byDate = new Map([...punches.data].reverse().map(punch => [punch.date, punch]));
  const weights = new Map(workingDates.map(date => [date, 1]));
  if (workingDates.length !== total) {
    for (const date of workingDates) {
      const punch = byDate.get(date);
      if (!punch?.status?.toLowerCase().includes('present') || punch.status.toLowerCase().includes('absent')
        || !punch.duration || !/^\d+:\d{1,2}$/.test(punch.duration)) continue;
      const [hours, minutes] = punch.duration.split(':').map(Number);
      const duration = hours * 60 + minutes;
      if (duration > 0 && duration <= 300) weights.set(date, 0.5);
    }
  }
  return countDaysInWindow(row.start_date, row.end_date, total, start, end, weights);
}

/**
 * Counts approved/auto_lwp LWP days for a single employee in [windowStart, windowEnd].
 * Used by F&F calculator.
 */
export async function getLwpDaysForEmployee(
  supabase: SupabaseClient,
  employeeId: string,
  windowStart: string,
  windowEnd: string
): Promise<{ count: number; error: string | null }> {
  const { countMap, error } = await getLwpDaysForEmployees(supabase, [employeeId], windowStart, windowEnd);
  return { count: countMap.get(employeeId) ?? 0, error };
}

/**
 * Batch counts approved/auto_lwp LWP days for multiple employees in [windowStart, windowEnd].
 * Used by Monthly Payable-Days Report to avoid N+1 queries.
 */
export async function getLwpDaysForEmployees(
  supabase: SupabaseClient,
  employeeIds: string[],
  windowStart: string,
  windowEnd: string,
  joiningDates?: ReadonlyMap<string, string>,
  sources?: Map<string, string[]>,
): Promise<{ countMap: Map<string, number>; error: string | null }> {
  const countMap = new Map<string, number>();
  for (const id of employeeIds) countMap.set(id, 0);

  if (employeeIds.length === 0) return { countMap, error: null };

  const { data: rows, error } = await selectAllRows<LwpRow>((from, to) => supabase
    .from('leave_requests')
    .select(LWP_COLUMNS)
    .in('employee_id', employeeIds)
    .eq('leave_types.code', 'LWP')
    .in('status', ['approved', 'auto_lwp'])
    .lte('start_date', windowEnd)
    .gte('end_date', windowStart).order('id').range(from, to).returns<LwpRow[]>());

  if (error) return { countMap, error: error.message };

  for (const r of rows ?? []) {
    const joiningDate = joiningDates?.get(r.employee_id);
    const start = joiningDate && joiningDate > windowStart ? joiningDate : windowStart;
    if (start > windowEnd) continue;
    let days: number;
    try {
      days = await countRequest(supabase, r, start, windowEnd);
    } catch (error) {
      return { countMap, error: error instanceof Error ? error.message : 'Could not verify leave without pay dates.' };
    }
    if (sources && days > 0) {
      const first = r.start_date > start ? r.start_date : start;
      const last = r.end_date < windowEnd ? r.end_date : windowEnd;
      const span = first === last ? first : first + ' to ' + last;
      sources.set(r.employee_id, [...(sources.get(r.employee_id) ?? []), span + ' (' + days + 'd)']);
    }
    const prev = countMap.get(r.employee_id) ?? 0;
    countMap.set(r.employee_id, Math.round((prev + days) * 100) / 100);
  }

  return { countMap, error: null };
}
