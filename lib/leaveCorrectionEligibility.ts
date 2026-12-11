import { LUNCH_END, LUNCH_START, timeToMins } from './hoursCalc';
import { getHolidayDateSet, isNonWorkingDay } from './workingDaysCalculator';

type CorrectionLeave = {
  startDate: string;
  endDate: string;
  totalDays: number;
  status: string;
  isHalfDay: boolean;
  halfDaySession?: string | null;
  advancePlState?: string | null;
};

export type CorrectionAction = 'request' | 'contact_hr' | null;
export type LeavePunch = { date: string; in_time: string | null; out_time: string | null };

const indiaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const indiaTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function getCorrectionWindow(asOf = new Date()) {
  const today = indiaDate.format(asOf);
  const [year, month, day] = today.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - (day >= 25 ? 1 : 2), 25));
  return {
    today,
    openStart: start.toISOString().slice(0, 10),
    minute: timeToMins(indiaTime.format(asOf)),
  };
}

export function isCorrectableApproval(leave: CorrectionLeave): boolean {
  return ['approved', 'auto_lwp'].includes(leave.status) &&
    leave.advancePlState !== 'reserved' && leave.advancePlState !== 'needs_review';
}

export function getSelfCorrectionBlock(
  leave: CorrectionLeave,
  window: ReturnType<typeof getCorrectionWindow>,
): 'unavailable' | 'future' | 'closed' | null {
  if (!isCorrectableApproval(leave)) return 'unavailable';
  if (leave.startDate > window.today || (leave.startDate === window.today &&
    leave.isHalfDay && leave.halfDaySession === 'PM' && window.minute < LUNCH_END)) return 'future';
  return leave.startDate < window.openStart ? 'closed' : null;
}

function validPunchMinutes(time: string | null): number {
  if (!time || !/^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time.trim())) return -1;
  return timeToMins(time);
}

export function punchesOverlapApprovedLeave(leave: CorrectionLeave, punch: LeavePunch, office: string): boolean {
  if (punch.date < leave.startDate || punch.date > leave.endDate) return false;
  const suppliedSpan = (Date.parse(leave.endDate) - Date.parse(leave.startDate)) / 86400000 + 1;
  if (suppliedSpan > 1 && leave.totalDays < suppliedSpan &&
    isNonWorkingDay(punch.date, office, getHolidayDateSet(office, [Number(punch.date.slice(0, 4))]))) return false;
  const start = validPunchMinutes(punch.in_time);
  const end = validPunchMinutes(punch.out_time);
  if (start < 0 || end <= start) return false;
  if (!leave.isHalfDay) return true;
  const overlapsAM = start < LUNCH_START;
  const overlapsPM = end > LUNCH_END;
  if (leave.halfDaySession === 'AM') return overlapsAM;
  if (leave.halfDaySession === 'PM') return overlapsPM;
  // A legacy half-day without a session only conflicts conclusively when
  // the attendance spans both possible leave sessions.
  return overlapsAM && overlapsPM;
}

export function getCorrectionAction(
  leave: CorrectionLeave,
  window: ReturnType<typeof getCorrectionWindow>,
  punches: LeavePunch[],
  office: string,
): CorrectionAction {
  const block = getSelfCorrectionBlock(leave, window);
  if (block === null) return 'request';
  if (block === 'closed' && punches.some((punch) => punch.date < window.openStart &&
    punchesOverlapApprovedLeave(leave, punch, office))) return 'contact_hr';
  return null;
}
