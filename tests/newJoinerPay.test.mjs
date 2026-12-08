import assert from 'node:assert/strict';
import test from 'node:test';
import { getJoiningMonthPay, netPayDays } from '../lib/leaveSupabase/newJoinerPay.ts';

test('defers ten calendar days or fewer through the end of the joining month', () => {
  assert.deepEqual(getJoiningMonthPay('2026-09-20', '2026-09-30', 30), { calendarDays: 11, grossDays: 11, defer: false });
  assert.deepEqual(getJoiningMonthPay('2026-09-21', '2026-09-30', 30), { calendarDays: 10, grossDays: 10, defer: true });
  assert.deepEqual(getJoiningMonthPay('2026-09-23', '2026-09-30', 30), { calendarDays: 8, grossDays: 8, defer: true });
  assert.equal(getJoiningMonthPay('2026-09-23', '2026-10-31', 30), null);
});

test('carries net days after deductions without allowing a negative balance', () => {
  assert.equal(netPayDays(8, 1.5), 6.5);
  assert.equal(netPayDays(8, 9), 0);
});
