import { timingSafeEqual } from 'node:crypto';
import { sendNotification } from 'web-push';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { getAttendanceExceptionsRange, selectAllRows } from '@/lib/attendanceExceptions';
import { hasBulkRegularisationSchema } from '@/lib/bulkRegularisation';
import { cutoffWindow, reminders, validPushEndpoint } from '@/lib/payrollReminders';

export const maxDuration = 60;
type Subscription = { employee_id: string; endpoint: string; keys: { auth: string; p256dh: string } };
type Person = { id: string; role: string; reporting_lead_id: string | null };
type Reg = { employee_id: string; regularised_date: string; bulk_dates?: string[]; bulk_parent_id?: string };
type Leave = { employee_id: string; start_date: string; end_date: string; status: string };

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from('Bearer ' + secret);
  const actual = Buffer.from(request.headers.get('authorization') ?? '');
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return new Response(null, { status: 401 });
  const window = cutoffWindow(new Date());
  if (!window) return Response.json({ skipped: true });
  try {
    const db = createLeaveServiceClient();
    const { cycle, start, end } = window;
    const subs = await selectAllRows<Subscription>((a,b) => db.from('payroll_subscriptions')
      .select('employee_id,endpoint,keys').order('employee_id').range(a,b));
    if (subs.error) throw new Error();
    if (!subs.data.length) return Response.json({ sent: 0 });
    const bulk = await hasBulkRegularisationSchema(db);
    const [keys, people, exceptions, leaves, regs, wfh] = await Promise.all([
      db.from('payroll_push_keys').select('public_key,private_key').single(),
      selectAllRows<Person>((a,b) => db.from('employees').select('id,role,reporting_lead_id')
        .eq('is_deleted', false).neq('employment_status','exited').order('id').range(a,b)),
      getAttendanceExceptionsRange(db, start, end, { payrollAbsenceCoverage: true }),
      selectAllRows<Leave>((a,b) => db.from('leave_requests').select('employee_id,start_date,end_date,status')
        .or('status.eq.pending,and(status.in.(approved,auto_lwp),start_date.lte.' + end + ',end_date.gte.' + start + ')')
        .order('id').range(a,b)),
      selectAllRows<Reg>((a,b) =>
        db.from('leave_regularisations').select(bulk ? 'employee_id,regularised_date,bulk_dates,bulk_parent_id' : 'employee_id,regularised_date')
          .eq('status','pending').order('id').range(a,b).returns<Reg[]>()),
      selectAllRows<{ employee_id: string }>((a,b) => db.from('wfh_requests').select('employee_id')
        .eq('status','pending').order('id').range(a,b)),
    ]);
    if (!keys.data || people.error || leaves.error || regs.error || wfh.error) throw new Error();
    const api = keys.data;
    const persons = new Map(people.data.map(p => [p.id,p]));
    const pending = [...leaves.data.filter(l => l.status === 'pending'), ...wfh.data,
      ...regs.data.filter(r => !r.bulk_parent_id)].filter(r => persons.has(r.employee_id));
    const personal = new Map<string, Set<string>>();
    function add(id: string, date: string, short: boolean) {
      if (regs.data.some(r => r.employee_id === id && (r.regularised_date === date || r.bulk_dates?.includes(date)))) return;
      if (leaves.data.some(l => (short || l.status === 'pending') && l.employee_id === id &&
          l.start_date <= date && l.end_date >= date)) return;
      const dates = personal.get(id) ?? new Set<string>();
      personal.set(id, dates.add(date));
    }
    for (const a of exceptions.absentees) add(a.employeeId, a.date, false);
    for (const h of exceptions.halfDayCandidates) add(h.employeeId, h.date, true);
    const review = [...personal.values()].reduce((n, dates) => n + dates.size, 0);
    let sent = 0, failed = 0;
    async function notify(sub: Subscription) {
      const person = persons.get(sub.employee_id);
      if (!person || !validPushEndpoint(sub.endpoint)) return;
      const { id, role } = person;
      const admin = role === 'hr_super_admin';
      const managed = role === 'manager' ? await getManagedEmployeeIds(db, id) : null;
      if (managed?.error) throw new Error();
      const team = new Set(managed?.employeeIds ?? []);
      const count = pending.filter(r => r.employee_id !== id && (admin || team.has(r.employee_id) ||
        (role === 'lead' && persons.get(r.employee_id)?.reporting_lead_id === id))).length;
      for (const item of reminders(personal.get(id)?.size ?? 0, count, review, admin)) {
        const claim = { cycle, employee_id: id, kind: item.kind };
        const { error } = await db.from('payroll_reminders').insert(claim);
        if (error?.code === '23505') continue;
        if (error) throw new Error();
        try {
          await sendNotification(sub, JSON.stringify({ ...item, tag: cycle + '-' + item.kind }), {
            TTL: 1800, timeout: 6000, vapidDetails: {
              subject: 'https://wonderbiz.in', publicKey: api.public_key, privateKey: api.private_key,
            },
          });
          sent++;
          await db.from('payroll_reminders').update({ delivered_at: new Date().toISOString() }).match(claim);
        } catch (err) {
          failed++;
          if ([404,410].includes((err as { statusCode: number }).statusCode)) {
            await db.from('payroll_subscriptions').delete().eq('employee_id', id).eq('endpoint', sub.endpoint);
          }
        }
      }
    }
    for (let i = 0; i < subs.data.length; i += 10) {
      await Promise.all(subs.data.slice(i, i + 10).map(notify));
    }
    return Response.json({ sent, failed }, { status: failed ? 502 : 200 });
  } catch {
    return Response.json({ error: 'Payroll reminder job failed.' }, { status: 500 });
  }
}
