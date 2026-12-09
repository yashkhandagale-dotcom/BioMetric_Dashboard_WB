'use client';

import { useState } from 'react';
import { formatOrdinalDate, formatOrdinalDateRange } from '@/lib/dateFormat';

const fieldClass = 'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]';

export default function BulkRegularisationCard({ dates, onSubmitted }: {
  dates: string[];
  onSubmitted: (dates: string[], id: string, note: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(dates.length - 1);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = dates.slice(from, to + 1);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/leave/regularisations/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dates: selected, note }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || 'Could not submit this request.');
        return;
      }
      onSubmitted(selected, result.id, note.trim());
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)]/40 px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-[var(--text-primary)]">{formatOrdinalDateRange(dates[0], dates.at(-1)!)}</p>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">{dates.length} consecutive full-day absences</p>
        </div>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white">
          {open ? 'Close' : 'Request regularisation'}
        </button>
      </div>
      {open && (
        <form onSubmit={submit} className="mt-4 space-y-3 border-t border-[var(--border)] pt-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs text-[var(--text-muted)]">
              <span>From</span>
              <select className={fieldClass} value={from} onChange={e => {
                const next = Number(e.target.value);
                setFrom(next);
                setTo(Math.max(to, next + 1));
              }}>
                {dates.slice(0, -1).map((date, i) => <option key={date} value={i}>{formatOrdinalDate(date)}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-xs text-[var(--text-muted)]">
              <span>To</span>
              <select className={fieldClass} value={to} onChange={e => setTo(Number(e.target.value))}>
                {dates.slice(from + 1).map((date, i) => <option key={date} value={i + from + 1}>{formatOrdinalDate(date)}</option>)}
              </select>
            </label>
          </div>
          <p className="text-xs text-[var(--text-muted)]">{selected.length} dates going to your approver: {selected.map(formatOrdinalDate).join(', ')}</p>
          <label className="block space-y-1 text-xs text-[var(--text-muted)]">
            <span>Reason</span>
            <textarea className={fieldClass} value={note} onChange={e => setNote(e.target.value)} rows={2} required />
          </label>
          {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <button type="submit" disabled={busy || !note.trim()} className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
            {busy ? 'Submitting…' : 'Send request'}
          </button>
        </form>
      )}
    </div>
  );
}
