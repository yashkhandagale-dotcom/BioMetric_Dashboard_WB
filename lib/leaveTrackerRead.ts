import { LeaveRecord, WorkforceEvent } from './types';

async function readTrackerResponse<T>(response: Response, fallback: string): Promise<T> {
  if (response.status === 401 || (response.redirected && /\/login(?:[/?]|$)/.test(response.url))) {
    throw new Error('Your session expired. Sign in again.');
  }
  const text = await response.text();
  let body: T & { error?: string };
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(fallback);
  }
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : fallback);
  return body;
}

/**
 * Live-reads leave data for the given monthKeys (`${year}_${month}_${officeCode}`)
 * from the Leave Tracker, via the main dashboard's own server route
 * (app/api/dashboard/leave-records). This replaced the old duplicated
 * leave_records table + write-through sync (lib/leaveStorage.ts /
 * lib/leaveSync.ts) — there is now exactly one place leave data lives,
 * so there's nothing to drift.
 *
 * Unlike the old getAllLeaveRecords(), this throws on failure rather
 * than swallowing it into an empty array — an outage here should be
 * visible to HR (e.g. via a toast), not silently reported as "nobody is
 * on leave."
 */
export async function getAllLeaveRecords(monthKeys: string[]): Promise<LeaveRecord[]> {
  if (monthKeys.length === 0) return [];
  const res = await fetch(`/api/dashboard/leave-records?monthKeys=${encodeURIComponent(monthKeys.join(','))}`);
  const body = await readTrackerResponse<{ records?: LeaveRecord[] }>(res, 'Could not load leave records. Please try again.');
  return body.records ?? [];
}

export async function getLeaveRecords(monthKey: string): Promise<LeaveRecord[]> {
  return getAllLeaveRecords([monthKey]);
}

/**
 * D7-3 (stretch): same live-read pattern as getAllLeaveRecords, for the
 * new workforce_events table (WFH / Business Travel / Office Shutdown —
 * see app/api/dashboard/workforce-events/route.ts). Kept as its own
 * function rather than merged into getAllLeaveRecords's response, since
 * these aren't leave and callers that only care about leave shouldn't
 * have to filter them back out.
 */
export async function getAllWorkforceEvents(monthKeys: string[]): Promise<WorkforceEvent[]> {
  if (monthKeys.length === 0) return [];
  const res = await fetch(`/api/dashboard/workforce-events?monthKeys=${encodeURIComponent(monthKeys.join(','))}`);
  const body = await readTrackerResponse<{ events?: WorkforceEvent[] }>(res, 'Could not load workforce events. Please try again.');
  return body.events ?? [];
}

export async function getWorkforceEvents(monthKey: string): Promise<WorkforceEvent[]> {
  return getAllWorkforceEvents([monthKey]);
}

/**
 * Batch lookup helper: accepts an array of { employeeCode, date, officeCode }
 * and returns any matching LeaveRecord entries from the Leave Tracker.
 * Used as a fallback when an absent day was not present in the monthly
 * leave-records response (for example, because the tracker used a different
 * status like 'auto_lwp').
 */
export async function lookupLeavesForItems(items: { employeeCode: string; date: string; officeCode: string }[]) : Promise<LeaveRecord[]> {
  if (!items || items.length === 0) return [];
  const res = await fetch('/api/dashboard/leave-lookup-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  const body = await readTrackerResponse<{ records?: LeaveRecord[] }>(res, 'Could not check leave for the selected dates.');
  return body.records ?? [];
}
