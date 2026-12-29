import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import type { Adjustment } from './payrollLedger';

type Period = {
  monthLabel: string;
  finalisedAt?: string;
  provisional: boolean;
  hasAttendance?: boolean;
  exportBlocked: boolean;
  lwpWindow: { start: string; end: string };
};

type PayrollRow = {
  employeeCode: string;
  name: string;
  office: string;
  department: string;
  category?: string;
  totalDaysInMonth: number;
  lwpDays: number;
  lwpDates?: string[];
  priorDebits: number;
  priorCredits: number;
  unmarkedAbsentDays?: number;
  carriedDays?: number;
  deferredDays?: number;
  payableDays: number;
  adjustments: Adjustment[];
};

const ink = '#0f172a';
const orange = '#c2410c';
const dateLabel = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
});

function leaveDates(row: PayrollRow) {
  if (!row.lwpDays) return '-';
  if (!row.lwpDates?.length) return 'Dates unavailable';
  return [...row.lwpDates].sort().map(span => span
    .replace(/\d{4}-\d{2}-\d{2}/g, dateLabel)
    .replace(' (1d)', '').replace(' (0.5d)', ' (half day)')).join('\n');
}

export function payableDaysPdf(report: Period, employees: PayrollRow[]) {
  if (!employees.length || report.provisional || report.exportBlocked || report.hasAttendance === false) {
    throw new Error('Payroll is not ready for export.');
  }
  const doc = new jsPDF({ orientation: 'landscape', format: 'a4', unit: 'mm' });
  const status = report.finalisedAt ? 'FINALISED' : 'DRAFT';
  const title = 'Payable days  /  ' + report.monthLabel;
  doc.setProperties({ title: title + ' - ' + status });
  const figures = employees.map(e => [
    e.totalDaysInMonth, e.lwpDays, e.priorDebits, e.priorCredits, e.unmarkedAbsentDays ?? 0,
    e.carriedDays ?? 0, e.deferredDays ?? 0, e.payableDays,
  ]);
  const totals = figures[0].map((_, i) => Number(figures.reduce((sum, row) => sum + row[i], 0).toFixed(2)));
  const margin = { top: 39, left: 10, right: 10, bottom: 16 };
  const headStyles = { fillColor: '#1e293b', textColor: '#ffffff' };
  autoTable(doc, {
    margin, startY: margin.top, rowPageBreak: 'avoid', showFoot: 'lastPage',
    head: [['Employee', 'Department', 'Gross', 'LWP', 'LWP dates', 'Prior\ndebit', 'Prior\ncredit', 'Unmarked', 'Carry-in', 'Deferred', 'Net days']],
    body: employees.map((e, i) => [
      e.name + '\n' + e.employeeCode + '  /  ' + e.office +
        (e.category === 'FF_EXITED' ? '  /  F&F' : e.category === 'NOTICE' ? '  /  Notice' : ''),
      e.department, ...figures[i].slice(0, 2), leaveDates(e), ...figures[i].slice(2),
    ]),
    foot: [[{ content: 'Total  /  ' + employees.length + ' employees', colSpan: 2, styles: { halign: 'left' } },
      ...totals.slice(0, 2), '', ...totals.slice(2)]],
    styles: { fontSize: 10, cellPadding: 2.1, halign: 'center', valign: 'middle', textColor: ink },
    columnStyles: {
      0: { cellWidth: 49, fontStyle: 'bold' }, 1: { cellWidth: 34 }, 4: { cellWidth: 42 },
      10: { fontSize: 12, fontStyle: 'bold', textColor: '#166534', fillColor: '#dcfce7' },
    },
    didParseCell: ({ cell, column, section }) => {
      if ([0, 1, 4].includes(column.index)) cell.styles.halign = 'left';
      if (section !== 'body') return;
      if (column.index === 4 && cell.raw !== '-') cell.styles.textColor = orange;
      if ([3, 5, 6, 7].includes(column.index) && Number(cell.raw) > 0) {
        cell.styles.fontStyle = 'bold';
        cell.styles.textColor = column.index === 6 ? '#166534' : column.index === 7 ? '#1d4ed8' : orange;
      }
    },
    headStyles, footStyles: { fillColor: ink, textColor: '#ffffff', fontSize: 11 },
    alternateRowStyles: { fillColor: '#f1f5f9' },
  });
  const history = employees.flatMap(e => e.adjustments.map(a => [
    e.employeeCode, e.name, a.period.slice(0, 7), a.delta > 0 ? 'Deduction' : 'Credit',
    Math.abs(a.delta), a.dates.join(', '),
  ]));
  if (history.length) {
    autoTable(doc, {
      margin, headStyles, rowPageBreak: 'avoid',
      head: [['Code', 'Employee', 'Original cycle', 'Adjustment', 'Days', 'Leave dates']],
      body: history, styles: { fontSize: 10.5, cellPadding: 2.5, textColor: ink },
      columnStyles: { 5: { cellWidth: 100 } },
    });
  }
  autoTable(doc, {
    margin, pageBreak: 'avoid',
    head: [['Payroll column', 'How to read the figures']],
    headStyles: { fillColor: '#c2410c', textColor: '#ffffff' },
    styles: { fontSize: 11, cellPadding: 2.5, textColor: ink },
    columnStyles: { 0: { cellWidth: 40, fontStyle: 'bold' } },
    alternateRowStyles: { fillColor: '#f1f5f9' },
    body: [
      ['Gross', 'Starting days before deductions. A full month is 30 days. Joining or leaving during the month can reduce this figure.'],
      ['LWP', 'Leave without pay recorded for this cycle. Each full day reduces pay by one day. A half day reduces it by 0.5.'],
      ['Prior debit', 'Subtract unpaid leave from an earlier payroll that was confirmed or increased after that payroll closed.'],
      ['Prior credit', 'Add back days deducted in an earlier payroll when unpaid leave was later cancelled or reduced.'],
      ['Unmarked', 'Attendance still awaiting review, such as a missed punch. These days do not reduce pay unless recorded as LWP.'],
      ['Carry-in', 'Add days earned by a late joiner that were held over from the previous payroll.'],
      ['Deferred', 'Days earned by a late joiner that will be paid in the next payroll. These days are excluded from this payment.'],
      ['Net days', 'Days to pay this month after deductions and adjustments. F&F refers to a departing employee’s full and final settlement.'],
    ],
  });
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFillColor('#0b0f19').rect(0, 0, 297, 34, 'F');
    doc.setFillColor('#f97316').rect(0, 0, 3, 34, 'F');
    doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor('#fb923c');
    doc.text('WONDERBIZ   /   PAYROLL', 10, 8);
    doc.setFontSize(21).setTextColor('#ffffff').text(title, 10, 18);
    doc.setFont('helvetica', 'normal').setFontSize(11).setTextColor('#e2e8f0');
    doc.text('LWP window    ' + report.lwpWindow.start + '   to   ' + report.lwpWindow.end, 10, 28);
    doc.setFillColor(report.finalisedAt ? '#34d399' : '#fb923c').roundedRect(254, 5, 33, 8, 2, 2, 'F');
    doc.setFont('helvetica', 'bold').setTextColor(ink).setFontSize(10).text(status, 270.5, 10.3, { align: 'center' });
    doc.setTextColor('#ffffff').setFontSize(13);
    doc.text(employees.length + ' employees   /   ' + totals[7] + ' net payable days', 287, 26, { align: 'right' });
    doc.setDrawColor('#cbd5e1').line(10, 197, 287, 197);
    doc.setFontSize(9).setTextColor(orange).text('CONFIDENTIAL', 10, 204);
    doc.setFont('helvetica', 'normal').setTextColor('#334155');
    doc.text('Unmarked absences are for review only. All figures are in days.', 42, 204);
    doc.text('Page ' + page + ' of ' + pages, 287, 204, { align: 'right' });
  }
  return doc;
}
