'use client';

import { invalidatePayableDays } from '@/lib/payableDaysRevision';

import { useEffect, useMemo, useState } from 'react';
import { calculateEndDateFromWorkingDays, calculateWorkingDays } from '@/lib/workingDaysCalculator';
import { formatOrdinalDateRange, DATE_INPUT_MIN, DATE_INPUT_MAX, sanitizeDateString } from '@/lib/dateFormat';
import { Calendar } from 'lucide-react';
import type { PreviewLeavePolicyResult } from '@/lib/leaveSupabase/applyLeavePolicyAndMutateBalance';

type EmployeeOption = { id: string; full_name: string; employee_code: string };

const LEAVE_TYPES: { code: 'SL' | 'CL' | 'PL' | 'LWP'; label: string }[] = [
  { code: 'SL', label: 'Sick Leave' },
  { code: 'CL', label: 'Casual Leave' },
  { code: 'PL', label: 'Planned Leave' },
  { code: 'LWP', label: 'Leave Without Pay' },
];

export type SubmitResult = {
  leave_request: { id: string; total_days: number };
  converted_to_lwp: boolean;
  policy_notes: string[];
};

// D2-3: this is the same form that lived at
// app/leave/admin/leave/RecordLeaveForm.tsx, moved here so it can be
// reused inside RecordLeaveDrawer (launchable from the grid or the
// Employee Modal) instead of only living on its own page. Two changes
// from the original:
//   1. The employee to preselect now comes from a `presetEmployeeId` prop
//      (set by whichever card/modal launched the drawer) instead of a
//      `?employee=` URL query param — there's no longer a page/URL for
//      this to live in, so no useSearchParams / Suspense boundary needed.
//   2. `onSuccess` is now called after a successful save so the drawer
//      can trigger a balance refresh and schedule its own auto-close,
//      while this form still shows the confirmation/policy notes inline
//      exactly as it did before.
export default function RecordLeaveForm({
  presetEmployeeId,
  presetDate,
  presetIsHalfDay,
  lockedHalfDaySession,
  presetLeaveTypeCode,
  lockHalfDay,
  payrollDecision,
  lwpOnly,
  onSuccess,
}: {
  presetEmployeeId?: string;
  // Additive preset props — used by the Possible Half Day accordion's
  // "Mark Half Day" action to prefill the exact date already under review
  // and default to a half-day submission, without changing any existing
  // caller (RecordLeaveDrawer's plain "Record Leave" usage is unaffected
  // since these are all optional).
  presetDate?: string;
  presetIsHalfDay?: boolean;
  lockedHalfDaySession?: 'AM' | 'PM';
  presetLeaveTypeCode?: 'SL' | 'CL' | 'PL' | 'LWP';
  // When true, this row was already classified as a half-day case (see
  // lib/attendanceExceptions.ts's classifyEmployeeDay) — the punches
  // themselves proved it's a half day, so the "Half day" toggle is locked
  // on and can't be unchecked here. Without this, HR could open the same
  // form from the Half Day tab and still record a full-day leave (with an
  // end date) over what the system already determined was a half day,
  // which double-counts against the wrong leave duration.
  lockHalfDay?: boolean;
  payrollDecision?: 'paid' | 'lwp';
  lwpOnly?: boolean;
  onSuccess?: (result: SubmitResult) => void;
}) {
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [employeeId, setEmployeeId] = useState<string>('');

  const [leaveTypeCode, setLeaveTypeCode] = useState<'SL' | 'CL' | 'PL' | 'LWP'>(lwpOnly || payrollDecision === 'lwp' ? 'LWP' : presetLeaveTypeCode ?? 'SL');
  const [isHalfDay, setIsHalfDay] = useState(lockHalfDay ? true : presetIsHalfDay ?? false);
  const [halfDaySession, setHalfDaySession] = useState<'AM' | 'PM'>(lockedHalfDaySession ?? 'AM');
  const [startDate, setStartDate] = useState(presetDate ?? '');
  const [endDate, setEndDate] = useState(payrollDecision ? presetDate ?? '' : '');
  const [numDays, setNumDays] = useState<number>(1);
  const [reason, setReason] = useState('');

  function handleStartDateChange(newStartDate: string) {
    setStartDate(newStartDate);
    if (newStartDate && !isHalfDay) {
      const calculatedEnd = calculateEndDateFromWorkingDays(newStartDate, numDays);
      setEndDate(calculatedEnd);
    }
  }

  function handleNumDaysChange(daysVal: number) {
    const validDays = Math.max(1, daysVal);
    setNumDays(validDays);
    if (startDate && !isHalfDay) {
      const calculatedEnd = calculateEndDateFromWorkingDays(startDate, validDays);
      setEndDate(calculatedEnd);
    }
  }

  function handleEndDateChange(newEndDate: string) {
    setEndDate(newEndDate);
    if (startDate && newEndDate && newEndDate >= startDate) {
      const calculatedWorkingDays = calculateWorkingDays(startDate, newEndDate);
      setNumDays(Math.max(1, calculatedWorkingDays));
    }
  }

  const [error, setError] = useState<string | null>(null);
  const [employeesError, setEmployeesError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [loading, setLoading] = useState(false);
  const previewRequest = employeeId && startDate && (isHalfDay || endDate) && leaveTypeCode !== 'LWP'
    ? JSON.stringify({
      preview: true,
      employee_id: employeeId,
      leave_type_code: leaveTypeCode,
      start_date: startDate,
      end_date: isHalfDay ? startDate : endDate,
      is_half_day: isHalfDay,
    })
    : null;
  const [balancePreview, setBalancePreview] = useState<{ request: string; result: PreviewLeavePolicyResult } | null>(null);
  const preview = balancePreview?.request === previewRequest ? balancePreview?.result : null;

  useEffect(() => {
    if (!previewRequest) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const response = await fetch('/api/leave/employees/requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: previewRequest,
          signal: controller.signal,
        });
        const result: PreviewLeavePolicyResult = await response.json();
        if (!controller.signal.aborted) setBalancePreview({ request: previewRequest, result });
      } catch {
        if (!controller.signal.aborted) {
          setBalancePreview({
            request: previewRequest,
            result: { totalDays: 0, currentBalance: null, notes: [], wouldBeLwp: false, error: 'Could not check the leave balance.' },
          });
        }
      }
    }, 200);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [previewRequest]);

  useEffect(() => {
    async function load() {
      setEmployeesError(null);
      try {
        // Reuses the existing GET /api/leave/employees list endpoint
        // (already used by AddEmployeeForm's dropdowns) instead of the
        // page-scoped /leave/admin/leave/employees route that went away
        // with the standalone page.
        const res = await fetch('/api/leave/employees');
        const text = await res.text();
        const data = text ? JSON.parse(text) : {};
        if (!res.ok) {
          setEmployeesError(data.error || `Could not load the employee list (${res.status}).`);
          return;
        }
        setEmployees(data.employees ?? []);
      } catch {
        setEmployeesError('Could not reach the server to load the employee list — check your connection and retry.');
      }
    }
    load();
  }, []);

  useEffect(() => {
    if (presetEmployeeId && !employeeId && employees.some((e) => e.id === presetEmployeeId)) {
      setEmployeeId(presetEmployeeId);
    }
  }, [presetEmployeeId, employees, employeeId]);

  const filteredEmployees = useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return employees.slice(0, 8);
    return employees
      .filter((e) => e.full_name.toLowerCase().includes(q) || e.employee_code.toLowerCase().includes(q))
      .slice(0, 8);
  }, [employees, employeeSearch]);

  const selectedEmployee = employees.find((e) => e.id === employeeId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);

    if (!employeeId) {
      setError('Select an employee first.');
      return;
    }
    if (!startDate) {
      setError('Start date is required.');
      return;
    }
    if (!isHalfDay && !endDate) {
      setError('End date is required for a non-half-day leave.');
      return;
    }
    if (!reason.trim()) {
      setError('Reason is required.');
      return;
    }

    setLoading(true);
    let res: Response;
    let body: SubmitResult & { error?: string };
    try {
      res = await fetch('/api/leave/employees/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_id: employeeId,
          leave_type_code: leaveTypeCode,
          start_date: startDate,
          end_date: isHalfDay ? startDate : endDate,
          is_half_day: isHalfDay,
          half_day_session: isHalfDay ? halfDaySession : undefined,
          reason,
        }),
      });
      const text = await res.text();
      body = text ? JSON.parse(text) : {};
    } catch {
      setLoading(false);
      setError('Could not reach the server — check your connection and try again.');
      return;
    }
    setLoading(false);

    if (!res.ok) {
      setError(body.error || 'Something went wrong');
      return;
    }

    setResult(body);
    setBalancePreview(null);
    setStartDate('');
    setEndDate('');
    setReason('');
    invalidatePayableDays();
    onSuccess?.(body);
  }

  return (
    <div className="space-y-4">
      {employeesError && (
        <div className="bg-red-900/30 border border-red-500/30 text-red-700 dark:text-red-300 text-xs rounded-lg px-3 py-2">
          {employeesError}
        </div>
      )}
      {error && (
        <div className="bg-red-900/30 border border-red-500/30 text-red-700 dark:text-red-300 text-xs rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-2">
          <div className="bg-emerald-900/30 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs rounded-lg px-3 py-2">
            Recorded as approved · {result.leave_request.total_days} day(s).
          </div>
          {result.converted_to_lwp && (
            <div className="bg-amber-900/30 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs rounded-lg px-3 py-2">
              Insufficient balance for the selected leave type — this entry was recorded as Leave Without Pay (LWP) instead.
            </div>
          )}
          {result.policy_notes.length > 0 && (
            <ul className="bg-amber-900/30 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs rounded-lg px-3 py-2 list-disc pl-4 space-y-1">
              {result.policy_notes.map((note, i) => (
                <li key={i}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="relative">
          <label className="block text-xs text-[var(--text-muted)] mb-1">Employee</label>
          <input
            type="text"
            value={selectedEmployee ? `${selectedEmployee.full_name} (${selectedEmployee.employee_code})` : employeeSearch}
            readOnly={!!payrollDecision}
            onChange={(e) => {
              setEmployeeId('');
              setEmployeeSearch(e.target.value);
            }}
            placeholder="Search by name or employee code…"
            className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)]"
            required
          />
          {!employeeId && employeeSearch && filteredEmployees.length > 0 && (
            <div className="absolute z-10 mt-1 w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg overflow-hidden shadow-lg">
              {filteredEmployees.map((e) => (
                <button
                  type="button"
                  key={e.id}
                  onClick={() => {
                    setEmployeeId(e.id);
                    setEmployeeSearch('');
                  }}
                  className="w-full text-left px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  {e.full_name} <span className="text-[var(--text-muted)]">({e.employee_code})</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[var(--text-muted)] mb-1">Leave Type</label>
            <select
              value={leaveTypeCode}
              onChange={(e) => setLeaveTypeCode(e.target.value as typeof leaveTypeCode)}
              className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)]"
            >
              {LEAVE_TYPES.filter((lt) => lwpOnly || payrollDecision === 'lwp' ? lt.code === 'LWP' : !payrollDecision || lt.code !== 'LWP').map((lt) => (
                <option key={lt.code} value={lt.code}>{lt.label}</option>
              ))}
            </select>
          </div>
          <div className="flex items-end pb-2">
            <label className={`flex items-center gap-2 text-sm ${lockHalfDay ? 'text-[var(--text-muted)]' : 'text-[var(--text-muted)]'}`}>
              <input
                type="checkbox"
                checked={isHalfDay}
                disabled={lockHalfDay || !!payrollDecision}
                onChange={(e) => setIsHalfDay(e.target.checked)}
              />
              Half day
              {lockHalfDay && <span className="text-[11px] text-[var(--text-muted)]">(payroll review is for a half day)</span>}
            </label>
          </div>
        </div>

        {isHalfDay ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[var(--text-muted)] mb-1">Date</label>
              <input
                type="date"
                value={startDate}
                readOnly={!!payrollDecision}
                min={DATE_INPUT_MIN}
                max={DATE_INPUT_MAX}
                onChange={(e) => setStartDate(sanitizeDateString(e.target.value))}
                className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)]"
                required
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-muted)] mb-1">Session</label>
              <select
                value={halfDaySession}
                disabled={!!lockedHalfDaySession}
                onChange={(e) => setHalfDaySession(e.target.value as 'AM' | 'PM')}
                className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)]"
              >
                <option value="AM">AM</option>
                <option value="PM">PM</option>
              </select>
            </div>
          </div>
        ) : payrollDecision ? (
          <p className="text-sm text-[var(--text-muted)]">Date: {startDate}</p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[var(--text-muted)] mb-1">Start Date</label>
                <input
                  type="date"
                  value={startDate}
                  min={DATE_INPUT_MIN}
                  max={DATE_INPUT_MAX}
                  onChange={(e) => handleStartDateChange(sanitizeDateString(e.target.value))}
                  className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-muted)] mb-1">No. of Working Days</label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleNumDaysChange(Math.max(1, numDays - 1))}
                    disabled={numDays <= 1}
                    className="w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)] font-bold text-base flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 cursor-pointer"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    step={1}
                    value={numDays}
                    onChange={(e) => handleNumDaysChange(parseInt(e.target.value, 10) || 1)}
                    className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-center font-bold text-[var(--text-primary)] h-9"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => handleNumDaysChange(numDays + 1)}
                    className="w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)] font-bold text-base flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>
            <div>
              <label className="block text-xs text-[var(--text-muted)] mb-1">Calculated End Date</label>
              <input
                type="date"
                value={endDate}
                min={startDate || DATE_INPUT_MIN}
                max={DATE_INPUT_MAX}
                onChange={(e) => handleEndDateChange(sanitizeDateString(e.target.value))}
                className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)]"
                required
              />
            </div>
            {startDate && endDate && (
              <div className="flex items-center gap-2 bg-[var(--bg-elevated)]/50 border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--text-muted)]">
                <Calendar size={13} className="text-[var(--accent)] shrink-0" />
                <span>
                  Continuous Span: <strong className="text-[var(--text-primary)]">{formatOrdinalDateRange(startDate, endDate, false, numDays)}</strong> (weekends/holidays skipped).
                </span>
              </div>
            )}
          </div>
        )}

        {previewRequest && (
          <div aria-live="polite" className="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-sm">
            {!preview ? (
              <p className="text-[var(--text-muted)]">Checking leave balance…</p>
            ) : preview.error ? (
              <p className="text-rose-600 dark:text-rose-300">{preview.error}</p>
            ) : preview.wouldBeLwp ? (
              <p className="text-amber-700 dark:text-amber-300">This leave falls under an unpaid leave policy. Select Leave Without Pay to continue.</p>
            ) : (
              <>
                <p className="font-medium text-[var(--text-primary)]">
                  {leaveTypeCode} available: {Math.max(0, preview.currentBalance ?? 0)} days
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  {preview.totalDays} requested before attendance adjustments. The final balance is checked when you save.
                </p>
                {(preview.currentBalance ?? 0) < preview.totalDays && (
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                    The selected balance is short for the requested duration. Change the dates, select another leave type, or choose LWP if the final duration exceeds the balance.
                  </p>
                )}
              </>
            )}
          </div>
        )}

        <div>
          <label className="block text-xs text-[var(--text-muted)] mb-1">Reason</label>
          <textarea
            value={reason}
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm text-[var(--text-primary)]"
            required
          />
        </div>

        <button
          type="submit"
          disabled={loading || Boolean(previewRequest && (!preview || preview.error || preview.wouldBeLwp))}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
        >
          {loading ? 'Recording…' : leaveTypeCode === 'LWP' ? 'Mark LWP' : 'Record Leave'}
        </button>
      </form>
    </div>
  );
}
