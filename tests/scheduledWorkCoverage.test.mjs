import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduledSessionForDate, workingHalfHasPunches } from '../lib/scheduledWorkCoverage.ts';

test('scheduled full-day ranges cover only the selected inclusive dates', () => {
  const rows = [{ start_date: '2026-12-08', end_date: '2026-12-10', session: 'full' }];
  assert.equal(scheduledSessionForDate(rows, '2026-12-07'), null);
  assert.equal(scheduledSessionForDate(rows, '2026-12-08'), 'full');
  assert.equal(scheduledSessionForDate(rows, '2026-12-10'), 'full');
  assert.equal(scheduledSessionForDate(rows, '2026-12-11'), null);
});

test('half-day events preserve the other half unless its punches confirm attendance', () => {
  const am = { start_date: '2026-12-08', end_date: '2026-12-08', session: 'AM' };
  assert.equal(scheduledSessionForDate([am], '2026-12-08'), 'AM');
  assert.equal(scheduledSessionForDate([am, { ...am, session: 'PM' }], '2026-12-08'), 'full');
  assert.equal(workingHalfHasPunches('AM', '14:00', '18:30'), true);
  assert.equal(workingHalfHasPunches('AM', '14:00', null), false);
  assert.equal(workingHalfHasPunches('AM', '09:30', '13:00'), false);
  assert.equal(workingHalfHasPunches('PM', '09:30', '13:00'), true);
});
