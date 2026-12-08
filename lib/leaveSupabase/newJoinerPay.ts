const DAY_MS = 86_400_000;

export function getJoiningMonthPay(joiningDate: string | null, monthEnd: string, standardMonthBase: number) {
  if (!joiningDate || joiningDate.slice(0, 7) !== monthEnd.slice(0, 7)) return null;
  const calendarDays = Math.round((Date.parse(monthEnd) - Date.parse(joiningDate)) / DAY_MS) + 1;
  if (calendarDays < 1) return null;
  const joinDay = Number(joiningDate.slice(8, 10));
  return {
    calendarDays,
    grossDays: Math.max(0, standardMonthBase - joinDay + 1),
    defer: calendarDays <= 10,
  };
}

export function netPayDays(grossDays: number, deductions: number) {
  return Math.max(0, Math.round((grossDays - deductions) * 100) / 100);
}
