import { reportPublicError, publicResult } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getIndiaLeaveFY } from '@/lib/leaveSupabase/fyHelpers';
import { settleAnnualLeave } from '@/lib/leaveSupabase/annualSettlement';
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
  return { job: 'attendance-escalation-sweep', sentCount: results.filter((r) => r.sent).length,
    results: results.map((row) => row.sent ? row : {
      ...row, reason: reportPublicError(row.reason, 'attendance reminder sweep', 'A reminder was not sent for this record.'),
    }),
  };
}

async function runJob(job: Job) {
  const service = createLeaveServiceClient();
  const now = new Date();
  if (job === 'annual-reset') return runAnnualReset(service, now);
  if (job === 'pending-leave-reminders') {
    const args = { p_as_of: now.toISOString() };
    const reminders = await service.rpc('fn_send_daily_pending_leave_reminders', args);
    const alerts = await service.rpc('fn_alert_hr_for_started_pending_leave', args);
    const corrections = await service.rpc('fn_reroute_pending_leave_corrections', args);
    const error = reminders.error ?? alerts.error ?? corrections.error;
    if (error) throw new Error(error.message);
    return {
      job, ranCount: reminders.data ?? 0, hrAlertCount: alerts.data ?? 0,
      reroutedCorrectionCount: corrections.data ?? 0,
    };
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
    return NextResponse.json(publicResult(result, "app/api/leave/admin/jobs/[job]"));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: reportPublicError(`Job "${job}" failed: ${message}`, "app/api/leave/admin/jobs/[job]") }, { status: 500 });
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
    return NextResponse.json(publicResult(result, "app/api/leave/admin/jobs/[job]"));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: reportPublicError(`Job "${job}" failed: ${message}`, "app/api/leave/admin/jobs/[job]") }, { status: 500 });
  }
}
