'use client';

import { useEffect, useMemo, useState } from 'react';
import { Search, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatOrdinalDate, formatOrdinalDateRange } from '@/lib/dateFormat';
import ApprovalCard, { PendingApprovalRequest } from './ApprovalCard';
import WfhApprovalCard, { PendingWfhRequest } from './WfhApprovalCard';
import RegularisationApprovalCard, { PendingRegularisationRequest } from './RegularisationApprovalCard';
import MissedPunchApprovalCard, { PendingMissedPunchRequest } from './MissedPunchApprovalCard';

type RequestKind = 'all' | 'leave' | 'wfh' | 'regularisation' | 'missed_punch';

type ApprovalDetails = Pick<PendingApprovalRequest, 'reason' | 'isLwpOverride' | 'lwpOverrideReason' | 'paidBalances'>;
export type ApprovalRequestSummary = Omit<PendingApprovalRequest, keyof ApprovalDetails>;

type CombinedItem =
  | { kind: 'leave'; id: string; data: ApprovalRequestSummary }
  | { kind: 'wfh'; id: string; data: PendingWfhRequest }
  | { kind: 'regularisation'; id: string; data: PendingRegularisationRequest }
  | { kind: 'missed_punch'; id: string; data: PendingMissedPunchRequest };

const PAGE_SIZE = 9;

function LeaveRequestReview({ request, ...permissions }: {
  request: ApprovalRequestSummary;
  canApprove: boolean;
  canApproveAsHrSuperAdmin: boolean;
  canRemind: boolean;
}) {
  const [details, setDetails] = useState<ApprovalDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function loadDetails() {
      try {
        const response = await fetch(`/api/leave/approvals/${encodeURIComponent(request.id)}/details`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Could not load request details.');
        if (!controller.signal.aborted) setDetails(body);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Could not load request details.');
        }
      }
    }
    void loadDetails();
    return () => controller.abort();
  }, [request.id, attempt]);

  if (error) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <p role="alert" className="text-[var(--text-primary)]">{error}</p>
        <button type="button" className="font-semibold text-[var(--accent)]" onClick={() => {
          setError(null);
          setAttempt((value) => value + 1);
        }}>Retry</button>
      </div>
    );
  }
  if (!details) return <p role="status" className="text-sm text-[var(--text-muted)]">Loading request and balances…</p>;
  return <ApprovalCard request={{ ...request, ...details }} {...permissions} />;
}

function Pagination({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (p: number) => void }) {
  if (totalPages <= 1) return null;

  // Compact page list: first, last, current ±1, with ellipses between gaps.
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
            className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-medium transition-colors ${
              p === page
                ? 'bg-[var(--accent)] text-white'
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

// Extracted so HR's org-wide queue (potentially long) can be searched /
// filtered by department client-side without a round trip — a manager's
// queue is already short (direct department only) so the filter bar just
// won't show anything worth filtering, but stays available for
// consistency.
//
export default function ApprovalsList({
  requests,
  wfhRequests = [],
  regularisationRequests = [],
  missedPunchRequests = [],
  isHr,
  canApprove,
  canApproveAsHrSuperAdmin,
  canRemind,
}: {
  requests: ApprovalRequestSummary[];
  wfhRequests?: PendingWfhRequest[];
  regularisationRequests?: PendingRegularisationRequest[];
  missedPunchRequests?: PendingMissedPunchRequest[];
  isHr: boolean;
  canApprove: boolean;
  canApproveAsHrSuperAdmin: boolean;
  canRemind: boolean;
}) {
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [kind, setKind] = useState<RequestKind>('all');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);

  const departments = useMemo(
    () =>
      Array.from(
        new Set([
          ...requests.map((r) => r.department),
          ...wfhRequests.map((r) => r.department),
          ...missedPunchRequests.map((r) => r.department),
        ])
      ).sort(),
    [requests, wfhRequests, missedPunchRequests]
  );

  const filtered = requests.filter((r) => {
    if (department && r.department !== department) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return r.employeeName.toLowerCase().includes(q) || r.employeeCode.toLowerCase().includes(q);
  });

  const filteredWfh = wfhRequests.filter((r) => {
    if (department && r.department !== department) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return r.employeeName.toLowerCase().includes(q) || r.employeeCode.toLowerCase().includes(q);
  });

  const filteredRegularisations = regularisationRequests.filter((r) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return r.employeeName.toLowerCase().includes(q) || r.employeeCode.toLowerCase().includes(q);
  });

  const filteredMissedPunches = missedPunchRequests.filter((r) => {
    if (department && r.department !== department) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return r.employeeName.toLowerCase().includes(q) || r.employeeCode.toLowerCase().includes(q);
  });

  const totalCount =
    requests.length + wfhRequests.length + regularisationRequests.length + missedPunchRequests.length;
  const nothingAtAll = totalCount === 0;

  const TABS: { key: RequestKind; label: string; count: number }[] = (
    [
      { key: 'all', label: 'All', count: totalCount },
      { key: 'leave', label: 'Leave', count: requests.length },
      { key: 'wfh', label: 'Work From Home', count: wfhRequests.length },
      { key: 'regularisation', label: 'Regularisation', count: regularisationRequests.length },
      { key: 'missed_punch', label: 'Missed Punch (Info)', count: missedPunchRequests.length },
    ] as { key: RequestKind; label: string; count: number }[]
  ).filter(
    (t) =>
      t.key === 'all' ||
      t.count > 0 ||
      (t.key === 'leave' &&
        requests.length === 0 &&
        wfhRequests.length === 0 &&
        regularisationRequests.length === 0 &&
        missedPunchRequests.length === 0)
  );

  const showLeave = kind === 'all' || kind === 'leave';
  const showWfh = kind === 'all' || kind === 'wfh';
  const showReg = kind === 'all' || kind === 'regularisation';
  const showMissedPunch = kind === 'all' || kind === 'missed_punch';

  const visibleLeave = showLeave ? filtered : [];
  const visibleWfh = showWfh ? filteredWfh : [];
  const visibleReg = showReg ? filteredRegularisations : [];
  const visibleMissedPunch = showMissedPunch ? filteredMissedPunches : [];
  const nothingToShow =
    visibleLeave.length === 0 &&
    visibleWfh.length === 0 &&
    visibleReg.length === 0 &&
    visibleMissedPunch.length === 0;

  // Single combined, ordered list (leave, then WFH, then regularisation, then missed punch)
  // so the queue and pagination below only have to deal with one array,
  // regardless of which tab is active.
  const combined: CombinedItem[] = useMemo(
    () => [
      ...visibleLeave.map((data) => ({ kind: 'leave' as const, id: data.id, data })),
      ...visibleWfh.map((data) => ({ kind: 'wfh' as const, id: data.id, data })),
      ...visibleReg.map((data) => ({ kind: 'regularisation' as const, id: data.id, data })),
      ...visibleMissedPunch.map((data) => ({ kind: 'missed_punch' as const, id: data.id, data })),
    ],
    [visibleLeave, visibleWfh, visibleReg, visibleMissedPunch]
  );

  const totalPages = Math.max(1, Math.ceil(combined.length / PAGE_SIZE));

  // Any change to tab/search/department reshuffles what "page 1" even
  // means, so jump back to it rather than leaving the user stranded on
  // a now-irrelevant page number.
  useEffect(() => {
    setPage(1);
  }, [kind, search, department]);

  // Keep page in range if the list shrinks (e.g. approving the last
  // item on the last page).
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageItems = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return combined.slice(start, start + PAGE_SIZE);
  }, [combined, page]);

  const rangeStart = combined.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, combined.length);

  return (
    <div className="space-y-4">
      {!nothingAtAll && (
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] pb-0.5">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setKind(t.key)}
              className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                kind === t.key
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
              <span
                className={`inline-flex min-w-[1.1rem] h-[1.1rem] items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                  kind === t.key ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                }`}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>
      )}

      {isHr && !nothingAtAll && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[10rem]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or code…"
              className="w-full bg-[var(--bg-elevated)] border border-[var(--border)] rounded-lg pl-7 pr-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
          </div>
          <select
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className="bg-[var(--bg-elevated)] border border-[var(--border)] rounded-lg px-3 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>
      )}

      {nothingToShow ? (
        <div className="bg-[var(--bg-elevated)]/40 border border-[var(--border)] rounded-xl p-8 text-center space-y-1">
          <p className="text-[var(--text-primary)] text-sm font-medium">
            {nothingAtAll ? 'All caught up' : 'No requests match your filters'}
          </p>
          <p className="text-[var(--text-muted)] text-xs">
            {nothingAtAll ? 'No pending requests right now.' : 'Try a different search term or department.'}
          </p>
        </div>
      ) : (
        <>
          <p className="text-xs text-[var(--text-muted)]">
            Showing {rangeStart}–{rangeEnd} of {combined.length} request{combined.length === 1 ? '' : 's'}
          </p>

          <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] shadow-sm">
            <div aria-hidden="true" className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.35fr)_minmax(0,1.6fr)_6rem] gap-4 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-3 text-xs font-semibold text-[var(--text-muted)] md:grid">
              <span>Employee</span>
              <span>Request</span>
              <span>Dates</span>
            </div>
            <ul className="divide-y divide-[var(--border)]">
            {pageItems.map((item) => {
              const key = `${item.kind}-${item.id}`;
              const open = expanded === key;
              const infoOnly = item.kind === 'missed_punch';
              const label = item.kind === 'leave' ? item.data.leaveTypeLabel
                : item.kind === 'wfh' ? 'Work From Home'
                : item.kind === 'regularisation' ? 'Regularisation' : 'Missed Punch';
              const date = item.kind === 'leave' || item.kind === 'wfh'
                ? item.data.startDate === item.data.endDate
                  ? formatOrdinalDate(item.data.startDate)
                  : formatOrdinalDateRange(item.data.startDate, item.data.endDate)
                : formatOrdinalDate(item.kind === 'regularisation' ? item.data.date : item.data.exceptionDate);
              const duration = item.kind === 'leave' || item.kind === 'wfh'
                ? item.data.isHalfDay ? `Half day${item.data.halfDaySession ? ` · ${item.data.halfDaySession}` : ''}`
                  : item.kind === 'leave' ? `${item.data.totalDays} ${item.data.totalDays === 1 ? 'day' : 'days'}` : null
                : null;
              return (
                <li key={key}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`approval-${key}`}
                    onClick={() => setExpanded(open ? null : key)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 text-left text-sm transition-colors hover:bg-[var(--bg-elevated)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] md:grid-cols-[minmax(0,2fr)_minmax(0,1.35fr)_minmax(0,1.6fr)_6rem]"
                  >
                    <span className="min-w-0">
                      <span className="block break-words font-semibold text-[var(--text-primary)]">{item.data.employeeName}</span>
                      <span className="block text-xs text-[var(--text-muted)]">
                        {item.data.employeeCode}{'department' in item.data && item.data.department ? ` · ${item.data.department}` : ''}
                      </span>
                    </span>
                    <span className="col-start-1 text-xs font-medium text-[var(--text-primary)] md:col-start-auto md:text-sm">
                      {label}
                      {infoOnly && <span className="block text-xs font-normal text-[var(--text-muted)]">Auto-resolved</span>}
                    </span>
                    <span className="col-start-1 text-xs text-[var(--text-muted)] md:col-start-auto md:text-sm">
                      {date}{duration && <span className="md:block md:text-xs"> · {duration}</span>}
                    </span>
                    <span className="col-start-2 row-start-1 inline-flex items-center justify-end gap-1.5 text-xs font-semibold text-[var(--accent)] md:col-start-auto md:row-start-auto">
                      {open ? 'Close' : infoOnly ? 'View' : 'Review'}
                      <ChevronDown size={15} aria-hidden="true" className={open ? 'rotate-180' : ''} />
                    </span>
                  </button>
                  <div id={`approval-${key}`} hidden={!open} className="border-t border-[var(--border)] bg-[var(--bg-elevated)]/40 px-4 py-4 sm:px-6">
                    {open && (
                      <>
                        {item.kind === 'leave' && <LeaveRequestReview request={item.data} canApprove={canApprove} canApproveAsHrSuperAdmin={canApproveAsHrSuperAdmin} canRemind={canRemind} />}
                        {item.kind === 'wfh' && <WfhApprovalCard request={item.data} canApprove={canApprove} />}
                        {item.kind === 'regularisation' && <RegularisationApprovalCard request={item.data} canApprove={canApprove} />}
                        {item.kind === 'missed_punch' && <MissedPunchApprovalCard request={item.data} />}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
            </ul>
          </div>

          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}
