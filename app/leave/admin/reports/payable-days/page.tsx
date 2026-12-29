'use client';

import { payrollPeriod, payrollToday } from '@/lib/payrollPeriod';
import { useState, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { getPayableDaysRevision, subscribeToPayableDays, invalidatePayableDays } from '@/lib/payableDaysRevision';
import Link from 'next/link';
import {
  FileSpreadsheet,
  FileText,
  Download,
  Calendar,
  Filter,
  Search,
  Users,
  CheckCircle2,
  AlertTriangle,
  Info,
  CalendarDays,
  Coins,
  ArrowUpDown,
  RefreshCw,
  ShieldAlert,
  Upload,
  Bell,
  Mail,
  X,
  Check,
  CalendarCheck,
  Settings2,
} from 'lucide-react';
import LeavePageHeader from '@/components/leave/LeavePageHeader';
import { exportRowsAsExcel, exportRowsAsCSV } from '@/lib/exportData';
import RecordLeaveDrawer from '@/components/leave/RecordLeaveDrawer';
import ConfirmDialog from '@/components/ConfirmDialog';

interface UnmarkedItem {
  date: string;
  kind: 'absent' | 'half_day';
  detail: string;
  firstPunch?: string | null;
  lastPunch?: string | null;
  dayCount: number;
  uncoveredSession?: 'AM' | 'PM';
  paidLeaveUnavailableReason?: string;
  rejectedHalfDay?: boolean;
}

interface GroupedUnmarkedEmployee {
  employeeId: string;
  name: string;
  employeeCode: string;
  department: string;
  office: string;
  balances: {
    sl: number;
    cl: number;
    pl: number;
    totalPaid: number;
  };
  unmarkedItems: UnmarkedItem[];
  totalUnmarkedDays: number;
  canCoverWithPaidBalance: boolean;
}

interface UnmarkedReportResponse {
  success: boolean;
  year: number;
  month: number;
  monthLabel: string;
  fyLabel: string;
  lwpWindow: { start: string; end: string };
  summary: {
    totalStaffCount: number;
    totalUnmarkedDays: number;
    staffWithSufficientBalanceCount: number;
    staffWithZeroBalanceCount: number;
  };
  employees: GroupedUnmarkedEmployee[];
}

interface ReportEmployee {
  adjustments: import('@/lib/payrollLedger').Adjustment[];
  priorDebits: number;
  priorCredits: number;
  employeeId: string;
  employeeCode: string;
  name: string;
  department: string;
  office: string;
  category?: 'ONBOARD' | 'NOTICE' | 'FF_EXITED';
  employmentStatus: string;
  dateOfJoining: string | null;
  dateOfExit?: string | null;
  standardBaseDays?: number;
  totalDaysInMonth: number;
  lwpDays: number;
  lwpDates?: string[];
  unmarkedAbsentDays?: number;
  totalDeductedDays?: number;
  availableBalances?: {
    sl: number;
    cl: number;
    pl: number;
    totalPaid: number;
  };
  payableDays: number;
  currentPayableDays?: number;
  carriedDays?: number;
  deferredDays?: number;
  notes?: string;
}

function adjustmentDetails(emp: ReportEmployee) {
  return emp.adjustments.map(a => a.period.slice(0, 7) + (a.delta > 0 ? ' deduct ' : ' credit ') +
    Math.abs(a.delta) + 'd · ' + a.dates.join(', ')).join('; ');
}

interface ReportData {
  version: string;
  previous: string | null;
  finalisedAt?: string;
  blocked: string;
  exportBlocked: boolean;
  settlement: import('@/lib/payrollLedger').SettlementReview[];
  provisional: boolean;
  year: number;
  month: number;
  monthLabel: string;
  hasAttendance?: boolean;
  attendanceRecordsCount?: number;
  standardBaseDays?: number;
  daysInMonth: number;
  lwpWindow: {
    start: string;
    end: string;
  };
  options: {
    clampNewJoiners: boolean;
    excludeExited: boolean;
  };
  summary: {
    totalEmployees: number;
    onboardCount?: number;
    noticeCount?: number;
    ffExitedCount?: number;
    totalGrossDays: number;
    totalPayableDays: number;
    totalLwpDays: number;
    totalUnmarkedAbsentDays?: number;
    unmarkedAbsentEmployeeCount?: number;
  };
  employees: ReportEmployee[];
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const EXPORT_EXCLUSIONS_KEY = 'payable-days-export-exclusions';

type ReportCategory = 'all' | 'ONBOARD' | 'NOTICE' | 'FF_EXITED';
type ReportSortField = 'employeeCode' | 'name' | 'payableDays' | 'lwpDays';

let lastView: {
  selectedYear: number;
  selectedMonth: number;
  clampNewJoiners: boolean;
  excludeExited: boolean;
  searchTerm: string;
  deptFilter: string;
  categoryFilter: ReportCategory;
  sortField: ReportSortField;
  sortAsc: boolean;
  hasGenerated: boolean;
} | undefined;
let lastReport: { key: string; data: ReportData } | undefined;

export default function PayableDaysReportPage() {
  const [clock, setClock] = useState(() => payrollToday());
  useEffect(() => {
    const refresh = () => {
      const next = payrollToday();
      setClock(old => old.today === next.today ? old : next);
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const [requestedMonth, setRequestedMonth] = useState(() => lastView
    ? lastView.selectedYear + '-' + String(lastView.selectedMonth).padStart(2, '0') : '');
  const [periods, setPeriods] = useState<string[] | null>(null);
  const [periodError, setPeriodError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [clampNewJoiners, setClampNewJoiners] = useState(lastView?.clampNewJoiners ?? true);
  const [excludeExited, setExcludeExited] = useState(lastView?.excludeExited ?? false);

  const [exporting, setExporting] = useState(false);
  const [acknowledged, setAcknowledged] = useState('');
  const [confirmVersion, setConfirmVersion] = useState('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [hasGenerated, setHasGenerated] = useState(lastView?.hasGenerated ?? false);
  const revision = useSyncExternalStore(subscribeToPayableDays, getPayableDaysRevision, () => 0);
  useEffect(() => {
    const controller = new AbortController();
    async function loadMonths() {
      try {
        const res = await fetch('/api/leave/admin/reports/payable-days?periods=true', {
          signal: controller.signal, cache: 'no-store',
        });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.months)) throw new Error();
        if (!controller.signal.aborted) {
          setPeriods(data.months);
          setPeriodError(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setPeriods([]);
          setPeriodError(true);
        }
      }
    }
    void loadMonths();
    return () => controller.abort();
  }, [revision, clock.today, retry]);
  const activeMonth = periods?.includes(requestedMonth) ? requestedMonth : periods?.[0];
  const selectedYear = activeMonth ? Number(activeMonth.slice(0, 4)) : clock.year;
  const selectedMonth = activeMonth ? Number(activeMonth.slice(5)) : clock.month;
  const years = [...new Set(periods?.map(key => Number(key.slice(0, 4))))];
  const months = periods?.filter(key => key.startsWith(selectedYear + '-')) ?? [];
  const reportUrl = `/api/leave/admin/reports/payable-days?year=${selectedYear}&month=${selectedMonth}&clampNewJoiners=${clampNewJoiners}&excludeExited=${excludeExited}`;
  const provisional = payrollPeriod(selectedYear, selectedMonth, clock).provisional;
  const previewUrl = provisional ? reportUrl + '&allowUnreconciledPreview=true' : reportUrl;
  const reportKey = [revision, clock.today, previewUrl].join(':');
  const [report, setReport] = useState(() => lastReport);
  const reportData = activeMonth && report?.key === reportKey ? report.data : null;
  const [exportExclusions, setExportExclusions] = useState<string[]>([]);
  const [draftExclusions, setDraftExclusions] = useState<string[] | null>(null);
  const [exportSettingsError, setExportSettingsError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(EXPORT_EXCLUSIONS_KEY) ?? '[]');
      if (Array.isArray(saved)) {
        setExportExclusions(saved.filter((id): id is string => typeof id === 'string'));
      }
    } catch {
      setExportSettingsError('Saved export exclusions could not be loaded.');
    }
  }, []);

  // Filters for generated data
  const [searchTerm, setSearchTerm] = useState(lastView?.searchTerm ?? '');
  const [deptFilter, setDeptFilter] = useState(lastView?.deptFilter ?? 'all');
  const [categoryFilter, setCategoryFilter] = useState<ReportCategory>(lastView?.categoryFilter ?? 'all');
  const [sortField, setSortField] = useState<ReportSortField>(lastView?.sortField ?? 'employeeCode');
  const [sortAsc, setSortAsc] = useState(lastView?.sortAsc ?? true);

  // Unmarked Absences Review Modal states
  const [showUnmarkedModal, setShowUnmarkedModal] = useState<boolean>(false);
  const [reviewEmployee, setReviewEmployee] = useState<Pick<GroupedUnmarkedEmployee, 'employeeId' | 'name'> | null>(null);
  const [unmarkedLoading, setUnmarkedLoading] = useState<boolean>(false);
  const [unmarkedData, setUnmarkedData] = useState<UnmarkedReportResponse | null>(null);
  const [reviewExportIds, setReviewExportIds] = useState<string[] | null>(null);
  const unmarkedEmployees = (unmarkedData?.employees ?? [])
    .filter((emp) => !exportExclusions.includes(emp.employeeId) &&
      (!reviewExportIds || reviewExportIds.includes(emp.employeeId)));
  const [unmarkedError, setUnmarkedError] = useState<string | null>(null);
  const unmarkedRequest = useRef<AbortController | null>(null);
  const [remindingAll, setRemindingAll] = useState<boolean>(false);
  const [remindedIds, setRemindedIds] = useState<Set<string>>(new Set());
  const [remindMessage, setRemindMessage] = useState<string | null>(null);
  const [recordLeaveFor, setRecordLeaveFor] = useState<{
    employeeId: string;
    employeeName: string;
    date: string;
    isHalfDay?: boolean;
    uncoveredSession?: 'AM' | 'PM';
    decision: 'paid' | 'lwp';
  } | null>(null);
  const [regulariseFor, setRegulariseFor] = useState<{ employeeId: string; date: string } | null>(null);
  const [regularisationReason, setRegularisationReason] = useState('');
  const [regularisationError, setRegularisationError] = useState<string | null>(null);
  const [regularisationMessage, setRegularisationMessage] = useState<string | null>(null);
  const [regularising, setRegularising] = useState(false);
  const [bulkRange, setBulkRange] = useState<{ from: string; to: string } | null>(null);

  async function regulariseDay(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = bulkRange && reviewEmployee
      ? { employeeId: reviewEmployee.employeeId, ...bulkRange }
      : regulariseFor;
    if (!target || !regularisationReason.trim() || regularising) return;
    setRegularising(true);
    setRegularisationError(null);
    try {
      const response = await fetch(bulkRange ? '/api/leave/admin/reports/payable-days/regularise-range' : '/api/leave/regularisations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...target, reason: regularisationReason.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not regularise this day.');
      setRegularisationMessage(bulkRange
        ? `${result.count} working day(s) regularised. ${result.skipped} day(s) skipped.`
        : `${regulariseFor?.date} marked as Regularised.`);
      setRegulariseFor(null);
      setBulkRange(null);
      invalidatePayableDays();
      setHasGenerated(true);
      void fetchUnmarkedReport(reviewEmployee?.employeeId);
    } catch (error) {
      setRegularisationError(error instanceof Error ? error.message : 'Could not regularise this day.');
    } finally {
      setRegularising(false);
    }
  }

  async function fetchUnmarkedReport(employeeId?: string) {
    unmarkedRequest.current?.abort();
    const controller = new AbortController();
    unmarkedRequest.current = controller;
    const query = new URLSearchParams({ year: String(selectedYear), month: String(selectedMonth) });
    if (employeeId) query.set('employeeId', employeeId);
    setUnmarkedLoading(true);
    setRemindMessage(null);
    setUnmarkedData(null);
    setUnmarkedError(null);
    try {
      const res = await fetch(`/api/leave/admin/reports/payable-days/unmarked?${query}`, { signal: controller.signal });
      if (!res.ok) throw new Error('Could not load unmarked absences.');
      const json: UnmarkedReportResponse = await res.json();
      if (!controller.signal.aborted) setUnmarkedData(json);
    } catch (err) {
      if (!controller.signal.aborted) setUnmarkedError(err instanceof Error ? err.message : 'Could not load unmarked absences.');
    } finally {
      if (!controller.signal.aborted) setUnmarkedLoading(false);
    }
  }

  function openUnmarkedReview(
    employee: Pick<GroupedUnmarkedEmployee, 'employeeId' | 'name'> | null = null,
    exportEmployeeIds: string[] | null = null,
  ) {
    setRegularisationMessage(null);
    setReviewExportIds(exportEmployeeIds);
    setReviewEmployee(employee);
    setShowUnmarkedModal(true);
    void fetchUnmarkedReport(employee?.employeeId);
  }

  function closeUnmarkedReview() {
    if (regularising) return;
    unmarkedRequest.current?.abort();
    setRegulariseFor(null);
    setBulkRange(null);
    setShowUnmarkedModal(false);
  }

  async function handleSendReminder(empId: string) {
    try {
      const res = await fetch('/api/leave/admin/reports/payable-days/unmarked', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: selectedYear, month: selectedMonth, employeeId: empId }),
      });
      const json = await res.json();
      if (res.ok) {
        setRemindedIds((prev) => new Set(prev).add(empId));
        setRemindMessage(json.message);
      } else {
        alert(json.error || 'Failed to send reminder');
      }
    } catch {
      alert('Network error sending reminder');
    }
  }

  async function handleRemindAll() {
    setRemindingAll(true);
    setRemindMessage(null);
    try {
      const res = await fetch('/api/leave/admin/reports/payable-days/unmarked', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: selectedYear, month: selectedMonth, remindAll: true,
          excludedEmployeeIds: exportExclusions, includedEmployeeIds: reviewExportIds ?? undefined }),
      });
      const json = await res.json();
      if (res.ok) {
        const allIds = unmarkedEmployees.map((e) => e.employeeId);
        setRemindedIds(new Set(allIds));
        setRemindMessage(json.message);
      } else {
        alert(json.error || 'Failed to send bulk reminders');
      }
    } catch {
      alert('Network error sending bulk reminders');
    } finally {
      setRemindingAll(false);
    }
  }

  useEffect(() => {
    lastView = {
      selectedYear, selectedMonth, clampNewJoiners, excludeExited,
      searchTerm, deptFilter, categoryFilter, sortField, sortAsc, hasGenerated,
    };
  }, [selectedYear, selectedMonth, clampNewJoiners, excludeExited, searchTerm, deptFilter, categoryFilter, sortField, sortAsc, hasGenerated]);

  useEffect(() => {
    if (!hasGenerated || !activeMonth) return;
    if (lastReport?.key === reportKey) {
      setReport(lastReport);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    async function loadReport() {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(previewUrl, { signal: controller.signal, cache: 'no-store' });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(data.error || `Failed to fetch report (${response.status})`);
        lastReport = { key: reportKey, data };
        setReport(lastReport);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Error loading report');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void loadReport();
    return () => controller.abort();
  }, [hasGenerated, reportKey, previewUrl, activeMonth]);

  function fetchReport() {
    if (hasGenerated) invalidatePayableDays();
    else setHasGenerated(true);
  }

  const departments = useMemo(() => {
    if (!reportData) return [];
    const depts = new Set<string>();
    for (const emp of reportData.employees) {
      if (emp.department) depts.add(emp.department);
    }
    return Array.from(depts).sort();
  }, [reportData]);

  const visibleEmployees = useMemo(() => (reportData?.employees ?? [])
    .filter((emp) => !exportExclusions.includes(emp.employeeId)), [reportData, exportExclusions]);
  const excludedCount = (reportData?.employees.length ?? 0) - visibleEmployees.length;
  const visibleSummary = {
    onboard: visibleEmployees.filter((emp) => emp.category === 'ONBOARD').length,
    notice: visibleEmployees.filter((emp) => emp.category === 'NOTICE').length,
    exited: visibleEmployees.filter((emp) => emp.category === 'FF_EXITED').length,
    unmarked: visibleEmployees.filter((emp) => (emp.unmarkedAbsentDays ?? 0) > 0).length,
    lwp: Number(visibleEmployees.reduce((sum, emp) => sum + emp.lwpDays, 0).toFixed(2)),
    payable: Number(visibleEmployees.reduce((sum, emp) => sum + emp.payableDays, 0).toFixed(2)),
  };
  function filterEmployees(employees: ReportEmployee[]) {
    return employees
      .filter((emp) => {
        if (categoryFilter !== 'all' && emp.category !== categoryFilter) return false;
        if (deptFilter !== 'all' && emp.department !== deptFilter) return false;
        if (searchTerm.trim()) {
          const q = searchTerm.toLowerCase();
          const matchName = emp.name.toLowerCase().includes(q);
          const matchCode = emp.employeeCode.toLowerCase().includes(q);
          const matchDept = emp.department.toLowerCase().includes(q);
          if (!matchName && !matchCode && !matchDept) return false;
        }
        return true;
      })
      .sort((a, b) => {
        let diff = 0;
        if (sortField === 'employeeCode') {
          // Numeric sort if codes are numeric, else lexical
          const numA = parseInt(a.employeeCode, 10);
          const numB = parseInt(b.employeeCode, 10);
          diff = !isNaN(numA) && !isNaN(numB) ? numA - numB : a.employeeCode.localeCompare(b.employeeCode);
        } else if (sortField === 'name') {
          diff = a.name.localeCompare(b.name);
        } else if (sortField === 'payableDays') {
          diff = a.payableDays - b.payableDays;
        } else if (sortField === 'lwpDays') {
          diff = a.lwpDays - b.lwpDays;
        }
        return sortAsc ? diff : -diff;
      });
  }
  const filteredEmployees = filterEmployees(visibleEmployees);

  function handleSort(field: 'employeeCode' | 'name' | 'payableDays' | 'lwpDays') {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  }

  function saveExportSettings() {
    if (draftExclusions === null) return;
    try {
      localStorage.setItem(EXPORT_EXCLUSIONS_KEY, JSON.stringify(draftExclusions));
      setExportExclusions(draftExclusions);
      setDraftExclusions(null);
      setExportSettingsError(null);
    } catch {
      setExportSettingsError('Export settings could not be saved in this browser.');
    }
  }

  async function downloadReport(format: 'excel' | 'csv' | 'pdf', freshReport: ReportData, employees: ReportEmployee[]) {
    const period = freshReport.year + '_' + String(freshReport.month).padStart(2, '0');
    if (format === 'pdf') {
      const { payableDaysPdf } = await import('@/lib/payableDaysPdf');
      const status = freshReport.finalisedAt ? 'Finalised' : 'Draft';
      payableDaysPdf(freshReport, employees).save('Payroll_Payable_Days_' + period + '_' + status + '.pdf');
      return;
    }
    const exportRows = employees.map((emp) => ({
      'Employee Code': emp.employeeCode,
      'Name': emp.name,
      'Department': emp.department,
      'Category': emp.category === 'FF_EXITED' ? 'Full & Final (Exited)' : emp.category === 'NOTICE' ? 'Notice Period' : 'Onboard (Active)',
      'Employment Status': emp.employmentStatus,
      'Joining Date': emp.dateOfJoining ?? (format === 'excel' ? '—' : ''),
      'Exit Date': emp.dateOfExit ?? (format === 'excel' ? '—' : ''),
      'Standard Base Days': emp.standardBaseDays ?? 30,
      'Gross Days in Month': emp.totalDaysInMonth,
      'Payroll status': freshReport.finalisedAt ? 'Finalised' : 'Draft',
      'Recorded LWP Days': emp.lwpDays,
      'Previous LWP deductions': emp.priorDebits,
      'Previous LWP credits': emp.priorCredits,
      'Original cycles and leave dates': emp.adjustments.map(a => a.period.slice(0, 7) + ' ' + a.delta + 'd ' + a.dates.join(', ')).join('; '),
      'Unmarked Absence Days': emp.unmarkedAbsentDays ?? 0,
      'Total Deductions': emp.totalDeductedDays ?? emp.lwpDays,
      'Current Month Payable Days': emp.currentPayableDays ?? emp.payableDays,
      'Prior Month Carry-forward': emp.carriedDays ?? 0,
      'Deferred to Next Salary': emp.deferredDays ?? 0,
      'Net Payable Days': emp.payableDays,
      'Notes': emp.notes || '',
    }));
    if (format === 'excel') {
      const label = freshReport.monthLabel.replace(/\s+/g, '_');
      await exportRowsAsExcel(exportRows, 'Payroll_Payable_Days_' + period + '_' + label + '.xlsx', 'Payable Days ' + freshReport.monthLabel);
    } else {
      exportRowsAsCSV(exportRows, 'Payroll_Payable_Days_' + period + '.csv');
    }
  }

  const recordedOnly = Boolean(reportData && acknowledged === reportData.version);
  const locked = Boolean(reportData?.finalisedAt);
  const needsConsent = !locked && reportData?.employees.some(e => (e.unmarkedAbsentDays ?? 0) > 0) && !recordedOnly;
  const adjustmentRows = reportData?.employees.filter(e => e.adjustments.length) ?? [];
  const exportDisabled = needsConsent || reportData?.exportBlocked || provisional || reportData?.provisional || exporting || !reportData || filteredEmployees.length === 0 || reportData.hasAttendance === false;
  const closeBlocked = reportData?.blocked || (needsConsent ? 'Confirm recorded LWP only to continue.' : '');

  async function finalise() {
    if (!reportData || confirmVersion !== reportData.version || exporting || closeBlocked || locked) return;
    setConfirmVersion('');
    setExporting(true);
    setError(null);
    try {
      const res = await fetch(reportUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'finalise', version: reportData.version, recordedOnly,
          year: selectedYear, month: selectedMonth, clampNewJoiners, excludeExited }),
      });
      const result = await res.json();
      if (!res.ok || !result.finalisedAt) throw new Error(result.error || 'Refresh and check payroll status.');
      lastReport = undefined;
      invalidatePayableDays();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh and check payroll status.');
    } finally { setExporting(false); }
  }

  async function exportFreshReport(format: 'excel' | 'csv' | 'pdf') {
    if (!reportData || provisional || reportData.provisional || exporting || needsConsent || reportData.exportBlocked) return;
    setExporting(true);
    setError(null);
    try {
      const response = await fetch(reportUrl, { cache: 'no-store' });
      const data = await response.json();
      if (data.provisional) throw new Error('Provisional reports cannot be exported.');
      if (!response.ok || data.hasAttendance === false) throw new Error(data.error || 'Attendance is required before exporting.');
      const freshReport: ReportData = data;
      const employees = filterEmployees(freshReport.employees.filter((emp) => !exportExclusions.includes(emp.employeeId)));
      if (!employees.length) throw new Error('No employees match the current export filters.');
      lastReport = { key: reportKey, data: freshReport };
      setReport(lastReport);
      if (freshReport.exportBlocked) throw new Error(freshReport.blocked);
      if (!freshReport.finalisedAt && freshReport.version !== reportData.version) {
        throw new Error('Payroll changed. Review the refreshed report before exporting.');
      }
      await downloadReport(format, freshReport, employees);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export a fresh payroll report.');
    } finally {
      setExporting(false);
    }
  }


  return (
    <div className="space-y-6">
      {reportData && confirmVersion === reportData.version && <ConfirmDialog
        title={'Finalise ' + reportData.monthLabel + '?'}
        message={`This permanently saves all ${reportData.employees.length} employees in the report, including rows hidden by filters or export exclusions. ${reportData.previous ? 'Later changes go into the next open payroll.' : 'This is the opening baseline. Earlier cycles will not be adjusted automatically.'} Review any F&F flags separately.`}
        cancelLabel="Go back" confirmLabel="Finalise payroll"
        onCancel={() => setConfirmVersion('')} onConfirm={() => void finalise()}
      />}
      <LeavePageHeader
        title="Monthly Payable-Days Export"
        description="Calculate calendar-month gross days netted against salary-cycle (25th to 24th) LWP leave for payroll."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!activeMonth}
              onClick={() => openUnmarkedReview()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-bold transition-all shadow-xs"
              title="Review all unmarked absences, balances, and send reminders to employees"
            >
              <Bell size={15} className="text-amber-600 dark:text-amber-400" />
              <span>Review Unmarked Leaves</span>
              {visibleSummary.unmarked ? (
                <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white">
                  {visibleSummary.unmarked}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setDraftExclusions(draftExclusions === null ? exportExclusions : null)}
              disabled={!reportData}
              aria-expanded={draftExclusions !== null}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--border)] text-xs font-semibold disabled:opacity-40"
            >
              <Settings2 size={15} />
              Report Settings{excludedCount > 0 ? ` (${excludedCount} excluded)` : ''}
            </button>
            <button
              type="button"
              onClick={() => void exportFreshReport('excel')}
              disabled={exportDisabled}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              title={provisional || reportData?.provisional ? 'Exports open on the 25th (IST)' : reportData?.hasAttendance === false ? 'Cannot download: Attendance coverage is incomplete' : 'Download formatted Excel sheet'}
            >
              <FileSpreadsheet size={15} />
              {exporting ? 'Refreshing…' : 'Export Excel'}
            </button>
            <button
              type="button"
              onClick={() => void exportFreshReport('csv')}
              disabled={exportDisabled}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-semibold shadow-xs transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              title={provisional || reportData?.provisional ? 'Exports open on the 25th (IST)' : reportData?.hasAttendance === false ? 'Cannot download: Attendance coverage is incomplete' : 'Download CSV'}
            >
              <Download size={15} />
              {exporting ? 'Refreshing…' : 'Export CSV'}
            </button>
            <button
              type="button"
              onClick={() => void exportFreshReport('pdf')}
              disabled={exportDisabled}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-semibold shadow-xs transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              title={provisional || reportData?.provisional ? 'Exports open on the 25th (IST)' : reportData?.hasAttendance === false ? 'Cannot download: Attendance coverage is incomplete' : 'Download PDF'}
            >
              <FileText size={15} />
              {exporting ? 'Refreshing…' : 'Export PDF'}
            </button>
          </div>
        }
      />

      {exportSettingsError && <p role="alert" className="text-sm text-rose-600">{exportSettingsError}</p>}
      {draftExclusions !== null && reportData && (
        <section className="space-y-3 rounded-2xl border border-[var(--border)] p-5">
          <h2 className="text-sm font-semibold">Exclude employees from Payable Days</h2>
          <p className="text-sm text-[var(--text-secondary)]">
            Checked employees are hidden from the report and excluded from Excel, CSV and PDF. Settings are saved in this browser.
          </p>
          <div className="max-h-64 overflow-y-auto rounded-lg border border-[var(--border)]">
            {[...reportData.employees].sort((a, b) => a.name.localeCompare(b.name)).map((emp) => (
              <label key={emp.employeeId} className="flex items-center gap-3 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={draftExclusions.includes(emp.employeeId)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setDraftExclusions((current) => current === null ? null : checked
                      ? [...current, emp.employeeId]
                      : current.filter((id) => id !== emp.employeeId));
                  }}
                />
                <span>{emp.name} ({emp.employeeCode})</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={saveExportSettings} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white">
              Save exclusions
            </button>
            <button type="button" onClick={() => setDraftExclusions([])} className="px-2 py-2 text-sm">Clear all</button>
            <button type="button" onClick={() => setDraftExclusions(null)} className="px-2 py-2 text-sm">Cancel</button>
          </div>
        </section>
      )}

      {/* Control Card */}
      <div
        className="rounded-2xl border border-[var(--border)] p-5 shadow-sm"
        style={{
          background: 'linear-gradient(180deg, var(--bg-card) 0%, var(--bg-elevated) 100%)',
        }}
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          {/* Month selector */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
              Select Month
            </label>
            <select
              disabled={!activeMonth}
              value={activeMonth ?? ''}
              onChange={(e) => setRequestedMonth(e.target.value)}
              className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl px-3 py-2 text-sm font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
            >
              {!activeMonth && <option value="">—</option>}
              {months.map(key => <option key={key} value={key}>{MONTH_NAMES[Number(key.slice(5)) - 1]}</option>)}
            </select>
          </div>

          {/* Year selector */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
              Select Year
            </label>
            <select
              disabled={!activeMonth}
              value={activeMonth ? selectedYear : ''}
              onChange={(e) => {
                const choices = periods?.filter(key => key.startsWith(e.target.value + '-')) ?? [];
                setRequestedMonth(choices.find(key => Number(key.slice(5)) === selectedMonth) ?? choices[0] ?? '');
              }}
              className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl px-3 py-2 text-sm font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
            >
              {!activeMonth && <option value="">—</option>}
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          {/* Policy flags */}
          <div className="space-y-2 md:col-span-1">
            <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={excludeExited}
                onChange={(e) => setExcludeExited(e.target.checked)}
                className="rounded border-[var(--border)] text-[var(--accent)] focus:ring-[var(--accent)]/30"
              />
              <span>Exclude exited / F&amp;F employees</span>
            </label>
            <label
              className="flex items-center gap-2 cursor-pointer text-xs font-medium text-[var(--text-primary)]"
              title="If enabled, new joiners joining after the 1st have gross days clamped from their DOJ"
            >
              <input
                type="checkbox"
                checked={clampNewJoiners}
                onChange={(e) => setClampNewJoiners(e.target.checked)}
                className="rounded border-[var(--border)] text-[var(--accent)] focus:ring-[var(--accent)]/30"
              />
              <span>Clamp new joiners to DOJ</span>
              <Info size={13} className="text-[var(--text-muted)]" />
            </label>
          </div>

          {/* Action button */}
          <div>
            <button
              type="button"
              onClick={fetchReport}
              disabled={loading || !activeMonth}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[var(--accent)] to-[var(--accent-hover)] hover:opacity-95 text-white text-sm font-bold shadow-md shadow-[var(--accent)]/20 disabled:opacity-50 transition-all"
            >
              {loading ? (
                <>
                  <RefreshCw size={15} className="animate-spin" />
                  Generating…
                </>
              ) : (
                <>
                  <CalendarDays size={15} />
                  {hasGenerated ? 'Refresh Report' : 'Generate Report'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {!activeMonth && <div role="status" className="rounded-xl border border-[var(--border)] p-4 text-sm">
        {periodError ? 'Could not load Mumbai attendance months.' : periods === null
          ? 'Loading Mumbai attendance months…'
          : 'Upload Mumbai biometric attendance to enable Payable Days for both Mumbai and Hyderabad.'}
        {periods !== null && <button type="button" className="ml-3 underline" onClick={() => setRetry(n => n + 1)}>Refresh months</button>}
      </div>}
      {activeMonth && (provisional || reportData?.provisional) && (
        <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <strong>Provisional report</strong> — Attendance is reviewed through yesterday.
          Excel, CSV and PDF exports open on the 25th at 00:00 IST, subject to attendance checks.
        </div>
      )}

      {reportData && !provisional && (
        <section className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <strong>{locked ? 'Finalised payroll' : 'Draft payroll'} · {reportData.monthLabel}</strong>
              <p className="mt-1 text-xs text-[var(--text-muted)]">{reportData.finalisedAt
                ? 'Saved ' + new Date(reportData.finalisedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST. Downloads use this snapshot.'
                : 'Downloading does not close payroll. Finalisation covers the full roster.'}</p>
            </div>
            {!locked && <button type="button" disabled={!!closeBlocked || exporting || !reportData.employees.length}
              className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50"
              onClick={() => setConfirmVersion(reportData.version)}>Finalise payroll</button>}
          </div>
          {!locked && <label className="flex items-center gap-2">
            <input type="checkbox" checked={recordedOnly} onChange={e => setAcknowledged(e.target.checked ? reportData.version : '')} />
            Proceed with recorded LWP only. Unmarked absences remain open for review.
          </label>}
          {!locked && closeBlocked && <p role="status">{closeBlocked}</p>}
          {adjustmentRows.length > 0 && <details>
            <summary className="cursor-pointer font-semibold">Previous payroll adjustments · {adjustmentRows.length} employees · {adjustmentRows.reduce((n,e) => n + e.priorDebits,0)} days deducted · {adjustmentRows.reduce((n,e) => n + e.priorCredits,0)} days credited</summary>
            {adjustmentRows.map(e => <p key={e.employeeId}>{e.name} ({e.employeeCode}) — {adjustmentDetails(e)}</p>)}
          </details>}
          {reportData.settlement.map(a => <p key={a.employeeId + a.period} className="font-medium text-amber-700">
            F&amp;F review required · {a.name} · {a.period.slice(0,7)} · {a.delta > 0 ? 'Deduct' : 'Credit'} {Math.abs(a.delta)}d · {a.dates.join(', ')}. Handle separately.
          </p>)}
        </section>
      )}

      {/* Error / Attendance Blocked Banner */}
      {error && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-red-500/10 border-2 border-red-500/30 text-red-700 dark:text-red-300 rounded-2xl p-4 text-xs shadow-sm">
          <div className="flex items-start gap-3">
            <ShieldAlert size={20} className="shrink-0 text-red-500 mt-0.5" />
            <div className="space-y-1">
              <strong className="block font-bold text-sm">{error.startsWith('Attendance is missing') ? 'Biometric attendance missing' : 'Payroll report'}</strong>
              <p className="leading-relaxed text-[var(--text-muted)]">{error}</p>
            </div>
          </div>
          {error.startsWith('Attendance is missing') && <Link
            href="/"
            className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-all shadow-sm"
          >
            <Upload size={14} />
            Upload Attendance File
          </Link>}
        </div>
      )}

      {/* Unmarked Absences Action Required Banner */}
      {reportData && !locked && (visibleSummary.unmarked) > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-amber-500/10 border-2 border-amber-500/30 text-amber-800 dark:text-amber-200 rounded-2xl p-4 text-xs shadow-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="shrink-0 text-amber-500 mt-0.5" />
            <div className="space-y-1">
              <strong className="block font-bold text-sm">
                Action Required: {visibleSummary.unmarked} Employee(s) Have Unmarked Absences
              </strong>
              <p className="leading-relaxed text-[var(--text-muted)]">
                Biometric punch logs indicate absences that have not yet been marked in the leave portal.
                Please review and mark them as <strong>Paid Leave (PL, SL, CL)</strong> if balance is available, or as <strong>LWP</strong> to finalize payroll correctly.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openUnmarkedReview()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-all shadow-sm"
            >
              <Bell size={14} />
              Review &amp; Remind Staff
            </button>
            <Link
              href="/leave/admin/history?tab=absentees"
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 text-xs font-semibold transition-all"
            >
              Absentees Tab &rarr;
            </Link>
          </div>
        </div>
      )}

      {/* Summary KPI Cards */}
      {reportData && (
        <div className="space-y-3">
          {/* Policy Banner */}
          <div className="flex items-center gap-2 bg-blue-500/10 border border-blue-500/20 text-blue-800 dark:text-blue-300 px-4 py-2.5 rounded-xl text-xs font-medium">
            <Info size={15} className="text-blue-500 shrink-0" />
            <span>
              <strong>Universal 30-Day Payroll Standard:</strong> All calendar months use a fixed base of <strong>30 paid days</strong>. LWP is tracked within the <strong>25th to 24th</strong> leave cycle window.
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 shadow-xs">
              <div className="flex items-center gap-2 text-[var(--text-muted)] mb-1">
                <Users size={14} />
                <span className="text-[11px] font-semibold uppercase tracking-wider">Total Staff</span>
              </div>
              <p className="text-2xl font-black text-[var(--text-primary)]">
                {visibleEmployees.length}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {visibleSummary.onboard} Onboard • {visibleSummary.notice} Notice • {visibleSummary.exited} FF
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 shadow-xs">
              <div className="flex items-center gap-2 text-[var(--text-muted)] mb-1">
                <Calendar size={14} />
                <span className="text-[11px] font-semibold uppercase tracking-wider">Payroll Base</span>
              </div>
              <p className="text-2xl font-black text-[var(--text-primary)]">
                {reportData.standardBaseDays ?? 30} <span className="text-xs font-normal text-[var(--text-muted)]">Days</span>
              </p>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Fixed standard denominator</p>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 shadow-xs">
              <div className="flex items-center gap-2 text-[var(--text-muted)] mb-1">
                <CalendarDays size={14} />
                <span className="text-[11px] font-semibold uppercase tracking-wider">LWP Window</span>
              </div>
              <p className="text-sm font-bold text-[var(--text-primary)] mt-1 truncate">
                {reportData.lwpWindow.start.slice(5)} → {reportData.lwpWindow.end.slice(5)}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] mt-1">25th M-1 to 24th M</p>
            </div>

            <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4 shadow-xs">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 mb-1">
                <AlertTriangle size={14} />
                <span className="text-[11px] font-bold uppercase tracking-wider">Total LWP Days</span>
              </div>
              <p className="text-2xl font-black text-amber-600 dark:text-amber-400">
                {visibleSummary.lwp}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Deducted from gross</p>
            </div>

            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 shadow-xs col-span-2 md:col-span-1">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 mb-1">
                <Coins size={14} />
                <span className="text-[11px] font-bold uppercase tracking-wider">Net Payable Days</span>
              </div>
              <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                {visibleSummary.payable}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Ready for payroll</p>
            </div>
          </div>
        </div>
      )}

      {/* Filter & Search Bar */}
      {reportData && (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="flex flex-1 flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by code, name, department…"
                className="w-full pl-9 pr-3 py-2 text-xs bg-[var(--bg-card)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
              />
            </div>

            {/* Category Filter */}
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as any)}
              className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl px-2.5 py-2 text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
            >
              <option value="all">All Rosters ({visibleEmployees.length})</option>
              <option value="ONBOARD">Onboard Active ({visibleSummary.onboard})</option>
              <option value="NOTICE">Notice Period ({visibleSummary.notice})</option>
              <option value="FF_EXITED">Full &amp; Final ({visibleSummary.exited})</option>
            </select>

            {departments.length > 0 && (
              <div className="flex items-center gap-1.5">
                <Filter size={13} className="text-[var(--text-muted)] shrink-0" />
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
                >
                  <option value="all">All Departments</option>
                  {departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="text-xs text-[var(--text-muted)] self-center">
            Showing <strong className="text-[var(--text-primary)]">{filteredEmployees.length}</strong> of{' '}
            {visibleEmployees.length} employees
          </div>
        </div>
      )}

      {/* Main Table */}
      {reportData && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--bg-elevated)]/60 text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                  <th
                    className="py-3.5 px-4 cursor-pointer hover:text-[var(--text-primary)] transition-colors"
                    onClick={() => handleSort('employeeCode')}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Code</span>
                      <ArrowUpDown size={12} />
                    </div>
                  </th>
                  <th
                    className="py-3.5 px-4 cursor-pointer hover:text-[var(--text-primary)] transition-colors"
                    onClick={() => handleSort('name')}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Employee Name</span>
                      <ArrowUpDown size={12} />
                    </div>
                  </th>
                  <th className="py-3.5 px-4">Department</th>
                  <th className="py-3.5 px-4">Roster Category</th>
                  <th className="py-3.5 px-4">Status / DOJ</th>
                  <th className="py-3.5 px-4 text-center">Payroll Base</th>
                  <th
                    className="py-3.5 px-4 text-center cursor-pointer hover:text-[var(--text-primary)] transition-colors"
                    onClick={() => handleSort('lwpDays')}
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>Recorded LWP</span>
                      <ArrowUpDown size={12} />
                    </div>
                  </th>
                  <th className="py-3.5 px-4 text-center">
                    Prior LWP / credit
                  </th>
                  <th className="py-3.5 px-4 text-center">
                    <span className="text-rose-600 dark:text-rose-400">Unmarked Absences</span>
                  </th>
                  <th
                    className="py-3.5 px-4 text-right cursor-pointer hover:text-[var(--text-primary)] transition-colors"
                    onClick={() => handleSort('payableDays')}
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <span>Payable Days</span>
                      <ArrowUpDown size={12} />
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredEmployees.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-[var(--text-muted)]">
                      No employees match the selected criteria.
                    </td>
                  </tr>
                ) : (
                  filteredEmployees.map((emp) => (
                    <tr
                      key={emp.employeeId}
                      className="hover:bg-[var(--bg-elevated)]/40 transition-colors"
                    >
                      <td className="py-3 px-4 font-mono font-semibold text-[var(--text-primary)]">
                        {emp.employeeCode}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[var(--text-primary)]">{emp.name}</p>
                        {emp.notes && (
                          <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">{emp.notes}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[var(--text-muted)]">{emp.department}</td>
                      <td className="py-3 px-4">
                        {emp.category === 'ONBOARD' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                            Onboard (Active)
                          </span>
                        ) : emp.category === 'NOTICE' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                            Notice Period
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/30">
                            Full &amp; Final
                          </span>
                        )}
                        {emp.dateOfExit && (
                          <span className="text-[10px] text-[var(--text-muted)] block mt-0.5 font-mono">
                            Exit: {emp.dateOfExit}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[var(--text-muted)]">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block w-2 h-2 rounded-full ${
                              emp.employmentStatus === 'active'
                                ? 'bg-emerald-500'
                                : emp.employmentStatus === 'probation'
                                ? 'bg-blue-500'
                                : 'bg-amber-500'
                            }`}
                          />
                          <span className="capitalize">{emp.employmentStatus}</span>
                        </div>
                        {emp.dateOfJoining && (
                          <span className="text-[10px] text-[var(--text-muted)] block mt-0.5">
                            DOJ: {emp.dateOfJoining}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-medium">
                        <span className="font-bold text-[var(--text-primary)]">
                          {emp.standardBaseDays ?? 30}
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)] block">
                          Cal: {emp.totalDaysInMonth}d
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        {emp.lwpDays > 0 ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                            {emp.lwpDays}d
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">0</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {emp.adjustments.length ? <details><summary className="cursor-pointer">−{emp.priorDebits} / +{emp.priorCredits}</summary>{adjustmentDetails(emp)}</details> : '—'}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {(emp.unmarkedAbsentDays ?? 0) > 0 ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                              {emp.unmarkedAbsentDays}d
                            </span>
                            {emp.availableBalances && emp.availableBalances.totalPaid > 0 ? (
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block font-medium">
                                ({emp.availableBalances.totalPaid}d paid bal)
                              </span>
                            ) : (
                              <span className="text-[10px] text-rose-600 dark:text-rose-400 block font-medium">
                                (0 paid bal)
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => openUnmarkedReview(emp)}
                              className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline block font-semibold mx-auto cursor-pointer"
                            >
                              Review &amp; Mark &rarr;
                            </button>
                          </div>
                        ) : (
                          <span className="text-[var(--text-muted)]">0</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span className="inline-block font-mono text-sm font-black text-emerald-600 dark:text-emerald-400">
                          {emp.payableDays}
                        </span>
                        {(emp.carriedDays ?? 0) > 0 && (
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">{emp.currentPayableDays} current + {emp.carriedDays} carried</p>
                        )}
                        {(emp.deferredDays ?? 0) > 0 && (
                          <p className="mt-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">{emp.deferredDays}d deferred to next salary</p>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Advisory Callout on Snapshot Immutability */}
      <div className="flex items-start gap-3 bg-[var(--bg-elevated)] border border-[var(--border)] rounded-2xl p-4 text-xs text-[var(--text-muted)] leading-relaxed">
        <CheckCircle2 size={16} className="text-emerald-500 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-semibold text-[var(--text-primary)]">
            Audit Recommendation: Point-in-time Frozen Snapshot
          </p>
          <p>
            This export computes payable days dynamically from currently approved leave records.
            For finalized payroll runs, we recommend capturing a point-in-time snapshot so that any subsequent leave edits
            do not alter historical records acted upon by Accounts.
          </p>
        </div>
      </div>

      {/* Review Unmarked Leaves Modal */}
      {showUnmarkedModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-4xl max-h-[90vh] bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border)] bg-[var(--bg-elevated)]/60">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                  <Bell size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-base text-[var(--text-primary)]">
                    {reviewEmployee ? `Review Unmarked Leave · ${reviewEmployee.name}` : 'Review Unmarked Leaves & Send Reminders'}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Payroll Cycle: {unmarkedData?.lwpWindow ? `${unmarkedData.lwpWindow.start} to ${unmarkedData.lwpWindow.end}` : '25th M-1 to 24th M'} • FY {unmarkedData?.fyLabel ?? ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeUnmarkedReview}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {reviewEmployee && (
              <div className="space-y-3 border-b border-[var(--border)] px-6 py-3">
                <button
                  type="button"
                  aria-expanded={bulkRange !== null}
                  disabled={regularising}
                  onClick={() => {
                    setRegulariseFor(null);
                    setRegularisationError(null);
                    setRegularisationMessage(null);
                    setRegularisationReason('');
                    setBulkRange(bulkRange ? null : { from: '', to: '' });
                  }}
                  className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                >
                  <CalendarCheck size={14} aria-hidden="true" />
                  Bulk Regularise
                </button>
                {bulkRange && (
                  <form onSubmit={regulariseDay} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]/50 p-3 text-xs">
                    <p className="text-[var(--text-muted)]">
                      Regularise working days for {reviewEmployee.name}. Weekly offs, holidays, full-day leave, and already regularised days are skipped.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="font-medium">From
                        <input required type="date" value={bulkRange.from} max={bulkRange.to || clock.today} onChange={(event) => setBulkRange({ ...bulkRange, from: event.target.value })} className="mt-1 block w-full rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-2" />
                      </label>
                      <label className="font-medium">To
                        <input required type="date" value={bulkRange.to} max={clock.today} min={bulkRange.from || undefined} onChange={(event) => setBulkRange({ ...bulkRange, to: event.target.value })} className="mt-1 block w-full rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-2" />
                      </label>
                    </div>
                    <label className="block font-medium">Reason
                      <textarea required rows={2} placeholder="Office trip or client visit" value={regularisationReason} onChange={(event) => setRegularisationReason(event.target.value)} className="mt-1 block w-full rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-2" />
                    </label>
                    {regularisationError && <p role="alert" className="text-rose-600 dark:text-rose-300">{regularisationError}</p>}
                    <button type="submit" disabled={regularising || !bulkRange.from || !bulkRange.to || !regularisationReason.trim()} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-50">
                      {regularising ? 'Regularising…' : 'Regularise Date Range'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Quick Metrics Bar */}
            {!reviewEmployee && unmarkedData && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-6 py-3.5 border-b border-[var(--border)] bg-[var(--bg-surface)]/40 text-xs">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-2.5">
                  <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">Staff with Absences</span>
                  <span className="text-lg font-black text-[var(--text-primary)]">{unmarkedEmployees.length}</span>
                </div>
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5">
                  <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider block">Total Unmarked Days</span>
                  <span className="text-lg font-black text-amber-600 dark:text-amber-400">{unmarkedEmployees.reduce((sum, emp) => sum + emp.totalUnmarkedDays, 0)}d</span>
                </div>
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-2.5">
                  <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block">Has Paid Balance</span>
                  <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">{unmarkedEmployees.filter((emp) => emp.canCoverWithPaidBalance).length} staff</span>
                </div>
                <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-2.5">
                  <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 uppercase tracking-wider block">Zero Paid Balance (LWP)</span>
                  <span className="text-lg font-black text-rose-600 dark:text-rose-400">{unmarkedEmployees.filter((emp) => emp.balances.totalPaid === 0).length} staff</span>
                </div>
              </div>
            )}

            {/* Remind All Action Header */}
            {!reviewEmployee && <div className="px-6 py-3 border-b border-[var(--border)] bg-[var(--bg-elevated)]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <p className="text-[var(--text-muted)] max-w-xl">
                Notify employees in-app &amp; via email of their exact unmarked dates and live balances (SL, CL, PL) before the 24th payroll cutoff.
              </p>
              <button
                type="button"
                onClick={handleRemindAll}
                disabled={remindingAll || unmarkedLoading || !unmarkedData || unmarkedEmployees.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all shadow-sm shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {remindingAll ? <RefreshCw size={14} className="animate-spin" /> : <Mail size={14} />}
                <span>Remind All Staff ({unmarkedEmployees.length})</span>
              </button>
            </div>}

            {/* Feedback banner */}
            {remindMessage && (
              <div className="mx-6 mt-3 px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-2">
                <Check size={15} className="shrink-0 text-emerald-500" />
                <span>{remindMessage}</span>
              </div>
            )}

            {/* Body Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {unmarkedLoading ? (
                <div className="py-16 text-center text-[var(--text-muted)] flex flex-col items-center justify-center gap-2">
                  <RefreshCw size={24} className="animate-spin text-[var(--accent)]" />
                  <span className="text-xs font-medium">Scanning biometric punches and leave balances…</span>
                </div>
              ) : unmarkedError ? (
                <p role="alert" className="py-8 text-center text-sm text-rose-600 dark:text-rose-400">{unmarkedError}</p>
              ) : !unmarkedData || unmarkedEmployees.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <CheckCircle2 size={36} className="text-emerald-500 mx-auto" />
                  <h4 className="font-bold text-sm text-[var(--text-primary)]">All Clear! No Unmarked Absences</h4>
                  <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                    {reviewEmployee
                      ? 'This employee has no unmarked absences in the selected payroll cycle.'
                      : 'Every employee with missing punches in this payroll cycle already has a corresponding approved leave or regularisation request.'}
                  </p>
                </div>
              ) : (
                unmarkedEmployees.map((emp) => {
                  const isReminded = remindedIds.has(emp.employeeId);
                  return (
                    <div
                      key={emp.employeeId}
                      className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)]/40 p-4 space-y-3 hover:border-[var(--border-strong)] transition-all"
                    >
                      {/* Top Row: Name, Dept, Balances, Reminder Action */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[var(--text-muted)]">{emp.employeeCode}</span>
                            <span className="font-bold text-sm text-[var(--text-primary)]">{emp.name}</span>
                            <span className="text-[10px] text-[var(--text-muted)]">({emp.department})</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px]">
                            <span className="font-semibold text-[var(--text-muted)]">Available Balances:</span>
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border)] font-medium">
                              SL: <strong className="text-[var(--text-primary)]">{emp.balances.sl}</strong>
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border)] font-medium">
                              CL: <strong className="text-[var(--text-primary)]">{emp.balances.cl}</strong>
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border)] font-medium">
                              PL: <strong className="text-[var(--text-primary)]">{emp.balances.pl}</strong>
                            </span>
                            <span className={`px-2 py-0.5 rounded-full font-bold ${
                              emp.balances.totalPaid >= emp.totalUnmarkedDays
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                            }`}>
                              Total Paid: {emp.balances.totalPaid}d
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 self-start sm:self-center">
                          <button
                            type="button"
                            onClick={() => handleSendReminder(emp.employeeId)}
                            disabled={isReminded}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer ${
                              isReminded
                                ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 cursor-default'
                                : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                            }`}
                          >
                            {isReminded ? (
                              <>
                                <Check size={13} />
                                <span>Reminded</span>
                              </>
                            ) : (
                              <>
                                <Mail size={13} />
                                <span>Send Reminder</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Unmarked Dates List */}
                      <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-xl bg-[var(--bg-card)] overflow-hidden">
                        {emp.unmarkedItems.map((item, idx) => (
                          <div
                            key={`${emp.employeeId}-${item.date}-${idx}`}
                            className="space-y-2 p-2.5 text-xs hover:bg-[var(--bg-elevated)]/50 transition-colors"
                          >
                            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                            <div className="flex items-center gap-2.5">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                item.kind === 'absent'
                                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                              }`}>
                                {item.kind === 'absent' ? 'Full Day (1.0d)' : 'Half Day (0.5d)'}
                              </span>
                              <span className="font-semibold text-[var(--text-primary)]">{item.date}</span>
                              <span className="text-[11px] text-[var(--text-muted)]">{item.detail}</span>
                            </div>

                            <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={!!item.paidLeaveUnavailableReason}
                              onClick={() => {
                                setRecordLeaveFor({
                                  employeeId: emp.employeeId,
                                  employeeName: emp.name,
                                  date: item.date,
                                  isHalfDay: item.kind === 'half_day',
                                  uncoveredSession: item.uncoveredSession,
                                  decision: 'paid',
                                });
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--accent)]/40 hover:bg-[var(--accent)]/10 text-[var(--accent)] text-[11px] font-bold transition-all shrink-0 self-end sm:self-center disabled:opacity-50"
                            >
                              <CalendarCheck size={12} />
                              <span>Record Leave</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setRecordLeaveFor({
                                employeeId: emp.employeeId, employeeName: emp.name, date: item.date,
                                isHalfDay: item.kind === 'half_day', uncoveredSession: item.uncoveredSession, decision: 'lwp',
                              })}
                              className="rounded-lg border border-amber-500/40 px-2.5 py-1 text-[11px] font-bold text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
                            >
                              Mark LWP
                            </button>
                            {!item.rejectedHalfDay && (
                            <button
                              type="button"
                              disabled={regularising}
                              aria-expanded={regulariseFor?.employeeId === emp.employeeId && regulariseFor.date === item.date}
                              onClick={() => {
                                setBulkRange(null);
                                setRegulariseFor({ employeeId: emp.employeeId, date: item.date });
                                setRegularisationReason('');
                                setRegularisationError(null);
                                setRegularisationMessage(null);
                              }}
                              className="rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                            >
                              Regularise Day
                            </button>
                            )}
                            </div>
                            </div>
                            {item.paidLeaveUnavailableReason && (
                              <p className="text-[var(--text-muted)]">{item.paidLeaveUnavailableReason}</p>
                            )}
                            {regulariseFor?.employeeId === emp.employeeId && regulariseFor.date === item.date && (
                              <form onSubmit={regulariseDay} className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)]/50 p-3">
                                <p className="text-[var(--text-muted)]">Counts as present for payroll and preserves the recorded punches and leave balances.</p>
                                <label className="block font-medium text-[var(--text-primary)]">
                                  Reason for regularising {emp.name} on {item.date}
                                  <textarea
                                    required
                                    rows={2}
                                    value={regularisationReason}
                                    onChange={(event) => setRegularisationReason(event.target.value)}
                                    className="mt-1 block w-full rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-2"
                                  />
                                </label>
                                {regularisationError && <p role="alert" className="text-rose-600 dark:text-rose-300">{regularisationError}</p>}
                                <div className="flex flex-wrap gap-2">
                                  <button type="submit" disabled={regularising || !regularisationReason.trim()} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-50">
                                    {regularising ? 'Regularising…' : 'Confirm Regularisation'}
                                  </button>
                                  <button type="button" disabled={regularising} onClick={() => setRegulariseFor(null)} className="rounded-lg border border-[var(--border)] px-3 py-1.5 font-semibold disabled:opacity-50">
                                    Cancel
                                  </button>
                                </div>
                              </form>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between px-6 py-3 border-t border-[var(--border)] bg-[var(--bg-elevated)]/60 text-xs">
              <span className="text-[var(--text-muted)]">
                {regularisationMessage
                  ? <span role="status" className="font-medium text-emerald-700 dark:text-emerald-300">{regularisationMessage}</span>
                  : 'Review unresolved absences before payroll. Record paid leave, mark LWP, or regularise the day.'}
              </span>
              <button
                type="button"
                onClick={closeUnmarkedReview}
                className="px-4 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold transition-all cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Record Leave Drawer for quick one-click marking */}
      {recordLeaveFor && (
        <RecordLeaveDrawer
          employeeId={recordLeaveFor.employeeId}
          employeeName={recordLeaveFor.employeeName}
          presetDate={recordLeaveFor.date}
          presetIsHalfDay={recordLeaveFor.isHalfDay}
          lockedHalfDaySession={recordLeaveFor.uncoveredSession}
          payrollDecision={recordLeaveFor.decision}
          title={recordLeaveFor.decision === 'lwp' ? 'Mark LWP' : 'Record Paid Leave'}
          lockHalfDay={recordLeaveFor.isHalfDay}
          onClose={() => setRecordLeaveFor(null)}
          onSuccess={() => {
            setRecordLeaveFor(null);
            fetchUnmarkedReport(reviewEmployee?.employeeId);
            setHasGenerated(true);
          }}
        />
      )}
    </div>
  );
}
