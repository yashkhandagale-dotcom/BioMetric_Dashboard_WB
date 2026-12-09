'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  Clock,
  CalendarCheck,
  FileEdit,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Clock3,
  XCircle,
  Inbox,
} from 'lucide-react';
import { formatOrdinalDate, formatOrdinalDateRange, formatOrdinalDateWithWeekday } from '@/lib/dateFormat';
import type { SubmittedAttendanceRequest } from '@/app/api/leave/me/attendance-exceptions/route';
import BulkRegularisationCard from './BulkRegularisationCard';

type UnmarkedException = {
  id: string;
  date: string;
  kind: 'absent' | 'possible_half_day';
  firstPunch: string | null;
  lastPunch: string | null;
  reason: string | null;
};

type Choice = 'missed_punch' | 'half_day' | 'regularise';

const LEAVE_TYPE_OPTIONS: { code: 'SL' | 'CL' | 'PL'; label: string }[] = [
  { code: 'SL', label: 'Sick Leave' },
  { code: 'CL', label: 'Casual Leave' },
  { code: 'PL', label: 'Paid Leave' },
];

const CHOICES: { value: Choice; label: string; icon: typeof Clock }[] = [
  { value: 'missed_punch', label: 'Missed punch', icon: Clock },
  { value: 'half_day', label: 'Actual half day', icon: CalendarCheck },
  { value: 'regularise', label: 'Request regularisation', icon: FileEdit },
];

const PAGE_SIZE = 6;

function attendanceMonth(month: string) {
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00Z`));
}

function ResponseForm({ exception, usedMissedPunches, onSubmitted }: { exception: UnmarkedException; usedMissedPunches: number; onSubmitted: (outcome: 'resolved' | 'review' | 'submitted') => void }) {
  // If there are no punches at all (absent day), "Missed punch" is not an applicable option — only allow Regularisation or Half Day.
  const hasPunches = Boolean(exception.firstPunch || exception.lastPunch);
  const availableChoices = useMemo(() => {
    if (exception.kind === 'absent' || !hasPunches) {
      return CHOICES.filter((c) => c.value !== 'missed_punch');
    }
    return CHOICES;
  }, [exception.kind, hasPunches]);

  const [choice, setChoice] = useState<Choice>('regularise');
  const [note, setNote] = useState('');
  const [leaveTypeCode, setLeaveTypeCode] = useState<'SL' | 'CL' | 'PL'>('SL');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!availableChoices.some((c) => c.value === choice)) {
      setChoice(availableChoices[0].value);
    }
  }, [availableChoices, choice]);

  async function handleSubmit() {
    if (!note.trim()) {
      setError('A note is required, whichever option you choose.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/leave/attendance/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exceptionId: exception.id,
          choice,
          note,
          leaveTypeCode: choice === 'half_day' ? leaveTypeCode : undefined,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? 'Something went wrong — please try again.');
        return;
      }
      onSubmitted(choice === 'missed_punch' ? (body.regularisationId ? 'review' : 'resolved') : 'submitted');
    } catch {
      setError('Could not reach the server. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mt-3 space-y-4 border-t border-[var(--border)] pt-4">
      <div
        className={`grid grid-cols-1 ${
          availableChoices.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'
        } gap-2`}
      >
        {availableChoices.map((opt) => {
          const Icon = opt.icon;
          const active = choice === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => setChoice(opt.value)}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-all ${
                active
                  ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)] ring-1 ring-[var(--accent)]/30'
                  : 'border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--text-muted)]/40 hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              {opt.label}
            </button>
          );
        })}
      </div>

      {choice === 'missed_punch' && (
        <p className="text-xs text-[var(--text-muted)]">
          In {exception.firstPunch || '—'} · Out {exception.lastPunch || '—'}.
          {' '}{Math.min(usedMissedPunches, 3)} of 3 self-resolutions used in {attendanceMonth(exception.date.slice(0, 7))}.
          {' '}{usedMissedPunches < 3 ? 'This can self-resolve.' : 'This will go to your manager for review.'}
        </p>
      )}

      {choice === 'half_day' && (
        <div>
          <label className="text-xs text-[var(--text-muted)] block mb-1.5 font-medium">
            Which leave type should this half day draw from?
          </label>
          <div className="flex flex-wrap gap-1.5">
            {LEAVE_TYPE_OPTIONS.map((o) => (
              <button
                key={o.code}
                type="button"
                onClick={() => setLeaveTypeCode(o.code)}
                className={`text-xs font-medium rounded-full px-3 py-1 border transition-colors ${
                  leaveTypeCode === o.code
                    ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-xs'
                    : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            choice === 'missed_punch'
              ? "e.g. 'Forgot to punch out, left around 6pm as usual.'"
              : choice === 'half_day'
                ? "e.g. 'Left after lunch for a personal appointment.'"
                : "e.g. 'Left early for a client visit, pre-approved by manager over chat.'"
          }
          rows={2}
          className="w-full text-sm bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl px-3 py-2 outline-none transition-shadow focus:ring-2 focus:ring-[var(--accent)]/30 focus:border-[var(--accent)] placeholder:text-[var(--text-muted)]/70"
        />
      </div>

      {error && (
        <p className="flex items-center gap-1.5 text-red-500 text-xs font-medium">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}

      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] text-[var(--text-muted)] leading-snug">
          {choice === 'missed_punch'
            ? 'The first 3 missed punches per calendar month resolve immediately. Further requests go to your manager.'
            : 'Sent to manager & HR for approval. Stays visible in your Pending Requests list below.'}
        </p>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          className="shrink-0 px-4 py-1.5 rounded-xl text-xs font-bold bg-[var(--accent)] hover:bg-[var(--accent)]/90 text-white disabled:opacity-50 transition-colors shadow-sm"
        >
          {submitting ? 'Submitting…' : 'Submit Request'}
        </button>
      </div>
    </div>
  );
}

function ExceptionCard({
  row,
  open,
  onToggle,
  onSubmitted,
  usedMissedPunches,
}: {
  row: UnmarkedException;
  open: boolean;
  onToggle: () => void;
  onSubmitted: (outcome: 'resolved' | 'review' | 'submitted') => void;
  usedMissedPunches: number;
}) {
  const dateFormatted = formatOrdinalDate(row.date);
  const d = new Date(`${row.date}T00:00:00Z`);
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];

  return (
    <div
      className={`bg-[var(--bg-elevated)]/40 border rounded-2xl px-4 py-3.5 transition-all ${
        open ? 'border-[var(--accent)]/50 ring-1 ring-[var(--accent)]/20 shadow-sm' : 'border-[var(--border)] hover:border-[var(--border-strong)]'
      }`}
    >
      <button type="button" onClick={onToggle} className="w-full flex items-center justify-between gap-3 text-left">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-11 w-14 shrink-0 flex-col items-center justify-center rounded-xl bg-amber-500/10 border border-amber-500/20 px-1">
            <span className="text-[9px] font-bold uppercase leading-none text-amber-600 dark:text-amber-400">
              {weekday}
            </span>
            <span className="text-[12px] font-bold leading-none mt-1 text-[var(--text-primary)] whitespace-nowrap">
              {row.date.slice(8, 10)}
            </span>
          </div>
          <div className="min-w-0">
            <p className="text-[var(--text-primary)] font-bold text-sm truncate">{dateFormatted}</p>
            <p className="text-[var(--text-muted)] text-xs mt-0.5 truncate font-medium">
              {row.kind === 'absent' ? 'Full-day absence · no punches' : row.reason || 'Partial punches recorded'}
            </p>
          </div>
        </div>
        <span
          className={`flex items-center gap-1 text-xs font-semibold shrink-0 rounded-xl px-3 py-1.5 border transition-all ${
            open
              ? 'border-[var(--border)] text-[var(--text-muted)] bg-[var(--bg-surface)]'
              : 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-xs'
          }`}
        >
          {open ? 'Close' : 'Review'}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open && <ResponseForm exception={row} usedMissedPunches={usedMissedPunches} onSubmitted={onSubmitted} />}
    </div>
  );
}

function SubmittedRequestCard({ req }: { req: SubmittedAttendanceRequest }) {
  const dateFormatted = req.dates ? formatOrdinalDateRange(req.dates[0], req.dates.at(-1)!) : formatOrdinalDate(req.exceptionDate);
  const choiceLabel =
    req.employeeChoice === 'regularise'
      ? req.dates ? `Regularisation · ${req.dates.length} days` : 'Regularisation Request'
      : req.employeeChoice === 'half_day'
        ? 'Half-Day Leave Request'
        : 'Missed Punch Note';

  const statusBadge = {
    pending: {
      label: 'Pending Approval',
      className: 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300',
      icon: Clock3,
    },
    approved: {
      label: 'Approved',
      className: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
      icon: CheckCircle2,
    },
    resolved: {
      label: 'Resolved',
      className: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
      icon: CheckCircle2,
    },
    rejected: {
      label: 'Rejected',
      className: 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300',
      icon: XCircle,
    },
  }[req.status] ?? {
    label: req.status,
    className: 'bg-slate-500/10 border-slate-500/30 text-slate-700 dark:text-slate-300',
    icon: Clock3,
  };

  const StatusIcon = statusBadge.icon;

  return (
    <div className="bg-[var(--bg-elevated)]/40 border border-[var(--border)] rounded-2xl p-4 space-y-2 shadow-xs">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-[var(--text-primary)]">{dateFormatted}</span>
          <span className="text-[11px] font-semibold text-[var(--accent)] bg-[var(--accent)]/10 px-2.5 py-0.5 rounded-full border border-[var(--accent)]/20">
            {choiceLabel}
          </span>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border ${statusBadge.className}`}
        >
          <StatusIcon size={13} />
          {statusBadge.label}
        </span>
      </div>
      {req.employeeNote && (
        <p className="text-xs text-[var(--text-muted)] italic bg-[var(--bg-surface)]/70 rounded-xl px-3 py-2 border border-[var(--border-subtle)]">
          &ldquo;{req.employeeNote}&rdquo;
        </p>
      )}
      {req.dates && (
        <details className="text-xs text-[var(--text-muted)]">
          <summary className="cursor-pointer font-medium">View requested dates</summary>
          <p className="mt-1">{req.dates.map(formatOrdinalDate).join(', ')}</p>
        </details>
      )}
      {req.decisionNote && <p className="text-xs text-[var(--text-muted)]">Manager’s reason: {req.decisionNote}</p>}
      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]">
        <span>Submitted: {formatOrdinalDate(req.submittedAt)}</span>
        <span>{req.exceptionType === 'absent' ? 'Full-day absence' : 'Partial punch exception'}</span>
      </div>
    </div>
  );
}

function Pagination({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (p: number) => void;
}) {
  if (totalPages <= 1) return null;

  const pages: (number | 'ellipsis')[] = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) {
      pages.push(p);
    } else if (pages[pages.length - 1] !== 'ellipsis') {
      pages.push('ellipsis');
    }
  }

  return (
    <div className="flex items-center justify-center gap-1 pt-1">
      <button
        type="button"
        onClick={() => onChange(page - 1)}
        disabled={page === 1}
        aria-label="Previous page"
        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-muted)] disabled:opacity-40 hover:text-[var(--text-primary)] hover:border-[var(--text-muted)]/40 transition-colors"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>

      {pages.map((p, i) =>
        p === 'ellipsis' ? (
          <span key={`e-${i}`} className="w-7 text-center text-xs text-[var(--text-muted)]">
            …
          </span>
        ) : (
          <button
            key={p}
            type="button"
            onClick={() => onChange(p)}
            className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-semibold transition-colors ${
              p === page
                ? 'bg-[var(--accent)] text-white shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--border)]/40'
            }`}
          >
            {p}
          </button>
        )
      )}

      <button
        type="button"
        onClick={() => onChange(page + 1)}
        disabled={page === totalPages}
        aria-label="Next page"
        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-muted)] disabled:opacity-40 hover:text-[var(--text-primary)] hover:border-[var(--text-muted)]/40 transition-colors"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export default function MyAttendanceExceptions() {
  const [activeTab, setActiveTab] = useState<'needs_action' | 'submitted'>('needs_action');
  const [rows, setRows] = useState<UnmarkedException[]>([]);
  const [bulkGroups, setBulkGroups] = useState<string[][]>([]);
  const [submittedRequests, setSubmittedRequests] = useState<SubmittedAttendanceRequest[]>([]);
  const [month, setMonth] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const [submissionNotice, setSubmissionNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch('/api/leave/me/attendance-exceptions', { signal: request.signal, cache: 'no-store' });
      if (!res.ok) throw new Error('Attendance request failed');
      const body = await res.json();
      if (request.signal.aborted) return;
      setRows(body.exceptions ?? []);
      setBulkGroups(body.bulkGroups ?? []);
      setSubmittedRequests(body.submittedRequests ?? []);
      setLoaded(true);
    } catch {
      if (!request.signal.aborted) setLoadError(true);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => requestRef.current?.abort();
  }, [load]);

  const months = [...new Set([
    ...rows.map(row => row.date.slice(0, 7)),
    ...submittedRequests.flatMap(row => (row.dates ?? [row.exceptionDate]).map(date => date.slice(0, 7))),
  ])].sort().reverse();
  const matchesMonth = (date: string) => !month || date.startsWith(month);
  const groupedDates = new Set(bulkGroups.flat());
  const queue = [
    ...bulkGroups.filter(group => group.some(matchesMonth)).map(dates => ({ date: dates.at(-1)!, dates, row: undefined })),
    ...rows.filter(row => matchesMonth(row.date) && !groupedDates.has(row.date))
      .map(row => ({ date: row.date, dates: undefined, row })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const submitted = submittedRequests.filter(row =>
    (row.dates ?? [row.exceptionDate]).some(matchesMonth)
    && (statusFilter === 'all' || (statusFilter === 'resolved' ? ['approved', 'resolved'].includes(row.status) : row.status === statusFilter))
  ).sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.submittedAt.localeCompare(a.submittedAt));
  const currentListLength = activeTab === 'needs_action' ? queue.length : submitted.length;
  const totalPages = Math.max(1, Math.ceil(currentListLength / PAGE_SIZE));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageStart = (page - 1) * PAGE_SIZE;

  function switchTab(tab: 'needs_action' | 'submitted') {
    setActiveTab(tab);
    setOpenId(null);
    setPage(1);
  }

  const pendingCount = submittedRequests.filter((r) => r.status === 'pending').length;

  function removeDates(dates: string[]) {
    const removed = new Set(dates);
    setRows(previous => previous.filter(item => !removed.has(item.date)));
    setBulkGroups(previous => previous.flatMap(group => {
      const remaining: string[][] = [[]];
      for (const date of group) {
        if (removed.has(date)) remaining.push([]);
        else remaining.at(-1)!.push(date);
      }
      return remaining.filter(dates => dates.length >= 2);
    }));
  }

  function renderException(row: UnmarkedException) {
    return (
      <ExceptionCard key={row.id} row={row} open={openId === row.id}
        usedMissedPunches={submittedRequests.filter(req => req.employeeChoice === 'missed_punch' && req.exceptionDate.slice(0, 7) === row.date.slice(0, 7)).length}
        onToggle={() => setOpenId(openId === row.id ? null : row.id)}
        onSubmitted={outcome => {
          setOpenId(null);
          removeDates([row.date]);
          if (outcome === 'resolved') setSubmissionNotice('Missed punch resolved.');
          else {
            setSubmissionNotice(outcome === 'review' ? 'Missed punch sent to your manager for regularisation.' : 'Attendance request submitted.');
            setStatusFilter('all');
            switchTab('submitted');
          }
          void load();
        }}
      />
    );
  }

  if (loading && !loaded) {
    return (
      <div className="space-y-3">
        <p role="status" className="text-sm text-[var(--text-muted)]">Loading attendance exceptions…</p>
        <div className="h-16 rounded-2xl bg-[var(--bg-elevated)]/60 animate-pulse" />
        <div className="h-16 rounded-2xl bg-[var(--bg-elevated)]/60 animate-pulse" />
        <div className="h-16 rounded-2xl bg-[var(--bg-elevated)]/60 animate-pulse" />
      </div>
    );
  }

  const retryMessage = loadError && (
    <div role="alert" className="flex items-center gap-3 text-sm text-red-600 dark:text-red-400">
      <span>{loaded ? 'Could not refresh attendance.' : 'Could not load attendance.'}</span>
      <button type="button" className="font-semibold underline" onClick={() => void load()}>Retry</button>
    </div>
  );
  if (!loaded) return retryMessage;

  return (
    <div className="space-y-4">
      {loading && <p role="status" className="text-sm text-[var(--text-muted)]">Updating attendance…</p>}
      {retryMessage}
      {submissionNotice && (
        <p role="status" className="text-sm text-[var(--text-primary)]">{submissionNotice}</p>
      )}
      {/* Tab Switcher */}
      <div className="flex items-center gap-2 border-b border-[var(--border)] pb-2">
        <button
          type="button"
          onClick={() => switchTab('needs_action')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'needs_action'
              ? 'bg-[var(--accent)] text-white shadow-sm'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <span>Needs Action</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] ${
              activeTab === 'needs_action'
                ? 'bg-white/20 text-white'
                : rows.length > 0
                  ? 'bg-red-500/20 text-red-600 dark:text-red-400'
                  : 'bg-[var(--border)] text-[var(--text-muted)]'
            }`}
          >
            {rows.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => switchTab('submitted')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'submitted'
              ? 'bg-[var(--accent)] text-white shadow-sm'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <span>Submitted</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] ${
              activeTab === 'submitted'
                ? 'bg-white/20 text-white'
                : pendingCount > 0
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                  : 'bg-[var(--border)] text-[var(--text-muted)]'
            }`}
          >
            {submittedRequests.length}
          </span>
        </button>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="space-y-1 text-xs text-[var(--text-muted)]">
          <span className="block">Attendance month</span>
          <select value={month} onChange={event => { setMonth(event.target.value); setPage(1); setOpenId(null); }}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]">
            <option value="">All months</option>
            {(month && !months.includes(month) ? [month, ...months] : months).map(value => <option key={value} value={value}>{attendanceMonth(value)}</option>)}
          </select>
        </label>
        {activeTab === 'submitted' && (
          <label className="space-y-1 text-xs text-[var(--text-muted)]">
            <span className="block">Status</span>
            <select value={statusFilter} onChange={event => { setStatusFilter(event.target.value); setPage(1); }}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]">
              <option value="all">All statuses</option>
              <option value="pending">Pending review</option>
              <option value="resolved">Resolved or approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </label>
        )}
      </div>

      {activeTab === 'needs_action' ? (
        queue.length === 0 ? (
          <div className="bg-[var(--bg-elevated)]/40 border border-[var(--border)] rounded-2xl p-10 text-center space-y-2">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <p className="text-[var(--text-primary)] text-sm font-bold">{month ? 'No exceptions for this month' : 'All clear!'}</p>
            <p className="text-[var(--text-muted)] text-xs">
              {month ? 'Choose another month to see other unresolved dates.' : 'You have no attendance exceptions waiting for a response.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-[var(--text-muted)] px-1 font-medium">
              Showing {pageStart + 1}–{Math.min(page * PAGE_SIZE, queue.length)} of {queue.length} entries needing a response.
            </p>

            {queue.slice(pageStart, pageStart + PAGE_SIZE).map(item => item.dates ? (
              <div key={item.dates.join(',')} className="space-y-2">
                <BulkRegularisationCard dates={item.dates} onSubmitted={(dates, id, note) => {
                  removeDates(dates);
                  setSubmittedRequests(previous => [{
                    id, exceptionDate: dates[0], exceptionType: 'absent', employeeChoice: 'regularise',
                    employeeNote: note, status: 'pending', submittedAt: new Date().toISOString(), dates,
                  }, ...previous]);
                  setSubmissionNotice(`Sent ${dates.length} days to your approver in one request.`);
                  setStatusFilter('all');
                  switchTab('submitted');
                  void load();
                }} />
                <details className="px-2 text-xs text-[var(--text-muted)]">
                  <summary className="cursor-pointer">Review days individually</summary>
                  <div className="mt-2 space-y-2">{rows.filter(row => item.dates!.includes(row.date)).map(renderException)}</div>
                </details>
              </div>
            ) : item.row && renderException(item.row))}

            <Pagination page={page} totalPages={totalPages} onChange={(p) => setPage(p)} />
          </div>
        )
      ) : submitted.length === 0 ? (
        <div className="bg-[var(--bg-elevated)]/40 border border-[var(--border)] rounded-2xl p-10 text-center space-y-2">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)]/10 text-[var(--accent)]">
            <Inbox className="h-6 w-6" />
          </div>
          <p className="text-[var(--text-primary)] text-sm font-bold">
            {loading ? 'Checking submitted requests…' : 'No matching requests'}
          </p>
          <p className="text-[var(--text-muted)] text-xs">
            {month || statusFilter !== 'all' ? 'Change the month or status to see more requests.' : 'Your submitted attendance requests will appear here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-[var(--text-muted)] px-1 font-medium">
            Showing {pageStart + 1}–{Math.min(page * PAGE_SIZE, submitted.length)} of{' '}
            {submitted.length} request{submitted.length === 1 ? '' : 's'}.
          </p>

          {submitted.slice(pageStart, pageStart + PAGE_SIZE).map((req) => (
            <SubmittedRequestCard key={req.id} req={req} />
          ))}

          <Pagination page={page} totalPages={totalPages} onChange={(p) => setPage(p)} />
        </div>
      )}
    </div>
  );
}
