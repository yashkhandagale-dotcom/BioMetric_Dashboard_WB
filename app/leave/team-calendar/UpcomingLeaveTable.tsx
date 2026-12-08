'use client';

import { useMemo, useState } from 'react';
import { CalendarRange, ChevronDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { formatOrdinalDate, formatOrdinalDateRange } from '@/lib/dateFormat';

export interface UpcomingLeaveEntry {
  id: string;
  employeeId: string;
  name: string;
  office?: string;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  halfDaySession: string | null;
}

const PAGE_SIZE = 8;
const DATE_PREVIEW_COUNT = 2;
const monthFormatter = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const inputClass = 'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]';
const pageButtonClass = 'inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40';

function LeaveDate({ entry }: { entry: UpcomingLeaveEntry }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)]">
      {entry.startDate === entry.endDate
        ? formatOrdinalDate(entry.startDate)
        : formatOrdinalDateRange(entry.startDate, entry.endDate)}
      {entry.isHalfDay && (
        <span className="text-[var(--text-muted)]">· {entry.halfDaySession ? `Half day (${entry.halfDaySession})` : 'Half day'}</span>
      )}
    </span>
  );
}

export default function UpcomingLeaveTable({ entries, showOffice }: {
  entries: UpcomingLeaveEntry[];
  showOffice: boolean;
}) {
  const [search, setSearch] = useState('');
  const [month, setMonth] = useState('');
  const [office, setOffice] = useState('');
  const [page, setPage] = useState(1);

  const months = useMemo(() => [...new Set(entries.map((entry) => entry.startDate.slice(0, 7)))].sort(), [entries]);
  const offices = useMemo(() => [...new Set(entries.flatMap((entry) => entry.office ? [entry.office] : []))].sort(), [entries]);
  const matching = useMemo(() => {
    const term = search.trim().toLowerCase();
    const groups = new Map<string, { employee: UpcomingLeaveEntry; dates: UpcomingLeaveEntry[] }>();
    for (const entry of entries) {
      if (!entry.name.toLowerCase().includes(term) || (month && !entry.startDate.startsWith(month)) || (office && entry.office !== office)) continue;
      const group = groups.get(entry.employeeId);
      if (group) group.dates.push(entry);
      else groups.set(entry.employeeId, { employee: entry, dates: [entry] });
    }
    return Array.from(groups.values(), (group) => ({
      ...group,
      dates: group.dates.sort((a, b) =>
        a.startDate.localeCompare(b.startDate) || (a.halfDaySession ?? '').localeCompare(b.halfDaySession ?? '')),
    }));
  }, [entries, search, month, office]);
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * PAGE_SIZE;

  return (
    <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] shadow-sm">
      <header className="flex items-center gap-3 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-4 sm:px-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent)]/20 bg-[var(--accent)]/10 text-[var(--accent)]">
          <CalendarRange size={18} aria-hidden="true" />
        </span>
        <h2 className="font-semibold tracking-tight text-[var(--text-primary)]">Upcoming approved leave</h2>
      </header>

      {entries.length > 0 && (
        <div className="grid gap-3 border-b border-[var(--border)] px-4 py-3 sm:flex sm:px-5">
          <label className="relative sm:max-w-xs sm:flex-1">
            <span className="sr-only">Search employees</span>
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input type="search" placeholder="Search employees" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} className={`${inputClass} pl-9`} />
          </label>
          <select aria-label="Leave start month" value={month} onChange={(event) => { setMonth(event.target.value); setPage(1); }} className={`${inputClass} sm:w-auto`}>
            <option value="">All start months</option>
            {months.map((value) => <option key={value} value={value}>{monthFormatter.format(new Date(`${value}-01T00:00:00Z`))}</option>)}
          </select>
          {showOffice && offices.length > 1 && (
            <select aria-label="Office" value={office} onChange={(event) => { setOffice(event.target.value); setPage(1); }} className={`${inputClass} sm:w-auto`}>
              <option value="">All offices</option>
              {offices.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          )}
        </div>
      )}

      {matching.length === 0 ? (
        <p role="status" className="px-5 py-8 text-center text-sm text-[var(--text-muted)]">
          {entries.length === 0 ? 'No upcoming approved leave.' : 'No upcoming leave matches these filters.'}
        </p>
      ) : (
        <>
          <table className="w-full table-fixed text-left text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--bg-elevated)]/50 text-xs font-semibold text-[var(--text-muted)]">
              <tr>
                <th scope="col" className="w-[38%] px-4 py-2.5 sm:w-[30%] sm:px-5">Employee</th>
                <th scope="col" className="px-4 py-2.5 sm:px-5">Leave dates</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {matching.slice(start, start + PAGE_SIZE).map(({ employee, dates }) => (
                <tr key={employee.employeeId} className="align-top hover:bg-[var(--bg-elevated)]/50">
                  <th scope="row" className="break-words px-4 py-3 font-semibold text-[var(--text-primary)] sm:px-5">
                    {employee.name}
                    {showOffice && employee.office && <span className="mt-0.5 block text-xs font-normal text-[var(--text-muted)]">{employee.office}</span>}
                  </th>
                  <td className="px-4 py-3 text-[var(--text-primary)] sm:px-5">
                    <div className="flex flex-wrap gap-1.5">
                      {dates.slice(0, DATE_PREVIEW_COUNT).map((entry) => <LeaveDate key={entry.id} entry={entry} />)}
                    </div>
                    {dates.length > DATE_PREVIEW_COUNT && (
                      <details key={dates[0].id} className="group mt-2">
                        <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-[var(--accent)] [&::-webkit-details-marker]:hidden">
                          <ChevronDown size={14} aria-hidden="true" className="group-open:rotate-180" />
                          <span className="group-open:hidden">Show {dates.length - DATE_PREVIEW_COUNT} more</span>
                          <span className="hidden group-open:inline">Show fewer</span>
                        </summary>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {dates.slice(DATE_PREVIEW_COUNT).map((entry) => <LeaveDate key={entry.id} entry={entry} />)}
                        </div>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-3 sm:px-5">
            <p role="status" className="text-xs tabular-nums text-[var(--text-muted)]">
              {start + 1}–{Math.min(start + PAGE_SIZE, matching.length)} of {matching.length} employees
            </p>
            {pages > 1 && (
              <div className="flex gap-2">
                <button type="button" className={pageButtonClass} disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={14} aria-hidden="true" /> Previous</button>
                <button type="button" className={pageButtonClass} disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Next <ChevronRight size={14} aria-hidden="true" /></button>
              </div>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
