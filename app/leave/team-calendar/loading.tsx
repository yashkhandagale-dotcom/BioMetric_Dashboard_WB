import { LeaveCardsSkeleton, LeaveHeaderSkeleton } from '@/components/leave/LeavePageSkeleton';

export default function TeamLeaveLoading() {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <LeaveHeaderSkeleton />
      <LeaveCardsSkeleton count={2} cols="grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" />
    </div>
  );
}
