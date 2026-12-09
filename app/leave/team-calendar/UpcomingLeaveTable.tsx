'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Building2,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Search,
  SearchX,
  X,
} from 'lucide-react';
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
const pageButtonClass =
  'inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] shadow-sm transition-colors hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 disabled:opacity-40 disabled:shadow-none';

const AVATAR_TONES = [
  'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25',
  'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
  'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25',
  'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/25',
];

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function avatarTone(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

/* ---------- custom dropdown ---------- */

type DropdownOption = { value: string; label: string };

function Dropdown({ label, value, options, onChange, icon: Icon }: {
  label: string;
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  icon: typeof CalendarDays;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const uid = useId();
  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value));
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  function openMenu() {
    setActive(selectedIndex);
    setOpen(true);
  }

  function choose(index: number) {
    onChange(options[index].value);
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); break;
      case 'ArrowUp': e.preventDefault(); setActive((i) => Math.max(0, i - 1)); break;
      case 'Home': e.preventDefault(); setActive(0); break;
      case 'End': e.preventDefault(); setActive(options.length - 1); break;
      case 'Enter':
      case ' ': e.preventDefault(); choose(active); break;
      case 'Escape': e.preventDefault(); setOpen(false); break;
      case 'Tab': setOpen(false); break;
    }
  }

  return (
    <div ref={rootRef} className="relative sm:w-auto">
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${uid}-list`}
        aria-activedescendant={open ? `${uid}-opt-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
        className={`flex w-full items-center gap-2.5 rounded-xl border bg-[var(--bg-surface)] px-3 py-2 text-left text-sm shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/30 sm:min-w-[12.5rem] ${
          open ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/20' : 'border-[var(--border)] hover:border-[var(--text-muted)]/40'
        }`}
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent)]/10 text-[var(--accent)]">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">{selected?.label}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={`${uid}-list`}
          role="listbox"
          aria-label={label}
          className="ult-reveal absolute left-0 top-full z-30 mt-2 max-h-64 w-full min-w-[13rem] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-1.5 shadow-xl ring-1 ring-black/5"
        >
          {options.map((o, i) => {
            const isSelected = o.value === value;
            return (
              <li
                key={o.value || 'all'}
                id={`${uid}-opt-${i}`}
                data-index={i}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(i)}
                className={`flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors ${
                  i === active ? 'bg-[var(--bg-elevated)]' : ''
                } ${isSelected ? 'font-semibold text-[var(--accent)]' : 'text-[var(--text-primary)]'}`}
              >
                <span className="flex-1 truncate">{o.label}</span>
                {isSelected && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ---------- date chip ---------- */

function LeaveDate({ entry }: { entry: UpcomingLeaveEntry }) {
  return (
    <span
      className={`inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium ${
        entry.isHalfDay
          ? 'border-[var(--accent)]/25 bg-[var(--accent)]/[0.07] text-[var(--text-primary)]'
          : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
      }`}
    >
      <CalendarDays size={12} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
      {entry.startDate === entry.endDate
        ? formatOrdinalDate(entry.startDate)
        : formatOrdinalDateRange(entry.startDate, entry.endDate)}
      {entry.isHalfDay && (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
          <Clock3 size={9} aria-hidden="true" />
          {entry.halfDaySession ? `Half day (${entry.halfDaySession})` : 'Half day'}
        </span>
      )}
    </span>
  );
}

/* ---------- main ---------- */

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
  const hasFilters = Boolean(search.trim() || month || office);

  return (
    <section
      aria-label="Upcoming approved leave"
      className="rounded-3xl border border-[var(--border)] bg-[var(--bg-card)] shadow-sm"
    >
      <style>{`
        @keyframes ult-reveal { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }
        .ult-reveal { animation: ult-reveal .2s ease-out both; }
        @media (prefers-reduced-motion: reduce) { .ult-reveal { animation: none; } }
      `}</style>

      <header className="flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-t-3xl border-b border-[var(--border)] bg-gradient-to-br from-[var(--accent)]/[0.08] via-transparent to-transparent px-5 py-5 sm:px-6">
        <div className="flex min-w-0 items-center gap-3.5">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent)] text-white shadow-sm">
            <CalendarRange size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight text-[var(--text-primary)]">Upcoming approved leave</h2>
            <p className="mt-0.5 text-sm text-[var(--text-muted)]">Grouped by employee, soonest first.</p>
          </div>
        </div>
        {entries.length > 0 && (
          <span className="rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold tabular-nums text-[var(--text-primary)] shadow-sm">
            {entries.length} {entries.length === 1 ? 'leave' : 'leaves'}
          </span>
        )}
      </header>

      {entries.length > 0 && (
        <div className="relative z-20 flex flex-col gap-3 border-b border-[var(--border)] bg-[var(--bg-elevated)]/40 px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:px-6">
          <label className="relative sm:max-w-xs sm:flex-1">
            <span className="sr-only">Search employees</span>
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="search"
              placeholder="Search employees"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] py-2.5 pl-10 pr-9 text-sm text-[var(--text-primary)] shadow-sm outline-none transition-shadow placeholder:text-[var(--text-muted)]/70 focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25 [&::-webkit-search-cancel-button]:hidden"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => { setSearch(''); setPage(1); }}
                className="absolute right-2.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--border)]/70 text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </label>
          <Dropdown
            label="Leave start month"
            icon={CalendarDays}
            value={month}
            onChange={(v) => { setMonth(v); setPage(1); }}
            options={[
              { value: '', label: 'All start months' },
              ...months.map((value) => ({ value, label: monthFormatter.format(new Date(`${value}-01T00:00:00Z`)) })),
            ]}
          />
          {showOffice && offices.length > 1 && (
            <Dropdown
              label="Office"
              icon={Building2}
              value={office}
              onChange={(v) => { setOffice(v); setPage(1); }}
              options={[{ value: '', label: 'All offices' }, ...offices.map((value) => ({ value, label: value }))]}
            />
          )}
          {hasFilters && (
            <button
              type="button"
              onClick={() => { setSearch(''); setMonth(''); setOffice(''); setPage(1); }}
              className="self-start text-xs font-semibold text-[var(--accent)] hover:underline sm:self-center"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {matching.length === 0 ? (
        <div role="status" className="px-6 py-14 text-center">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[var(--accent)]/10 text-[var(--accent)]">
            {entries.length === 0 ? <CalendarRange size={26} aria-hidden="true" /> : <SearchX size={26} aria-hidden="true" />}
          </div>
          <p className="mt-4 text-sm font-bold text-[var(--text-primary)]">
            {entries.length === 0 ? 'No upcoming approved leave.' : 'No upcoming leave matches these filters.'}
          </p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-[var(--text-muted)]">
            {entries.length === 0 ? 'Approved time off will show up here as soon as it is booked.' : 'Try a different name, month or office.'}
          </p>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-[var(--border)]">
            {matching.slice(start, start + PAGE_SIZE).map(({ employee, dates }) => (
              <li key={employee.employeeId} className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-[var(--bg-elevated)]/40 sm:flex-row sm:gap-6 sm:px-6">
                <div className="flex shrink-0 items-center gap-3.5 sm:w-[17rem]">
                  <div
                    aria-hidden="true"
                    className={`flex size-11 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${avatarTone(employee.name)}`}
                  >
                    {initials(employee.name)}
                  </div>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-[var(--text-primary)]">{employee.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]">
                      {showOffice && employee.office && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 font-medium">
                          <Building2 size={10} aria-hidden="true" />
                          {employee.office}
                        </span>
                      )}
                      <span>{dates.length} {dates.length === 1 ? 'leave' : 'leaves'}</span>
                    </p>
                  </div>
                </div>

                <div className="min-w-0 flex-1 sm:pt-0.5">
                  <div className="flex flex-wrap gap-2">
                    {dates.slice(0, DATE_PREVIEW_COUNT).map((entry) => <LeaveDate key={entry.id} entry={entry} />)}
                  </div>
                  {dates.length > DATE_PREVIEW_COUNT && (
                    <details key={dates[0].id} className="group mt-2.5">
                      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-full bg-[var(--accent)]/10 px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/15 [&::-webkit-details-marker]:hidden">
                        <ChevronDown size={14} aria-hidden="true" className="transition-transform group-open:rotate-180" />
                        <span className="group-open:hidden">Show {dates.length - DATE_PREVIEW_COUNT} more</span>
                        <span className="hidden group-open:inline">Show fewer</span>
                      </summary>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {dates.slice(DATE_PREVIEW_COUNT).map((entry) => <LeaveDate key={entry.id} entry={entry} />)}
                      </div>
                    </details>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <footer className="flex flex-wrap items-center justify-between gap-2 rounded-b-3xl border-t border-[var(--border)] bg-[var(--bg-elevated)]/30 px-4 py-3.5 sm:px-6">
            <p role="status" className="text-xs tabular-nums text-[var(--text-muted)]">
              {start + 1}–{Math.min(start + PAGE_SIZE, matching.length)} of {matching.length} employees
            </p>
            {pages > 1 && (
              <div className="flex items-center gap-2">
                <span className="mr-1 text-xs tabular-nums text-[var(--text-muted)]">Page {currentPage} of {pages}</span>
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