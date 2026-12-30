'use client';

import React from 'react';
import { Layers } from 'lucide-react';
import InfoTooltip from '@/components/InfoTooltip';
import { formatOrdinalDate, formatOrdinalDateRange } from '@/lib/dateFormat';
import {
  LeaveHistoryRow,
  initials,
  leaveTypeBadge,
  statusLabel,
  STATUS_STYLE,
  todayYMD,
} from './leaveHistoryTypes';

export interface LeaveHistoryRowItemProps {
  row: LeaveHistoryRow;
  isSingleEmployee: boolean;
  hasActionsColumn: boolean;
  showActions: boolean;
  allowHrCancel: boolean;
  hrCorrection: boolean;
  busyId: string | null;
  rowError: { id: string; message: string } | null;
  onCancel: (id: string) => void;
  onReapply: (row: LeaveHistoryRow) => void;
  onCorrect: (row: LeaveHistoryRow) => void;
  onEdit: (row: LeaveHistoryRow) => void;
  onRequestCorrection: (row: LeaveHistoryRow) => void;
}

export default function LeaveHistoryRowItem({
  row: r,
  isSingleEmployee,
  hasActionsColumn,
  showActions,
  allowHrCancel,
  hrCorrection,
  busyId,
  rowError,
  onCancel,
  onReapply,
  onCorrect,
  onEdit,
  onRequestCorrection,
}: LeaveHistoryRowItemProps) {
  const alreadyStarted = r.status !== 'pending' && r.startDate <= todayYMD();
  const showCancel =
    !r.mixedLeaveParts && (showActions || allowHrCancel) &&
    (r.status === 'pending' || r.status === 'approved' || r.status === 'auto_lwp');
  const appliedBalances = Object.entries(r.balanceAllocation ?? {}).filter(([, days]) => days > 0);
  const showReapply = showActions && r.status === 'rejected';
  const waitingForPaidBalance = r.advancePlState === 'reserved' || r.advancePlState === 'needs_review';
  const showCorrect = hrCorrection && !waitingForPaidBalance && (r.status === 'approved' || r.status === 'auto_lwp');
  const unpaidParts = r.mixedLeaveParts?.filter((part) => part.leaveTypeCode === 'LWP') ?? [];
  const unpaidDays = unpaidParts.reduce((sum, part) => sum + (part.status === 'approved' ? part.totalDays : 0), 0);
  const correctionParts = (r.mixedLeaveParts ?? [r]).filter((part) => part.correctionAction === 'request');
  const showContactHr = (r.mixedLeaveParts ?? [r]).some((part) => part.correctionAction === 'contact_hr');

  return (
    <tr className="hover:bg-[var(--bg-surface)]/60 transition-colors group">
      {/* Date Range & Duration */}
      <td className="py-3 px-4 align-top">
        <div className="space-y-1">
          <p className="font-semibold text-[var(--text-primary)] text-xs">
            {formatOrdinalDateRange(r.startDate, r.endDate, r.isHalfDay, r.totalDays)}
          </p>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-bold text-[var(--accent)] text-xs tabular-nums">
              {r.totalDays.toFixed(1)} {r.totalDays === 1 ? 'day' : 'days'}
            </span>
            {r.isConsolidated && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-500/15 border border-emerald-500/20 rounded-md px-1.5 py-0.2">
                <Layers size={10} /> Continuous ({r.constituentCount ?? 2} spans)
              </span>
            )}
          </div>
        </div>
      </td>

      {/* Employee Column */}
      {!isSingleEmployee && (
        <td className="py-3 px-4 align-top">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)]/15 text-[var(--accent)] text-[10px] font-bold">
              {initials(r.employeeName)}
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-[var(--text-primary)] text-xs truncate max-w-[150px]">
                {r.employeeName}
              </p>
              <p className="text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                {r.employeeCode} · <span className="font-medium text-[var(--text-primary)]">{r.department}</span>
              </p>
            </div>
          </div>
        </td>
      )}

      {/* Leave Type */}
      <td className="py-3 px-4 align-top">
        {leaveTypeBadge(r.leaveTypeCode, r.leaveTypeLabel)}
        {r.mixedLeaveParts && (
          <p className="mt-1 text-xs text-[var(--text-muted)]">{r.totalDays - unpaidDays} paid · {unpaidDays} unpaid</p>
        )}
        {appliedBalances.some(([code]) => code !== r.leaveTypeCode) && (
          <p className="mt-1 text-[10px] text-[var(--text-muted)]">
            {appliedBalances.map(([code, days]) => `${days} ${code}`).join(' + ')}
          </p>
        )}
      </td>

      {/* Details & Attributes */}
      <td className="py-3 px-4 align-top">
        <div className="space-y-1">
          <div className="flex items-center gap-1 flex-wrap">
            {r.isHalfDay && (
              <span className="inline-flex items-center text-[10px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/25 rounded px-1.5 py-0.5">
                Half Day ({r.halfDaySession ?? 'Session'})
              </span>
            )}

            {r.isLwpOverride && (
              <span className="inline-flex items-center text-[10px] font-semibold text-purple-700 dark:text-purple-300 bg-purple-500/15 border border-purple-500/25 rounded px-1.5 py-0.5">
                LWP Override
              </span>
            )}

            {!r.isHalfDay && !r.isLwpOverride && !r.mixedLeaveParts && (
              <span className="text-[11px] text-[var(--text-muted)]">Standard full day</span>
            )}
          </div>

          <p className="text-[10px] text-[var(--text-muted)]">
            Applied {formatOrdinalDate(r.appliedOn)} · {r.recordedBy}
          </p>
          {r.mixedLeaveParts && <ul className="space-y-1 text-xs text-[var(--text-muted)]">
            {unpaidParts.map((part) => (
              <li key={part.id}>LWP · {part.startDate}{part.halfDaySession ? ` (${part.halfDaySession})` : ''}{part.status === 'cancelled' ? ' · Cancelled' : ''}</li>
            ))}
            {unpaidParts[0]?.lwpReason && <li>Reason · {unpaidParts[0].lwpReason}</li>}
          </ul>}
        </div>
      </td>

      {/* Status */}
      <td className="py-3 px-4 align-top">
        <div className="flex items-center gap-1.5">
          <span
            className={`text-[11px] font-bold rounded-full px-2.5 py-0.5 whitespace-nowrap ${
              STATUS_STYLE[r.status] ?? 'bg-[var(--text-muted)]/15 text-[var(--text-muted)]'
            }`}
          >
            {r.status === 'cancelled' && r.correctedByName ? 'Reversed by HR' : statusLabel(r.status)}
          </span>
          {r.decision && (
            <div className="text-xs text-[var(--text-muted)]">
              {statusLabel(r.decision.status)}{r.decision.by ? ` by ${r.decision.by}` : ''} · {new Date(r.decision.at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
              {r.decision.reason && (
                <p className="mt-0.5 text-[var(--text-primary)]">
                  <span className="text-[var(--text-muted)]">Note:</span> {r.decision.reason}
                </p>
              )}
            </div>
          )}
          {r.status === 'approved' && r.advancePlState && (
            <p className="text-xs text-[var(--text-muted)]">
              {r.advancePlState === 'reserved' ? 'Dates approved · paid days pending March 25 rollover'
                : r.advancePlState === 'needs_review' ? 'Dates approved · paid balance awaiting HR review'
                  : 'Paid Planned Leave confirmed'}
            </p>
          )}

          {r.status === 'cancelled' && r.correctedByName && (
            <InfoTooltip
              title="Reversed by HR"
              description={`${r.correctedByName} reversed this record.${
                r.correctionReason ? ` Reason: ${r.correctionReason}` : ''
              }`}
            />
          )}
        </div>
      </td>

      {/* Actions */}
      {hasActionsColumn && (
        <td className="py-3 px-4 align-top text-right">
          <div className="flex items-center justify-end gap-1.5 flex-wrap">
            {showActions && r.pendingDetails && (
              <button type="button" onClick={() => onEdit(r)} className="px-2.5 py-1 rounded-lg text-xs font-semibold text-[var(--accent)] bg-[var(--accent)]/10">
                Edit
              </button>
            )}
            {showActions && correctionParts.map((part) => (
              <button key={part.id} type="button" onClick={() => onRequestCorrection(part)} className="px-2.5 py-1 rounded-lg text-xs font-semibold text-[var(--accent)] bg-[var(--accent)]/10">
                Request correction{r.mixedLeaveParts && <> · {part.startDate}{part.halfDaySession ? ` (${part.halfDaySession})` : ''}</>}
              </button>
            ))}
            {showActions && showContactHr && (
              <span className="rounded-lg bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300"
                title="Payroll is closed. Share the leave dates and attendance details with HR.">
                Contact HR for correction
              </span>
            )}
            {showActions && unpaidParts.filter((part) => part.status === 'approved' && part.startDate > todayYMD()).map((part) => (
              <button key={part.id} type="button" onClick={() => onCancel(part.id)} disabled={busyId === part.id}
                className="rounded-lg bg-red-500/10 px-2.5 py-1 text-xs font-semibold text-red-600 disabled:opacity-40">
                Cancel unpaid · {part.startDate}{part.halfDaySession ? ` (${part.halfDaySession})` : ''}
              </button>
            ))}
            {showCancel && (
              <button
                type="button"
                disabled={busyId === r.id || alreadyStarted}
                title={alreadyStarted ? 'This leave has already started — it can no longer be cancelled.' : undefined}
                onClick={() => onCancel(r.id)}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {r.status === 'pending' ? 'Withdraw' : 'Cancel'}
              </button>
            )}

            {showReapply && (
              <button
                type="button"
                onClick={() => onReapply(r)}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold text-[var(--accent)] bg-[var(--accent)]/10 hover:bg-[var(--accent)]/20 transition-colors"
              >
                Reapply
              </button>
            )}

            {showCorrect && (
              <button
                type="button"
                disabled={busyId === r.id}
                onClick={() => onCorrect(r)}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold text-amber-600 dark:text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-40 transition-colors"
              >
                Correct / Reverse
              </button>
            )}
          </div>

          {rowError && (rowError.id === r.id || r.mixedLeaveParts?.some((part) => part.id === rowError.id)) && (
            <p className="text-red-500 text-[10px] mt-1 text-right font-medium">{rowError.message}</p>
          )}
        </td>
      )}
    </tr>
  );
}
