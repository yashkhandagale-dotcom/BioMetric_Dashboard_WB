import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getIndiaLeaveFY } from '@/lib/leaveSupabase/fyHelpers';
import { settleAnnualLeave } from '@/lib/leaveSupabase/annualSettlement';
import { sendLeaveReminder } from '@/lib/leaveSupabase/notifyLeaveEvent';
import { runLeaveThresholdCheck } from '@/lib/leaveSupabase/thresholdCheck';
import { runEscalationSweep } from '@/lib/leaveSupabase/attendanceEscalation';
import type { SupabaseClient } from '@supabase/supabase-js';

const JOBS = ['annual-reset', 'pending-leave-reminders', 'leave-threshold-check', 'attendance-escalation-sweep'] as const;
type Job = (typeof JOBS)[number];

async function runAnnualReset(service: SupabaseClient, asOf: Date) {
  const oldFyStartYear = getIndiaLeaveFY(asOf) - 1;
  const results = await settleAnnualLeave(service, oldFyStartYear, asOf);
  return {
    job: 'annual-reset', oldFyStartYear, ranCount: results.filter((r) => r.posted).length,
    failureCount: results.filter((r) => !r.success).length, results,
  };
}

// Feedback item #11 — "If a leave application remains unapproved for
// the requested date(s), trigger an automatic reminder to manager +
// employee." Reuses sendLeaveReminder's existing 'pending_request'
// mode (previously manager-triggered-only from the Approvals queue) —
// this job just decides WHICH pending requests qualify and calls it,
// once per request per day.
//
// "Remains unapproved for the requested date(s)" = the request's
// start_date has arrived (today >= start_date) and it's still pending —
// i.e. the leave is happening/has happened with no decision made,
// which is the sharpest version of "overdue" available without a
// separate configurable SLA-days knob. Dedup: skip a request if a
// 'leave_reminder' notification referencing it was already created
// today, so re-running this job the same day never double-sends.
async function runPendingLeaveReminders(service: SupabaseClient, asOf: Date) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(asOf);
  const startOfToday = new Date(`${today}T00:00:00+05:30`).toISOString();
  const fortyEightHoursAgo = new Date(asOf.getTime() - 48 * 60 * 60 * 1000).toISOString();

  // Overdue if leave start date has arrived (today >= start_date) OR
  // if the application has been pending without action for > 48 hours (HR Feedback #2).
  const { data: pending, error } = await service
    .from('leave_requests')
    .select('id, start_date, applied_on')
    .eq('status', 'pending');
  if (error) throw new Error(error.message);

  const overdueRequests = (pending ?? []).filter((req) => {
    const isPastStart = req.start_date <= today;
    const isPendingOver48h = req.applied_on ? new Date(req.applied_on) <= new Date(fortyEightHoursAgo) : false;
    return isPastStart || isPendingOver48h;
  });

  const results: { requestId: string; sent: boolean; reason: string }[] = [];

  for (const req of overdueRequests) {
    const { data: alreadySentToday } = await service
      .from('notifications')
      .select('id')
      .eq('leave_request_id', req.id)
      .eq('type', 'leave_reminder')
      .gte('created_at', startOfToday)
      .limit(1);

    if (alreadySentToday && alreadySentToday.length > 0) {
      results.push({ requestId: req.id, sent: false, reason: 'Already reminded today' });
      continue;
    }

    const outcome = await sendLeaveReminder(service, { mode: 'pending_request', requestId: req.id }, 'automatic');
    results.push({ requestId: req.id, sent: outcome.ok, reason: outcome.ok ? 'Reminder sent' : outcome.error ?? 'Unknown error' });
  }

  return { job: 'pending-leave-reminders', ranCount: results.filter((r) => r.sent).length, results };
}

// Feedback item #4 — weekly per-leave-type threshold breach check (see
// lib/leaveSupabase/thresholdCheck.ts for the "why a rolling 7-day
// window" reasoning). Idempotency is handled inside that function via
// leave_threshold_alerts' unique(leave_type_id, week_start).
async function runLeaveThresholdCheckJob(service: SupabaseClient, asOf: Date) {
  const { results, error } = await runLeaveThresholdCheck(service, asOf);
  if (error) throw new Error(error);
  return { job: 'leave-threshold-check', alertedCount: results.filter((r) => r.alerted).length, results };
}

// Wires runEscalationSweep (lib/leaveSupabase/attendanceEscalation.ts) —
// the automated half of the "unmark leave" reminder flow (§C.5's hybrid
// delivery, same escalation_reminders counter the manual "Remind now"
// button uses). vercel.json has scheduled this job's path since the
// escalation feature shipped, but it was never actually added to the
// JOBS list below, so the daily cron 404'd silently and only manual
// reminders were ever going out. Fixed as of this change.
async function runAttendanceEscalationSweepJob(service: SupabaseClient) {
  const results = await runEscalationSweep(service);
  return { job: 'attendance-escalation-sweep', sentCount: results.filter((r) => r.sent).length, results };
}

async function runJob(job: Job) {
  const service = createLeaveServiceClient();
  const now = new Date();
  if (job === 'annual-reset') return runAnnualReset(service, now);
  if (job === 'pending-leave-reminders') {
    const [reminders, alerts] = await Promise.all([
      runPendingLeaveReminders(service, now),
      service.rpc('fn_alert_hr_for_started_pending_leave', { p_as_of: now.toISOString() }),
    ]);
    if (alerts.error) throw new Error(`Could not send the HR leave-start alerts: ${alerts.error.message}`);
    return { ...reminders, hrAlertCount: alerts.data ?? 0 };
  }
  if (job === 'attendance-escalation-sweep') return runAttendanceEscalationSweepJob(service);
  return runLeaveThresholdCheckJob(service, now);
}

function timingSafeCompare(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const bufA = Buffer.from(provided);
  const bufB = Buffer.from(expected);
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

// D7-2: GET is the path Vercel Cron actually calls (crons can only issue
// GET requests) — gated by CRON_SECRET instead of a browser session,
// since there is no logged-in HR user behind a scheduled trigger. See
// vercel.json.
export async function GET(req: NextRequest, { params }: { params: Promise<{ job: string }> }) {
  const { job } = await params;
  if (!JOBS.includes(job as Job)) {
    return NextResponse.json({ error: `Unknown job "${job}". Valid jobs: ${JOBS.join(', ')}` }, { status: 404 });
  }

  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.get('authorization');
  if (!cronSecret || !timingSafeCompare(authHeader, `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: 'Not authorized — this endpoint is for the scheduler only' }, { status: 401 });
  }

  try {
    const result = await runJob(job as Job);
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: `Job "${job}" failed: ${message}` }, { status: 500 });
  }
}

// Interactive path for an HR admin to trigger a job manually (e.g. to
// catch up after a missed cron run) — session-gated, restricted to the
// 'hr' / 'hr_super_admin' roles.
export async function POST(req: NextRequest, { params }: { params: Promise<{ job: string }> }) {
  const { job } = await params;
  if (!JOBS.includes(job as Job)) {
    return NextResponse.json({ error: `Unknown job "${job}". Valid jobs: ${JOBS.join(', ')}` }, { status: 404 });
  }

  const sessionClient = await createLeaveClient();
  const {
    data: { user },
  } = await sessionClient.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const { data: caller } = await sessionClient
    .from('employees')
    .select('id, role')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  if (!caller || (caller.role !== 'hr_super_admin')) {
    return NextResponse.json({ error: 'HR admin role required to run scheduled jobs' }, { status: 403 });
  }

  try {
    const result = await runJob(job as Job);
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: `Job "${job}" failed: ${message}` }, { status: 500 });
  }
}
