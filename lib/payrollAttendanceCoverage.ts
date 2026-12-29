import { isNonWorkingDay } from './workingDaysCalculator';

// Hyderabad tracks leave only. Other offices still require biometric coverage.
export function requiresPayrollBiometrics(office: string | null | undefined) {
  return office?.trim().toUpperCase() !== 'HYD';
}

export function getMissingPayrollAttendance(
  ranges: { office: string; start: string; end: string }[],
  attendance: { office_code: string; date: string }[],
  holidaysByOffice: ReadonlyMap<string, Set<string>>,
) {
  const key = (office: string, date: string) => `${office.trim().toUpperCase()}|${date}`;
  const uploaded = new Set(attendance.map(row => key(row.office_code, row.date)));
  const missing = new Set<string>();
  for (const { office, start, end } of ranges) {
    if (!requiresPayrollBiometrics(office)) continue;
    for (let day = Date.parse(start); day <= Date.parse(end); day += 86_400_000) {
      const date = new Date(day).toISOString().slice(0, 10);
      if (!isNonWorkingDay(date, office, holidaysByOffice.get(office)) && !uploaded.has(key(office, date))) {
        missing.add(`${office} ${date}`);
      }
    }
  }
  return [...missing].sort();
}
