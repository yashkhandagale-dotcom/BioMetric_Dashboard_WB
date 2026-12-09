'use client';

import { useEffect, useState, useCallback, useMemo, useRef, useId } from 'react';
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
  LogIn,
  LogOut,
  CalendarX2,
  Sparkles,
  Quote,
  Send,
  Loader2,
  CalendarDays,
  ListFilter,
  Check,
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

const CHOICES: { value: Choice; label: string; hint: string; icon: typeof Clock }[] = [
  { value: 'missed_punch', label: 'Missed punch', hint: 'I worked, but forgot to punch', icon: Clock },
  { value: 'half_day', label: 'Actual half day', hint: 'Deduct from my leave balance', icon: CalendarCheck },
  { value: 'regularise', label: 'Request regularisation', hint: 'Ask my manager to approve', icon: FileEdit },
];

const PAGE_SIZE = 6;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function attendanceMonth(month: string) {
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00Z`));
}

/* ---------- small shared bits ---------- */

function Styles() {
  return (
    <style>{`
      @keyframes ax-reveal { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }
      .ax-reveal { animation: ax-reveal .22s ease-out both; }
      @media (prefers-reduced-motion: reduce) { .ax-reveal { animation: none; } }
    `}</style>
  );
}

function DateLeaf({ date, tone }: { date: string; tone: 'rose' | 'amber' }) {
  const d = new Date(`${date}T00:00:00Z`);
  const band = tone === 'rose' ? 'bg-rose-500' : 'bg-amber-500';
  const edge = tone === 'rose' ? 'border-rose-500/30' : 'border-amber-500/30';
  return (
    <div
      aria-hidden="true"
      className={`flex h-[4.25rem] w-14 shrink-0 flex-col overflow-hidden rounded-xl border bg-[var(--bg-surface)] shadow-sm ${edge}`}
    >
      <span className={`py-0.5 text-center text-[10px] font-semibold tracking-wide text-white ${band}`}>
        {MONTHS_SHORT[d.getUTCMonth()]}
      </span>
      <span className="flex flex-1 flex-col items-center justify-center">
        <span className="text-xl font-bold leading-none tabular-nums text-[var(--text-primary)]">{date.slice(8, 10)}</span>
        <span className="mt-0.5 text-[10px] font-medium text-[var(--text-muted)]">{WEEKDAYS[d.getUTCDay()]}</span>
      </span>
    </div>
  );
}

function PunchChip({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string | null }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums ${
        value
          ? 'border-[var(--border)] bg-[var(--bg-elevated)]/60 text-[var(--text-primary)]'
          : 'border-dashed border-[var(--border)] text-[var(--text-muted)]'
      }`}
    >
      <Icon className="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
      {label} {value || 'missing'}
    </span>
  );
}

function UsageMeter({ used }: { used: number }) {
  const filled = Math.min(used, 3);
  return (
    <span className="inline-flex items-center gap-1" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={`h-1.5 w-6 rounded-full ${i < filled ? 'bg-[var(--accent)]' : 'bg-[var(--border)]'}`}
        />
      ))}
    </span>
  );
}

/* ---------- response form ---------- */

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

  const canSelfResolve = usedMissedPunches < 3;

  return (
    <div className="ax-reveal mt-4 space-y-5 border-t border-dashed border-[var(--border)] pt-5">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-xs font-semibold text-[var(--text-muted)]">What happened on this day?</legend>
        <div className={`grid grid-cols-1 gap-2 ${availableChoices.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
          {availableChoices.map((opt) => {
            const Icon = opt.icon;
            const active = choice === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => setChoice(opt.value)}
                className={`group relative flex items-start gap-3 rounded-xl border p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent)]/[0.07] shadow-sm ring-1 ring-[var(--accent)]/25'
                    : 'border-[var(--border)] bg-[var(--bg-surface)] hover:border-[var(--text-muted)]/40 hover:bg-[var(--bg-elevated)]/50'
                }`}
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    active ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className={`block text-[13px] font-semibold ${active ? 'text-[var(--text-primary)]' : 'text-[var(--text-primary)]/90'}`}>
                    {opt.label}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-[var(--text-muted)]">{opt.hint}</span>
                </span>
                {active && <CheckCircle2 className="absolute right-2.5 top-2.5 h-4 w-4 text-[var(--accent)]" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </fieldset>

      {choice === 'missed_punch' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]/40 p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <PunchChip icon={LogIn} label="In" value={exception.firstPunch} />
            <PunchChip icon={LogOut} label="Out" value={exception.lastPunch} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <UsageMeter used={usedMissedPunches} />
            <span className="text-xs text-[var(--text-muted)]">
              {Math.min(usedMissedPunches, 3)} of 3 self-resolutions used in {attendanceMonth(exception.date.slice(0, 7))}
            </span>
          </div>
          <p
            className={`mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium ${
              canSelfResolve ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {canSelfResolve ? <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> : <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />}
            {canSelfResolve ? 'This can self-resolve.' : 'This will go to your manager for review.'}
          </p>
        </div>
      )}

      {choice === 'half_day' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]/40 p-3.5">
          <label className="mb-2 block text-xs font-semibold text-[var(--text-muted)]">
            Which leave type should this half day draw from?
          </label>
          <div className="flex flex-wrap gap-2">
            {LEAVE_TYPE_OPTIONS.map((o) => (
              <button
                key={o.code}
                type="button"
                aria-pressed={leaveTypeCode === o.code}
                onClick={() => setLeaveTypeCode(o.code)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 ${
                  leaveTypeCode === o.code
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-sm'
                    : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <label htmlFor={`note-${exception.id}`} className="mb-1.5 block text-xs font-semibold text-[var(--text-muted)]">
          Add a note <span className="font-normal">(required)</span>
        </label>
        <textarea
          id={`note-${exception.id}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            choice === 'missed_punch'
              ? "e.g. 'Forgot to punch out, left around 6pm as usual.'"
              : choice === 'half_day'
                ? "e.g. 'Left after lunch for a personal appointment.'"
                : "e.g. 'Left early for a client visit, pre-approved by manager over chat.'"
          }
          rows={3}
          className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm outline-none transition-shadow placeholder:text-[var(--text-muted)]/70 focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/25"
        />
      </div>

      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[11px] leading-snug text-[var(--text-muted)] sm:max-w-sm">
          {choice === 'missed_punch'
            ? 'The first 3 missed punches per calendar month resolve immediately. Further requests go to your manager.'
            : 'Track the decision in Submitted.'}
        </p>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition-all hover:bg-[var(--accent)]/90 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 focus-visible:ring-offset-2 disabled:opacity-50"
        >
          {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Send className="h-3.5 w-3.5" aria-hidden="true" />}
          {submitting ? 'Submitting…' : 'Submit Request'}
        </button>
      </div>
    </div>
  );
}

/* ---------- needs-action card ---------- */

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
  const isAbsent = row.kind === 'absent';
  const tone = isAbsent ? 'rose' : 'amber';

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border bg-[var(--bg-surface)] transition-all ${
        open
          ? 'border-[var(--accent)]/40 shadow-lg ring-1 ring-[var(--accent)]/15'
          : 'border-[var(--border)] hover:border-[var(--border-strong)] hover:shadow-md'
      }`}
    >
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${isAbsent ? 'bg-rose-500' : 'bg-amber-500'}`} />
      <div className="py-4 pl-5 pr-4">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex w-full items-center justify-between gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
        >
          <div className="flex min-w-0 items-center gap-4">
            <DateLeaf date={row.date} tone={tone} />
            <div className="min-w-0 space-y-1.5">
              <p className="text-sm font-bold text-[var(--text-primary)]">{dateFormatted}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                    isAbsent
                      ? 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {isAbsent ? <CalendarX2 className="h-3 w-3" aria-hidden="true" /> : <Clock3 className="h-3 w-3" aria-hidden="true" />}
                  {isAbsent ? 'Full-day absence' : 'Partial punches'}
                </span>
                {!isAbsent && (
                  <>
                    <PunchChip icon={LogIn} label="In" value={row.firstPunch} />
                    <PunchChip icon={LogOut} label="Out" value={row.lastPunch} />
                  </>
                )}
              </div>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                {isAbsent ? 'No punches were recorded for this day.' : row.reason || 'Partial punches recorded'}
              </p>
            </div>
          </div>
          <span
            className={`flex shrink-0 items-center gap-1 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all ${
              open
                ? 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                : 'border-transparent bg-[var(--accent)] text-white shadow-sm'
            }`}
          >
            {open ? 'Close' : 'Review'}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          </span>
        </button>
        {open && <ResponseForm exception={row} usedMissedPunches={usedMissedPunches} onSubmitted={onSubmitted} />}
      </div>
    </div>
  );
}

/* ---------- submitted card ---------- */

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
      stripe: 'bg-amber-500',
      icon: Clock3,
    },
    approved: {
      label: 'Approved',
      className: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
      stripe: 'bg-emerald-500',
      icon: CheckCircle2,
    },
    resolved: {
      label: 'Resolved',
      className: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300',
      stripe: 'bg-emerald-500',
      icon: CheckCircle2,
    },
    rejected: {
      label: 'Rejected',
      className: 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300',
      stripe: 'bg-rose-500',
      icon: XCircle,
    },
  }[req.status] ?? {
    label: req.status,
    className: 'bg-slate-500/10 border-slate-500/30 text-slate-700 dark:text-slate-300',
    stripe: 'bg-slate-400',
    icon: Clock3,
  };

  const StatusIcon = statusBadge.icon;
  const ChoiceIcon = req.employeeChoice === 'half_day' ? CalendarCheck : req.employeeChoice === 'missed_punch' ? Clock : FileEdit;

  return (
    <article className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] transition-shadow hover:shadow-md">
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${statusBadge.stripe}`} />
      <div className="space-y-3 py-4 pl-5 pr-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1.5">
            <p className="text-sm font-bold text-[var(--text-primary)]">{dateFormatted}</p>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/20 bg-[var(--accent)]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
              <ChoiceIcon className="h-3 w-3" aria-hidden="true" />
              {choiceLabel}
            </span>
          </div>
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${statusBadge.className}`}>
            <StatusIcon size={13} aria-hidden="true" />
            {statusBadge.label}
          </span>
        </div>

        {req.employeeNote && (
          <blockquote className="flex gap-2 rounded-xl bg-[var(--bg-elevated)]/60 px-3 py-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
            <Quote className="mt-0.5 h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
            <span className="italic">{req.employeeNote}</span>
          </blockquote>
        )}

        {req.dates && (
          <details className="group text-xs text-[var(--text-muted)]">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-medium hover:text-[var(--text-primary)]">
              <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" aria-hidden="true" />
              View requested dates
            </summary>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {req.dates.map((d) => (
                <span key={d} className="rounded-md border border-[var(--border)] bg-[var(--bg-elevated)]/50 px-2 py-0.5 tabular-nums">
                  {formatOrdinalDate(d)}
                </span>
              ))}
            </div>
          </details>
        )}

        {req.decisionNote && (
          <p className="rounded-xl border border-[var(--border)] px-3 py-2 text-xs text-[var(--text-muted)]">
            <span className="font-semibold text-[var(--text-primary)]">Manager’s reason: </span>
            {req.decisionNote}
          </p>
        )}

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 text-[11px] text-[var(--text-muted)]">
          <span>Submitted {formatOrdinalDate(req.submittedAt)}</span>
          <span>{req.exceptionType === 'absent' ? 'Full-day absence' : 'Partial punch exception'}</span>
        </div>
      </div>
    </article>
  );
}

/* ---------- pagination ---------- */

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
    <nav aria-label="Pagination" className="flex items-center justify-center gap-1 pt-2">
      <button
        type="button"
        onClick={() => onChange(page - 1)}
        disabled={page === 1}
        aria-label="Previous page"
        className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] text-[var(--text-muted)] transition-colors hover:border-[var(--text-muted)]/40 hover:text-[var(--text-primary)] disabled:opacity-40"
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
            aria-current={p === page ? 'page' : undefined}
            className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold tabular-nums transition-colors ${
              p === page
                ? 'bg-[var(--accent)] text-white shadow-sm'
                : 'text-[var(--text-muted)] hover:bg-[var(--border)]/40 hover:text-[var(--text-primary)]'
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
        className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] text-[var(--text-muted)] transition-colors hover:border-[var(--text-muted)]/40 hover:text-[var(--text-primary)] disabled:opacity-40"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </nav>
  );
}

function EmptyState({ tone, icon: Icon, title, body }: { tone: 'success' | 'accent'; icon: typeof Inbox; title: string; body: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-elevated)]/30 px-6 py-14 text-center">
      <div
        className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${
          tone === 'success' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-[var(--accent)]/10 text-[var(--accent)]'
        }`}
      >
        <Icon className="h-7 w-7" aria-hidden="true" />
      </div>
      <p className="mt-4 text-sm font-bold text-[var(--text-primary)]">{title}</p>
      <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-[var(--text-muted)]">{body}</p>
    </div>
  );
}

function StatTile({ value, label, tone }: { value: number; label: string; tone: 'amber' | 'sky' | 'emerald' }) {
  const dot = { amber: 'bg-amber-500', sky: 'bg-[var(--accent)]', emerald: 'bg-emerald-500' }[tone];
  return (
    <div className="flex min-w-[6.5rem] flex-1 items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-2.5 sm:flex-none">
      <span className={`h-8 w-1 rounded-full ${dot}`} aria-hidden="true" />
      <div>
        <p className="text-xl font-bold leading-none tabular-nums text-[var(--text-primary)]">{value}</p>
        <p className="mt-1 text-[11px] text-[var(--text-muted)]">{label}</p>
      </div>
    </div>
  );
}

/* ---------- custom dropdown ---------- */

type DropdownOption = { value: string; label: string; dot?: string };

function Dropdown({
  label,
  value,
  options,
  onChange,
  icon: Icon,
}: {
  label: string;
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  icon: typeof Clock;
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
      case 'ArrowDown':
        e.preventDefault();
        setActive((i) => Math.min(options.length - 1, i + 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive((i) => Math.max(0, i - 1));
        break;
      case 'Home':
        e.preventDefault();
        setActive(0);
        break;
      case 'End':
        e.preventDefault();
        setActive(options.length - 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        choose(active);
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        break;
      case 'Tab':
        setOpen(false);
        break;
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <span id={`${uid}-label`} className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
        {label}
      </span>
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${uid}-list`}
        aria-labelledby={`${uid}-label`}
        aria-activedescendant={open ? `${uid}-opt-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKeyDown}
        className={`flex min-w-[12rem] items-center gap-2.5 rounded-xl border bg-[var(--bg-surface)] px-3 py-2 text-left text-sm shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/30 ${
          open
            ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/20'
            : 'border-[var(--border)] hover:border-[var(--text-muted)]/40'
        }`}
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent)]/10 text-[var(--accent)]">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2 font-medium text-[var(--text-primary)]">
          {selected?.dot && <span className={`h-2 w-2 shrink-0 rounded-full ${selected.dot}`} aria-hidden="true" />}
          <span className="truncate">{selected?.label}</span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={`${uid}-list`}
          role="listbox"
          aria-labelledby={`${uid}-label`}
          className="ax-reveal absolute left-0 top-full z-30 mt-2 max-h-64 w-full min-w-[13rem] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-1.5 shadow-xl ring-1 ring-black/5"
        >
          {options.map((o, i) => {
            const isSelected = o.value === value;
            const isActive = i === active;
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
                  isActive ? 'bg-[var(--bg-elevated)]' : ''
                } ${isSelected ? 'font-semibold text-[var(--accent)]' : 'text-[var(--text-primary)]'}`}
              >
                {o.dot && <span className={`h-2 w-2 shrink-0 rounded-full ${o.dot}`} aria-hidden="true" />}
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

/* ---------- page ---------- */

let lastAttendanceResult: {
  employeeId: string;
  exceptions: UnmarkedException[];
  bulkGroups: string[][];
  submittedRequests: SubmittedAttendanceRequest[];
} | undefined;

export default function MyAttendanceExceptions({ employeeId }: { employeeId: string }) {
  const [initialResult] = useState(() =>
    lastAttendanceResult?.employeeId === employeeId ? lastAttendanceResult : undefined,
  );
  const [activeTab, setActiveTab] = useState<'needs_action' | 'submitted'>('needs_action');
  const [rows, setRows] = useState<UnmarkedException[]>(initialResult?.exceptions ?? []);
  const [bulkGroups, setBulkGroups] = useState<string[][]>(initialResult?.bulkGroups ?? []);
  const [submittedRequests, setSubmittedRequests] = useState<SubmittedAttendanceRequest[]>(initialResult?.submittedRequests ?? []);
  const [month, setMonth] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(Boolean(initialResult));
  const [loadError, setLoadError] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const [submissionNotice, setSubmissionNotice] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const load = useCallback(async (invalidate = true) => {
    if (invalidate && lastAttendanceResult?.employeeId === employeeId) {
      lastAttendanceResult = undefined;
    }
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
      const result = {
        employeeId,
        exceptions: body.exceptions ?? [],
        bulkGroups: body.bulkGroups ?? [],
        submittedRequests: body.submittedRequests ?? [],
      };
      lastAttendanceResult = result;
      setRows(result.exceptions);
      setBulkGroups(result.bulkGroups);
      setSubmittedRequests(result.submittedRequests);
      setLoaded(true);
    } catch {
      if (!request.signal.aborted) setLoadError(true);
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    void load(false);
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

  const pendingCount = submittedRequests.filter(r => r.status === 'pending').length;
  const doneCount = submittedRequests.filter(r => ['approved', 'resolved'].includes(r.status)).length;

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageStart = (page - 1) * PAGE_SIZE;

  function switchTab(tab: 'needs_action' | 'submitted') {
    setActiveTab(tab);
    setOpenId(null);
    setPage(1);
  }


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
        <div className="h-24 animate-pulse rounded-2xl bg-[var(--bg-elevated)]/60 motion-reduce:animate-none" />
        <div className="h-20 animate-pulse rounded-2xl bg-[var(--bg-elevated)]/60 motion-reduce:animate-none" />
        <div className="h-20 animate-pulse rounded-2xl bg-[var(--bg-elevated)]/60 motion-reduce:animate-none" />
        <div className="h-20 animate-pulse rounded-2xl bg-[var(--bg-elevated)]/60 motion-reduce:animate-none" />
      </div>
    );
  }

  const retryMessage = loadError && (
    <div role="alert" className="flex items-center gap-3 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{loaded ? 'Could not refresh attendance.' : 'Could not load attendance.'}</span>
      <button type="button" className="ml-auto font-semibold underline" onClick={() => void load()}>Retry</button>
    </div>
  );
  if (!loaded) return retryMessage;

  return (
    <div className="space-y-4">
      <Styles />
      {loading && (
        <p role="status" className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          Updating attendance…
        </p>
      )}
      {retryMessage}
      {submissionNotice && (
        <p role="status" className="flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-[var(--text-primary)]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          {submissionNotice}
        </p>
      )}

      <section aria-label="Attendance requests" className="rounded-3xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-sm">
        {/* header with summary */}
        <div className="relative overflow-hidden rounded-t-3xl border-b border-[var(--border)] bg-gradient-to-br from-[var(--accent)]/[0.08] via-transparent to-transparent px-5 pb-5 pt-6 sm:px-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-md">
              <h2 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">Attendance requests</h2>
              <p className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">
                {rows.length > 0
                  ? `${rows.length} ${rows.length === 1 ? 'day needs' : 'days need'} your response. Sort them out before they reach payroll.`
                  : 'Nothing is waiting on you. Your submitted requests are listed under Submitted.'}
              </p>
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <StatTile value={rows.length} label="Needs action" tone="amber" />
              <StatTile value={pendingCount} label="With manager" tone="sky" />
              <StatTile value={doneCount} label="Approved" tone="emerald" />
            </div>
          </div>

          {/* segmented tabs */}
          <div className="mt-5 inline-flex w-full rounded-2xl bg-[var(--bg-elevated)] p-1 sm:w-auto" role="group" aria-label="Request view">
            {([
              ['needs_action', 'Needs action', rows.length, CalendarCheck],
              ['submitted', 'Submitted', submittedRequests.length, Inbox],
            ] as const).map(([tab, label, count, Icon]) => (
              <button key={tab} type="button" aria-pressed={activeTab === tab} onClick={() => switchTab(tab)}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 sm:flex-none sm:px-5 ${
                  activeTab === tab
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}>
                <Icon aria-hidden="true" size={15} />
                {label}
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${
                    activeTab === tab ? 'bg-[var(--accent)] text-white' : 'bg-[var(--border)]/60'
                  }`}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* filters */}
        <div className="relative z-20 flex flex-wrap items-end gap-3 border-b border-[var(--border)] bg-[var(--bg-elevated)]/40 px-5 py-3.5 sm:px-7">
          <Dropdown
            label="Attendance month"
            icon={CalendarDays}
            value={month}
            onChange={(v) => { setMonth(v); setPage(1); setOpenId(null); }}
            options={[
              { value: '', label: 'All months' },
              ...(month && !months.includes(month) ? [month, ...months] : months).map((value) => ({ value, label: attendanceMonth(value) })),
            ]}
          />
          {activeTab === 'submitted' && (
            <Dropdown
              label="Status"
              icon={ListFilter}
              value={statusFilter}
              onChange={(v) => { setStatusFilter(v); setPage(1); }}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'pending', label: 'Pending review', dot: 'bg-amber-500' },
                { value: 'resolved', label: 'Resolved or approved', dot: 'bg-emerald-500' },
                { value: 'rejected', label: 'Rejected', dot: 'bg-rose-500' },
              ]}
            />
          )}
        </div>

        <div className="p-4 sm:p-6">
          {activeTab === 'needs_action' ? (
            queue.length === 0 ? (
              <EmptyState
                tone="success"
                icon={CheckCircle2}
                title={month ? 'No exceptions for this month' : 'All clear!'}
                body={month ? 'Choose another month to see other unresolved dates.' : 'You have no attendance exceptions waiting for a response.'}
              />
            ) : (
              <div className="space-y-3">
                <p className="px-1 text-xs font-medium text-[var(--text-muted)]">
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
                    <details className="group px-2 text-xs text-[var(--text-muted)]">
                      <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-medium hover:text-[var(--text-primary)]">
                        <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" aria-hidden="true" />
                        Review days individually
                      </summary>
                      <div className="mt-3 space-y-3">{rows.filter(row => item.dates!.includes(row.date)).map(renderException)}</div>
                    </details>
                  </div>
                ) : item.row && renderException(item.row))}

                <Pagination page={page} totalPages={totalPages} onChange={(p) => setPage(p)} />
              </div>
            )
          ) : submitted.length === 0 ? (
            <EmptyState
              tone="accent"
              icon={Inbox}
              title={loading ? 'Checking submitted requests…' : 'No matching requests'}
              body={month || statusFilter !== 'all' ? 'Change the month or status to see more requests.' : 'Your submitted attendance requests will appear here.'}
            />
          ) : (
            <div className="space-y-3">
              <p className="px-1 text-xs font-medium text-[var(--text-muted)]">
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
      </section>
    </div>
  );
}