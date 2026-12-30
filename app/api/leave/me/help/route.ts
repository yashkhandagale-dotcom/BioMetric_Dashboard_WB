import { NextRequest, NextResponse } from 'next/server';
import { createLeaveClient } from '@/lib/leaveSupabase/server';
import { getEmployeeBalanceBreakdown } from '@/lib/leaveSupabase/getEmployeeBalances';
import { getEmployeeAttendanceKPIs } from '@/lib/leaveSupabase/getEmployeeAttendanceKPIs';
import { monthBounds } from '@/lib/leaveCalendar';
import { getIndiaLeaveFY, formatFYLabel } from '@/lib/leaveSupabase/fyHelpers';

type Intent = 'attendance_formula' | 'attendance_data' | 'balance' | 'no_balance_apply' | 'year_end' | 'requests' | 'unmarked' | 'apply' | 'help_menu' | 'fallback';

const DEFAULT_SUGGESTIONS = [
  'How are my attendance numbers calculated?',
  'Show my leave balance',
  'Check my submitted requests',
  'What is Unmarked Leave?',
  'What is the carry-forward / year-end rule?',
  'How do I apply for leave or WFH?',
];

const ATTENDANCE_FORMULA_SUGGESTIONS = [
  'How is attendance rate calculated?',
  'What counts as a late arrival?',
  'What counts as an early exit?',
  'Difference between actual and effective hours?',
  'How is productivity lost calculated?',
];

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function classify(question: string): Intent {
  const q = normalize(question);
  if (/^(hi|hello|hey|good morning|good afternoon|good evening|help|menu|options|topics)$/.test(q) ||
      /(how (do i |to |can i )?ask|another question|what (else )?can (you|i) ask|what can you do|show (me )?(options|topics|examples|help))/.test(q)) {
    return 'help_menu';
  }
  const formulaWords = /(how|what).{0,45}(calculat|formula|mean)|\bcalculated\b|\bcalculation\b|\bformula\b|\bcounts as\b|\bcounted as\b|\bdefinition\b|\bdefine\b|what (is|are) .*\b(late|early|attendance|average|avg|hour|hours|productivity)\b|difference between .*\b(actual|effective)\b/.test(q);
  if ((/\b(attendance|late|early|average|avg|hour|hours|productivity|actual|effective)\b/.test(q)) && (formulaWords || /\bwhy\b.{0,35}\b(late|early)\b/.test(q))) return 'attendance_formula';
  if (/(no|without|zero|not enough|insufficient|dont have|don t have|do not have).{0,30}\b(balance|sl|cl|pl)\b|\bbalance\b.{0,30}\b(apply|leave|request)\b/.test(q) && /\b(apply|submit|request|can i)\b/.test(q)) return 'no_balance_apply';
  if (/unmarked|missed punch|attendance issue|attendance exception/.test(q)) return 'unmarked';
  if (/carry.?forward|encash|lapse|lapsed|year.?end|year end/.test(q)) return 'year_end';
  if (/\b(balance|sl|cl|pl)\b|sick leave|casual leave|planned leave/.test(q)) return 'balance';
  if (/\b(apply|submit|correct|cancel|reapply)\b/.test(q) && !/\b(check|status|history|show|track)\b/.test(q)) return 'apply';
  if (/\b(request|requests)\b|leave history|applied leave|applied wfh|wfh status/.test(q)) return 'requests';
  if (/\bwfh\b|work from home/.test(q)) return 'apply';
  if (/\b(attendance|late|early|hours|present|absent|productivity)\b/.test(q)) return 'attendance_data';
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

function formulaAnswer(question: string): { answer: string; suggestions?: string[] } {
  const q = normalize(question);
  if (/\battendance rate\b/.test(q)) {
    return { answer: 'Attendance rate is present-day equivalents divided by scheduled working days, multiplied by 100. Half-days count as 0.5 present day. Approved leave is shown separately and is not removed from the scheduled-day denominator.' };
  }
  if (/\bearly\b/.test(q)) {
    return { answer: 'An early exit is counted when your recorded out-time is earlier than your office’s configured shift end time.' };
  }
  if (/\blate\b/.test(q)) {
    return { answer: 'A late arrival is counted when your recorded in-time is later than your office’s configured shift start time. The exact threshold follows your office’s configured shift.' };
  }
  if (/\bproductivity\b/.test(q)) {
    return { answer: 'Productivity lost is the shift-time shortfall across present days, compared with your office’s configured shift duration.' };
  }
  const mentionsActual = /\bactual\b/.test(q);
  const mentionsEffective = /\beffective\b|\baverage\b|\bavg\b/.test(q);
  if (mentionsActual && mentionsEffective) {
    return { answer: 'Actual hours use your raw punch duration (lunch included). Effective hours subtract the standard lunch break to show net work hours. Days without a valid duration are excluded from averages.' };
  }
  if (mentionsActual) {
    return { answer: 'Actual hours use the raw punch duration, including lunch.' };
  }
  if (mentionsEffective || /\bhours?\b/.test(q)) {
    return { answer: 'Average effective hours use valid present-day work durations, with the standard lunch deduction applied. Days without a valid duration are excluded from the average.' };
  }
  return {
    answer:
      'Here’s how your attendance numbers are calculated:\n' +
      '• Attendance Rate: Present-day equivalents (half-day = 0.5) ÷ scheduled working days × 100.\n' +
      '• Late Arrival / Early Exit: In-time later than shift start, or out-time earlier than shift end (per your office shift config).\n' +
      '• Actual vs. Effective Hours: Actual is raw punch time (with lunch); Effective deducts the standard lunch break.\n' +
      '• Productivity Lost: Total shift-time shortfall across present days vs. your configured shift duration.\n\n' +
      'Tap a topic below for more detail on any metric.',
    suggestions: ATTENDANCE_FORMULA_SUGGESTIONS,
  };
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
  if (!employee || !['employee', 'lead', 'manager', 'hr'].includes(employee.role)) {
    return NextResponse.json({ error: 'Personal help is not available to this account.' }, { status: 403 });
  }

  const intent = classify(question);
  if (intent === 'help_menu') {
    return NextResponse.json({
      answer: 'Just type a question below anytime, or tap any of these quick topics to ask:',
      kind: 'rule',
      suggestions: DEFAULT_SUGGESTIONS,
    });
  }
  if (intent === 'attendance_formula') {
    const result = formulaAnswer(question);
    return NextResponse.json({ answer: result.answer, kind: 'rule', suggestions: result.suggestions });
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
    answer: 'I didn’t quite match that question. You can tap any topic below or type a question about attendance, leave balances, requests, policies, or WFH.',
    kind: 'fallback',
    suggestions: DEFAULT_SUGGESTIONS,
  });
}
