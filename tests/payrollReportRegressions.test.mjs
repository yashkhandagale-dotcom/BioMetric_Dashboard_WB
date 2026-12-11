import test from 'node:test';
import assert from 'node:assert/strict';
import { getUncoveredAbsence } from '../lib/attendanceExceptions.ts';
import { getSavedFnFPayrollDays } from '../lib/leaveSupabase/fnfCalculator.ts';
import { getAnnualSettlementReportEmployees } from '../lib/leaveSupabase/annualSettlement.ts';

const am = { is_half_day: true, half_day_session: 'AM' };
const pm = { is_half_day: true, half_day_session: 'PM' };
const legacy = { is_half_day: true, half_day_session: null };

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
