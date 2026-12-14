'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Search, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatOrdinalDate, formatOrdinalDateRange } from '@/lib/dateFormat';
import ApprovalCard, { PendingApprovalRequest } from './ApprovalCard';
import WfhApprovalCard, { PendingWfhRequest } from './WfhApprovalCard';
import RegularisationApprovalCard, { PendingRegularisationRequest } from './RegularisationApprovalCard';
import MissedPunchApprovalCard, { PendingMissedPunchRequest } from './MissedPunchApprovalCard';

type RequestKind = 'all' | 'leave' | 'wfh' | 'regularisation' | 'missed_punch';

type ApprovalDetails = Pick<PendingApprovalRequest, 'reason' | 'isLwpOverride' | 'lwpOverrideReason' | 'paidBalances' | 'projectedAdvancePl' |
  'requestVersion' | 'overlapWarning' | 'startDate' | 'endDate' | 'totalDays' | 'isHalfDay' | 'halfDaySession' | 'leaveTypeCode' | 'leaveTypeLabel' | 'mixedLeaveDates' | 'mixedShortfalls'>;
export type ApprovalRequestSummary = Omit<PendingApprovalRequest, 'reason' | 'isLwpOverride' | 'lwpOverrideReason' |
  'paidBalances' | 'requestVersion' | 'overlapWarning' | 'mixedLeaveDates' | 'mixedShortfalls' | 'projectedAdvancePl'>;

type CombinedItem =
  | { kind: 'leave'; id: string; data: ApprovalRequestSummary }
  | { kind: 'wfh'; id: string; data: PendingWfhRequest }
  | { kind: 'regularisation'; id: string; data: PendingRegularisationRequest }
  | { kind: 'missed_punch'; id: string; data: PendingMissedPunchRequest };

type Queue = {
  kind: RequestKind;
  page: number;
  pageSize: number;
  totalRows: number;
  counts: Record<Exclude<RequestKind, 'all'>, number>;
  search: string;
  department: string;
  departments: string[];
};

function LeaveRequestReview({ request, ...permissions }: {
  request: ApprovalRequestSummary;
  canApprove: boolean;
  canApproveAsHrSuperAdmin: boolean;
  canRemind: boolean;
  onDecision: (decision: 'approved' | 'rejected') => void;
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
  return <ApprovalCard key={details.requestVersion} request={{ ...request, ...details }} {...permissions} />;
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

export default function ApprovalsList({
  queue,
  requests,
  wfhRequests = [],
  regularisationRequests = [],
  missedPunchRequests = [],
  isHr,
  canApprove,
  canApproveAsHrSuperAdmin,
  canRemind,
  focusedLeaveId,
}: {
  queue: Queue;
  requests: ApprovalRequestSummary[];
  wfhRequests?: PendingWfhRequest[];
  regularisationRequests?: PendingRegularisationRequest[];
  missedPunchRequests?: PendingMissedPunchRequest[];
  isHr: boolean;
  canApprove: boolean;
  canApproveAsHrSuperAdmin: boolean;
  canRemind: boolean;
  focusedLeaveId?: string;
}) {

  const router = useRouter();
  const [isLoadingPage, startPageTransition] = useTransition();
  const [search, setSearch] = useState(queue.search);
  const [department, setDepartment] = useState(queue.department);
  const [expanded, setExpanded] = useState<string | null>(focusedLeaveId ? `leave-${focusedLeaveId}` : null);
  const [reviewedKeys, setReviewedKeys] = useState<ReadonlySet<string>>(new Set());
  const [decisionMessage, setDecisionMessage] = useState('');
  const visibleLeaveRequests = requests.filter(request => !reviewedKeys.has(`leave-${request.id}`));
  const visibleWfhRequests = wfhRequests.filter(request => !reviewedKeys.has(`wfh-${request.id}`));
  const visibleRegularisations = regularisationRequests.filter(request => !reviewedKeys.has(`regularisation-${request.id}`));
  const removedLeave = requests.length - visibleLeaveRequests.length;
  const removedWfh = wfhRequests.length - visibleWfhRequests.length;
  const removedRegularisations = regularisationRequests.length - visibleRegularisations.length;
  const removed = removedLeave + removedWfh + removedRegularisations;
  const { kind, page, pageSize, counts, departments } = queue;
  const totalRows = Math.max(0, queue.totalRows - removed);
  const leaveCount = Math.max(0, counts.leave - removedLeave);
  const wfhCount = Math.max(0, counts.wfh - removedWfh);
  const regularisationCount = Math.max(0, counts.regularisation - removedRegularisations);
  const allCount = leaveCount + wfhCount + regularisationCount + counts.missed_punch;
  const tabs: { key: RequestKind; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: allCount },
    { key: 'leave', label: 'Leave', count: leaveCount },
    { key: 'wfh', label: 'Work From Home', count: wfhCount },
    { key: 'regularisation', label: 'Regularisation', count: regularisationCount },
    { key: 'missed_punch', label: 'Missed Punch (Info)', count: counts.missed_punch },
  ];
  const pageItems: CombinedItem[] = [
    ...visibleLeaveRequests.map((data) => ({ kind: 'leave' as const, id: data.id, data })),
    ...visibleWfhRequests.map((data) => ({ kind: 'wfh' as const, id: data.id, data })),
    ...visibleRegularisations.map((data) => ({ kind: 'regularisation' as const, id: data.id, data })),
    ...missedPunchRequests.map((data) => ({ kind: 'missed_punch' as const, id: data.id, data })),
  ];
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const rangeStart = (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(rangeStart + pageItems.length - 1, totalRows);

  useEffect(() => {
    function onQuickApproval(event: Event) {
      const { requestId } = (event as CustomEvent<{ requestId: string }>).detail;
      const key = `leave-${requestId}`;
      setReviewedKeys(keys => new Set(keys).add(key));
      setExpanded(current => current === key ? null : current);
    }
    window.addEventListener('leave:approved', onQuickApproval);
    return () => window.removeEventListener('leave:approved', onQuickApproval);
  }, []);

  function navigate(nextKind: RequestKind, nextPage: number, nextSearch = queue.search, nextDepartment = queue.department) {
    const params = new URLSearchParams();
    if (nextKind !== 'all') params.set('kind', nextKind);
    if (nextPage > 1) params.set('page', String(nextPage));
    if (nextSearch.trim()) params.set('search', nextSearch.trim());
    if (nextDepartment) params.set('department', nextDepartment);
    const query = params.toString();
    startPageTransition(() => router.push(query ? '/leave/approvals?' + query : '/leave/approvals', { scroll: false }));
  }

  return (
    <div className="space-y-4" aria-busy={isLoadingPage}>
      <p role="status" className={decisionMessage ? "text-sm text-[var(--text-primary)]" : "sr-only"}>{decisionMessage}</p>
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] pb-0.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => navigate(t.key, 1)}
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
      {isLoadingPage && <p role="status" className="text-xs text-[var(--text-muted)]">Loading requests…</p>}

      {isHr && (
        <form onSubmit={(event) => { event.preventDefault(); navigate(kind, 1, search, department); }} className="flex flex-wrap items-center gap-2">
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
          <button type="submit" className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)]">Apply filters</button>
        </form>
      )}

      {pageItems.length === 0 ? (
        <div className="bg-[var(--bg-elevated)]/40 border border-[var(--border)] rounded-xl p-8 text-center space-y-1">
          <p className="text-[var(--text-primary)] text-sm font-medium">
            {totalRows > 0 && removed > 0 ? 'This page has been reviewed' : !queue.search && !queue.department && totalRows === 0 ? 'All caught up' : 'No requests match your filters'}
          </p>
          <p className="text-[var(--text-muted)] text-xs">
            {totalRows > 0 && removed > 0 ? 'There are more pending requests in this queue.' : !queue.search && !queue.department && totalRows === 0 ? 'No pending requests right now.' : 'Try a different search term or department.'}
          </p>
          {totalRows > 0 && removed > 0 && <button type="button" className="mt-2 text-sm font-semibold text-[var(--accent)]"
            onClick={() => page > totalPages ? navigate(kind, totalPages) : startPageTransition(() => router.refresh())}>
            Load remaining requests
          </button>}
        </div>
      ) : (
        <>
          <p className="text-xs text-[var(--text-muted)]">
            Showing {rangeStart}–{rangeEnd} of {totalRows} request{totalRows === 1 ? '' : 's'}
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
              function recordDecision(decision: 'approved' | 'rejected') {
                if (item.kind === 'leave') window.dispatchEvent(new CustomEvent('leave:approval-count-changed'));
                setReviewedKeys(keys => new Set(keys).add(key));
                setExpanded(current => current === key ? null : current);
                setDecisionMessage(decision === 'approved' ? 'Request approved.' : 'Request rejected.');
              }
              const infoOnly = item.kind === 'missed_punch';
              const label = item.kind === 'leave' ? item.data.leaveTypeLabel
                : item.kind === 'wfh' ? 'Work From Home'
                : item.kind === 'regularisation' ? 'Regularisation' : 'Missed Punch';
              const date = item.kind === 'leave' || item.kind === 'wfh'
                ? item.data.startDate === item.data.endDate
                  ? formatOrdinalDate(item.data.startDate)
                  : formatOrdinalDateRange(item.data.startDate, item.data.endDate)
                : item.kind === 'regularisation' && item.data.dates
                  ? formatOrdinalDateRange(item.data.dates[0], item.data.dates.at(-1)!)
                  : formatOrdinalDate(item.kind === 'regularisation' ? item.data.date : item.data.exceptionDate);
              const duration = item.kind === 'leave' || item.kind === 'wfh'
                ? item.data.isHalfDay ? `Half day${item.data.halfDaySession ? ` · ${item.data.halfDaySession}` : ''}`
                  : item.kind === 'leave' ? `${item.data.totalDays} ${item.data.totalDays === 1 ? 'day' : 'days'}` : null
                : item.kind === 'regularisation' && item.data.dates ? `${item.data.dates.length} days` : null;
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
                        {item.kind === 'leave' && <LeaveRequestReview request={item.data} canApprove={canApprove} canApproveAsHrSuperAdmin={canApproveAsHrSuperAdmin} canRemind={canRemind}
                          onDecision={recordDecision} />}
                        {item.kind === 'wfh' && <WfhApprovalCard request={item.data} canApprove={canApprove} onDecision={recordDecision} />}
                        {item.kind === 'regularisation' && <RegularisationApprovalCard request={item.data} canApprove={canApprove} onDecision={recordDecision} />}
                        {item.kind === 'missed_punch' && <MissedPunchApprovalCard request={item.data} />}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
            </ul>
          </div>

          <Pagination page={page} totalPages={totalPages} onChange={(nextPage) => navigate(kind, nextPage)} />
        </>
      )}
    </div>
  );
}
