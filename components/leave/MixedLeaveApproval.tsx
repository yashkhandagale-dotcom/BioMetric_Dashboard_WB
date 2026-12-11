'use client';

import { useState } from 'react';
import { buildMixedLeaveParts, describeUnpaidSalaryMonths, getMixedLeaveFY, type MixedLeaveSession } from '@/lib/leaveSupabase/mixedLeave';
import { formatFYLabel } from '@/lib/leaveSupabase/fyHelpers';

type UnpaidSelection = '' | 'full' | MixedLeaveSession;
export type MixedLeaveSelection = { reason: string; unpaidDates: { date: string; session: 'full' | MixedLeaveSession }[] };

export default function MixedLeaveApproval({ dates, shortfalls, paidLabel, busy, onBack, onApprove }: {
  dates: string[];
  shortfalls: { year: number; days: number }[];
  paidLabel: string;
  busy: boolean;
  onBack: () => void;
  onApprove: (selection: MixedLeaveSelection) => void;
}) {
  const [selections, setSelections] = useState<Record<string, UnpaidSelection>>({});
  const [reason, setReason] = useState('');
  const unpaidDates = Object.entries(selections).flatMap(([date, session]) => session ? [{ date, session }] : []);
  const parts = buildMixedLeaveParts(dates, new Map(unpaidDates.map(({ date, session }) => [date, session])));
  const unpaid = parts.reduce((sum, part) => sum + (part.unpaid ? part.days : 0), 0);
  const paid = dates.length - unpaid;
  const shortfall = shortfalls.reduce((sum, period) => sum + period.days, 0);
  const ready = shortfalls.every(({ year, days }) =>
    parts.reduce((sum, part) => sum + (part.unpaid && getMixedLeaveFY(part.date) === year ? part.days : 0), 0) === days,
  ) && !!reason.trim();

  return (
    <form className="space-y-3 border-t border-[var(--border-subtle)] pt-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) onApprove({ reason: reason.trim(), unpaidDates });
      }}>
      <p className="font-semibold">Choose {shortfall} unpaid {shortfall === 1 ? 'day' : 'days'}</p>
      {shortfalls.length > 1 && <p className="text-xs text-[var(--text-muted)]">
        {shortfalls.map(({ year, days }) => `${formatFYLabel(year)} · ${days} unpaid`).join(' / ')}
      </p>}
      <div className="max-h-56 space-y-2 overflow-y-auto">
        {dates.map((date) => (
          <label key={date} className="flex items-center justify-between gap-2 text-xs">
            {date}
            <select value={selections[date] ?? ''} disabled={busy}
              onChange={(event) => setSelections({ ...selections, [date]: event.target.value as UnpaidSelection })}
              className="rounded border border-[var(--border)] bg-[var(--bg-surface)] p-1.5">
              <option value="">Paid</option>
              <option value="full">Unpaid full day</option>
              <option value="AM">Unpaid morning</option>
              <option value="PM">Unpaid afternoon</option>
            </select>
          </label>
        ))}
      </div>
      <p aria-live="polite" className="text-xs">{paid} {paidLabel} days · {unpaid} unpaid days</p>
      {unpaid > 0 && <p className="text-xs text-[var(--text-muted)]">{describeUnpaidSalaryMonths(parts)}</p>}
      <label className="block text-xs">Reason for the employee
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={1000}
          className="mt-1 block w-full rounded border border-[var(--border)] bg-[var(--bg-surface)] p-2" />
      </label>
      <div className="flex gap-3">
        <button type="submit" disabled={!ready || busy}
          className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
          {busy ? 'Approving…' : 'Approve paid and unpaid leave'}
        </button>
        <button type="button" onClick={onBack} disabled={busy} className="text-xs">Back</button>
      </div>
    </form>
  );
}
