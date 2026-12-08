import { requireLeaveAccess } from '@/lib/leaveSupabase/requireLeaveAccess';

export default async function PayableDaysLayout({ children }: { children: React.ReactNode }) {
  await requireLeaveAccess({ allowedRoles: ['hr_super_admin'] });
  return children;
}
