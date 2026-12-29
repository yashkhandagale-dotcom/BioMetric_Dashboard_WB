import { generateVAPIDKeys } from 'web-push';
import { getCurrentEmployee } from '@/lib/leaveSupabase/getCurrentEmployee';
import { createLeaveServiceClient } from '@/lib/leaveSupabase/server';
import { validPushEndpoint } from '@/lib/payrollReminders';

export async function POST(req: Request) {
  const employee = await getCurrentEmployee();
  if (!employee || !req.headers.get('content-type')?.startsWith('application/json') ||
      req.headers.get('sec-fetch-site') === 'cross-site') return new Response(null, { status: 403 });
  const db = createLeaveServiceClient();
  const data = await req.json().catch(() => null);
  const failure = () => Response.json({ error: 'Browser reminders unavailable.' }, { status: 503 });
  if (data?.action === 'key') {
    const read = () => db.from('payroll_push_keys').select('public_key').maybeSingle();
    let key = await read();
    if (key.error) return failure();
    if (!key.data) {
      const pair = generateVAPIDKeys();
      const { error } = await db.from('payroll_push_keys').insert({ public_key: pair.publicKey, private_key: pair.privateKey });
      if (error && error.code !== '23505') return failure();
      key = await read();
    }
    return key.data ? Response.json({ key: key.data.public_key }) : failure();
  }
  const { endpoint, keys } = data?.subscription ?? {};
  if (!validPushEndpoint(endpoint)) return new Response(null, { status: 400 });
  if (data.action === 'remove') {
    const { error } = await db.from('payroll_subscriptions').delete().eq('employee_id', employee.id).eq('endpoint', endpoint);
    return error ? failure() : Response.json({ active: false });
  }
  if (data.action === 'status') {
    const { data: existing, error } = await db.from('payroll_subscriptions').select('employee_id')
      .eq('employee_id', employee.id).eq('endpoint', endpoint).maybeSingle();
    return error ? failure() : Response.json({ active: !!existing });
  }
  if (data.action !== 'subscribe' || !/^[\w-]{87}$/.test(keys?.p256dh) || !/^[\w-]{22}$/.test(keys?.auth))
    return new Response(null, { status: 400 });
  const { error } = await db.from('payroll_subscriptions').upsert({
    employee_id: employee.id, endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth },
  }, { onConflict: 'employee_id' });
  return error ? failure() : Response.json({ active: true });
}
