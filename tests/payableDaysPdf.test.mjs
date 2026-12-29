import test from 'node:test';
import assert from 'node:assert/strict';
import { payableDaysPdf } from '../lib/payableDaysPdf.ts';

const report = { monthLabel: 'September 2026', provisional: false, hasAttendance: true, exportBlocked: false,
  lwpWindow: { start: '2026-08-25', end: '2026-09-24' } };
const employee = { name: 'Sample Employee', employeeCode: 'WB001', office: 'HYD', department: 'Engineering',
  totalDaysInMonth: 30, lwpDays: 1, priorDebits: 0.5, priorCredits: 0, unmarkedAbsentDays: 2,
  payableDays: 28.5, adjustments: [{ period: '2026-08-01', delta: 0.5, dates: ['2026-08-14'] }] };

test('PDF shows supplied rows, net totals, dates and draft status', () => {
  const pdf = payableDaysPdf(report, [employee]).output();
  for (const text of ['DRAFT', 'WB001', '28.5 net payable days', '2026-08-14', 'Deduction']) assert.ok(pdf.includes(text));
});
test('finalised payroll PDF repeats its status across pages and totals only the supplied subset', () => {
  const rows = Array.from({ length: 38 }, (_, i) => ({ ...employee, employeeCode: 'WB' + i, adjustments: [] }));
  const doc = payableDaysPdf({ ...report, finalisedAt: '2026-09-25' }, rows);
  const pdf = doc.output();
  assert.ok(doc.getNumberOfPages() > 1);
  assert.ok(pdf.includes('1083 net payable days'));
  assert.ok(pdf.includes('WB37'));
  assert.ok(pdf.includes('FINALISED'));
  assert.ok(!pdf.includes('DRAFT'));
  const lastPage = doc.internal.pages[doc.getNumberOfPages()].join(' ');
  for (const label of ['How to read the figures', 'Prior debit', 'Prior credit', 'Unmarked', 'Carry-in', 'Deferred', 'Net days']) {
    assert.ok(lastPage.includes(label));
  }
});
test('PDF refuses empty, provisional, blocked and incomplete reports', () => {
  assert.throws(() => payableDaysPdf(report, []));
  for (const override of [{ provisional: true }, { exportBlocked: true }, { hasAttendance: false }]) {
    assert.throws(() => payableDaysPdf({ ...report, ...override }, [employee]));
  }
});

test('LWP dates follow the amount and distinguish half days and missing history', () => {
  const pdf = payableDaysPdf(report, [{ ...employee, lwpDays: 1.5, lwpDates: ['2026-09-11 (0.5d)', '2026-09-02 (1d)'] }]).output();
  assert.ok(pdf.includes('LWP dates'));
  assert.ok(pdf.includes('2 Sept') && pdf.includes('11 Sept') && pdf.includes('half day'));
  assert.ok(pdf.indexOf('2 Sept') < pdf.indexOf('11 Sept'));
  assert.ok(payableDaysPdf(report, [employee]).output().includes('Dates unavailable'));
  assert.ok(!payableDaysPdf(report, [{ ...employee, lwpDays: 0 }]).output().includes('Dates unavailable'));
});
