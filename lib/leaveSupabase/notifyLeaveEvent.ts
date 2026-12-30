import type { SupabaseClient } from '@supabase/supabase-js';
import { getEffectiveApproverId } from './organization';
import { describeUnpaidSalaryMonths, type MixedLeavePart } from './mixedLeave';

// =====================================================================
// notifyLeaveEvent — real implementation, replacing the no-op stub that
// used to live at the bottom of applyLeavePolicyAndMutateBalance.ts
// (see that file's own comment, and PROGRESS.md's "notifyLeaveEvent() —
// Part 3 doesn't exist in this codebase yet" entry, for why it was a
// stub up to this point).
//
// Implements LEAVE_TRACKER_OVERHAUL_PLAN.md section 6's notification
// matrix exactly:
//
//   | Event                              | Recipients                        | Scope  |
//   |-------------------------------------|-----------------------------------|--------|
//   | Employee applies                    | Manager (+ violation flag)        | —      |
//   | Manager approves — Planned/Casual    | Employee, HR, Lead, whole team    | Wide   |
//   | Manager approves — Sick/LWP/Half-day | Employee, HR, Lead, Manager       | Narrow |
//   | Manager rejects                     | Employee (+ reason)               | —      |
//   | Request cancelled                   | Employee, Manager, HR, Lead       | Matches original scope |
//
// SCOPE DEVIATION (disclosed): the plan's confirmed assumption #4 says
// notifications should be "in-app + email from the start" (Sprint D).
// This function implements the in-app half only — a `notifications`
// table row per recipient (see the header comment on the migration this
// ships with). Email sending needs a provider (Resend/SendGrid/etc.)
// chosen and its API key added to .env, which is explicitly flagged in
// the plan as separate integration work for whoever picks the provider;
// there is no key available in this environment to wire that up for
// real, and a fake/no-op "email" call would be worse than just not
// claiming to send one. Every call site below is already exactly where
// an email send would be added later — see the `// EMAIL:` comments.
// =====================================================================

export type LeaveNotificationType =
  | 'leave_submitted'
  | 'leave_approved'
  | 'leave_rejected'
  | 'leave_cancelled'
  | 'leave_corrected'
  | 'leave_reminder'
  // WFH (feedback items #5/#6) reuses the notifications table rather
  // than a parallel one — same recipient-resolution helper
  // (getEffectiveApproverId), just its own type values so the UI can
  // tell a WFH notification apart from a leave one.
  | 'wfh_submitted'
  | 'wfh_approved'
  | 'wfh_rejected'
  | 'wfh_cancelled';

export interface LeaveEvent {
  type: 'submitted' | 'approved' | 'rejected' | 'cancelled' | 'corrected';
  requestId: string;
  employeeId: string;
  source: 'self_apply' | 'manager_approval' | 'manager_reject' | 'hr_manual' | 'cancellation' | 'hr_correction';
  convertedToLwp?: boolean;
  // Present on submitted/approved/rejected/cancelled — needed to decide
  // wide vs narrow broadcast scope (section 6). Optional because a hard
  // failure earlier in applyLeavePolicyAndMutateBalance may not have
  // resolved a leave type before bailing out — those paths never call
  // notifyLeaveEvent at all, so this is defensive, not expected null.
  leaveTypeCode?: 'SL' | 'CL' | 'PL' | 'LWP';
  isHalfDay?: boolean;
  rejectionComment?: string;
  approvalNote?: string | null;
  startDate?: string;
  endDate?: string;
  violationNote?: string | null;
  // corrected only — HR's mandatory reason for reversing an
  // already-finished approved/auto_lwp request (see
  // applyLeavePolicyAndMutateBalance.ts's hrCorrectExistingRequest).
  correctionReason?: string;
  correctionReversed?: boolean;
  decidedById?: string | null;
  lwpReason?: string | null;
  mixedLeave?: MixedLeavePart[];
  cancelledUnpaidDay?: MixedLeavePart;
  reservedAdvancePl?: boolean;
}

type EmployeeRow = {
  id: string;
  full_name: string;
  department: string;
  reporting_manager_id: string | null;
  reporting_lead_id: string | null;
};

// NOTE: employees.reporting_manager_id is a manager's own reporting
// chain (who a manager-role row reports to), NOT "who is this regular
// employee's manager" — see organization.ts's getEffectiveApproverId for
// the full explanation. Every recipient-resolution below routes through
// that helper (department_managers, falling back to reporting_lead_id)
// instead of reading employee.reporting_manager_id directly, which used
// to mean a manager never got notified when their team applied for
// leave (the field is null for everyone but manager-role employees).

function dateRangeLabel(start?: string, end?: string): string {
  if (!start) return '';
  return start === end || !end ? start : `${start} to ${end}`;
}

// Exported single-row wrapper for callers outside this file that need to
// drop one notification without building the whole LeaveEvent shape —
// e.g. lib/leaveSupabase/regularisation.ts and wfhRequests.ts. Routes
// through the same de-dupe/best-effort insertNotifications below so
// there's exactly one write path into `notifications`.
export async function insertLeaveNotification(
  service: SupabaseClient,
  row: { recipient_employee_id: string; type: LeaveNotificationType; title: string; body: string; leave_request_id: string | null }
): Promise<void> {
  await insertNotifications(service, [row]);
}

async function insertNotifications(
  service: SupabaseClient,
  rows: { recipient_employee_id: string; type: LeaveNotificationType; title: string; body: string; leave_request_id: string | null }[]
): Promise<void> {
  if (rows.length === 0) return;
  // De-dupe recipients (e.g. an HR employee who is also the acting
  // manager shouldn't get two rows for the same event).
  const seen = new Set<string>();
  const deduped = rows.filter((r) => {
    const key = `${r.recipient_employee_id}__${r.type}__${r.leave_request_id ?? 'none'}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const { error } = await service.from('notifications').insert(deduped);
  if (error) {
    // Notifications are best-effort — a delivery failure here must never
    // roll back or block the balance/status mutation that already
    // succeeded (the leave_requests/leave_balances write is the thing
    // that has to be correct; a missed notification row is recoverable,
    // an un-debited approved leave is not). Logged, not thrown.
    console.error('notifyLeaveEvent: failed to insert notifications:', error.message);
  }
}

export async function notifyLeaveEvent(service: SupabaseClient, event: LeaveEvent): Promise<void> {
  const { data: employee } = await service
    .from('employees')
    .select('id, full_name, department, reporting_manager_id, reporting_lead_id')
    .eq('id', event.employeeId)
    .single<EmployeeRow>();
  if (!employee) return;

  const range = dateRangeLabel(event.startDate, event.endDate);
  const rows: { recipient_employee_id: string; type: LeaveNotificationType; title: string; body: string; leave_request_id: string }[] = [];

  if (event.type === 'submitted') {
    const { approverId } = await getEffectiveApproverId(service, {
      department: employee.department,
      reporting_lead_id: employee.reporting_lead_id,
    });
    const recipients = new Set<string>();
    if (approverId && approverId !== employee.id) recipients.add(approverId);
    if (employee.reporting_lead_id && employee.reporting_lead_id !== employee.id) {
      recipients.add(employee.reporting_lead_id);
    }
    if (recipients.size === 0) {
      const { data: hrAdmins } = await service
        .from('employees')
        .select('id')
        .eq('role', 'hr_super_admin')
        .eq('is_deleted', false)
        .neq('employment_status', 'exited');
      for (const hr of hrAdmins ?? []) {
        if (hr.id !== employee.id) recipients.add(hr.id);
      }
    }
    for (const id of recipients) {
      const flag = event.violationNote ? ` — policy flag: ${event.violationNote}` : '';
      rows.push({
        recipient_employee_id: id,
        type: 'leave_submitted',
        title: `${employee.full_name} applied for leave`,
        body: `${employee.full_name} requested leave${range ? ` for ${range}` : ''}.${flag}`,
        leave_request_id: event.requestId,
      });
    }
    // EMAIL: send to the approver's email here once a provider is wired up.
    await insertNotifications(service, rows);
    return;
  }

  const { data: decider } = event.decidedById
    ? await service.from('employees').select('full_name').eq('id', event.decidedById).maybeSingle()
    : { data: null };
  const attribution = decider?.full_name ? ` by ${decider.full_name}` : '';

  if (event.type === 'rejected') {
    rows.push({
      recipient_employee_id: employee.id,
      type: 'leave_rejected',
      title: 'Your leave request was rejected',
      body: `Your leave request${range ? ` for ${range}` : ''} was rejected${attribution}.${event.rejectionComment ? ` Reason: ${event.rejectionComment}` : ''}`,
      leave_request_id: event.requestId,
    });
    // EMAIL: send to employee's email here once a provider is wired up.
    await insertNotifications(service, rows);
    return;
  }

  // approved / cancelled share the same recipient-resolution logic —
  // "matches original scope" for cancellation per the matrix's last row.
  const { data: hrEmployees } = await service.from('employees').select('id').in('role', ['hr_super_admin']);

  const isWideBroadcast =
    !event.mixedLeave && !event.isHalfDay && (event.leaveTypeCode === 'PL' || event.leaveTypeCode === 'CL');

  const { approverId } = await getEffectiveApproverId(service, {
    department: employee.department,
    reporting_lead_id: employee.reporting_lead_id,
  });

  const recipientIds = new Set<string>();
  recipientIds.add(employee.id);
  if (approverId) recipientIds.add(approverId);
  if (employee.reporting_lead_id) recipientIds.add(employee.reporting_lead_id);
  const hrIds = new Set((hrEmployees ?? []).map((hr) => hr.id));
  for (const hrId of hrIds) recipientIds.add(hrId);

  if (isWideBroadcast && employee.department) {
    // "Whole team" = every other employee/lead in the same department
    // (the department's manager is the shared approver — mirrors
    // getManagedEmployeeIds's own definition of a manager's team).
    const { data: team } = await service
      .from('employees')
      .select('id')
      .eq('department', employee.department)
      .in('role', ['employee', 'lead']);
    for (const t of team ?? []) recipientIds.add(t.id);
  }

  const type: LeaveNotificationType =
    event.type === 'approved' ? 'leave_approved' : event.type === 'corrected' ? 'leave_corrected' : 'leave_cancelled';
  const verb = event.type === 'approved' ? 'approved'
    : event.type === 'corrected' ? event.correctionReversed === false ? 'corrected' : 'reversed'
      : 'cancelled';
  const isLwp = event.convertedToLwp || event.leaveTypeCode === 'LWP';
  const lwpNote = isLwp ? ' (Leave Without Pay)' : '';
  // corrected-only: HR's reason is required at the write boundary (see
  // hrCorrectExistingRequest), so it's always present here, but this
  // stays defensive rather than assuming.
  for (const id of recipientIds) {
    const isEmp = id === employee.id;
    const isEmpOrHr = isEmp || hrIds.has(id);
    const employeeReason = event.type === 'corrected'
      ? event.correctionReason
      : isLwp
        ? (event.lwpReason || event.approvalNote)
        : event.type === 'approved'
          ? event.approvalNote
          : null;
    const reasonLabel = event.type === 'approved' && !isLwp ? 'Note' : 'Reason';
    const reasonNote = isEmpOrHr && employeeReason ? ` ${reasonLabel}: ${employeeReason}` : '';
    let body = `${employee.full_name}'s leave${range ? ` for ${range}` : ''} was ${verb}${attribution}${lwpNote}.${reasonNote}`;
    if (isEmp && event.reservedAdvancePl) {
      body += ' The dates are approved. Paid Planned Leave will be confirmed when the annual carry-forward posts on March 25.';
    }

    if (event.mixedLeave) {
      const paidDays = event.mixedLeave.reduce((sum, part) => sum + (part.unpaid ? 0 : part.days), 0);
      const unpaidDays = event.mixedLeave.filter((part) => part.unpaid);
      const dates = unpaidDays.map((part) => `${part.date}${part.session ? ` (${part.session})` : ''}`).join(', ');
      body = `${employee.full_name}'s leave was approved${attribution}. ${paidDays} paid day(s) and unpaid leave on ${dates}.`;
      if (isEmp) body += ` Reason: ${event.lwpReason}. ${describeUnpaidSalaryMonths(unpaidDays)}.`;
    }
    if (event.cancelledUnpaidDay) {
      const { date, days, session } = event.cancelledUnpaidDay;
      body = `The ${days}-day unpaid leave for ${employee.full_name} on ${date}${session ? ` (${session})` : ''} was cancelled${attribution}. The paid leave stays approved.`;
    }
    // HR Feedback #3: Remind employee of payroll deduction on 25th-24th salary cycle
    if (isEmp && isLwp && event.type === 'approved') {
      body += ' Notice: As this leave is approved as LWP, it will deduct from your standard 30 paid days for this salary cycle (25th to 24th).';
    }

    rows.push({
      recipient_employee_id: id,
      type,
      title: isEmp ? `Your leave request was ${verb}` : `${employee.full_name}'s leave was ${verb}`,
      body,
      leave_request_id: event.requestId,
    });
  }

  // EMAIL: send to each recipient's email here once a provider is wired up.
  await insertNotifications(service, rows);
}

async function checkManualReminderCooldown(
  service: SupabaseClient,
  input: LeaveReminderInput
): Promise<{ allowed: boolean; error?: string; nextAllowedAt?: string }> {
  const { getLeavePolicyConfig } = await import('./leaveConfig');
  const { config } = await getLeavePolicyConfig(service);

  let query = service
    .from('notifications')
    .select('created_at')
    .eq('type', 'leave_reminder')
    .order('created_at', { ascending: false })
    .limit(1);
  query = input.mode === 'pending_request'
    ? query.eq('leave_request_id', input.requestId)
    : query.eq('recipient_employee_id', input.employeeId).is('leave_request_id', null);

  const { data, error } = await query;
  if (error) return { allowed: false, error: `Could not check reminder history: ${error.message}` };
  const last = data?.[0]?.created_at;
  if (!last) return { allowed: true };

  const elapsedHours = (Date.now() - new Date(last).getTime()) / (1000 * 60 * 60);
  if (elapsedHours >= config.manualReminderCooldownHours) return { allowed: true };

  const remaining = config.manualReminderCooldownHours - elapsedHours;
  const nextAllowedAt = new Date(new Date(last).getTime() + config.manualReminderCooldownHours * 60 * 60 * 1000).toISOString();
  return {
    allowed: false,
    nextAllowedAt,
    error: `Please wait — a reminder for this was already sent ${elapsedHours < 1 ? `${Math.round(elapsedHours * 60)}m` : `${elapsedHours.toFixed(1)}h`} ago. Try again in ~${remaining < 1 ? `${Math.round(remaining * 60)}m` : `${remaining.toFixed(1)}h`}.`,
  };
}

// =====================================================================
// sendLeaveReminder — "Send Reminder" action from the Pending Approvals
// queue and from the Leave Tracker's Absentees/Half Day tabs.
//
// Two shapes:
//   - pending_request: a request is sitting unapproved. Reminds BOTH the
//     employee (their request is still waiting) and the effective
//     approver (manager, or lead when the department has no manager).
//   - missing_application: a day was flagged as an unresolved absence
//     or possible half-day with no leave request filed at all. Reminds
//     the employee to apply, and lets the effective approver know
//     nothing has been filed yet for that date.
// =====================================================================
export type LeaveReminderInput =
  | { mode: 'pending_request'; requestId: string }
  | { mode: 'missing_application'; employeeId: string; date: string };

// `trigger` mirrors attendanceEscalation.ts's EscalationReminderTrigger:
// 'manual' (HR's "Send Reminder" button on ApprovalCard.tsx) is gated on
// leave_policy_config's manual_reminder_cooldown_hours (default 24h).
// The daily pending-reminder job sends its own notifications atomically.
export async function sendLeaveReminder(
  service: SupabaseClient,
  input: LeaveReminderInput,
  trigger: 'manual' | 'automatic' = 'automatic'
): Promise<{ ok: boolean; error?: string; nextAllowedAt?: string }> {
  if (trigger === 'manual') {
    const cooldown = await checkManualReminderCooldown(service, input);
    if (!cooldown.allowed) return { ok: false, error: cooldown.error, nextAllowedAt: cooldown.nextAllowedAt };
  }

  if (input.mode === 'pending_request') {
    const { data: request } = await service
      .from('leave_requests')
      .select('id, employee_id, start_date, end_date, status')
      .eq('id', input.requestId)
      .maybeSingle();
    if (!request) return { ok: false, error: 'Leave request not found.' };
    if (request.status !== 'pending') return { ok: false, error: 'This request is no longer pending.' };

    const { data: employee } = await service
      .from('employees')
      .select('id, full_name, department, reporting_lead_id')
      .eq('id', request.employee_id)
      .single<EmployeeRow>();
    if (!employee) return { ok: false, error: 'Employee not found.' };

    const { approverId } = await getEffectiveApproverId(service, {
      department: employee.department,
      reporting_lead_id: employee.reporting_lead_id,
    });
    const range = dateRangeLabel(request.start_date, request.end_date);

    const rows: { recipient_employee_id: string; type: LeaveNotificationType; title: string; body: string; leave_request_id: string | null }[] = [
      {
        recipient_employee_id: employee.id,
        type: 'leave_reminder',
        title: 'Reminder: your leave request is still pending',
        body: `Your leave request${range ? ` for ${range}` : ''} is still awaiting approval.`,
        leave_request_id: request.id,
      },
    ];
    for (const id of new Set([approverId, employee.reporting_lead_id])) {
      if (!id || id === employee.id) continue;
      rows.push({
        recipient_employee_id: id,
        type: 'leave_reminder',
        title: `Reminder: ${employee.full_name}'s leave request is waiting on you`,
        body: `${employee.full_name}'s leave request${range ? ` for ${range}` : ''} is still pending your approval.`,
        leave_request_id: request.id,
      });
    }
    await insertNotifications(service, rows);
    return { ok: true };
  }

  // missing_application
  const { data: employee } = await service
    .from('employees')
    .select('id, full_name, department, reporting_lead_id')
    .eq('id', input.employeeId)
    .single<EmployeeRow>();
  if (!employee) return { ok: false, error: 'Employee not found.' };

  const { approverId } = await getEffectiveApproverId(service, {
    department: employee.department,
    reporting_lead_id: employee.reporting_lead_id,
  });

  const rows: { recipient_employee_id: string; type: LeaveNotificationType; title: string; body: string; leave_request_id: string | null }[] = [
    {
      recipient_employee_id: employee.id,
      type: 'leave_reminder',
      title: 'Reminder: apply for your leave',
      body: `You were marked absent/unresolved on ${input.date} with no leave application on file. Please apply for leave or contact HR if this is a mistake.`,
      leave_request_id: null,
    },
  ];
  if (approverId) {
    rows.push({
      recipient_employee_id: approverId,
      type: 'leave_reminder',
      title: `Reminder: ${employee.full_name} has an unrecorded absence`,
      body: `${employee.full_name} was absent on ${input.date} with no leave application filed yet.`,
      leave_request_id: null,
    });
  }
  await insertNotifications(service, rows);
  return { ok: true };
}
