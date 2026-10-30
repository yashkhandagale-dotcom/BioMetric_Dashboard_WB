// D1-4: Exception / Policy Violation Badge
// Used across EmployeeCard, ApprovalCard, and CalendarDayDrawer to signal
// exceptions (e.g. LWP policy conversions, missing certificates, overdrawn balances).

export default function ViolationBadge({
  count,
  label,
}: {
  count?: number;
  label?: string;
}) {
  if (!count) return null;

  return (
    <span
      title={label ? label : `${count} open exception${count === 1 ? '' : 's'}`}
      className="shrink-0 inline-flex items-center gap-1 bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-400 text-[10px] font-semibold rounded-full px-2 py-0.5"
    >
      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
      {label || `${count} ${count === 1 ? 'exception' : 'exceptions'}`}
    </span>
  );
}
