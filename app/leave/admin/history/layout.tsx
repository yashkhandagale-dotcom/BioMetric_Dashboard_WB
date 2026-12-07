import { requireLeaveAccess } from '@/lib/leaveSupabase/requireLeaveAccess';

export default async function LeaveTrackerLayout({ children }: { children: React.ReactNode }) {
  await requireLeaveAccess({ allowedRoles: ['hr_super_admin'] });
  return children;
}
