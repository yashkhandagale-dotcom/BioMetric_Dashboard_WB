import test from 'node:test';
import assert from 'node:assert/strict';
import { getCorrectionAction, getCorrectionWindow, getSelfCorrectionBlock } from '../lib/leaveCorrectionEligibility.ts';

const current = getCorrectionWindow(new Date('2026-12-11T06:00:00Z'));
const approved = { startDate: '2026-12-10', endDate: '2026-12-10', totalDays: 1, status: 'approved', isHalfDay: false };
const closed = { ...approved, startDate: '2026-11-13', endDate: '2026-11-13' };
const punch = (date, in_time, out_time) => ({ date, in_time, out_time });

test('the payroll correction window switches at midnight India time on the 25th', () => {
  assert.equal(getCorrectionWindow(new Date('2026-12-24T18:29:59Z')).openStart, '2026-11-25');
  assert.equal(getCorrectionWindow(new Date('2026-12-24T18:30:00Z')).openStart, '2026-12-25');
  assert.equal(getCorrectionWindow(new Date('2027-01-10T06:00:00Z')).openStart, '2026-12-25');
});

test('employees can request corrections only for approved leave that has started in the open period', () => {
  assert.equal(getCorrectionAction(approved, current, [], 'MUM'), 'request');
  assert.equal(getCorrectionAction({ ...approved, status: 'pending' }, current, [], 'MUM'), null);
  assert.equal(getCorrectionAction({ ...approved, status: 'cancelled' }, current, [], 'MUM'), null);
  assert.equal(getCorrectionAction({ ...approved, advancePlState: 'reserved' }, current, [], 'MUM'), null);
  assert.equal(getSelfCorrectionBlock({ ...approved, startDate: '2026-12-15', endDate: '2026-12-15' }, current), 'future');
  const todayPM = { ...approved, startDate: current.today, endDate: current.today, totalDays: 0.5, isHalfDay: true, halfDaySession: 'PM' };
  assert.equal(getSelfCorrectionBlock(todayPM, current), 'future');
  assert.equal(getSelfCorrectionBlock(todayPM, getCorrectionWindow(new Date('2026-12-11T08:30:00Z'))), null);
  assert.equal(getSelfCorrectionBlock(closed, current), 'closed');
});

test('closed payroll shows HR only with a valid punch pair on a covered leave day', () => {
  assert.equal(getCorrectionAction(closed, current, [], 'MUM'), null);
  assert.equal(getCorrectionAction(closed, current, [punch('2026-11-13', '09:30', null)], 'MUM'), null);
  assert.equal(getCorrectionAction(closed, current, [punch('2026-11-12', '09:30', '18:30')], 'MUM'), null);
  assert.equal(getCorrectionAction(closed, current, [punch('2026-11-13', '09:30', '18:30')], 'MUM'), 'contact_hr');
});

test('closed half-day leave checks the approved session, with lunch excluded', () => {
  const am = { ...closed, isHalfDay: true, totalDays: 0.5, halfDaySession: 'AM' };
  const pm = { ...am, halfDaySession: 'PM' };
  const morning = punch(closed.startDate, '09:30', '13:00');
  const afternoon = punch(closed.startDate, '14:00', '18:30');
  assert.equal(getCorrectionAction(am, current, [afternoon], 'MUM'), null);
  assert.equal(getCorrectionAction(pm, current, [morning], 'MUM'), null);
  assert.equal(getCorrectionAction(am, current, [morning], 'MUM'), 'contact_hr');
  assert.equal(getCorrectionAction(pm, current, [afternoon], 'MUM'), 'contact_hr');
  assert.equal(getCorrectionAction(pm, current, [punch(closed.startDate, '13:15', '13:45')], 'MUM'), null);
  assert.equal(getCorrectionAction({ ...am, halfDaySession: null }, current, [morning], 'MUM'), null);
  assert.equal(getCorrectionAction({ ...am, halfDaySession: null }, current, [punch(closed.startDate, '09:30', '18:30')], 'MUM'), 'contact_hr');
});

test('a weekend gap in a working-day range and punches after the closed portion do not trigger HR contact', () => {
  const workingSpan = { ...closed, startDate: '2026-11-20', endDate: '2026-11-23', totalDays: 2 };
  assert.equal(getCorrectionAction(workingSpan, current, [punch('2026-11-21', '09:30', '18:30')], 'MUM'), null);
  const crossCycle = { ...closed, startDate: '2026-11-24', endDate: '2026-11-25', totalDays: 2 };
  assert.equal(getCorrectionAction(crossCycle, current, [punch('2026-11-25', '09:30', '18:30')], 'MUM'), null);
  assert.equal(getCorrectionAction(crossCycle, current, [punch('2026-11-24', '09:30', '18:30')], 'MUM'), 'contact_hr');
});
