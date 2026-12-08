'use client';

import { useEffect, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { invalidatePayableDays } from '@/lib/payableDaysRevision';
import type { ScheduledSession } from '@/lib/scheduledWorkCoverage';
import type { RosterRow } from './TeamTabs';

type EventRow = {
  id: string; title: string; event_type: 'meeting' | 'office_trip'; start_date: string;
  end_date: string; session: ScheduledSession; employee_ids: string[]; updated_at: string;
};
const emptyDraft: Omit<EventRow, 'id' | 'updated_at'> = {
  title: '', event_type: 'meeting', start_date: '', end_date: '', session: 'full', employee_ids: [],
};
const inputClass = 'mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-2 text-sm';

export default function ScheduledWorkEvents({ reports }: { reports: RosterRow[] }) {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [draft, setDraft] = useState<(typeof emptyDraft & { id?: string; updated_at?: string }) | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    async function loadEvents() {
      try {
        const response = await fetch('/api/leave/scheduled-work-events', { cache: 'no-store', signal: abort.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Could not load events.');
        if (!abort.signal.aborted) setEvents(body.events);
      } catch (err) {
        if (!abort.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load events.');
      }
    }
    void loadEvents();
    return () => abort.abort();
  }, [open, refresh]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/leave/scheduled-work-events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: draft.id, updatedAt: draft.updated_at, title: draft.title, eventType: draft.event_type,
          from: draft.start_date, to: draft.end_date, session: draft.session, employeeIds: draft.employee_ids,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not save the event.');
      setDraft(null);
      invalidatePayableDays();
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the event.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setError(''); }} className="inline-flex items-center gap-2 font-semibold text-[var(--text-primary)]">
        <CalendarPlus size={18} className="text-[var(--accent)]" aria-hidden="true" /> Scheduled Work Events
      </button>
      {open && (
        <>
          {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error}</p>}
          <button type="button" disabled={saving} onClick={() => { setDraft({ ...emptyDraft }); setSearch(''); setError(''); }} className="block rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Schedule Event</button>
          {draft && (
            <form onSubmit={save} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]/40 p-4">
              <h3 className="text-sm font-semibold">{draft.id ? 'Edit event' : 'Schedule an event'}</h3>
              <div className="grid gap-3 text-xs font-medium sm:grid-cols-2">
                <label>Event name<input required value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={inputClass} /></label>
                <label>Event type<select value={draft.event_type} onChange={(e) => setDraft({ ...draft, event_type: e.target.value as EventRow['event_type'] })} className={inputClass}>
                  <option value="meeting">Scheduled meeting</option><option value="office_trip">Office work trip</option>
                </select></label>
                <label>From<input required type="date" value={draft.start_date} onChange={(e) => {
                  const value = e.target.value;
                  const end = !draft.end_date || draft.end_date < value ? value : draft.end_date;
                  setDraft({ ...draft, start_date: value, end_date: end, session: value === end ? draft.session : 'full' });
                }} className={inputClass} /></label>
                <label>To<input required type="date" min={draft.start_date || undefined} value={draft.end_date} onChange={(e) => setDraft({
                  ...draft, end_date: e.target.value, session: e.target.value === draft.start_date ? draft.session : 'full',
                })} className={inputClass} /></label>
                {draft.start_date && draft.start_date === draft.end_date && (
                  <label>Session<select value={draft.session} onChange={(e) => setDraft({ ...draft, session: e.target.value as ScheduledSession })} className={inputClass}>
                    <option value="full">Full day</option><option value="AM">Half day (AM)</option><option value="PM">Half day (PM)</option>
                  </select></label>
                )}
              </div>
              <fieldset className="space-y-2">
                <legend className="text-xs font-semibold">Employees · {draft.employee_ids.length} selected</legend>
                <input aria-label="Find team members" placeholder="Find team members" value={search} onChange={(e) => setSearch(e.target.value)} className={inputClass} />
                <div className="max-h-40 overflow-y-auto rounded-lg border border-[var(--border)]">
                  {reports.filter((row) => (row.full_name + ' ' + row.employee_code).toLowerCase().includes(search.trim().toLowerCase())).map((row) => (
                    <label key={row.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                      <input type="checkbox" checked={draft.employee_ids.includes(row.id)} onChange={(e) => setDraft({
                        ...draft, employee_ids: e.target.checked ? [...draft.employee_ids, row.id] : draft.employee_ids.filter((id) => id !== row.id),
                      })} />
                      {row.full_name} ({row.employee_code})
                    </label>
                  ))}
                  {draft.employee_ids.filter((id) => !reports.some((row) => row.id === id)).map((id) => (
                    <button key={id} type="button" className="block px-3 py-2 text-xs text-rose-600" onClick={() => setDraft({ ...draft, employee_ids: draft.employee_ids.filter((value) => value !== id) })}>
                      Remove participant who is no longer in your team
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="flex gap-2">
                <button type="submit" disabled={saving || !draft.employee_ids.length} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                  {saving ? 'Saving…' : 'Save event'}
                </button>
                <button type="button" disabled={saving} onClick={() => setDraft(null)} className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold">Cancel</button>
              </div>
            </form>
          )}
          {events === null && !error && <p role="status" className="text-sm text-[var(--text-muted)]">Loading events…</p>}
          {events?.length === 0 && <p className="text-sm text-[var(--text-muted)]">No events scheduled.</p>}
          {!!events?.length && (
            <ul className="max-h-64 divide-y divide-[var(--border)] overflow-y-auto">
              {events.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <p className="font-semibold">{event.title}</p>
                    <p className="text-xs text-[var(--text-muted)]">
                      {event.start_date}{event.end_date !== event.start_date ? ' to ' + event.end_date : ''} · {event.session === 'full' ? 'Full day' : event.session} · {event.employee_ids.length} selected
                    </p>
                  </div>
                  <button type="button" disabled={saving} onClick={() => { setDraft(event); setSearch(''); setError(''); }} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)]">Edit</button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
