// India observes UTC+05:30 year-round. All payroll dates use this clock.
export function payrollToday(now = new Date()) {
  const local = new Date(now.getTime() + 330 * 60000);
  return {
    year: local.getUTCFullYear(), month: local.getUTCMonth() + 1, day: local.getUTCDate(),
    today: local.toISOString().slice(0, 10),
    yesterday: new Date(local.getTime() - 86400000).toISOString().slice(0, 10),
  };
}

export function payrollPeriod(year: number, month: number, clock = payrollToday()) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100 ||
      !Number.isInteger(month) || month < 1 || month > 12) {
    return { error: 'Select a valid payroll year and month.' } as const;
  }
  if (year > clock.year || (year === clock.year && month > clock.month)) {
    return { error: 'Future payroll months are unavailable.' } as const;
  }
  const provisional = year === clock.year && month === clock.month && clock.day <= 24;
  const end = new Date(Date.UTC(year, month - 1, 24)).toISOString().slice(0, 10);
  return { provisional, end, attendanceEnd: provisional ? clock.yesterday : end } as const;
}
