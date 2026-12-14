import Link from 'next/link';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import type { CurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import LeaveCorrectionReview from './LeaveCorrectionReview';

type Correction = {
  id: string;
  kind: 'early_return' | 'extra_leave' | 'leave_type' | 'half_day_session';
  status: string;
  new_end_date: string;
  new_total_days: number;
  new_leave_type_code: string | null;
  original_leave_type_code: string | null;
  new_half_day_session: string | null;
  original_half_day_session: string | null;
  employee_reason: string;
  internal_note: string | null;
  manager_note: string | null;
  leave: {
    employee_id: string;
    start_date: string;
    end_date: string;
    total_days: number;
    employee: { full_name: string; employee_code: string };
  };
};

const correctionLabels = { early_return: 'Early return', extra_leave: 'Extra leave', leave_type: 'Leave type', half_day_session: 'Half-day session' };

export default async function LeaveCorrectionQueue({ employee, page }: { employee: CurrentEmployee; page: number }) {
  const isHr = employee.role === 'hr_super_admin';
  if (!isHr && employee.role !== 'manager') return null;
  const db = createLeaveServiceClient();
  const size = 8;
  const query = db.from('leave_correction_requests')
    .select('id, kind, status, new_end_date, new_total_days, new_leave_type_code, original_leave_type_code, new_half_day_session, original_half_day_session, employee_reason, manager_note, internal_note, leave:leave_requests!inner(employee_id, start_date, end_date, total_days, employee:employees!leave_requests_employee_id_fkey(full_name, employee_code))')
    .neq('leave.employee_id', employee.id)
    .order('requested_at', { ascending: false }).order('id')
    .range((page - 1) * size, page * size);
  if (!isHr) query.eq('manager_id', employee.id);
  const { data, error } = await query.returns<Correction[]>();
  if (error) return <p role="alert" className="text-sm text-rose-600">Could not load leave correction requests.</p>;
  const rows = (data ?? []).slice(0, size);
  if (!rows.length && page === 1) return null;
  const attendance = new Map(await Promise.all(rows
    .filter((row) => isHr && row.status === 'hr_review' && row.leave.employee?.employee_code)
    .map(async (row) => {
      const end = row.new_end_date > row.leave.end_date ? row.new_end_date : row.leave.end_date;
      const punches = await db.from('attendance_records').select('date, in_time, out_time')
        .eq('employee_code', row.leave.employee.employee_code)
        .gte('date', row.leave.start_date).lte('date', end).order('date', { ascending: false }).limit(7);
      return [row.id, punches.data ?? []] as const;
    })));

  return (
    <section className="space-y-3" id="leave-corrections">
      <h2 className="text-base font-semibold">Leave correction requests</h2>
      {rows.map((row) => (
        <article key={row.id} className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 text-sm">
          <h3 className="font-semibold">{row.leave.employee?.full_name} · {correctionLabels[row.kind]}</h3>
          {row.kind === 'leave_type' ? (
            <p>{row.leave.start_date} to {row.leave.end_date} · {row.original_leave_type_code} → {row.new_leave_type_code} · {row.new_total_days} day(s)</p>
          ) : row.kind === 'half_day_session' ? (
            <p>{row.new_end_date} · {row.original_half_day_session ?? 'Session unspecified'} → {row.new_half_day_session} · 0.5 day</p>
          ) : (
            <p>{row.leave.start_date} to {row.leave.end_date} · {row.leave.total_days} days → {row.new_total_days} days{row.new_total_days > 0 ? ` through ${row.new_end_date}` : ''}</p>
          )}
          <p className="mt-1">{row.employee_reason}</p>
          {!(isHr && row.status === 'hr_review') && !(!isHr && row.status === 'manager_review') && <p className="mt-1 text-xs text-[var(--text-muted)]">
            {row.status === 'manager_review' ? 'Awaiting manager approval' : row.status === 'hr_review' ? 'Awaiting HR attendance verification' : row.status === 'applied' ? 'Applied' : 'Declined'}
          </p>}
          {row.manager_note && <p className="mt-1 text-xs">Manager note · {row.manager_note}</p>}
          {row.internal_note && <p className="mt-1 text-xs">HR note · {row.internal_note}</p>}
          {isHr && row.status === 'hr_review' && <>
            {(attendance.get(row.id)?.length ?? 0) > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-[var(--text-muted)]" aria-label="Recent attendance during leave">
                {attendance.get(row.id)?.map((punch, index) => (
                  <li key={`${punch.date}-${index}`}>{punch.date} · In {punch.in_time || '—'} · Out {punch.out_time || '—'}</li>
                ))}
              </ul>
            )}
            <Link href="/leave/attendance" className="mt-2 inline-block text-[var(--accent)] underline">Open attendance for verification · {row.leave.employee?.employee_code}</Link>
            <LeaveCorrectionReview id={row.id} hr requiresLwpReason={row.new_leave_type_code === 'LWP'} />
          </>}
          {!isHr && row.status === 'manager_review' && <LeaveCorrectionReview id={row.id} hr={false} />}
        </article>
      ))}
      <div className="flex gap-4 text-sm text-[var(--accent)]">
        {page > 1 && <Link href={`?correctionPage=${page - 1}#leave-corrections`}>Previous corrections</Link>}
        {(data?.length ?? 0) > size && <Link href={`?correctionPage=${page + 1}#leave-corrections`}>More corrections</Link>}
      </div>
    </section>
  );
}
