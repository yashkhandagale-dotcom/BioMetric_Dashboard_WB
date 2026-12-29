export type Entry = { days: number; dates: string[] };
export type Ledger = Record<string, Record<string, Entry>>;
export type Adjustment = { period: string; delta: number; dates: string[] };
export type SettlementReview = Adjustment & { employeeId: string; name: string };
const round = (days: number) => Math.round(days * 100) / 100;

export function reconcile(previous: Ledger, observed: Ledger) {
  const changes = new Map<string, Adjustment[]>();
  for (const [period, entries] of Object.entries(previous)) {
    for (const [id, old] of Object.entries(entries)) {
      const current = observed[period]?.[id];
      if (!current) throw new Error('Missing payroll reconciliation data');
      const delta = round(current.days - old.days);
      if (!delta) continue;
      const dates = [...new Set([...old.dates, ...current.dates])].filter(date =>
        old.dates.includes(date) !== current.dates.includes(date));
      const rows = changes.get(id) ?? [];
      rows.push({ period, delta, dates: dates.length ? dates : current.dates });
      changes.set(id, rows);
    }
  }
  return changes;
}

export function adjustedDays(base: number, adjustments: Adjustment[]) {
  const priorDebits = round(adjustments.reduce((sum, a) => sum + Math.max(0, a.delta), 0));
  const priorCredits = round(adjustments.reduce((sum, a) => sum + Math.max(0, -a.delta), 0));
  const payableDays = round(base + priorCredits - priorDebits);
  return { priorDebits, priorCredits, payableDays, adjustments };
}

export function nextCycle(period: string) {
  const date = new Date(period);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}
