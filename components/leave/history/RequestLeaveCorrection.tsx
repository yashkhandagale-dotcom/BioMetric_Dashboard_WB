'use client';

import { useState } from 'react';
import type { LeaveHistoryRow } from './leaveHistoryTypes';

export default function RequestLeaveCorrection({ row, onClose }: { row: LeaveHistoryRow; onClose: () => void }) {
  const [kind, setKind] = useState<'early_return' | 'extra_leave'>('early_return');
  const [endDate, setEndDate] = useState(row.endDate);
  const [days, setDays] = useState(String(Math.max(0, row.totalDays - 1)));
  const [session, setSession] = useState(row.halfDaySession ?? 'AM');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<'ready' | 'saving' | 'sent'>('ready');
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setStatus('saving');
    setError('');
    try {
      const res = await fetch('/api/leave/correction-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: row.id, kind, endDate, totalDays: Number(days), reason, session }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Could not send the correction.');
      setStatus('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the correction.');
      setStatus('ready');
    }
  }

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/60 p-4">
      <form role="dialog" aria-modal="true" aria-label="Request leave correction" onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-5 text-sm">
        <h2 className="font-semibold">Request correction</h2>
        <p>{row.leaveTypeLabel} · {row.startDate} to {row.endDate} · {row.totalDays} days approved</p>
        {status === 'sent' ? <p role="status">Correction requested. Your current approval stays in place until the review is complete.</p> : (
          <>
            <label className="block">What changed?
              <select className="mt-1 block w-full rounded border border-[var(--border)] bg-[var(--bg-card)] p-2"
                value={kind} onChange={(event) => {
                  const next = event.target.value === 'extra_leave' ? 'extra_leave' : 'early_return';
                  setKind(next);
                  setDays(String(next === 'extra_leave' ? row.totalDays + 0.5 : Math.max(0, row.totalDays - 1)));
                }}>
                <option value="early_return">I returned early</option>
                <option value="extra_leave">I took extra leave</option>
              </select>
            </label>
            {Number(days) > 0 && <label className="block">Corrected end date
              <input className="ml-2 rounded border border-[var(--border)] bg-[var(--bg-card)] p-1" type="date"
                required min={row.startDate} value={endDate} onChange={(event) => setEndDate(event.target.value)} />
            </label>}
            <label className="block">Total days taken
              <input className="ml-2 w-24 rounded border border-[var(--border)] bg-[var(--bg-card)] p-1" type="number"
                required min={0} step={0.5} value={days} onChange={(event) => setDays(event.target.value)} />
            </label>
            {Number(days) === 0.5 && <label className="block">Half-day session
              <select className="ml-2 rounded border border-[var(--border)] bg-[var(--bg-card)] p-1"
                value={session} onChange={(event) => setSession(event.target.value)}>
                <option>AM</option><option>PM</option>
              </select>
            </label>}
            <label className="block">Reason
              <textarea required maxLength={1000} className="mt-1 block w-full rounded border border-[var(--border)] bg-[var(--bg-card)] p-2"
                value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
          </>
        )}
        {error && <p role="alert" className="text-rose-600">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={status === 'saving'}>{status === 'sent' ? 'Done' : 'Cancel'}</button>
          {status !== 'sent' && <button type="submit" disabled={status === 'saving'}
            className="rounded-lg bg-[var(--accent)] px-3 py-2 font-semibold text-white disabled:opacity-50">Send request</button>}
        </div>
      </form>
    </div>
  );
}
