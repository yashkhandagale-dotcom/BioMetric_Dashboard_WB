import { getHolidayDateSet, isNonWorkingDay } from '../workingDaysCalculator';
import { getFYStartYear } from './fyHelpers';

export type MixedLeaveSession = 'AM' | 'PM';
export type MixedLeavePart = { date: string; days: number; session: MixedLeaveSession | null; unpaid: boolean };

export function getMixedLeaveFY(date: string): number {
  return getFYStartYear(new Date(`${date}T12:00:00`));
}

export function getMixedLeaveDates(start: string, end: string, totalDays: number): string[] {
  // Match the workday calculation used by Apply Leave. Older entries that
  // don't identify all the calendar dates can't be split by inference.
  if (!Number.isInteger(totalDays) || totalDays < 1) return [];
  const holidays = getHolidayDateSet();
  const dates: string[] = [];
  for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) {
    const date = new Date(time).toISOString().slice(0, 10);
    if (!isNonWorkingDay(date, 'MUM', holidays)) dates.push(date);
    if (dates.length > totalDays) return [];
  }
  return dates.length === totalDays ? dates : [];
}

export function buildMixedLeaveParts(
  dates: string[],
  unpaidSelections: ReadonlyMap<string, 'full' | MixedLeaveSession>,
): MixedLeavePart[] {
  return dates.flatMap((date): MixedLeavePart[] => {
    const selection = unpaidSelections.get(date);
    if (selection === 'full') return [{ date, days: 1, session: null, unpaid: true }];
    if (!selection) return [{ date, days: 1, session: null, unpaid: false }];
    return [
      { date, days: 0.5, session: selection, unpaid: true },
      { date, days: 0.5, session: selection === 'AM' ? 'PM' : 'AM', unpaid: false },
    ];
  });
}

export function describeUnpaidSalaryMonths(parts: MixedLeavePart[]): string {
  const totals = new Map<string, number>();
  const format = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  for (const part of [...parts].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!part.unpaid) continue;
    const [year, month, day] = part.date.split('-').map(Number);
    const monthLabel = format.format(new Date(Date.UTC(year, month - 1 + (day >= 25 ? 1 : 0), 1)));
    totals.set(monthLabel, (totals.get(monthLabel) ?? 0) + part.days);
  }
  return [...totals].map(([month, days]) => `${month} salary: ${days} ${days === 1 ? 'day' : 'days'} deducted`).join('; ');
}
