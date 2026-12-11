import { reportPublicError } from '@/lib/serverErrors';
import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient, createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { getEffectiveApproverId } from '@/lib/leaveSupabase/organization';

function approvalRequestTable(notification: { type: string; title: string }) {
  const title = notification.title.toLowerCase();
  if (title === 'leave correction requested' || title === 'leave correction ready for hr') return null;
  if (notification.type === 'wfh_submitted') return 'wfh_requests';
  if (notification.type === 'leave_submitted' || notification.type === 'leave_start_pending') return 'leave_requests';
  if (notification.type === 'leave_reminder') {
    if (title.includes('requested a day be regularised') || title.includes('regularisation request is waiting on you')) {
      return 'leave_regularisations';
    }
    if (title.includes('waiting on you')) return 'leave_requests';
  }
  return null;
}

// notifyLeaveEvent.ts / sendLeaveReminder have been writing rows into
// `notifications` since the leave tracker overhaul (see that file's
// header comment) — for every approve/reject/cancel AND for every HR
// "Send Reminder" click. Nothing in the app ever read them back out for
// a signed-in employee/manager, which is why reminders looked like
// they were silently vanishing: they were being recorded, just never
// displayed anywhere. This route (+ NotificationBell.tsx) is the read
// side of that same table — no changes to how/when rows get written.
export async function GET(_req: NextRequest) {
  const supabase = await createLeaveClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const { data: actingEmployee } = await supabase.from('employees').select('id, role').eq('auth_user_id', user.id).maybeSingle();
  if (!actingEmployee) return NextResponse.json({ error: 'Employee record not found for this account' }, { status: 403 });

  const service = createLeaveServiceClient();
  const { data, error } = await service
    .from('notifications')
    .select('id, type, title, body, is_read, created_at, leave_request_id')
    .eq('recipient_employee_id', actingEmployee.id)
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/notifications") }, { status: 500 });

  const notifications = data ?? [];
  const canReview = ['manager', 'lead', 'hr_super_admin'].includes(actingEmployee.role);
  const requests = new Map<string, string>();

  if (canReview) {
    const tables = ['leave_requests', 'wfh_requests', 'leave_regularisations'] as const;
    const lookups = await Promise.all(tables.map(async (table) => {
      const ids = [...new Set(notifications.flatMap((notification) =>
        approvalRequestTable(notification) === table && notification.leave_request_id ? [notification.leave_request_id] : []
      ))];
      if (!ids.length) return null;
      const result = await service.from(table).select('id, employee_id')
        .in('id', ids).eq('status', 'pending');
      for (const row of result.data ?? []) requests.set(`${table}:${row.id}`, row.employee_id);
      return result.error;
    }));
    const lookupError = lookups.find(Boolean);
    if (lookupError) return NextResponse.json({ error: reportPublicError(lookupError, "app/api/leave/notifications") }, { status: 500 });
  }

  const allowedEmployees = new Set<string>();
  const assignedLeads = new Set<string>();
  const employeeIds = [...new Set(requests.values())].filter((id) => id !== actingEmployee.id);
  if (employeeIds.length > 0) {
    const { data: employees, error: employeeError } = await service.from('employees')
      .select('id, department, reporting_lead_id').in('id', employeeIds);
    if (employeeError) return NextResponse.json({ error: reportPublicError(employeeError, "app/api/leave/notifications") }, { status: 500 });
    await Promise.all((employees ?? []).map(async (employee) => {
      const { approverId } = await getEffectiveApproverId(service, employee);
      if (approverId === actingEmployee.id) allowedEmployees.add(employee.id);
      if (employee.reporting_lead_id === actingEmployee.id) assignedLeads.add(employee.id);
    }));
  }

  const visibleNotifications = notifications.flatMap<(typeof notifications)[number] & {
    can_review: boolean; can_quick_approve: boolean; review_url?: string;
  }>((notification) => {
    if ((notification.type === 'leave_submitted' && notification.title === 'Leave correction requested') ||
        (notification.type === 'leave_approved' && notification.title === 'Leave correction ready for HR')) {
      return [{
        ...notification, can_review: canReview, can_quick_approve: false,
        review_url: '/leave/approvals#leave-corrections',
      }];
    }
    const table = approvalRequestTable(notification);
    if (!table) return [{ ...notification, can_review: false, can_quick_approve: false }];
    const employeeId = requests.get(`${table}:${notification.leave_request_id}`);
    if (notification.type === 'leave_start_pending') {
      if (actingEmployee.role !== 'hr_super_admin') return [];
      return [{ ...notification, can_review: !!employeeId && employeeId !== actingEmployee.id, can_quick_approve: false }];
    }
    if (!employeeId || !(allowedEmployees.has(employeeId) ||
      (table === 'leave_requests' && (assignedLeads.has(employeeId) || actingEmployee.role === 'hr_super_admin')))) return [];
    return [{
      ...notification,
      can_review: true,
      can_quick_approve: table === 'leave_requests' && actingEmployee.role !== 'hr_super_admin',
      review_url: table === 'leave_requests' ? `/leave/approvals?leaveRequestId=${encodeURIComponent(notification.leave_request_id!)}` : undefined,
    }];
  });
  const unreadCount = visibleNotifications.filter((n) => !n.is_read).length;
  return NextResponse.json({ notifications: visibleNotifications, unreadCount });
}

// Marks one notification (or, with `all: true`, every unread notification
// for this employee) as read. Called when the bell dropdown opens
// (mark-all) and isn't otherwise exposed per-row — there's nothing else
// to do with an individual notification once it's been seen.
export async function PATCH(req: NextRequest) {
  const supabase = await createLeaveClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const { data: actingEmployee } = await supabase.from('employees').select('id').eq('auth_user_id', user.id).maybeSingle();
  if (!actingEmployee) return NextResponse.json({ error: 'Employee record not found for this account' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const { id, all } = body as { id?: string; all?: boolean };

  const service = createLeaveServiceClient();
  let query = service.from('notifications').update({ is_read: true }).eq('recipient_employee_id', actingEmployee.id);
  query = all ? query.eq('is_read', false) : query.eq('id', id ?? '00000000-0000-0000-0000-000000000000');

  const { error } = await query;
  if (error) return NextResponse.json({ error: reportPublicError(error, "app/api/leave/notifications") }, { status: 500 });
  return NextResponse.json({ ok: true });
}
