import { LeaveHeaderSkeleton, LeaveTableSkeleton } from '@/components/leave/LeavePageSkeleton';

export default function TeamLeaveLoading() {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <LeaveHeaderSkeleton />
      <div aria-hidden="true" className="h-24 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] motion-safe:animate-pulse" />
      <LeaveTableSkeleton rows={5} cols={2} />
    </div>
  );
}
