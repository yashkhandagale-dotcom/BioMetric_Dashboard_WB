import test from 'node:test';
import assert from 'node:assert/strict';
import { payrollPeriod, payrollToday } from '../lib/payrollPeriod.ts';

const at = timestamp => payrollToday(new Date(timestamp));

test('payroll remains provisional through the last second of the 24th in IST', () => {
  const clock = at('2026-09-24T18:29:59.999Z');
  assert.deepEqual(payrollPeriod(2026, 9, clock), {
    provisional: true, end: '2026-09-24', attendanceEnd: '2026-09-23',
  });
});

test('payroll closes at midnight IST on the 25th and includes the full cutoff day', () => {
  const clock = at('2026-09-24T18:30:00Z');
  assert.deepEqual(payrollPeriod(2026, 9, clock), {
    provisional: false, end: '2026-09-24', attendanceEnd: '2026-09-24',
  });
  assert.ok(payrollPeriod(2026, 10, clock).error);
  assert.ok(payrollPeriod(2027, 1, clock).error);
});

test('January rollover uses India time and leaves December available', () => {
  const clock = at('2026-12-31T18:30:00Z');
  assert.equal(clock.today, '2027-01-01');
  assert.equal(payrollPeriod(2027, 1, clock).attendanceEnd, '2026-12-31');
  assert.equal(payrollPeriod(2026, 12, clock).provisional, false);
});

test('invalid periods cannot roll into a different month', () => {
  const clock = at('2026-09-20T00:00:00Z');
  for (const month of [0, 13, 1.5, NaN]) assert.ok(payrollPeriod(2026, month, clock).error);
  assert.ok(payrollPeriod(2025.5, 1, clock).error);
});
