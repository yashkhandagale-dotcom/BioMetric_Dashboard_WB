import LeaveShell from '@/components/leave/LeaveShell';
import { requireLeaveAccess } from '@/lib/leaveSupabase/requireLeaveAccess';

export default async function TeamCalendarLayout({ children }: { children: React.ReactNode }) {
  const { employee, pendingApprovalsCountPromise } = await requireLeaveAccess();

  return (
    <LeaveShell employeeName={employee.full_name} role={employee.role} pendingApprovalsCountPromise={pendingApprovalsCountPromise}>
      {children}
    </LeaveShell>
  );
}
