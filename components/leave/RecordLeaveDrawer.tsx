'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import RecordLeaveForm, { SubmitResult } from './RecordLeaveForm';

// D2-3: Record Leave is now a slide-over drawer instead of a standalone
// page, so HR never has to leave the employee grid (or the modal) to
// record a leave. Opens pinned to the right edge, closes on backdrop
// click, Escape, or automatically a couple seconds after a successful
// save — long enough to read any policy notes / LWP-conversion message.
export default function RecordLeaveDrawer({
  employeeId,
  employeeName,
  presetDate,
  presetIsHalfDay,
  lockedHalfDaySession,
  presetLeaveTypeCode,
  lockHalfDay,
  payrollDecision,
  lwpOnly,
  title,
  onClose,
  onSuccess,
}: {
  // Optional — when omitted, RecordLeaveForm falls back to its own
  // searchable employee dropdown. Used by the Leave Tracker page's
  // standalone "+ Record Leave" button, which isn't tied to any one
  // absentee/half-day row.
  employeeId?: string;
  employeeName?: string;
  // Optional — used when this drawer is opened from the Half Day tab's
  // "Mark Half Day" action instead of a plain Record Leave.
  presetDate?: string;
  presetIsHalfDay?: boolean;
  lockedHalfDaySession?: 'AM' | 'PM';
  presetLeaveTypeCode?: 'SL' | 'CL' | 'PL' | 'LWP';
  // Passed by HalfDayPanel — locks the "Half day" toggle on so a row
  // already classified as a half-day can't be recorded as a full-day
  // leave from this drawer. See RecordLeaveForm's lockHalfDay prop.
  lockHalfDay?: boolean;
  payrollDecision?: 'paid' | 'lwp';
  lwpOnly?: boolean;
  title?: string;
  onClose: () => void;
  onSuccess: (result: SubmitResult) => void;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function handleFormSuccess(result: SubmitResult) {
    // Balances refresh right away (parent re-fetches server data); the
    // drawer itself stays open a moment longer so HR can read the
    // confirmation/policy notes RecordLeaveForm renders inline, then
    // auto-closes — matching "drawer opens, fills, saves, closes,
    // balances refresh in place" from the Day 2 acceptance criteria.
    // Result is now forwarded (rather than discarded) so a caller like
    // PossibleHalfDayAccordion can record which leave_request_id this
    // half-day resolved to.
    onSuccess(result);
    setTimeout(onClose, 1800);
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className={`h-full w-full sm:max-w-xl md:max-w-2xl bg-[var(--bg-surface)] border-l border-[var(--border)] shadow-2xl flex flex-col transition-transform duration-300 ease-out ${
          mounted ? 'translate-x-0' : 'translate-x-full'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)] flex-shrink-0">
          <div>
            <h3 className="text-[var(--text-primary)] font-semibold text-sm">{title ?? 'Record Leave'}</h3>
            {employeeName && <p className="text-[var(--text-muted)] text-xs mt-0.5">{employeeName}</p>}
          </div>
          <button type="button" onClick={onClose} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <X size={18} />
          </button>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto p-5">
          <RecordLeaveForm
            presetEmployeeId={employeeId}
            presetDate={presetDate}
            presetIsHalfDay={presetIsHalfDay}
            lockedHalfDaySession={lockedHalfDaySession}
            presetLeaveTypeCode={presetLeaveTypeCode}
            lockHalfDay={lockHalfDay}
            payrollDecision={payrollDecision}
            lwpOnly={lwpOnly}
            onSuccess={handleFormSuccess}
          />
        </div>
      </div>
    </div>
  );
}
