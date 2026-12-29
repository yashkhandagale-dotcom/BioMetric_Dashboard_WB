import test from 'node:test';
import assert from 'node:assert/strict';
import { getUncoveredAbsence } from '../lib/attendanceExceptions.ts';
import { computePayableDays, getSavedFnFPayrollDays } from '../lib/leaveSupabase/fnfCalculator.ts';
import { getAnnualSettlementReportEmployees } from '../lib/leaveSupabase/annualSettlement.ts';
import { countDaysInWindow } from '../lib/leaveSupabase/lwpDayCount.ts';
import { getMissingPayrollAttendance } from '../lib/payrollAttendanceCoverage.ts';

const am = { is_half_day: true, half_day_session: 'AM' };
const pm = { is_half_day: true, half_day_session: 'PM' };
const legacy = { is_half_day: true, half_day_session: null };

test('leave-only HYD never blocks payroll, while missing Mumbai uploads still do', () => {
  const period = { start: '2026-09-25', end: '2026-09-25' };
  const hyd = { ...period, office: 'HYD' };
  const mixed = [hyd, { ...period, office: 'MUM' }];
  assert.deepEqual(getMissingPayrollAttendance([hyd], [], new Map()), []);
  assert.deepEqual(getMissingPayrollAttendance(mixed, [], new Map()), ['MUM 2026-09-25']);
  assert.deepEqual(getMissingPayrollAttendance(mixed, [
    { office_code: 'MUM', date: period.start },
  ], new Map()), []);
});

test('an approved half-day only covers its own session on a day without attendance', () => {
  assert.deepEqual(getUncoveredAbsence([]), { dayCount: 1 });
  assert.deepEqual(getUncoveredAbsence([am]), { dayCount: 0.5, uncoveredSession: 'PM' });
  assert.deepEqual(getUncoveredAbsence([pm]), { dayCount: 0.5, uncoveredSession: 'AM' });
  assert.deepEqual(getUncoveredAbsence([am, am]), { dayCount: 0.5, uncoveredSession: 'PM' });
  assert.deepEqual(getUncoveredAbsence([legacy, legacy]), { dayCount: 0.5, uncoveredSession: undefined });
  assert.equal(getUncoveredAbsence([am, pm]), null);
  assert.equal(getUncoveredAbsence([{ is_half_day: false, half_day_session: null }]), null);
});

test('saved Full & Final figures reconcile without adding live attendance deductions', () => {
  const saved = { last_working_day: '2026-12-17', payable_days: 15 };
  const expected = { grossDays: 17, payableDays: 15, lwpDays: 2, unmarkedAbsentDays: 0, deductedDays: 2 };
  assert.deepEqual(getSavedFnFPayrollDays(saved, 30), expected);
  assert.deepEqual(getSavedFnFPayrollDays({ ...saved, calculation_detail: { days: { grossDays: 17 } } }, 30), expected);
});

test('new Full & Final calculations use the 30-day cap and preserve half-day deductions', () => {
  assert.equal(computePayableDays('2026-12-31', 0).payableDays, 30);
  assert.equal(computePayableDays('2026-12-17', 0.5).payableDays, 16.5);
  assert.equal(computePayableDays('2026-12-28', 0).lwpWindowEnd, '2026-12-24');
});

test('LWP follows the actual date and duration on either side of March 24', () => {
  const dates = new Map([['2026-03-23', 0.5], ['2026-03-24', 0.5], ['2026-03-25', 1]]);
  assert.equal(countDaysInWindow('2026-03-23', '2026-03-25', 2, '2026-02-25', '2026-03-24', dates), 1);
  assert.equal(countDaysInWindow('2026-03-23', '2026-03-25', 2, '2026-03-25', '2026-04-24', dates), 1);
  assert.equal(countDaysInWindow('2026-03-23', '2026-03-25', 3, '2026-02-25', '2026-03-24'), 2);
  assert.throws(() => countDaysInWindow('2026-03-23', '2026-03-25', 2, '2026-02-25', '2026-03-24'), /dates need review/);
});

test('partial uploads and another office cannot satisfy required payroll work dates', () => {
  const ranges = [
    { office: 'MUM', start: '2026-12-10', end: '2026-12-14' },
    { office: 'PUN', start: '2026-12-11', end: '2026-12-14' },
  ];
  const holidays = new Map([['PUN', new Set(['2026-12-14'])], ['MUM', new Set()]]);
  const uploaded = [{ office_code: 'mum', date: '2026-12-10' }, { office_code: 'MUM', date: '2026-12-11' }];
  assert.deepEqual(getMissingPayrollAttendance(ranges, uploaded, holidays), ['MUM 2026-12-14', 'PUN 2026-12-11']);
  assert.deepEqual(getMissingPayrollAttendance(ranges, [
    ...uploaded, { office_code: 'MUM', date: '2026-12-14' }, { office_code: 'PUN', date: '2026-12-11' },
  ], holidays), []);
});

test('posted settlements keep exited employees in the report without duplicating active employees', () => {
  const active = { employeeId: 'active', name: 'Active Employee', code: '100', department: 'Bench', office: 'MUM', SL: 1, CL: 2, PL: 3, LWP: 0 };
  const settlement = { carry_forward_days: 7, encashment_days: 5, lapsed_days: 0 };
  const rows = getAnnualSettlementReportEmployees([active], [
    { ...settlement, employee_id: 'active', employee: { full_name: active.name, employee_code: active.code, department: active.department, office: active.office } },
    { ...settlement, employee_id: 'exited', employee: { full_name: 'Exited Employee', employee_code: '101', department: 'Bench', office: 'MUM' } },
  ]);
  assert.deepEqual(rows, [active, {
    employeeId: 'exited', name: 'Exited Employee', code: '101', department: 'Bench', office: 'MUM',
    SL: null, CL: null, PL: null,
  }]);
});
