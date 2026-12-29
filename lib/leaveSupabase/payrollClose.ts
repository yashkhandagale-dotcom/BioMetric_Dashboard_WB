import type { SupabaseClient } from '@supabase/supabase-js';
import { getLwpDaysForEmployees } from './lwpDayCount';
import { reconcile, type Ledger } from '../payrollLedger';

// Every close advances the last accounted value for each original cycle.
// A later correction is compared with that value, never with an export.
export async function reviewLedger(db: SupabaseClient, previous: Ledger, joining: Map<string, string>) {
  const ledger: Ledger = {};
  for (const [origin, entries] of Object.entries(previous)) {
    const end = origin.slice(0, 8) + '24';
    const first = new Date(origin);
    first.setUTCMonth(first.getUTCMonth() - 1, 25);
    const start = first.toISOString().slice(0, 10);
    ledger[origin] = {};
    const ids = Object.keys(entries);
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      const sources = new Map<string, string[]>();
      const { countMap, error } = await getLwpDaysForEmployees(db, batch, start, end, joining, sources);
      if (error) throw new Error('Could not verify prior LWP.');
      for (const id of batch) {
        ledger[origin][id] = { days: countMap.get(id) ?? 0, dates: sources.get(id) ?? [] };
      }
    }
  }
  return { ledger, changes: reconcile(previous, ledger) };
}
