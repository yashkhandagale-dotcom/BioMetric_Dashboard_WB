'use client';

import { useState } from 'react';
import { invalidatePayableDays } from '@/lib/payableDaysRevision';

export default function ConfirmAdvancePlButton({ id }: { id: string }) {
  const [resultMessage, setResultMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/leave/approvals/${id}/confirm-advance-pl`, { method: 'POST' });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Could not confirm paid leave.');
      invalidatePayableDays();
      setResultMessage('Paid leave confirmed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm paid leave.');
      setBusy(false);
    }
  }

  if (resultMessage) return <p role="status" className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">{resultMessage}</p>;

  return (
    <div className="mt-3 space-y-1">
      <button type="button" disabled={busy} onClick={() => void confirm()}
        className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
        {busy ? 'Confirming…' : 'Confirm using available PL'}
      </button>
      {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
    </div>
  );
}
