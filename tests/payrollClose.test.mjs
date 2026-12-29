import assert from 'node:assert/strict';
import test from 'node:test';
import { adjustedDays, nextCycle, reconcile } from '../lib/payrollLedger.ts';
import { cutoffWindow, reminders, validPushEndpoint } from '../lib/payrollReminders.ts';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { randomBytes } from 'node:crypto';

const cycle = '2026-09-01';
const snapshot = days => ({ [cycle]: { employee: { days, dates: days ? ['2026-09-14 (' + days + 'd)'] : [] } } });
test('baseline does not charge earlier untracked leave', () => {
  assert.equal(reconcile({}, snapshot(5)).size, 0);
  assert.equal(nextCycle('2026-12-01'), '2027-01-01');
});
test('late LWP changes the next payment exactly once, even after downloads', () => {
  const old = snapshot(0), observed = snapshot(1);
  const delta = reconcile(old, observed).get('employee');
  assert.equal(delta[0].period, cycle);
  assert.deepEqual(delta[0].dates, ['2026-09-14 (1d)']);
  assert.equal(adjustedDays(28, delta).payableDays, 27);
  assert.equal(adjustedDays(28, delta).payableDays, 27);
  assert.equal(reconcile(observed, observed).size, 0);
  assert.equal(old[cycle].employee.days, 0);
});
test('reversal credits, fractional deductions and multiple prior cycles remain separate', () => {
  const credit = reconcile(snapshot(1), snapshot(0)).get('employee');
  const debit = { period: '2026-10-01', delta: 0.5, dates: ['2026-10-02'] };
  const result = adjustedDays(30, [...credit, debit]);
  assert.equal(result.priorCredits, 1);
  assert.equal(result.priorDebits, 0.5);
  assert.equal(result.payableDays, 30.5);
  assert.throws(() => reconcile(snapshot(1), {}));
});
test('unmarked absences alone cause no adjustment', () => {
  assert.equal(reconcile(snapshot(0), snapshot(0)).size, 0);
  assert.equal(adjustedDays(30, []).payableDays, 30);
});
test('cutoff starts at 07:00 IST on the 24th and spans the prior month through the 23rd', () => {
  assert.deepEqual(cutoffWindow(new Date('2027-01-24T01:30:00Z')), {
    cycle: '2027-01-24', start: '2026-12-25', end: '2027-01-23',
  });
  for (const time of ['24T01:29', '23T01:30', '24T06:00', '25T01:30']) {
    assert.equal(cutoffWindow(new Date('2027-01-' + time + ':00Z')), null);
  }
});
test('browser reminders combine approval queues and preserve separate employee actions', () => {
  assert.deepEqual(reminders(0,0,0,false), []);
  assert.deepEqual(reminders(0,0,0,true), []);
  assert.deepEqual(reminders(1,3,10,false).map(r => r.kind), ['attendance','approvals']);
  assert.deepEqual(reminders(0,2,0,false).map(r => r.kind), ['approvals']);
  assert.deepEqual(reminders(0,2,10,true).map(r => r.kind), ['review']);
});
test('only HTTPS browser push service endpoints are accepted', () => {
  assert.ok(validPushEndpoint('https://fcm.googleapis.com/fcm/send/sample'));
  for (const url of ['http://fcm.googleapis.com/test','https://localhost/test','https://fcm.googleapis.com.evil.example/test','https://127.0.0.1/test']) {
    assert.equal(validPushEndpoint(url), false);
  }
});
test('build an encrypted notification with synthetic keys without contacting a browser', () => {
  const pair = generateVAPIDKeys();
  const req = generateRequestDetails({
    endpoint: 'https://fcm.googleapis.com/fcm/send/synthetic',
    keys: { auth: randomBytes(16).toString('base64url'), p256dh: generateVAPIDKeys().publicKey },
  }, 'synthetic reminder', { vapidDetails: { ...pair, subject: 'https://wonderbiz.in' } });
  assert.ok(req.body.length);
  assert.ok(!req.body.includes('synthetic reminder'));
});
