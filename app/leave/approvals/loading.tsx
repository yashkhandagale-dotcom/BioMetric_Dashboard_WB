import { LeaveHeaderSkeleton, LeaveTableSkeleton } from '@/components/leave/LeavePageSkeleton';

export default function LeaveApprovalsLoading() {
  return (
    <div className="space-y-6 animate-pulse">
      <LeaveHeaderSkeleton hasActions={false} />

      {/* Filter tabs / pill indicators */}
      <div className="flex gap-2">
        <div className="h-8 w-28 bg-[var(--bg-elevated)] rounded-full" />
        <div className="h-8 w-24 bg-[var(--bg-elevated)] rounded-full" />
        <div className="h-8 w-32 bg-[var(--bg-elevated)] rounded-full" />
      </div>

      <LeaveTableSkeleton rows={5} cols={4} />
    </div>
  );
}
