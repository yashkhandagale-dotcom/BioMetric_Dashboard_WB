import { NextRequest, NextResponse } from 'next/server';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { getManagedEmployeeIds } from '@/lib/leaveSupabase/organization';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function GET() {
  const actor = await getCurrentEmployee();
  if (actor?.role !== 'manager' && actor?.role !== 'lead') {
    return NextResponse.json({ error: 'Only managers and leads can manage team events.' }, { status: 403 });
  }
  const { data, error } = await createLeaveServiceClient().from('scheduled_work_events')
    .select('id, employee_ids, event_type, title, start_date, end_date, session, updated_at')
    .eq('created_by', actor.id).order('start_date', { ascending: false }).order('id');
  if (error) return NextResponse.json({ error: 'Could not load scheduled events.' }, { status: 500 });
  return NextResponse.json({ events: data ?? [] }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const actor = await getCurrentEmployee();
  if (actor?.role !== 'manager' && actor?.role !== 'lead') {
    return NextResponse.json({ error: 'Only managers and leads can schedule team events.' }, { status: 403 });
  }
  const data = await req.json().catch(() => null);
  const { id, updatedAt, from, to, eventType, session, employeeIds } = data ?? {};
  const title = typeof data?.title === 'string' ? data.title.trim() : '';
  if (!title || !['meeting', 'office_trip'].includes(eventType) || !['full', 'AM', 'PM'].includes(session)
    || !isDate(from) || !isDate(to) || to < from || (session !== 'full' && from !== to)
    || !Array.isArray(employeeIds) || employeeIds.length === 0 || employeeIds.some((item) => typeof item !== 'string')
    || (id !== undefined && (typeof id !== 'string' || typeof updatedAt !== 'string'))) {
    return NextResponse.json({ error: 'Select employees, enter an event and valid dates, and use AM or PM only for a single day.' }, { status: 400 });
  }

  const db = createLeaveServiceClient();
  const ids = [...new Set<string>(employeeIds)];
  const managed = actor.role === 'manager' ? await getManagedEmployeeIds(db, actor.id) : null;
  if (managed?.error) return NextResponse.json({ error: 'Could not verify your team.' }, { status: 500 });
  if (managed && ids.some((item) => !managed.employeeIds.includes(item))) {
    return NextResponse.json({ error: 'Select only employees in your team.' }, { status: 403 });
  }
  const participants = db.from('employees').select('id').in('id', ids)
    .eq('is_deleted', false).neq('employment_status', 'exited').neq('id', actor.id);
  if (actor.role === 'lead') participants.eq('reporting_lead_id', actor.id);
  const { data: allowed, error: scopeError } = await participants;
  if (scopeError) return NextResponse.json({ error: 'Could not verify event participants.' }, { status: 500 });
  if (allowed?.length !== ids.length) return NextResponse.json({ error: 'Select only active employees in your team.' }, { status: 403 });

  const event = {
    employee_ids: ids, event_type: eventType, title, start_date: from, end_date: to,
    session, updated_at: new Date().toISOString(),
  };
  const query = id
    ? db.from('scheduled_work_events').update(event).eq('id', id).eq('created_by', actor.id).eq('updated_at', updatedAt)
    : db.from('scheduled_work_events').insert({ ...event, created_by: actor.id });
  const { data: saved, error } = await query.select('id').maybeSingle();
  if (error) return NextResponse.json({ error: 'Could not save the scheduled event.' }, { status: 500 });
  if (!saved) return NextResponse.json({ error: 'This event changed or is no longer available. Reload before editing it.' }, { status: 409 });
  return NextResponse.json({ id: saved.id });
}
