'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, CircleCheck, Clock, List, Send, X } from 'lucide-react';
import { formatOrdinalDateRange } from '@/lib/dateFormat';
import type { LeaveHistoryRow } from './leaveHistoryTypes';

type CorrectionKind = 'early_return' | 'extra_leave' | 'leave_type' | 'half_day_session';
type CorrectionChoice = CorrectionKind | 'full_day';
type ReviewStatus = 'manager_review' | 'hr_review';

const fieldClass = 'mt-1.5 block w-full rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-2.5 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20';
const leaveTypes = { SL: 'Sick Leave', CL: 'Casual Leave', PL: 'Planned Leave', LWP: 'Leave Without Pay' };
const optionIcons = { early_return: ArrowDownLeft, full_day: CalendarDays, extra_leave: ArrowUpRight, leave_type: List, half_day_session: Clock };

export default function RequestLeaveCorrection({ row, onClose }: { row: LeaveHistoryRow; onClose: () => void }) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState<CorrectionChoice | null>(null);
  const [endDate, setEndDate] = useState(row.endDate);
  const [days, setDays] = useState('');
  const [session, setSession] = useState(row.halfDaySession ?? 'AM');
  const [leaveTypeCode, setLeaveTypeCode] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState<ReviewStatus | null>(null);
  const [error, setError] = useState('');

  const singleDate = row.startDate === row.endDate;
  const canUseFullDay = singleDate && row.totalDays === 0.5;
  const halfToFull = choice === 'full_day';
  const kind = halfToFull ? 'extra_leave' : choice;
  const sameDuration = kind === 'leave_type' || kind === 'half_day_session';
  const canChangeType = Object.hasOwn(leaveTypes, row.leaveTypeCode);
  const totalDays = days === '' ? null : Number(days);
  const change = totalDays === null ? null : totalDays - row.totalDays;
  const approvedDates = formatOrdinalDateRange(row.startDate, row.endDate, row.isHalfDay, row.totalDays);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  function choose(next: CorrectionChoice) {
    setChoice(next);
    setEndDate(row.endDate);
    setLeaveTypeCode('');
    setSession(next === 'half_day_session' ? (row.halfDaySession === 'AM' ? 'PM' : 'AM') : row.halfDaySession ?? 'AM');
    setDays(next === 'leave_type' || next === 'half_day_session' ? String(row.totalDays) : next === 'full_day' ? '1' : next === 'early_return' && canUseFullDay ? '0' : '');
    setError('');
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!kind || totalDays === null || saving) return;
    setError('');
    if (!reason.trim()) {
      setError('Enter a short reason for the correction.');
      return;
    }
    if (!sameDuration && (change === null || (kind === 'extra_leave' ? change <= 0 : change >= 0))) {
      setError(kind === 'extra_leave' ? 'Enter a total greater than the approved days.' : 'Enter a total below the approved days.');
      return;
    }
    const correctedEndDate = singleDate && totalDays <= 1 ? row.startDate : endDate;
    const span = (Date.parse(correctedEndDate) - Date.parse(row.startDate)) / 86_400_000 + 1;
    if (totalDays > span || (totalDays === 0.5 && span !== 1)) {
      setError('Check the last day and the total leave taken. The date range must cover the revised leave.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/leave/correction-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: row.id, kind, endDate: correctedEndDate, totalDays, reason: reason.trim(), session: kind === 'leave_type' ? row.halfDaySession ?? null : session, leaveTypeCode }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Could not send the correction.');
      setReview(result.status === 'manager_review' ? 'manager_review' : 'hr_review');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the correction.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--bg-surface)] p-0 text-[var(--text-primary)] shadow-2xl backdrop:bg-slate-950/65 backdrop:backdrop-blur-sm">
      <form onSubmit={submit} aria-busy={saving} className="flex max-h-[calc(100dvh-2rem)] flex-col text-sm">
        <header className="flex shrink-0 items-center gap-3 border-b border-[var(--border)] px-5 py-4 sm:px-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[var(--accent)]/10 text-[var(--accent)]">
            <CalendarDays size={20} aria-hidden="true" />
          </span>
          <h2 id={titleId} className="flex-1 text-lg font-semibold tracking-tight">Request leave correction</h2>
          <button type="button" aria-label="Close correction dialog" onClick={onClose} disabled={saving}
            className="grid size-9 shrink-0 place-items-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)] disabled:opacity-50">
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-3">
            <p className="text-xs font-medium text-[var(--text-muted)]">Currently approved</p>
            <p className="mt-1 font-semibold">{row.leaveTypeLabel}</p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">{approvedDates}{row.isHalfDay && row.halfDaySession ? ' · ' + row.halfDaySession : ''}</p>
          </div>
          {review ? (
            <div role="status" className="flex gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4">
              <CircleCheck size={20} aria-hidden="true" className="shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div>
                <p className="font-semibold">Correction requested</p>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                  {review === 'manager_review' ? 'Sent to your manager. HR verifies attendance after manager approval.' : 'Sent to HR to verify attendance.'}
                  {' '}Your original approval stays in place until HR applies the correction.
                </p>
              </div>
            </div>
          ) : (
            <>
              <fieldset disabled={saving} className="space-y-3">
                <legend className="mb-2 font-semibold">What changed?</legend>
                <div className="grid gap-2">
                  {([
                    ['early_return', 'I took less leave'],
                    ...(canUseFullDay ? [['full_day', 'I took the full day off'] as const] : []),
                    ['extra_leave', canUseFullDay ? 'I took more than one day' : 'I took extra leave'],
                    ...(canChangeType ? [['leave_type', 'The leave type is wrong'] as const] : []),
                    ...(canUseFullDay ? [['half_day_session', 'The AM/PM session is wrong'] as const] : []),
                  ] as const).map(([option, label]) => {
                    const Icon = optionIcons[option];
                    const selected = choice === option;
                    return (
                      <label key={option} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors focus-within:ring-2 focus-within:ring-[var(--accent)]/30 ${selected ? 'border-[var(--accent)] bg-[var(--accent)]/10' : 'border-[var(--border)] hover:bg-[var(--bg-card)]'}`}>
                        <input className="sr-only" type="radio" name="correction-kind" value={option} checked={selected} onChange={() => choose(option)} />
                        <Icon size={17} aria-hidden="true" className={selected ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'} />
                        <span className="flex-1 font-medium">{label}</span>
                        <span className={`grid size-5 place-items-center rounded-full border ${selected ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : 'border-[var(--border)]'}`}>
                          {selected && <Check size={12} aria-hidden="true" />}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {kind && <>
                  {!halfToFull && !sameDuration && <label className="block">Total leave actually taken (days)
                    <input className={fieldClass} type="number" required min={kind === 'extra_leave' ? (canUseFullDay ? 1.5 : row.totalDays + 0.5) : 0}
                      max={kind === 'early_return' ? row.totalDays - 0.5 : undefined}
                      step={0.5} value={days} onChange={event => setDays(event.target.value)} />
                    <span className="mt-1 block text-xs text-[var(--text-muted)]">Enter the total for this leave, including any time already approved.</span>
                  </label>}
                  {totalDays !== null && totalDays > 0 && !halfToFull && !sameDuration && (!singleDate || totalDays > 1) && (
                    <label className="block">Last date you were on leave
                      <input className={fieldClass} type="date" required min={kind === 'extra_leave' ? row.endDate : row.startDate}
                        max={kind === 'early_return' ? row.endDate : undefined} value={endDate} onChange={event => setEndDate(event.target.value)} />
                    </label>
                  )}
                  {totalDays === 0.5 && kind !== 'leave_type' && <label className="block">Which half did you take off?
                    <select className={fieldClass} value={session} onChange={event => setSession(event.target.value)}>
                      {(kind !== 'half_day_session' || row.halfDaySession !== 'AM') && <option value="AM">Morning (AM)</option>}
                      {(kind !== 'half_day_session' || row.halfDaySession !== 'PM') && <option value="PM">Afternoon (PM)</option>}
                    </select>
                  </label>}
                  {kind === 'leave_type' && <label className="block">Correct leave type
                    <select required className={fieldClass} value={leaveTypeCode} onChange={event => setLeaveTypeCode(event.target.value)}>
                      <option value="">Choose a leave type</option>
                      {Object.entries(leaveTypes).filter(([code]) => code !== row.leaveTypeCode)
                        .map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                    </select>
                  </label>}
                  {sameDuration && <p className="rounded-xl bg-[var(--accent)]/10 p-3">The dates and total of <strong>{row.totalDays} {row.totalDays === 1 ? 'day' : 'days'}</strong> stay the same.</p>}
                  {change !== null && change !== 0 && <div className="rounded-2xl border border-[var(--accent)]/25 bg-[var(--accent)]/10 p-3">
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                      <div><p className="text-xs text-[var(--text-muted)]">Approved</p><strong className="text-base tabular-nums">{row.totalDays.toFixed(1)} days</strong></div>
                      <ArrowRight size={16} aria-hidden="true" className="text-[var(--accent)]" />
                      <div><p className="text-xs text-[var(--text-muted)]">Requested</p><strong className="text-base tabular-nums">{totalDays?.toFixed(1)} days</strong></div>
                    </div>
                    <p className="mt-2 text-xs font-medium">{Math.abs(change)} {Math.abs(change) === 1 ? 'day' : 'days'} {change > 0 ? 'more' : 'less'}</p>
                  </div>}
                  <label className="block">Why are you requesting this change?
                    <textarea required maxLength={1000} className={fieldClass}
                      value={reason} onChange={event => setReason(event.target.value)} />
                  </label>
                  <p className="text-xs text-[var(--text-muted)]">
                    {kind === 'extra_leave' ? 'Your manager reviews the extra time. HR checks attendance before updating your leave.' : 'HR checks attendance before updating your leave.'}
                  </p>
                </>}
              </fieldset>
            </>
          )}
          {error && <p role="alert" className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-rose-700 dark:text-rose-300">{error}</p>}
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg-surface)] px-5 py-3 sm:px-6">
          <button type="button" onClick={onClose} disabled={saving}
            className="rounded-xl border border-[var(--border)] px-4 py-2 font-medium hover:bg-[var(--bg-card)] disabled:opacity-50">
            {review ? 'Done' : 'Cancel'}
          </button>
          {!review && <button type="submit" disabled={!kind || saving || !reason.trim() || totalDays === null || (kind === 'leave_type' && !leaveTypeCode)}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 font-semibold text-white disabled:opacity-50">
            {!saving && <Send size={14} aria-hidden="true" />}
            {saving ? 'Sending…' : 'Send request'}
          </button>}
        </footer>
      </form>
    </dialog>
  );
}
