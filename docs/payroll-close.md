# Payroll close and cutoff reminders

## Activate

Run supabase/migrations/0040_payroll_close_and_push.sql once from the project's Supabase SQL Editor after 0039. It creates four tables with row level security and service-only access. No historical payroll is imported. If the tables are absent, draft exports remain available but the close and subscriptions are unavailable. Keep the existing Supabase service role key and CRON_SECRET in Vercel. Never expose either to the browser.

## HR Super Admin

1. Select the last payroll you can verify against what was actually paid, or start with the first new payroll. Compare any already-paid month before using it as the baseline. Reconcile older changes manually.
2. Review the entire roster, including anyone excluded from your local export. Filtering and hiding rows only change the downloaded subset. Review F&F items separately. Confirm the joining-day option and include exited staff before closing.
3. The 25th through the following 24th is one leave cycle. The selected month's exports open on the 25th at midnight IST, subject to attendance coverage. Hyderabad is exempt. Choose **Proceed with recorded LWP only** for unresolved attendance. This leaves the underlying cases open. A draft download does not store a payment.
4. **Finalise payroll** stores an immutable full-roster snapshot with actor, time, options and a per-cycle ledger. Refresh and review if the server detects changed figures. Select the same month to retrieve it. Complete each subsequent month in order.
5. In the next open month expand **Previous payroll adjustments** for the original month, request dates and amounts. Each change compares recorded LWP with the last accounted amount. Unmarked items, paid leave and regularisation alone cause no deduction. A reversal can bring pay above 30 days. Negative totals require manual review. Handle flagged F&F differences outside the regular payment and record them in the settlement. Deferred joining-month pay already uses prior leave when carried in.

## Browser reminders

Use the profile menu on a private device and choose **Enable payroll reminders**. Accept the browser prompt. One browser per account is active. Disable the subscription before sharing the device. It remains enabled across sign-out. The first opt-in creates server-side VAPID keys. Preserve the key table when restoring the database.

The Vercel cron schedule is 01:30 UTC on the 24th (07:00 IST). Delivery depends on scheduling precision and browser availability. No email is sent. Automatic delivery uses one database claim per employee, cycle and reminder type. A failed claim with no delivery timestamp requires investigation. Expired subscriptions are removed. Manual reminders remain separate.

Employee reminders cover unresolved biometric records through the 23rd. Leads and managers use the approval queue scope for leave, WFH and regularisation requests. HR Super Admin receives one consolidated review reminder. The legacy hr role has employee access only. An individual manager may receive both personal and team notifications. No reminders are sent when there is nothing to review.

## Verification

Run npm test, npm run build and npm run lint. Test the migration in a disposable database before release. For a synthetic rehearsal, close a baseline with an unresolved day, approve one LWP day for that date and confirm a one-day debit in the next close. Cancel it after closing and verify one credit. Repeated exports must never advance the ledger. Never finalise a live payroll as a test.
