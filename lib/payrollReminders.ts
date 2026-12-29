export function validPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      !url.hash && url.pathname.length > 1 &&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/.test(url.hostname);
  } catch { return false; }
}

export function cutoffWindow(now: Date) {
  // Scheduler uses UTC. A delayed run must never send a second batch later in the day.
  if (now.getUTCDate() !== 24 || now.getUTCHours() !== 1 || now.getUTCMinutes() < 30) return null;
  const cycle = now.toISOString().slice(0, 10);
  const start = new Date(now);
  start.setUTCMonth(start.getUTCMonth() - 1, 25);
  return { cycle, start: start.toISOString().slice(0, 10), end: cycle.slice(0, 8) + '23' };
}

export function reminders(personal: number, pending: number, review: number, admin: boolean) {
  const result: { kind: 'attendance' | 'approvals' | 'review'; body: string; path: string }[] = [];
  if (!admin && personal) result.push({ kind: 'attendance', path: '/leave/attendance',
    body: 'Please review and acknowledge your unresolved attendance records today (' + personal + ').' });
  if (admin && (pending || review)) result.push({ kind: 'review',
    path: pending ? '/leave/approvals' : '/leave/admin/reports/payable-days',
    body: 'Pending team requests: ' + pending + '. Unresolved attendance records: ' + review + '. Review payroll today.' });
  if (!admin && pending) result.push({ kind: 'approvals', path: '/leave/approvals',
    body: 'Please review your pending team requests today (' + pending + ').' });
  return result;
}
