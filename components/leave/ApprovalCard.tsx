'use client';

import { invalidatePayableDays } from '@/lib/payableDaysRevision';

import { useState } from 'react';
import { Edit3, SlidersHorizontal, CheckCircle2 } from 'lucide-react';
import ConfirmDialog from '../ConfirmDialog';
import MixedLeaveApproval, { type MixedLeaveSelection } from './MixedLeaveApproval';

export type PendingApprovalRequest = {
  requestVersion?: string;
  overlapWarning?: string | null;
  mixedLeaveDates?: string[];
  mixedShortfalls?: { year: number; days: number }[];
  id: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  leaveTypeCode: string;
  leaveTypeLabel: string;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  halfDaySession: string | null;
  totalDays: number;
  reason: string;
  isLwpOverride: boolean;
  lwpOverrideReason: string | null;
  paidBalances: { code: string; label: string; remaining: number | null }[];
  projectedAdvancePl?: number | null;
};

import { formatOrdinalDateRange } from '@/lib/dateFormat';

const FIELD_LABEL_CLASS =
  'text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]';
const formatDays = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export default function ApprovalCard({
  request,
  canApprove,
  canApproveAsHrSuperAdmin,
  canRemind,
  onDecision,
}: {
  request: PendingApprovalRequest;
  canApprove: boolean;
  canApproveAsHrSuperAdmin: boolean;
  canRemind: boolean;
  onDecision: (decision: 'approved' | 'rejected') => void;
}) {

  const [rejecting, setRejecting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [editing, setEditing] = useState(false);
  const requestDates = formatOrdinalDateRange(request.startDate, request.endDate, request.isHalfDay, request.totalDays);
  const session = request.isHalfDay && request.halfDaySession ? ` · ${request.halfDaySession}` : '';
  const [convertingToLwp, setConvertingToLwp] = useState(false);
  const [splittingLwp, setSplittingLwp] = useState(false);
  const [lwpReason, setLwpReason] = useState('');
  const [confirmingReject, setConfirmingReject] = useState(false);
  const [comment, setComment] = useState('');
  const [approvalNote, setApprovalNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reminderSent, setReminderSent] = useState(false);

  // Manager discretion overrides
  const [overrideLeaveType, setOverrideLeaveType] = useState(request.leaveTypeCode);
  const [overrideStartDate, setOverrideStartDate] = useState(request.startDate);
  const [overrideEndDate, setOverrideEndDate] = useState(request.endDate);
  const [overrideDays, setOverrideDays] = useState(request.totalDays);
  const [overrideSession, setOverrideSession] = useState(request.halfDaySession ?? 'AM');
  const [managerNote, setManagerNote] = useState('');
  const [alternateLeaveType, setAlternateLeaveType] = useState('');
  const projected = request.projectedAdvancePl;
  const isAdvance = projected != null;
  const currentBalance = projected ?? request.paidBalances.find((balance) => balance.code === request.leaveTypeCode)?.remaining;
  const paidDaysAvailable = Math.max(0, currentBalance ?? 0);
  const shortfall = currentBalance == null ? 0 : Math.max(0, request.totalDays - paidDaysAvailable);
  const mixedShortfalls = request.mixedShortfalls ?? [];
  const mixedShortfall = mixedShortfalls.reduce((sum, period) => sum + period.days, 0);
  const canSplitLwp = !isAdvance && ['PL', 'CL', 'SL'].includes(request.leaveTypeCode) &&
    !!request.mixedLeaveDates?.length && mixedShortfall > 0 && mixedShortfall < request.totalDays;
  const otherBalances = request.paidBalances.filter((balance) => balance.code !== request.leaveTypeCode);
  const alternate = otherBalances.find((balance) => balance.code === alternateLeaveType);

  async function handleRemind() {
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/leave/remind', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leave_request_id: request.id }),
      });

      const text = await res.text();
      const body = text ? JSON.parse(text) : {};

      if (!res.ok) {
        setError(body.error || 'Could not send a reminder.');
        return;
      }

      setReminderSent(true);
    } catch {
      setError('Could not reach the server — check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }

  async function handleApprove(convertToLwp = false, mixedLeave?: MixedLeaveSelection) {
    if (!convertToLwp && !mixedLeave && !approvalNote.trim()) {
      setError('An approval note is required.');
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const res = await fetch(
        `/api/leave/approvals/${request.id}/approve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestVersion: request.requestVersion,
            mixedLeave,
            ...(convertToLwp
              ? { convertToLwpReason: lwpReason.trim() }
              : mixedLeave
                ? {}
                : {
                    alternateLeaveTypeCode: alternateLeaveType || undefined,
                    managerNote: approvalNote.trim(),
                  }),
          }),
        }
      );

      const text = await res.text();
      const body = text ? JSON.parse(text) : {};

      if (!res.ok) {
        setError(body.error || 'Could not approve this request.');
        return;
      }

      invalidatePayableDays();
      onDecision('approved');
    } catch {
      setError('Could not reach the server — check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }

  async function handleApproveWithOverrides() {
    if (editing && !managerNote.trim()) {
      setError('Please provide a reason / note for the manager override.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`/api/leave/approvals/${request.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestVersion: request.requestVersion,
          overrideLeaveTypeCode: overrideLeaveType !== request.leaveTypeCode ? overrideLeaveType : undefined,
          overrideStartDate: overrideStartDate !== request.startDate ? overrideStartDate : undefined,
          overrideEndDate: overrideEndDate !== request.endDate ? overrideEndDate : undefined,
          overrideTotalDays: overrideDays !== request.totalDays ? Number(overrideDays) : undefined,
          overrideIsHalfDay: (overrideDays === 0.5) !== request.isHalfDay ? overrideDays === 0.5 : undefined,
          overrideHalfDaySession: overrideDays === 0.5 && overrideSession !== request.halfDaySession ? overrideSession : undefined,
          managerNote: managerNote.trim() || undefined,
        }),
      });

      const text = await res.text();
      const body = text ? JSON.parse(text) : {};

      if (!res.ok) {
        setError(body.error || 'Could not approve this request with overrides.');
        return;
      }

      invalidatePayableDays();
      onDecision('approved');
    } catch {
      setError('Could not reach the server — check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }

  async function handleReject() {
    setConfirmingReject(false);

    if (!comment.trim()) {
      setError('A reason is required when rejecting a request.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(
        `/api/leave/approvals/${request.id}/reject`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ comment: comment.trim(), requestVersion: request.requestVersion }),
        }
      );

      const text = await res.text();
      const body = text ? JSON.parse(text) : {};

      if (!res.ok) {
        setError(body.error || 'Could not reject this request.');
        return;
      }

      onDecision('rejected');
    } catch {
      setError('Could not reach the server — check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      {isAdvance ? <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-sm">
        <h3 className="font-semibold">{formatDays.format(projected)} projected PL days available</h3>
        <p className="mt-1 text-xs text-[var(--text-muted)]">Approve the dates now. Paid days are confirmed when carry-forward posts on March 25.</p>
        {shortfall > 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">This request exceeds the projected carry-forward after other advance approvals.</p>}
      </section> : <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-2.5">
        <h3 className={FIELD_LABEL_CLASS}>Available paid leave</h3>
        <dl className="mt-2 grid grid-cols-3 gap-2">
          {request.paidBalances.map(({ code, label, remaining }) => (
            <div key={code} className={`rounded-lg p-2 ${code === request.leaveTypeCode ? 'bg-[var(--accent)]/10' : ''}`}>
              <dt className="text-xs text-[var(--text-muted)]">{label}</dt>
              <dd className="mt-1 text-sm font-bold tabular-nums text-[var(--text-primary)]">
                {remaining === null ? 'Unavailable' : `${formatDays.format(remaining)} days`}
              </dd>
            </div>
          ))}
        </dl>
      </section>}

      {/* LWP Banner */}
      {request.overlapWarning && <p className="text-xs text-amber-700 dark:text-amber-300">{request.overlapWarning}</p>}
      {request.isLwpOverride && request.lwpOverrideReason && (
        <p className="text-amber-700 dark:text-amber-300 text-xs bg-amber-500/15 border border-amber-500/30 rounded-xl px-3.5 py-2.5 leading-relaxed font-medium">
          {request.lwpOverrideReason}
        </p>
      )}

      {/* Reason */}
      <div className="bg-[var(--bg-surface)]/40 rounded-xl p-3 border border-[var(--border-subtle)]">
        <p className={FIELD_LABEL_CLASS}>Reason</p>
        <p className="text-[var(--text-primary)] text-xs mt-1 leading-relaxed italic">
          &ldquo;{request.reason}&rdquo;
        </p>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="bg-red-50 dark:bg-red-500/15 border border-red-500/30 text-red-700 dark:text-red-300 text-xs rounded-xl px-3.5 py-2.5 font-medium">
          {error}
        </div>
      )}

      {/* Actions */}
      {splittingLwp && request.mixedLeaveDates ? (
        <MixedLeaveApproval dates={request.mixedLeaveDates} shortfalls={mixedShortfalls} paidLabel={request.leaveTypeCode}
          busy={loading} onBack={() => { setSplittingLwp(false); setError(null); }}
          onApprove={(selection) => void handleApprove(false, selection)} />
      ) : convertingToLwp ? (
        <form className="mt-auto space-y-2 border-t border-[var(--border-subtle)] pt-3" onSubmit={(event) => {
          event.preventDefault();
          if (lwpReason.trim()) void handleApprove(true);
        }}>
          <label className="block space-y-1.5 text-xs text-[var(--text-primary)]">
            <span>Reason for approving the full request as Leave Without Pay</span>
            <textarea required maxLength={1000} value={lwpReason} onChange={(event) => setLwpReason(event.target.value)}
              className="block w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-1.5" rows={2} />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={loading || !lwpReason.trim()} className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
              {loading ? 'Approving…' : 'Confirm LWP approval'}
            </button>
            <button type="button" disabled={loading} onClick={() => { setConvertingToLwp(false); setError(null); }} className="px-2 text-xs text-[var(--text-muted)]">
              Cancel
            </button>
          </div>
        </form>
      ) : approving ? (
        <form
          className="mt-auto pt-3.5 space-y-3 border-t border-emerald-500/30"
          onSubmit={(event) => {
            event.preventDefault();
            if (approvalNote.trim()) void handleApprove();
          }}
        >
          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
            {isAdvance
              ? 'Approving dates in advance. Paid balance is confirmed after rollover.'
              : alternate
                ? `Approving using ${paidDaysAvailable} day(s) of ${request.leaveTypeLabel} and up to ${shortfall} day(s) of ${alternate.label}.`
                : `Approving ${request.employeeName}'s ${request.leaveTypeLabel} request for ${requestDates}${session}.`}
          </p>
          <label className="block space-y-1.5">
            <span className={FIELD_LABEL_CLASS}>Approval Note (Required)</span>
            <textarea
              required
              maxLength={1000}
              value={approvalNote}
              onChange={(e) => setApprovalNote(e.target.value)}
              rows={2}
              placeholder="Add an approval note for the employee (required)…"
              className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-primary)] outline-none transition-shadow focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={loading || !approvalNote.trim()}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-all shadow-sm"
            >
              {loading ? 'Approving…' : isAdvance ? 'Confirm Approve Dates' : 'Confirm Approve'}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                setApproving(false);
                setApprovalNote('');
                setError(null);
              }}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] text-xs font-medium px-3 py-2"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : rejecting ? (
        <div className="mt-auto pt-3.5 space-y-3 border-t border-[var(--border-subtle)]">
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
            placeholder="Reason for rejecting (required)…"
            className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-[var(--text-primary)] outline-none transition-shadow focus:ring-2 focus:ring-[var(--accent)]/30 focus:border-[var(--accent)]"
          />

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setConfirmingReject(true)}
              disabled={loading}
              className="bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-xl transition-all shadow-sm"
            >
              {loading ? 'Rejecting…' : 'Confirm Reject'}
            </button>

            <button
              type="button"
              onClick={() => {
                setRejecting(false);
                setComment('');
                setError(null);
              }}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] text-xs font-medium px-3 py-2"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : editing ? (
        <div className="mt-auto pt-3.5 space-y-3 border-t border-indigo-500/30 bg-indigo-500/5 -mx-5 -mb-5 p-4 rounded-b-2xl">
          <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300">
            <SlidersHorizontal size={14} />
            <span>Manager Discretion Override</span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <label className={FIELD_LABEL_CLASS}>Leave Type</label>
              <select
                value={overrideLeaveType}
                onChange={(e) => setOverrideLeaveType(e.target.value)}
                className="w-full mt-1 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="SL">Sick Leave (SL)</option>
                <option value="CL">Casual Leave (CL)</option>
                <option value="PL">Privilege Leave (PL)</option>
                <option value="LWP">Leave Without Pay (LWP)</option>
              </select>
            </div>

            <div>
              <label className={FIELD_LABEL_CLASS}>Total Days</label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={overrideDays}
                onChange={(e) => setOverrideDays(Number(e.target.value))}
                className="w-full mt-1 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className={FIELD_LABEL_CLASS}>Start Date</label>
              <input
                type="date"
                value={overrideStartDate}
                onChange={(e) => setOverrideStartDate(e.target.value)}
                className="w-full mt-1 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-2 py-1.5 text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className={FIELD_LABEL_CLASS}>End Date</label>
              <input
                type="date"
                value={overrideEndDate}
                onChange={(e) => setOverrideEndDate(e.target.value)}
                className="w-full mt-1 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-2 py-1.5 text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          </div>

          {overrideDays === 0.5 && (
            <label className={FIELD_LABEL_CLASS}>Half-day session
              <select value={overrideSession} onChange={(event) => setOverrideSession(event.target.value)}
                className="ml-2 rounded border border-[var(--border)] bg-[var(--bg-surface)] p-1">
                <option>AM</option><option>PM</option>
              </select>
            </label>
          )}
          <div>
            <label className={FIELD_LABEL_CLASS}>Discretion Rationale / Note (Required)</label>
            <input
              type="text"
              value={managerNote}
              onChange={(e) => setManagerNote(e.target.value)}
              placeholder="e.g. Corrected to PL per notice policy / Biometric match"
              className="w-full mt-1 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleApproveWithOverrides}
              disabled={loading}
              className="flex-1 inline-flex items-center justify-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold py-2 rounded-xl transition-all shadow-sm disabled:opacity-50"
            >
              <CheckCircle2 size={13} />
              {loading ? 'Approving…' : 'Approve with Changes'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
              className="px-3 py-2 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-auto space-y-3">
          {(canApprove || canApproveAsHrSuperAdmin) && !isAdvance && shortfall > 0 && (
            <label className="block space-y-1.5 text-xs text-[var(--text-primary)]">
              <span>
                Use {paidDaysAvailable} day(s) of {request.leaveTypeLabel}. Cover the shortfall from another paid balance
                {canSplitLwp ? ' or mark it as LWP.' : '.'}
              </span>
              <select
                value={alternateLeaveType}
                onChange={(event) => setAlternateLeaveType(event.target.value)}
                className="block w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-1.5"
              >
                <option value="">Choose another leave balance</option>
                {otherBalances.map((balance) => (
                  <option key={balance.code} value={balance.code} disabled={(balance.remaining ?? 0) <= 0}>
                    {balance.label} ({formatDays.format(Math.max(0, balance.remaining ?? 0))} days available)
                  </option>
                ))}
              </select>
              {!otherBalances.some((balance) => (balance.remaining ?? 0) > 0) && (
                <span className="block text-amber-700 dark:text-amber-300">No other paid leave balance is available.</span>
              )}
              {alternate && (alternate.remaining ?? 0) < shortfall && (
                <span className="block text-amber-700 dark:text-amber-300">This balance is below the current shortfall. Approval rechecks the balances after attendance adjustments.</span>
              )}
            </label>
          )}
          <div className="flex flex-wrap items-center gap-1.5 pt-3.5 border-t border-[var(--border-subtle)]">
            {(canApprove || canApproveAsHrSuperAdmin) && request.leaveTypeCode !== 'LWP' && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setApproving(true);
                  }}
                  disabled={loading || (shortfall > 0 && (isAdvance || !alternate))}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold py-2.5 rounded-xl transition-all shadow-sm"
                >
                  {loading ? 'Approving…' : isAdvance ? 'Approve dates' : 'Approve'}
                </button>
            )}
            {(canApprove || canApproveAsHrSuperAdmin) && canSplitLwp && (
              <button type="button" disabled={loading} onClick={() => { setSplittingLwp(true); setError(null); }}
                className="rounded-xl border border-amber-500/40 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                Split paid leave and LWP
              </button>
            )}
            {(canApprove || canApproveAsHrSuperAdmin) && (
              <button type="button" disabled={loading} onClick={() => { setConvertingToLwp(true); setError(null); }}
                className="rounded-xl border border-amber-500/40 px-3 py-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                Approve as LWP
              </button>
            )}
            {(canApprove || canApproveAsHrSuperAdmin) && (
              <>
                {!isAdvance && <button
                  type="button"
                  onClick={() => setEditing(true)}
                  disabled={loading}
                  className="inline-flex items-center gap-1 border border-indigo-500/30 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 text-xs font-semibold px-2.5 py-2.5 rounded-xl transition-all"
                  title="Override leave type, dates, or days using manager discretion"
                >
                  <Edit3 size={13} />
                  <span>Edit &amp; Approve</span>
                </button>}

                <button
                  type="button"
                  onClick={() => setRejecting(true)}
                  disabled={loading}
                  className="border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-semibold px-3 py-2.5 rounded-xl transition-all"
                >
                  Reject
                </button>
              </>
            )}

            {canRemind && (
              <button
                type="button"
                onClick={handleRemind}
                disabled={loading || reminderSent}
                title="Notifies both the employee and the approver that this request is still pending"
                className="border border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50 text-xs font-semibold px-3 py-2.5 rounded-xl transition-all ml-auto"
              >
                {reminderSent ? '✓ Reminded' : 'Remind'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Confirmation Dialogs */}
      {confirmingReject && (
        <ConfirmDialog
          title="Reject this leave request?"
          message={`Reject ${request.employeeName}'s ${request.leaveTypeLabel} request? They'll be notified with your comment.`}
          confirmLabel="Yes, reject"
          cancelLabel="Cancel"
          onConfirm={handleReject}
          onCancel={() => setConfirmingReject(false)}
        />
      )}
    </div>
  );
}
