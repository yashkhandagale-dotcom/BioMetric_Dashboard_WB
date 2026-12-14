'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LeaveBalanceBreakdown } from '@/lib/leaveSupabase/getEmployeeBalances';
import LeaveBalanceCards from './LeaveBalanceCards';
import LeaveHistoryTable, { type LeaveHistoryRow } from './LeaveHistoryTable';

type BalanceData = { balances: LeaveBalanceBreakdown[]; paidLeaveLock: string | null; unavailable: boolean };

function useLeaveSection<T>(initialData: T, load: () => Promise<T>, balanceOnly = false) {
  const [updated, setUpdated] = useState<{ initial: T; data: T } | null>(null);
  const [error, setError] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const data = await load();
      if (request === sequence.current) {
        setUpdated({ initial: initialData, data });
        setError(false);
      }
    } catch {
      if (request === sequence.current) setError(true);
    }
  }, [initialData, load]);

  useEffect(() => {
    function onChanged(event: Event) {
      if (!balanceOnly || (event as CustomEvent<{ affectsBalance?: boolean }>).detail?.affectsBalance) void refresh();
    }
    window.addEventListener('leave:changed', onChanged);
    return () => {
      sequence.current++;
      window.removeEventListener('leave:changed', onChanged);
    };
  }, [balanceOnly, refresh]);

  return { data: updated && updated.initial === initialData ? updated.data : initialData, error, refresh };
}

export function MyLeaveHistorySection({ initialRows, load }: {
  initialRows: LeaveHistoryRow[] | null;
  load: () => Promise<LeaveHistoryRow[]>;
}) {
  const { data: rows, error, refresh } = useLeaveSection(initialRows, load);
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-bold text-[var(--text-primary)] tracking-tight">My Leave History</h2>
        {rows && <p className="mt-0.5 text-xs text-[var(--text-muted)]">{rows.length} record{rows.length === 1 ? '' : 's'} found</p>}
      </div>
      {(error || !rows) && <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">
        Could not reload leave history. <button type="button" className="underline" onClick={() => void refresh()}>Retry</button>
      </p>}
      {rows && <LeaveHistoryTable rows={rows} showActions onChanged={() => {
        window.dispatchEvent(new CustomEvent('leave:changed', { detail: { affectsBalance: true } }));
      }} />}
    </div>
  );
}

export function MyLeaveBalanceSection({ initialData, load }: { initialData: BalanceData; load: () => Promise<BalanceData> }) {
  const { data, error, refresh } = useLeaveSection(initialData, load, true);
  return (
    <>
      {data.paidLeaveLock && <p className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">{data.paidLeaveLock}</p>}
      {(error || data.unavailable) && <p role="alert" className="mb-3 text-sm text-amber-700 dark:text-amber-300">
        Could not verify all leave totals for this leave year. <button type="button" className="underline" onClick={() => void refresh()}>Retry</button>
      </p>}
      <LeaveBalanceCards balances={data.balances} />
    </>
  );
}
