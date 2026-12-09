import type { SupabaseClient } from '@supabase/supabase-js';
import { getAttendanceExceptionsRange, selectAllRows, type AttendanceExceptionScope } from './attendanceExceptions';
import { getHolidayDateSet, isNonWorkingDay } from './workingDaysCalculator';

let schemaAvailable = false;

export async function hasBulkRegularisationSchema(db: SupabaseClient): Promise<boolean> {
  if (schemaAvailable) return true;
  const { error } = await db.from('leave_regularisations').select('bulk_dates,bulk_parent_id,bulk_decision_note').limit(0);
  if (error && !['42703', 'PGRST204'].includes(error.code)) throw new Error(error.message);
  schemaAvailable = !error;
  return schemaAvailable;
}

export function workingDates(start: string, end: string, office: string, holidays: Set<string>): string[] {
  const dates: string[] = [];
  const last = Date.parse(end);
  for (let day = Date.parse(start); day <= last; day += 86_400_000) {
    const date = new Date(day).toISOString().slice(0, 10);
    if (!isNonWorkingDay(date, office, holidays)) dates.push(date);
  }
  return dates;
}

export function groupFullAbsences(dates: string[], office: string, holidays: Set<string>): string[][] {
  const groups: string[][] = [];
  for (const date of [...new Set(dates)].sort()) {
    if (isNonWorkingDay(date, office, holidays)) continue;
    const group = groups.at(-1);
    if (group && workingDates(group.at(-1)!, date, office, holidays).length === 2) group.push(date);
    else groups.push([date]);
  }
  return groups.filter(group => group.length >= 2);
}

export async function getBulkRegularisationRules(db: SupabaseClient, employee: AttendanceExceptionScope, start: string, end: string) {
  const [custom, leave] = await Promise.all([
    selectAllRows<{ date: string }>((from, to) => db.from('custom_holidays').select('date')
      .eq('office_code', employee.office).gte('date', start).lte('date', end).order('id').range(from, to)),
    selectAllRows<{ start_date: string; end_date: string }>((from, to) => db.from('leave_requests')
      .select('start_date, end_date').eq('employee_id', employee.id).in('status', ['approved', 'auto_lwp'])
      .lte('start_date', end).gte('end_date', start).order('id').range(from, to)),
  ]);
  const error = custom.error ?? leave.error;
  if (error) throw new Error(error.message);
  const startYear = Number(start.slice(0, 4));
  const endYear = Number(end.slice(0, 4));
  const holidays = getHolidayDateSet(employee.office, Array.from({ length: endYear - startYear + 1 }, (_, i) => startYear + i));
  for (const row of custom.data) holidays.add(row.date);
  return {
    holidays,
    isOnLeave: (date: string) => leave.data.some(row => row.start_date <= date && date <= row.end_date),
  };
}

export async function validateBulkAbsences(db: SupabaseClient, employee: AttendanceExceptionScope, dates: string[], reviewing = false) {
  const start = dates[0];
  const end = dates.at(-1)!;
  const [rules, attendance] = await Promise.all([
    getBulkRegularisationRules(db, employee, start, end),
    getAttendanceExceptionsRange(db, start, end, { employee, includePendingRegularisations: reviewing }),
  ]);
  const range = workingDates(start, end, employee.office, rules.holidays);
  const absent = new Set(attendance.absentees.map(row => row.date));
  return dates.length === range.length
    && dates.every((date, i) => date === range[i] && absent.has(date) && !rules.isOnLeave(date));
}
