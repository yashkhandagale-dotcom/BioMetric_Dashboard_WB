'use client';

import { useState } from 'react';
import { invalidatePayableDays } from '@/lib/payableDaysRevision';

export default function LeaveCorrectionReview({ id, hr, requiresLwpReason = false }: { id: string; hr: boolean; requiresLwpReason?: boolean }) {
  const [verified, setVerified] = useState(false);
  const [note, setNote] = useState('');
  const [declining, setDeclining] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [resultMessage, setResultMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function review(decision: 'approve' | 'apply' | 'decline') {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/leave/correction-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, decision, attendanceVerified: verified, note, rejectionReason }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Could not review correction.');
      if (decision === 'apply') invalidatePayableDays();
      setResultMessage(decision === 'apply' ? 'Correction applied.' : decision === 'approve' ? 'Extra leave approved. Sent to HR for verification.' : 'Correction declined.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not review correction.');
      setBusy(false);
    }
  }

  if (resultMessage) return <p role="status" className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">{resultMessage}</p>;

  return (
    <div className="mt-3 space-y-2 text-sm">
      <p className="text-xs text-[var(--text-muted)]">{hr ? 'Awaiting HR attendance verification' : 'Awaiting manager approval'}</p>
      {hr && <label className="flex items-center gap-2">
        <input type="checkbox" checked={verified} onChange={(event) => setVerified(event.target.checked)} />
        I verified the attendance
      </label>}
      <label className="block">{requiresLwpReason ? 'Reason for marking LWP (visible to employee)' : 'Internal note (optional)'}
        <textarea className="mt-1 block w-full rounded border border-[var(--border)] bg-[var(--bg-surface)] p-2"
          maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      {error && <p className="text-rose-600" role="alert">{error}</p>}
      {declining && <label className="block">Reason for the employee
        <textarea className="mt-1 block w-full rounded border border-[var(--border)] bg-[var(--bg-surface)] p-2"
          maxLength={1000} value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} />
      </label>}
      <div className="flex gap-2">
        {!declining && <button type="button" disabled={busy || (hr && !verified) || (requiresLwpReason && !note.trim())} onClick={() => review(hr ? 'apply' : 'approve')}
          className="rounded bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-50">
          {requiresLwpReason ? 'Apply as LWP' : hr ? 'Apply correction' : 'Approve extra leave'}
        </button>}
        <button type="button" disabled={busy || (declining && !rejectionReason.trim())}
          onClick={() => declining ? void review('decline') : setDeclining(true)}
          className="rounded border border-[var(--border)] px-3 py-1.5">{declining ? 'Confirm decline' : 'Decline'}</button>
        {declining && <button type="button" disabled={busy} onClick={() => setDeclining(false)}>Back</button>}
      </div>
    </div>
  );
}
