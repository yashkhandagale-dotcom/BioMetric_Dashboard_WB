export const GENERIC_REQUEST_ERROR = 'We couldn’t complete this request. Please try again.';
const DUPLICATE_LEAVE = 'A leave request already exists for these dates and session. Check Leave History before continuing.';

type ErrorFields = { message?: unknown; code?: unknown };

export function getErrorFields(error: unknown): { message: string; code: string } {
  if (typeof error === 'string') return { message: error, code: '' };
  if (typeof error !== 'object' || error === null) return { message: '', code: '' };
  const { message, code } = error as ErrorFields;
  return { message: typeof message === 'string' ? message : '', code: typeof code === 'string' ? code : '' };
}

export function isDuplicateLeaveError(error: unknown): boolean {
  return /\bleave_requests_no_dup_period\b/i.test(getErrorFields(error).message);
}

// Known business rules from the leave approval, correction, and attendance
// workflows. Unknown messages are private even when they look readable.
const publicMessages = new Set([
  GENERIC_REQUEST_ERROR,
  DUPLICATE_LEAVE,
  'Could not save the leave request. Please try again.',
  'WFH request not found.',
  'Could not submit WFH request.',
  'A reason is required to apply for WFH.',
  'This WFH request has already started — it can no longer be cancelled.',
  'The WFH request was approved, but attendance could not be updated. Ask HR to review the attendance record.',
  'Could not save regularisation.',
  'Could not save this regularisation request.',
  'An approved leave already covers these dates. Correct the overlap before approving.',
  'Another approved leave overlaps the corrected dates.',
  'The leave request changed. Refresh and review it again.',
  'The leave status changed. Refresh and try again.',
  'The approved leave changed. Refresh before correcting it.',
  'The original leave changed. Decline this correction and ask the employee to resubmit.',
  'The paid balance differs from this split. Refresh and review the unpaid dates again.',
  'The correction crosses the March 25 leave-year cutoff. Record the dates in each leave year separately.',
  'The existing allocation differs from the leave duration. Reconcile the original balance before correcting it.',
  'A balance is missing or no longer holds the original charge. Reconcile it before correcting the leave.',
  'Review the advance paid balance before correcting this request.',
  'Reconcile the original LWP charge before correcting it.',
  'Post the annual rollover first.',
  'This advance request has changed. Refresh and try again.',
  'This leave is no longer awaiting HR review.',
  'This correction is no longer awaiting HR review.',
  'This unpaid day is no longer available to cancel.',
  'This unpaid day has already started. Request a correction instead.',
  'This leave has already started.',
  'The approved leave has already started.',
  'This request is no longer pending.',
  'This request needs a decision in Approvals.',
  'This bulk request is no longer available for review.',
  'You cannot decide your own leave request.',
  'You cannot approve your own leave request.',
  'You cannot confirm your own leave.',
  'You cannot cancel this leave.',
  'An approver cannot approve their own leave.',
  'Only pending leave requests can be approved.',
  'Only valid Planned Leave dates wholly in the next leave year can be reserved.',
  'Only HR can correct approved leave.',
  'Only HR can resolve the advance Planned Leave review.',
  'Only HR can approve a request as Leave Without Pay using this action.',
  'This request is already for Leave Without Pay. Use Approve.',
  'Choose a different eligible paid leave balance.',
  'An alternate paid balance is only available for paid leave requests.',
  'Choose a paid leave request.',
  'Choose the dates to approve.',
  'Enter a reason for unpaid leave.',
  'Enter a reason for approving this request as Leave Without Pay.',
  'Enter a rejection reason.',
  'Enter a reason for the override.',
  'Enter a correction reason.',
  'Enter a reason for marking Leave Without Pay.',
  'Choose a different supported leave type.',
  'Keep the dates and number of days the same for this correction.',
  'Choose a different AM or PM session for this half-day leave.',
  'You cannot review your own correction.',
  'Only an assigned reviewer can mark Leave Without Pay.',
  'A short comment is required to reject a leave request.',
  'A short comment is required to reject.',
  'Enter a duration in half-day increments.',
  'Check the dates, day count, and half-day session before approving.',
  'Check the corrected dates, day count, and half-day session.',
  'Check the dates and half-day sessions before approving.',
  'Paid and unpaid days must add up to the requested duration.',
  'Update the dates to remove the full days that were not taken.',
  'End date cannot be before start date.',
  'end_date cannot be before start_date',
  'Leave duration must be in half-day increments (e.g. 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5...).',
  'The pending request changed or is no longer editable. Refresh your leave history.',
  'Could not check projected Planned Leave carry-forward. Please try again.',
  'Could not load the employee’s leave balance.',
  'Unknown leave type.',
  'Leave request not found.',
  'Employee not found.',
  'Attendance exception not found.',
  'Regularisation request not found.',
  'This attendance exception does not belong to you.',
  'This attendance exception has already been handled.',
  'You have already responded to this day.',
  'Could not verify scheduled work for this day.',
  'This day is already covered by scheduled work and attendance.',
  'Scheduled work covers this date. Review any uncovered half-day in Payable Days.',
  'Choose which leave type this half day should be recorded against.',
  'A note is required, whichever option you choose.',
  'A note is required.',
  'A reason/note is required to regularise a day.',
  'A note is required to request regularisation for this day.',
  'Missed punch is only available when punches were recorded.',
  'A regularisation decision already exists for this day.',
  'Select at least two full-day absences and provide a reason.',
  'One or more days already have a response. Refresh Attendance and try again.',
  'One or more days already have a regularisation record.',
  'Leave now covers one or more dates. Review the request before proceeding.',
  'Leave now covers one or more dates.',
  'Attendance changed on one or more dates. The request was not approved.',
  'One or more days changed while the request was pending.',
  'Review this request as a group in Approvals.',
  'Grouped regularisation days cannot be deleted individually.',
  'No approver is configured for this employee.',
  'No reminders have been sent for this yet.',
  'This has already been converted to LWP.',
  'This has already been converted to LWP — no further reminders needed.',
  'This day is no longer unmarked.',
  'This day is no longer unmarked — nothing to remind about.',
  'Not due yet.',
]);

const publicPatterns = [
  /^Only \d+(?:\.\d+)? projected PL day\(s\) remain after other advance approvals\.$/,
  /^The requested balance is short by \d+(?:\.\d+)? day\(s\)\. Choose another paid leave balance to cover the remainder\.$/,
  /^The selected balance has \d+(?:\.\d+)? day\(s\) available, but \d+(?:\.\d+)? day\(s\) are needed\.$/,
  /^This leave year closes on March 24\. Rollover opens on \d{4}-\d\d-\d\d\.$/,
  /^Cannot (?:approve|reject|cancel) (?:a|this) (?:leave |WFH )?request in status '(?:approved|rejected|cancelled|pending|auto_lwp)'(?: — only 'pending' requests can be (?:approved|rejected))?\.$/,
  /^Please wait — a reminder for this was already sent \d+(?:\.\d+)?[mh] ago\. Try again in ~\d+(?:\.\d+)?[mh]\.$/,
  /^Please wait — the last reminder for this went out [\d.hm]+ ago\. HR can send another after \d+h \(in ~[\d.hm]+\)\.$/,
  /^ACK is only available after 3 reminders \(currently \d+\)\.$/,
];

export function isPublicBusinessMessage(message: string): boolean {
  return publicMessages.has(message) || publicPatterns.some((pattern) => pattern.test(message));
}

export function knownErrorMessage(error: unknown): string | undefined {
  const { message, code } = getErrorFields(error);
  if (isDuplicateLeaveError(error)) return DUPLICATE_LEAVE;
  if (isPublicBusinessMessage(message)) return message;
  if (/\bleave_correction_one_open\b/i.test(message)) return 'There is already an open correction for this leave.';
  if (/\bemployee_code_key\b|\bemployees_employee_code_key\b/i.test(message)) return 'An employee with this employee code already exists.';
  if (/\bemployees_email_key\b/i.test(message) || code === 'email_exists' || code === 'user_already_exists') return 'An account already uses this email address.';
  if (code === '23505' || /duplicate key value violates unique constraint/i.test(message)) return 'A matching record already exists. Refresh and check the existing entry.';
  if (code === '23P01' || /conflicting key value violates exclusion constraint/i.test(message)) return 'The selected dates conflict with an existing record. Review the dates and try again.';
  if (code === '23503' || /violates foreign key constraint/i.test(message)) return 'A related record is missing or still in use. Refresh and check the selection.';
  if (['23502', '23514', '22P02', '22007', '22008'].includes(code) ||
    /invalid input syntax|violates (?:check|not-null) constraint|date\/time field value out of range/i.test(message)) {
    return 'One or more values are invalid. Check the form and try again.';
  }
  if (code === '42501' || /row-level security policy|permission denied/i.test(message)) return 'You don’t have permission to complete this action.';
  if (code === '40001' || code === '40P01' || /could not serialize access|deadlock detected/i.test(message)) return 'This record was updated at the same time. Refresh and try again.';
  if (code === 'PGRST116') return 'This record is no longer available. Refresh and try again.';
  if (/invalid login credentials/i.test(message) || code === 'invalid_credentials') return 'The email or password is incorrect.';
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) return 'Confirm your email before signing in.';
  if (code === 'weak_password') return 'Choose a stronger password and try again.';
  if (code === 'same_password') return 'Choose a password different from your current password.';
  if (code === 'session_not_found' || code === 'refresh_token_not_found' || /jwt expired/i.test(message)) return 'Your session expired. Sign in again.';
  if (/rate limit|too many requests/i.test(message) || code === 'over_request_rate_limit') return 'Too many attempts. Wait a moment and try again.';
  if (/fetch failed|failed to fetch|networkerror|network request failed/i.test(message)) return 'Could not connect. Check your connection and try again.';
  return undefined;
}
