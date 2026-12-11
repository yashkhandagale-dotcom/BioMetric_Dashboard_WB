import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { selectAllRows } from '@/lib/attendanceExceptions';
import ConfirmAdvancePlButton from './ConfirmAdvancePlButton';

type AdvanceReviewRow = {
  id: string;
  start_date: string;
  end_date: string;
  total_days: number;
  employee: { full_name: string; employee_code: string } | null;
};

export default async function AdvancePlReviewQueue() {
  const db = createLeaveServiceClient();
  const { data, error } = await selectAllRows<AdvanceReviewRow>((from, to) => db.from('leave_requests')
    .select('id, start_date, end_date, total_days, employee:employees!leave_requests_employee_id_fkey(full_name, employee_code)')
    .eq('status', 'approved').eq('advance_pl_state', 'needs_review').order('start_date').order('id')
    .range(from, to).returns<AdvanceReviewRow[]>());
  if (error) return <p role="alert" className="text-sm text-rose-600">Could not load advance PL reviews.</p>;
  if (!data?.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Advance Planned Leave awaiting payment confirmation</h2>
      <p className="text-xs text-[var(--text-muted)]">
        The dates are approved. Confirm paid days here if the employee’s new-year PL balance can cover the request.
      </p>
      {data.map((row) => (
        <article key={row.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 text-sm">
          <h3 className="font-semibold">{row.employee?.full_name} · {row.employee?.employee_code}</h3>
          <p>{row.start_date} to {row.end_date} · {row.total_days} PL days</p>
          <ConfirmAdvancePlButton id={row.id} />
        </article>
      ))}
    </section>
  );
}
