import test from 'node:test';
import assert from 'node:assert/strict';
import { PostgrestClient } from '@supabase/postgrest-js';
import { getEmployeeBalancesByFY, getEmployeeBalanceBreakdown } from '../lib/leaveSupabase/getEmployeeBalances.ts';

const employees = Array.from({ length: 334 }, (_, i) => ({
  id: String(i + 1), full_name: `Employee ${i + 1}`, employee_code: `E${i + 1}`, department: 'QA', office: 'MUM',
}));
const lastEmployee = employees.at(-1);
const balances = employees.flatMap(employee => ['CL', 'PL', 'SL'].map(code => ({
  employee_id: employee.id, opening_balance: 5, closing_balance: 5,
  employees: employee, leave_types: { code, display_name: code },
})));
const requests = Array.from({ length: 1001 }, () => ({ employee_id: lastEmployee.id, total_days: 0.5 }));

function mockDatabase(calls, failingTable) {
  return new PostgrestClient('http://localhost', {
    fetch(input) {
      const { pathname, searchParams } = new URL(input);
      const offset = Number(searchParams.get('offset'));
      const limit = Math.min(1000, Number(searchParams.get('limit')));
      const employeeId = searchParams.get('employee_id')?.slice(3);
      assert.equal(searchParams.get('order'), 'id.asc');
      calls.push([pathname, offset]);
      if (pathname === failingTable && offset === 1000) {
        return Promise.resolve(Response.json({ message: 'Page unavailable' }, { status: 400 }));
      }
      const allRows = pathname === '/leave_balances' ? balances : requests;
      const matching = employeeId ? allRows.filter(row => row.employee_id === employeeId) : allRows;
      return Promise.resolve(Response.json(matching.slice(offset, offset + limit)));
    },
  });
}

test('the balance report includes leave types and LWP from later pages', async () => {
  const calls = [];
  const { rows, error } = await getEmployeeBalancesByFY(mockDatabase(calls), 2026);
  assert.equal(error, null);
  assert.equal(rows.length, 334);
  const last = rows.find(row => row.employeeId === lastEmployee.id);
  assert.deepEqual([last.CL, last.PL, last.SL, last.LWP], [5, 5, 5, 500.5]);
  assert.deepEqual(calls, [
    ['/leave_balances', 0], ['/leave_balances', 1000], ['/leave_requests', 0], ['/leave_requests', 1000],
  ]);
});

test('the employee breakdown sums LWP past the first page', async () => {
  const { rows, error } = await getEmployeeBalanceBreakdown(mockDatabase([]), lastEmployee.id, 2026);
  assert.equal(error, null);
  assert.equal(rows.find(row => row.code === 'LWP').used, 500.5);
});

test('a failed later balance page does not return partial totals', async () => {
  const { rows, error } = await getEmployeeBalancesByFY(mockDatabase([], '/leave_balances'), 2026);
  assert.equal(error.message, 'Page unavailable');
  assert.deepEqual(rows, []);
});
