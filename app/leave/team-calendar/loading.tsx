import { LeaveCardsSkeleton, LeaveHeaderSkeleton } from '@/components/leave/LeavePageSkeleton';

export default function TeamLeaveLoading() {
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4">
      <LeaveHeaderSkeleton />
      <LeaveCardsSkeleton count={2} cols="grid-cols-1 lg:grid-cols-2" />
    </div>
  );
}
