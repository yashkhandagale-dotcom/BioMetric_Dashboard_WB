import { CalendarClock } from 'lucide-react';
import LeavePageHeader from '@/components/leave/LeavePageHeader';
import MyAttendanceExceptions from '@/components/leave/MyAttendanceExceptions';

import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { redirect } from 'next/navigation';

export default async function LeaveAttendancePage() {
  const employee = await getCurrentEmployee();
  if (!employee) redirect('/leave/login');

  return (
    <div className="w-full max-w-5xl space-y-5">
      <LeavePageHeader
        title="Attendance"
        description="Review missing or incomplete attendance and track your requests."
      />

      <MyAttendanceExceptions key={employee.id} employeeId={employee.id} />

      <details className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm text-[var(--text-muted)]">
        <summary className="cursor-pointer font-medium text-[var(--text-primary)]">
          <CalendarClock aria-hidden="true" className="mx-2 inline h-4 w-4 text-[var(--accent)]" />
          How missed punches are reviewed
        </summary>
        <p className="mt-2 max-w-prose leading-relaxed">
          You can self-resolve three missed punches per calendar month. The attendance date determines the month.
          Further missed punches go to your manager for regularisation.
        </p>
      </details>
    </div>
  );
}
