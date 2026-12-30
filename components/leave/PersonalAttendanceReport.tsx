'use client';

import { KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Calendar,
  CalendarDays,
  CalendarOff,
  CalendarX2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gauge,
  LogOut,
  RotateCcw,
  Search,
  Timer,
  TrendingDown,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { currentMonthKey, monthLabel, shiftMonthKey } from '@/lib/leaveCalendar';
import type { EmployeeAttendanceKPIs } from '@/lib/leaveSupabase/getEmployeeAttendanceKPIs';

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-card)]';

const MONTH_OPTIONS_COUNT = 24;

type MetricCardConfig = {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  tone: 'emerald' | 'blue' | 'rose' | 'amber' | 'orange' | 'neutral';
  statusBadge?: { label: string; icon: React.ComponentType<{ size?: number; className?: string }>; className: string };
  leaveChips?: string[];
};

const TONE_STYLES: Record<
  MetricCardConfig['tone'],
  { card: string; iconWrap: string; value: string }
> = {
  emerald: {
    card: 'border-emerald-500/25 bg-emerald-500/[0.06] dark:bg-emerald-500/10',
    iconWrap: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    value: 'text-emerald-700 dark:text-emerald-300',
  },
  blue: {
    card: 'border-blue-500/25 bg-blue-500/[0.06] dark:bg-blue-500/10',
    iconWrap: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
    value: 'text-blue-700 dark:text-blue-300',
  },
  rose: {
    card: 'border-rose-500/25 bg-rose-500/[0.06] dark:bg-rose-500/10',
    iconWrap: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    value: 'text-rose-700 dark:text-rose-300',
  },
  amber: {
    card: 'border-amber-500/25 bg-amber-500/[0.06] dark:bg-amber-500/10',
    iconWrap: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    value: 'text-amber-700 dark:text-amber-300',
  },
  orange: {
    card: 'border-orange-500/25 bg-orange-500/[0.06] dark:bg-orange-500/10',
    iconWrap: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
    value: 'text-orange-700 dark:text-orange-300',
  },
  neutral: {
    card: 'border-[var(--border)] bg-[var(--bg-surface)]/80',
    iconWrap: 'bg-[var(--bg-elevated)] text-[var(--text-muted)]',
    value: 'text-[var(--text-primary)]',
  },
};

const EMPTY_METRIC_DEFS = [
  { label: 'Attendance Rate', icon: Gauge },
  { label: 'Present Days', icon: UserCheck },
  { label: 'On Leave', icon: CalendarOff },
  { label: 'Unmarked Absent', icon: UserX },
  { label: 'Late Days', icon: Clock },
  { label: 'Early Exits', icon: LogOut },
  { label: 'Productivity Lost', icon: TrendingDown },
  { label: 'Scheduled Days', icon: CalendarDays },
] as const;

export default function PersonalAttendanceReport() {
  const [attendanceRevision, setAttendanceRevision] = useState(0);
  const [monthKey, setMonthKey] = useState(currentMonthKey());
  const [kpis, setKpis] = useState<EmployeeAttendanceKPIs | null>(null);
  const [recordCount, setRecordCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Accessible themed month picker dropdown
  const [pickerOpen, setPickerOpen] = useState(false);
  const [monthQuery, setMonthQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const pickerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const maxMonthKey = currentMonthKey();

  const monthOptions = useMemo(() => {
    const items: { key: string; label: string }[] = [];
    for (let i = 0; i < MONTH_OPTIONS_COUNT; i += 1) {
      const key = shiftMonthKey(maxMonthKey, -i);
      items.push({ key, label: monthLabel(key) });
    }
    if (!items.some((item) => item.key === monthKey)) {
      items.push({ key: monthKey, label: monthLabel(monthKey) });
      items.sort((a, b) => b.key.localeCompare(a.key));
    }
    return items;
  }, [maxMonthKey, monthKey]);

  const filteredMonths = useMemo(() => {
    const q = monthQuery.trim().toLowerCase();
    if (!q) return monthOptions;
    return monthOptions.filter(
      (item) => item.label.toLowerCase().includes(q) || item.key.includes(q)
    );
  }, [monthOptions, monthQuery]);

  useEffect(() => {
    if (!pickerOpen) return;
    const selectedIdx = filteredMonths.findIndex((item) => item.key === monthKey);
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [pickerOpen, filteredMonths, monthKey]);

  useEffect(() => {
    if (!pickerOpen) return;
    const frame = requestAnimationFrame(() => searchInputRef.current?.focus());

    function onClickAway(event: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPickerOpen(false);
      }
    }
    document.addEventListener('mousedown', onClickAway);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('mousedown', onClickAway);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pickerOpen]);

  function selectMonth(nextKey: string) {
    setMonthKey(nextKey);
    setMonthQuery('');
    setPickerOpen(false);
  }

  function handlePickerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((i) => Math.min(filteredMonths.length - 1, i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((i) => Math.max(0, i - 1));
    } else if (event.key === 'Enter' && filteredMonths[highlightedIndex]) {
      event.preventDefault();
      selectMonth(filteredMonths[highlightedIndex].key);
    }
  }

  useEffect(() => {
    // Shared with the employee help panel so personal attendance answers
    // use the same month the employee selected in this report.
    window.localStorage.setItem('leave-assistant-attendance-month', monthKey);
    window.dispatchEvent(new CustomEvent('leave:attendance-month', { detail: { month: monthKey } }));
  }, [monthKey]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/leave/me/attendance?month=${monthKey}`);
        const text = await res.text();
        const data = text ? JSON.parse(text) : {};
        if (!res.ok) {
          if (!cancelled) setError(data.error || `Could not load attendance (${res.status}).`);
          return;
        }
        if (!cancelled) {
          setKpis(data.kpis);
          setRecordCount(data.recordCount ?? 0);
        }
      } catch {
        if (!cancelled) setError('Could not reach the server to load attendance.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [monthKey, attendanceRevision]);

  useEffect(() => {
    function update(event: Event) {
      if ((event as CustomEvent<{ affectsBalance?: boolean }>).detail?.affectsBalance) {
        setAttendanceRevision((value) => value + 1);
      }
    }
    window.addEventListener('leave:changed', update);
    return () => window.removeEventListener('leave:changed', update);
  }, []);

  const metricCards: MetricCardConfig[] = kpis
    ? (() => {
        const lateDays =
          kpis.lateArrivalRate > 0 ? Math.round((kpis.lateArrivalRate / 100) * kpis.presentSampleSize) : 0;
        const earlyExits =
          kpis.earlyExitRate > 0 ? Math.round((kpis.earlyExitRate / 100) * kpis.presentSampleSize) : 0;
        const onLeaveTotal =
          kpis.approvedLeaveDays ??
          (kpis.plannedLeaveCount || 0) +
            (kpis.casualLeaveCount || 0) +
            (kpis.sickLeaveCount || 0) +
            (kpis.halfDayCount || 0) * 0.5;
        const leaveChips = [
          kpis.sickLeaveCount ? `${kpis.sickLeaveCount} Sick` : null,
          kpis.casualLeaveCount ? `${kpis.casualLeaveCount} Casual` : null,
          kpis.plannedLeaveCount ? `${kpis.plannedLeaveCount} Planned` : null,
          kpis.halfDayCount ? `${(kpis.halfDayCount * 0.5).toFixed(1)} Half Day` : null,
        ].filter((chip): chip is string => Boolean(chip));

        return [
          {
            label: 'Attendance Rate',
            value: `${kpis.attendanceRate.toFixed(1)}%`,
            sub: kpis.scheduledDays > 0 ? `of ${kpis.scheduledDays} scheduled days` : 'No scheduled days',
            icon: Gauge,
            tone: 'emerald',
          },
          {
            label: 'Present Days',
            value: kpis.presentDays.toFixed(1),
            sub: `${kpis.presentSampleSize} day${kpis.presentSampleSize === 1 ? '' : 's'} worked`,
            icon: UserCheck,
            tone: 'emerald',
          },
          {
            label: 'On Leave',
            value: onLeaveTotal.toFixed(1),
            sub: leaveChips.length === 0 ? 'Approved leaves' : undefined,
            leaveChips,
            icon: CalendarOff,
            tone: 'blue',
          },
          {
            label: 'Unmarked Absent',
            value: kpis.absentDays,
            sub: kpis.absentDays > 0 ? 'Unapproved absences' : 'All days accounted for',
            icon: UserX,
            tone: kpis.absentDays > 0 ? 'rose' : 'neutral',
            statusBadge:
              kpis.absentDays > 0
                ? {
                    label: 'Review',
                    icon: AlertCircle,
                    className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
                  }
                : {
                    label: 'Clear',
                    icon: CheckCircle2,
                    className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
                  },
          },
          {
            label: 'Late Days',
            value: lateDays,
            sub: kpis.lateArrivalRate > 0 ? `${kpis.lateArrivalRate.toFixed(0)}% of present` : 'None',
            icon: Clock,
            tone: lateDays > 0 ? 'amber' : 'neutral',
          },
          {
            label: 'Early Exits',
            value: earlyExits,
            sub: kpis.earlyExitRate > 0 ? `${kpis.earlyExitRate.toFixed(0)}% of present` : 'None',
            icon: LogOut,
            tone: earlyExits > 0 ? 'amber' : 'neutral',
          },
          {
            label: 'Productivity Lost',
            value: `${kpis.productivityLost.toFixed(1)}%`,
            sub: 'Shift shortfall',
            icon: TrendingDown,
            tone: kpis.productivityLost > 0 ? 'orange' : 'neutral',
          },
          {
            label: 'Scheduled Days',
            value: kpis.scheduledDays,
            sub: 'Working days in month',
            icon: CalendarDays,
            tone: 'neutral',
          },
        ];
      })()
    : [];

  return (
    <section
      aria-label="Personal attendance summary"
      className="space-y-4 rounded-2xl border border-[var(--border)] p-4 shadow-[var(--shadow-card)] sm:p-5"
      style={{
        background: 'linear-gradient(160deg, var(--bg-card) 0%, var(--bg-elevated) 100%)',
      }}
    >
      {/* ── Header & Month Selector ─────────────────────────────── */}
      <div className="flex flex-col justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent)]/20 bg-[var(--accent-subtle)] text-[var(--accent)]">
            <Calendar size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight text-[var(--text-primary)]">
              Attendance Summary
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Biometric activity &amp; hours for{' '}
              <span className="font-semibold text-[var(--text-primary)]">{monthLabel(monthKey)}</span>
            </p>
          </div>
        </div>

        {/* Month stepper + searchable themed dropdown */}
        <div ref={pickerRef} className="relative flex w-full items-center justify-between gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-1 shadow-inner sm:w-auto sm:justify-start">
          <button
            type="button"
            onClick={() => setMonthKey((m) => shiftMonthKey(m, -1))}
            aria-label="Previous month"
            title="Previous month"
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] motion-reduce:transition-none sm:h-9 sm:w-9 ${FOCUS_RING}`}
          >
            <ChevronLeft size={17} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={pickerOpen}
            aria-label={`Select month, currently ${monthLabel(monthKey)}`}
            title="Choose month"
            className={`flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-bold text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-elevated)] motion-reduce:transition-none sm:min-h-[36px] sm:min-w-[144px] sm:flex-none ${FOCUS_RING}`}
          >
            <span className="truncate">{monthLabel(monthKey)}</span>
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={`shrink-0 text-[var(--text-muted)] transition-transform duration-150 motion-reduce:transition-none ${
                pickerOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => setMonthKey((m) => shiftMonthKey(m, 1))}
            disabled={monthKey >= maxMonthKey}
            aria-label="Next month"
            title="Next month"
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)] motion-reduce:transition-none sm:h-9 sm:w-9 ${FOCUS_RING}`}
          >
            <ChevronRight size={17} aria-hidden="true" />
          </button>

          {/* Dropdown (desktop) / bottom sheet (mobile) */}
          {pickerOpen && (
            <>
              <button
                type="button"
                aria-label="Close month selector"
                onClick={() => setPickerOpen(false)}
                className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px] sm:hidden"
              />
              <div
                onKeyDown={handlePickerKeyDown}
                role="dialog"
                aria-label="Select attendance month"
                className="fixed inset-x-0 bottom-0 z-50 flex max-h-[75dvh] flex-col overflow-hidden rounded-t-2xl border-t border-[var(--border)] bg-[var(--bg-card)] shadow-[var(--shadow-elevation)] sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:max-h-80 sm:w-64 sm:rounded-2xl sm:border"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2.5 sm:hidden">
                  <p className="text-sm font-bold text-[var(--text-primary)]">Select Month</p>
                  <button
                    type="button"
                    onClick={() => setPickerOpen(false)}
                    aria-label="Close month selector"
                    className={`flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${FOCUS_RING}`}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>

                <div className="border-b border-[var(--border-subtle)] p-2">
                  <div className="relative flex items-center">
                    <Search
                      size={14}
                      aria-hidden="true"
                      className="pointer-events-none absolute left-2.5 text-[var(--text-muted)]"
                    />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={monthQuery}
                      onChange={(e) => setMonthQuery(e.target.value)}
                      placeholder="Search months…"
                      aria-label="Search months"
                      className={`h-10 w-full rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] pl-8 pr-8 text-xs font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]/60 sm:h-9 ${FOCUS_RING}`}
                    />
                    {monthQuery && (
                      <button
                        type="button"
                        onClick={() => setMonthQuery('')}
                        aria-label="Clear month search"
                        className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <ul
                  role="listbox"
                  aria-label="Available months"
                  className="scroll-thin flex-1 space-y-0.5 overflow-y-auto p-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-1.5"
                >
                  {filteredMonths.length === 0 ? (
                    <li className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
                      No months match &ldquo;{monthQuery}&rdquo;.
                    </li>
                  ) : (
                    filteredMonths.map((item, idx) => {
                      const selected = item.key === monthKey;
                      const highlighted = idx === highlightedIndex;
                      return (
                        <li key={item.key} role="option" aria-selected={selected}>
                          <button
                            type="button"
                            onClick={() => selectMonth(item.key)}
                            onMouseEnter={() => setHighlightedIndex(idx)}
                            className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors duration-100 motion-reduce:transition-none sm:min-h-[36px] ${
                              selected
                                ? 'bg-[var(--accent-subtle)] text-[var(--accent)]'
                                : highlighted
                                ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                                : 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                            } ${FOCUS_RING}`}
                          >
                            <span>{item.label}</span>
                            {selected && <Check size={14} aria-hidden="true" className="shrink-0" />}
                          </button>
                        </li>
                      );
                    })
                  )}
                </ul>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Error Banner ────────────────────────────────────────── */}
      {error && (
        <div
          role="alert"
          className="flex flex-col gap-2.5 rounded-xl border border-red-500/30 bg-red-50 px-3.5 py-3 text-xs text-red-800 dark:bg-red-500/15 dark:text-red-200 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
            <p className="font-medium leading-relaxed">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => setAttendanceRevision((v) => v + 1)}
            className={`inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-red-500/30 bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-500/10 dark:text-red-300 sm:self-center ${FOCUS_RING}`}
          >
            <RotateCcw size={13} aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* ── Loading Skeleton ────────────────────────────────────── */}
      {loading ? (
        <div role="status" aria-label="Loading attendance summary" className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="h-24 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 motion-safe:animate-pulse"
              />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {Array.from({ length: 2 }).map((_, i) => (
              <div
                key={i}
                className="h-24 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 motion-safe:animate-pulse"
              />
            ))}
          </div>
        </div>
      ) : !kpis || recordCount === 0 ? (
        /* ── Empty State ───────────────────────────────────────── */
        <div className="space-y-3">
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-surface)]/70 px-4 py-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-muted)]">
              <CalendarX2 size={22} aria-hidden="true" />
            </div>
            <p className="mt-1 text-sm font-bold text-[var(--text-primary)]">
              No attendance data for {monthLabel(monthKey)}
            </p>
            <p className="max-w-sm text-xs text-[var(--text-muted)]">
              Attendance metrics will appear here once biometric records are uploaded for this month.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 lg:grid-cols-4">
            {EMPTY_METRIC_DEFS.map(({ label, icon: Icon }) => (
              <div
                key={label}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">{label}</p>
                  <Icon size={14} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]/60" />
                </div>
                <p className="mt-1.5 text-lg font-bold text-[var(--text-muted)]/60">—</p>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {[
              { label: 'Actual Hours / Day', icon: Timer },
              { label: 'Effective Hours / Day', icon: Briefcase },
            ].map(({ label, icon: Icon }) => (
              <div
                key={label}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">{label}</p>
                  <Icon size={15} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]/60" />
                </div>
                <p className="mt-1.5 text-xl font-bold text-[var(--text-muted)]/60">—</p>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* ── Populated KPI Summary ─────────────────────────────── */
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 lg:grid-cols-4">
            {metricCards.map(({ label, value, sub, icon: Icon, tone, statusBadge, leaveChips }) => {
              const style = TONE_STYLES[tone];
              const StatusIcon = statusBadge?.icon;
              return (
                <div
                  key={label}
                  className={`flex flex-col justify-between gap-2 rounded-xl border p-3.5 transition-shadow duration-150 hover:shadow-[var(--shadow-card)] motion-reduce:transition-none ${style.card}`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] leading-snug">
                        {label}
                      </p>
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${style.iconWrap}`}
                        aria-hidden="true"
                      >
                        <Icon size={14} />
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <p className={`text-xl font-extrabold tabular-nums leading-tight ${style.value}`}>
                        {value}
                      </p>
                      {statusBadge && StatusIcon && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadge.className}`}
                        >
                          <StatusIcon size={11} aria-hidden="true" />
                          {statusBadge.label}
                        </span>
                      )}
                    </div>
                  </div>

                  {leaveChips && leaveChips.length > 0 ? (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {leaveChips.map((chip) => (
                        <span
                          key={chip}
                          className="inline-flex items-center rounded-md border border-blue-500/20 bg-[var(--bg-card)]/80 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-primary)]"
                        >
                          {chip}
                        </span>
                      ))}
                    </div>
                  ) : sub ? (
                    <p className="text-[11px] font-medium text-[var(--text-muted)] leading-snug">{sub}</p>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* Actual & Effective Hours */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)] transition-all duration-150 hover:border-[var(--accent)]/40 motion-reduce:transition-none">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Actual Hours / Day
                  </p>
                  <p className="mt-1.5 text-2xl font-black tabular-nums leading-none text-[var(--accent)]">
                    {kpis.avgActualHoursPerDay.toFixed(1)}
                    <span className="ml-1.5 text-xs font-semibold text-[var(--text-muted)]">hours</span>
                  </p>
                </div>
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--accent)]/20 bg-[var(--accent-subtle)] text-[var(--accent)]"
                  aria-hidden="true"
                >
                  <Timer size={18} />
                </span>
              </div>
              <p className="mt-2 text-[11px] font-medium text-[var(--text-muted)]">
                Raw punch duration (lunch included)
              </p>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-card)] transition-all duration-150 hover:border-[var(--primary)]/40 motion-reduce:transition-none">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Effective Hours / Day
                  </p>
                  <p className="mt-1.5 text-2xl font-black tabular-nums leading-none text-[var(--primary)]">
                    {kpis.avgEffectiveHoursPerDay.toFixed(1)}
                    <span className="ml-1.5 text-xs font-semibold text-[var(--text-muted)]">hours</span>
                  </p>
                </div>
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--primary)]/20 bg-[var(--primary-subtle)] text-[var(--primary)]"
                  aria-hidden="true"
                >
                  <Briefcase size={18} />
                </span>
              </div>
              <p className="mt-2 text-[11px] font-medium text-[var(--text-muted)]">
                Net work hours (standard lunch deducted)
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
