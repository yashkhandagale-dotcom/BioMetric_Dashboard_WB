import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { getEmployeeBalanceBreakdown } from '@/lib/leaveSupabase/getEmployeeBalances';
import { getEmployeeAttendanceKPIs } from '@/lib/leaveSupabase/getEmployeeAttendanceKPIs';
import { monthBounds } from '@/lib/leaveCalendar';
import { getIndiaLeaveFY, formatFYLabel } from '@/lib/leaveSupabase/fyHelpers';

type Intent = 'attendance_formula' | 'attendance_data' | 'balance' | 'no_balance_apply' | 'year_end' | 'requests' | 'unmarked' | 'apply' | 'fallback';

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function classify(question: string): Intent {
  const q = normalize(question);
  const formulaWords = /(how|what).{0,45}(calculat|formula|mean)|calculated|calculation|formula|what (is|are) .*(late|early|attendance|average|hour|productivity)/.test(q);
  if ((/attendance|late|early|average|avg|hour|productivity/.test(q)) && (formulaWords || /why.{0,35}(late|early)/.test(q))) return 'attendance_formula';
  if (/(no|without|zero|not enough|insufficient|dont have|don t have|do not have).{0,30}(balance|sl|cl|pl)|balance.{0,30}(apply|leave|request)/.test(q) && /apply|submit|request|can i/.test(q)) return 'no_balance_apply';
  if (/unmarked|missed punch|attendance issue|attendance exception/.test(q)) return 'unmarked';
  if (/carry.?forward|encash|lapse|lapsed|year.?end|year end/.test(q)) return 'year_end';
  if (/balance|sl\b|sick leave|casual leave|planned leave|pl\b|\bcl\b/.test(q)) return 'balance';
  if (/(apply|submit|correct|cancel|reapply)/.test(q) && !/(check|status|history|show|track)/.test(q)) return 'apply';
  if (/request|requests|leave history|applied leave|applied wfh|wfh status/.test(q)) return 'requests';
  if (/wfh|work from home/.test(q)) return 'apply';
  if (/attendance|late|early|hours|present|absent|productivity/.test(q)) return 'attendance_data';
  return 'fallback';
}

function monthForQuestion(question: string, fallbackMonth: string): string {
  const q = normalize(question);
  const now = new Date(`${fallbackMonth}-15T12:00:00`);
  const explicit = q.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
  if (explicit) return `${explicit[1]}-${explicit[2].padStart(2, '0')}`;
  if (/last month|previous month/.test(q)) now.setMonth(now.getMonth() - 1);
  else if (/this month|current month/.test(q)) return now.toISOString().slice(0, 7);
  else {
    const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    const found = months.findIndex((name) => q.includes(name));
    if (found >= 0) {
      const year = q.match(/\b20\d{2}\b/)?.[0] ?? String(now.getFullYear());
      return `${year}-${String(found + 1).padStart(2, '0')}`;
    }
  }
  return fallbackMonth;
}

function formulaAnswer(question: string) {
  const q = normalize(question);
  if (/attendance rate/.test(q)) return 'Attendance rate is present-day equivalents divided by scheduled working days, multiplied by 100. Half-days count as 0.5 present day. Approved leave is shown separately and is not removed from the scheduled-day denominator.';
  if (/early/.test(q)) return 'An early exit is counted when your recorded out-time is earlier than your office’s configured shift end time.';
  if (/late/.test(q)) return 'A late arrival is counted when your recorded in-time is later than your office’s configured shift start time. The exact threshold follows your office’s configured shift.';
  if (/productivity/.test(q)) return 'Productivity lost is the shift-time shortfall across present days, compared with your office’s configured shift duration.';
  if (/actual/.test(q)) return 'Actual hours use the raw punch duration, including lunch.';
  if (/effective|average|avg|hours/.test(q)) return 'Average effective hours use valid present-day work durations, with the standard lunch deduction applied. Days without a valid duration are excluded from the average.';
  return 'Attendance figures use the app’s configured shift and attendance rules. Ask about a specific metric—attendance rate, late arrival, early exit, average hours, or productivity lost—and I’ll explain it.';
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 500) : '';
  const requestedMonth = typeof body.month === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(body.month) ? body.month : undefined;
  if (!question) return NextResponse.json({ error: 'Enter a question to get help.' }, { status: 400 });

  const supabase = await createLeaveClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Please sign in again to use employee help.' }, { status: 401 });

  const { data: employee } = await supabase.from('employees').select('id, role').eq('auth_user_id', user.id).maybeSingle();
  if (!employee || employee.role !== 'employee') {
    return NextResponse.json({ error: 'Employee help is available to employee accounts.' }, { status: 403 });
  }

  const intent = classify(question);
  if (intent === 'attendance_formula') {
    return NextResponse.json({ answer: formulaAnswer(question), kind: 'rule' });
  }
  if (intent === 'unmarked') {
    return NextResponse.json({
      answer: 'In this app, Unmarked Leave means there is no valid attendance punch and no approved leave, WFH, holiday, or weekly off recorded for that day. It is awaiting review; it does not automatically count as LWP. Open Attendance to review your issue.',
      kind: 'rule', link: { label: 'Open Attendance', href: '/leave/attendance' },
    });
  }
  if (intent === 'year_end') {
    const q = normalize(question);
    if (/\bmy\b|of my|will i|am i eligible/.test(q)) {
      const fy = getIndiaLeaveFY();
      const { rows, error } = await getEmployeeBalanceBreakdown(supabase, employee.id, fy);
      if (error) return NextResponse.json({ error: 'I could not check your current leave balance right now. Please try again.' }, { status: 503 });
      const pool = rows.filter((row) => ['SL', 'CL', 'PL'].includes(row.code)).reduce((sum, row) => sum + Math.max(0, Number(row.remaining) || 0), 0);
      const carry = Math.min(7, pool);
      const encash = Math.min(7, Math.max(0, pool - carry));
      const lapse = Math.max(0, pool - carry - encash);
      return NextResponse.json({
        answer: `Based on your current ${formatFYLabel(fy)} balance of ${pool.toFixed(2)} pooled SL, CL, and PL days, the app’s year-end rule estimates ${carry.toFixed(2)} days for carry-forward, ${encash.toFixed(2)} days eligible for encashment, and ${lapse.toFixed(2)} days to lapse. This is an estimate from your current balance; HR’s year-end review determines the final settlement.`,
        kind: 'personal', period: formatFYLabel(fy),
      });
    }
    return NextResponse.json({
      answer: `The app’s year-end rule pools eligible unused SL, CL, and PL: up to 7 days carry forward, the next 7 days are eligible for encashment, and the remainder lapses. This is the policy rule for ${formatFYLabel(getIndiaLeaveFY())}; your personal settlement amount depends on your year-end balance and HR’s final review.`,
      kind: 'rule',
    });
  }
  if (intent === 'balance') {
    const fy = getIndiaLeaveFY();
    const { rows, error } = await getEmployeeBalanceBreakdown(supabase, employee.id, fy);
    if (error) return NextResponse.json({ error: 'I could not load your leave balance right now. Please try again.' }, { status: 503 });
    const paid = rows.filter((row) => row.code !== 'LWP');
    const answer = paid.length
      ? `Your current leave balances for ${formatFYLabel(fy)} are: ${paid.map((row) => `${row.label}: ${Number(row.remaining).toFixed(2)} days remaining (${Number(row.entitled).toFixed(2)} entitled, ${Number(row.used).toFixed(2)} used)`).join('; ')}.${rows.some((row) => row.code === 'LWP') ? ` LWP used: ${Number(rows.find((row) => row.code === 'LWP')?.used ?? 0).toFixed(2)} days.` : ''}`
      : `I couldn’t find paid leave balance rows for ${formatFYLabel(fy)}. If you expected a balance, please contact HR to check your setup.`;
    return NextResponse.json({ answer, kind: 'personal', period: formatFYLabel(fy), link: { label: 'Open My Leave', href: '/leave/me' } });
  }
  if (intent === 'no_balance_apply') {
    const { rows, error } = await getEmployeeBalanceBreakdown(supabase, employee.id, getIndiaLeaveFY());
    if (error) return NextResponse.json({ error: 'I could not check your leave balances right now. Please try again.' }, { status: 503 });
    const alternatives = rows.filter((row) => row.code !== 'LWP' && row.remaining > 0);
    const available = alternatives.length
      ? `You have ${alternatives.map((row) => `${row.label}: ${Number(row.remaining).toFixed(2)} days`).join('; ')} available. You can select an available type in the leave form.`
      : 'You have no paid leave balance available right now.';
    return NextResponse.json({
      answer: `${available} You can also choose Leave Without Pay (LWP), which does not need a paid balance. The form previews the policy result before you submit.`,
      kind: 'personal', link: { label: 'Open My Leave', href: '/leave/me' },
    });
  }
  if (intent === 'requests') {
    const [{ data: leaves, error: leaveError }, { data: wfh, error: wfhError }] = await Promise.all([
      supabase.from('leave_requests').select('id, start_date, end_date, status, total_days, leave_types(display_name)').eq('employee_id', employee.id).order('applied_on', { ascending: false }).limit(8),
      supabase.from('wfh_requests').select('id, start_date, end_date, status, is_half_day').eq('employee_id', employee.id).order('applied_on', { ascending: false }).limit(8),
    ]);
    if (leaveError || wfhError) return NextResponse.json({ error: 'I could not load your requests right now. Please try again.' }, { status: 503 });
    const items = [
      ...(leaves ?? []).map((row: any) => ({ type: row.leave_types?.display_name ?? 'Leave', start: row.start_date, end: row.end_date ?? row.start_date, status: row.status })),
      ...(wfh ?? []).map((row: any) => ({ type: 'WFH', start: row.start_date, end: row.end_date ?? row.start_date, status: row.status })),
    ].sort((a, b) => b.start.localeCompare(a.start)).slice(0, 6);
    const answer = items.length
      ? `Your recent requests (newest first): ${items.map((item) => `${item.type}, ${item.start}${item.end !== item.start ? ` to ${item.end}` : ''}: ${item.status}`).join('; ')}.`
      : 'I couldn’t find any leave or WFH requests for your account yet.';
    return NextResponse.json({ answer, kind: 'personal', link: { label: 'Open My Leave', href: '/leave/me' } });
  }
  if (intent === 'attendance_data') {
    const month = monthForQuestion(question, requestedMonth ?? new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) + 'T12:00:00').toISOString().slice(0, 7));
    const { start, end } = monthBounds(month);
    const result = await getEmployeeAttendanceKPIs(supabase, employee.id, start, end);
    if (result.error) return NextResponse.json({ error: 'I could not load your attendance for that period. Please try again.' }, { status: 503 });
    const k = result.kpis;
    const q = normalize(question);
    const metrics: string[] = [];
    if (/attendance rate/.test(q) || /attendance/.test(q)) metrics.push(`attendance rate ${k.attendanceRate.toFixed(1)}%`);
    if (/absent|unmarked/.test(q)) metrics.push(`${k.absentDays} unmarked absent days`);
    if (/present day/.test(q)) metrics.push(`${k.presentDays.toFixed(1)} present days`);
    if (/late/.test(q)) metrics.push(`late days ${Math.round((k.lateArrivalRate / 100) * k.presentSampleSize)} (${k.lateArrivalRate.toFixed(0)}% of present days)`);
    if (/early/.test(q)) metrics.push(`early exits ${Math.round((k.earlyExitRate / 100) * k.presentSampleSize)}`);
    if (/average|avg|hours/.test(q)) metrics.push(`average effective hours ${k.avgEffectiveHoursPerDay.toFixed(1)} per day and actual hours ${k.avgActualHoursPerDay.toFixed(1)} per day`);
    if (/productivity/.test(q)) metrics.push(`productivity lost ${k.productivityLost.toFixed(1)}%`);
    if (!metrics.length) metrics.push(`attendance rate ${k.attendanceRate.toFixed(1)}%, late days ${Math.round((k.lateArrivalRate / 100) * k.presentSampleSize)}, early exits ${Math.round((k.earlyExitRate / 100) * k.presentSampleSize)}, average effective hours ${k.avgEffectiveHoursPerDay.toFixed(1)} per day`);
    return NextResponse.json({ answer: `For ${start} to ${end}: ${metrics.join('; ')}.`, kind: 'personal', period: `${start} to ${end}`, link: { label: 'Open Attendance', href: '/leave/attendance' } });
  }
  if (intent === 'apply') {
    const q = normalize(question);
    const wfh = /wfh|work from home/.test(q);
    if (/correct|cancel|reapply/.test(q)) {
      return NextResponse.json({
        answer: 'Open My Leave and find the request in your history. Use the available action there to correct, cancel, or reapply. Which actions are available depends on the request status and the app’s correction rules.',
        kind: 'rule', link: { label: 'Open My Leave', href: '/leave/me' },
      });
    }
    return NextResponse.json({
      answer: wfh
        ? 'Use the WFH button in the Leave Tracker sidebar to open the request form. Your WFH requests and their statuses are included when you ask me to check your requests.'
        : 'Use the Leave button in the Leave Tracker sidebar to open the leave form. The form checks your selected dates against the app’s leave rules and balance before you submit.',
      kind: 'rule', link: { label: wfh ? 'Open My Leave' : 'Open My Leave', href: '/leave/me' },
    });
  }
  return NextResponse.json({
    answer: 'I can help with attendance calculations and issues, your leave balance and requests, carry-forward/encashment/lapse rules, and applying for leave or WFH. Try asking one of those.',
    kind: 'fallback',
  });
}
