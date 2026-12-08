'use client';

import { Clock } from 'lucide-react';
import { formatOrdinalDate } from '@/lib/dateFormat';

export type PendingMissedPunchRequest = {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  exceptionDate: string;
  exceptionType: string;
  firstPunch: string | null;
  lastPunch: string | null;
  note: string;
  submittedAt: string;
};

const FIELD_LABEL_CLASS =
  'text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]';

export default function MissedPunchApprovalCard({
  request,
}: {
  request: PendingMissedPunchRequest;
}) {
  const isAbsent = request.exceptionType === 'absent';

  return (
    <div className="space-y-3.5">
      {/* Metric Tiles Grid */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="bg-[var(--bg-surface)]/80 border border-[var(--border-subtle)] rounded-xl p-2.5">
          <p className={FIELD_LABEL_CLASS}>Exception Type</p>
          <p className="text-[var(--text-primary)] font-semibold text-xs mt-1 truncate">
            {isAbsent ? 'No Punch Recorded' : 'Partial Punch'}
          </p>
        </div>

        <div className="bg-[var(--bg-surface)]/80 border border-[var(--border-subtle)] rounded-xl p-2.5">
          <p className={FIELD_LABEL_CLASS}>Punch Times</p>
          <p className="text-[var(--text-primary)] font-medium text-xs mt-1 truncate">
            {request.firstPunch || request.lastPunch
              ? `In: ${request.firstPunch || '—'} · Out: ${request.lastPunch || '—'}`
              : 'None recorded'}
          </p>
        </div>

      </div>

      {/* Note / Reason */}
      <div className="bg-[var(--bg-surface)]/40 rounded-xl p-3 border border-[var(--border-subtle)] space-y-1">
        <p className={FIELD_LABEL_CLASS}>Employee Note</p>
        <p className="text-[var(--text-primary)] text-xs italic leading-relaxed">
          &ldquo;{request.note}&rdquo;
        </p>
      </div>

      {/* Informational Callout & Footer */}
      <div className="mt-auto pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
        <span className="flex items-center gap-1">
          <Clock className="h-3 w-3 shrink-0" />
          Submitted {formatOrdinalDate(request.submittedAt)}
        </span>

        {/* {isHr && (
          <Link
            href={`/leave/admin/history?search=${encodeURIComponent(request.employeeCode)}`}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
          >
            <ExternalLink className="h-3 w-3" />
          </Link>
        )} */}
      </div>
    </div>
  );
}
