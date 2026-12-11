import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMixedLeaveParts, describeUnpaidSalaryMonths, getMixedLeaveDates, getMixedLeaveFY } from '../lib/leaveSupabase/mixedLeave.ts';
import { combinePaidAndUnpaidHalves } from '../lib/leaveSupabase/leaveTypeMap.ts';

test('mixed approval presents only the working dates covered by the request', () => {
  assert.deepEqual(getMixedLeaveDates('2026-11-20', '2026-11-24', 3), ['2026-11-20', '2026-11-23', '2026-11-24']);
  assert.deepEqual(getMixedLeaveDates('2026-11-20', '2026-11-24', 2), []);
});

test('selecting a half-day of LWP preserves the other session as paid leave', () => {
  assert.deepEqual(buildMixedLeaveParts(['2027-02-25'], new Map([['2027-02-25', 'PM']])), [
    { date: '2027-02-25', days: 0.5, session: 'PM', unpaid: true },
    { date: '2027-02-25', days: 0.5, session: 'AM', unpaid: false },
  ]);
});

test('the 24th and 25th unpaid dates map to different salary months', () => {
  const parts = buildMixedLeaveParts(['2027-02-24', '2027-02-25', '2027-02-26'], new Map([
    ['2027-02-24', 'PM'], ['2027-02-25', 'full'],
  ]));
  assert.equal(describeUnpaidSalaryMonths(parts), 'February 2027 salary: 0.5 days deducted; March 2027 salary: 1 day deducted');
});

test('paid balance checks use the leave year of each date at the March rollover', () => {
  assert.equal(getMixedLeaveFY('2027-03-24'), 2026);
  assert.equal(getMixedLeaveFY('2027-03-25'), 2027);
});

test('paired half-days are treated as a full day away only while both parts are active', () => {
  const leave = { mixedLeaveGroupId: 'request', leaveType: 'half_day' };
  const paid = { ...leave, halfDayLeaveType: 'planned' };
  const unpaid = { ...leave, halfDayLeaveType: 'lwp' };
  assert.deepEqual(combinePaidAndUnpaidHalves(paid, unpaid), { ...paid, mixedPaidUnpaid: true });
  assert.deepEqual(combinePaidAndUnpaidHalves(unpaid, paid), { ...paid, mixedPaidUnpaid: true });
  assert.equal(combinePaidAndUnpaidHalves(undefined, paid), undefined);
});
