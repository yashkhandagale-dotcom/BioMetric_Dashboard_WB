import test from 'node:test';
import assert from 'node:assert/strict';
import { GENERIC_REQUEST_ERROR, isDuplicateLeaveError, knownErrorMessage } from '../lib/publicErrors.ts';
import { publicResult, reportPublicError } from '../lib/serverErrors.ts';
import { getAllLeaveRecords } from '../lib/leaveTrackerRead.ts';

test('duplicate leave conflicts use the same message for raw SQL text or error objects', () => {
  const message = 'duplicate key value violates unique constraint "leave_requests_no_dup_period"';
  const duplicate = { code: '23505', message, details: 'Employee details are private' };
  const expected = 'A leave request already exists for these dates and session. Check Leave History before continuing.';
  assert.equal(isDuplicateLeaveError(duplicate), true);
  assert.equal(knownErrorMessage(duplicate), expected);
  assert.equal(knownErrorMessage(message), expected);
  assert.equal(isDuplicateLeaveError({ code: '23505', message: 'duplicate key value violates unique constraint "other_index"' }), false);
});

test('specific rules retain actionable business messages and reject unexpected diagnostics', () => {
  const shortage = 'The requested balance is short by 0.5 day(s). Choose another paid leave balance to cover the remainder.';
  assert.equal(knownErrorMessage({ code: 'P0001', message: shortage }), shortage);
  assert.equal(knownErrorMessage({ code: 'P0001', message: `${shortage} Table "leave_balances" failed` }), undefined);
  assert.match(knownErrorMessage({ code: '42501', message: 'permission denied for leave_balances' }), /permission/);
  assert.match(knownErrorMessage({ code: '22007', message: 'invalid date' }), /Check the form/);
  assert.equal(knownErrorMessage({ code: 'invalid_credentials', message: 'Invalid login credentials' }), 'The email or password is incorrect.');
});

test('unexpected errors are logged on the server with credentials redacted', (t) => {
  const logger = t.mock.method(console, 'error', () => {});
  const error = new Error('Unexpected query error https://example.org/?token=bad password=do-not-print\nprivate record');
  assert.equal(reportPublicError(error, 'leave test'), GENERIC_REQUEST_ERROR);
  const data = logger.mock.calls[0].arguments[1];
  assert.equal(data.context, 'leave test');
  assert.match(data.message, /Unexpected query error/);
  assert.doesNotMatch(data.message, /do-not-print|example\.org|private record/);
});

test('helper responses retain useful data while removing raw errors', (t) => {
  t.mock.method(console, 'error', () => {});
  const success = { error: null, employeeId: 'record' };
  assert.equal(publicResult(success, 'leave test'), success);
  assert.deepEqual(publicResult({ error: 'column attendance_records.foo does not exist', ok: false }, 'leave test'),
    { error: GENERIC_REQUEST_ERROR, ok: false });
});

test('dashboard leave loading hides unexpected HTML responses', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>Internal response</html>', { status: 502 }));
  await assert.rejects(getAllLeaveRecords(['2027_03_MUM']), { message: 'Could not load leave records. Please try again.' });
});
