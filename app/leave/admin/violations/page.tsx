'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileHeart,
  FileSpreadsheet,
  FileText,
  Filter,
  History,
  Info,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import AdjustBalanceButton from '@/app/leave/admin/AdjustBalanceButton';
import { getFYStartYear } from '@/lib/leaveSupabase/fyHelpers';
import LeavePageHeader from '@/components/leave/LeavePageHeader';
import { formatOrdinalDate } from '@/lib/dateFormat';

export type ViolationType =
  | 'lwp_conversion'
  | 'missing_certificate'
  | 'early_probation_pl'
  | 'negative_balance'
  | 'half_day_shortfall';

export type Violation = {
  id: string;
  type: ViolationType;
  severity: 'high' | 'medium';
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  summary: string;
  detail: string;
  occurredOn: string;
  leaveRequestId?: string;
  leaveBalanceId?: string;
  leaveTypeCode?: string;
};

type FilterCategory = 'all' | 'action_required' | ViolationType;

interface CategoryConfig {
  title: string;
  shortLabel: string;
  actionRequired: boolean;
  statusBadge: string;
  icon: typeof ShieldAlert;
  color: {
    bg: string;
    border: string;
    text: string;
    badgeBg: string;
    badgeText: string;
    badgeBorder: string;
  };
  explanation: string;
  recommendedAction: string;
}

const CATEGORY_CONFIGS: Record<ViolationType, CategoryConfig> = {
  missing_certificate: {
    title: 'Medical Certificate Pending',
    shortLabel: 'Medical Certificates',
    actionRequired: true,
    statusBadge: 'Action Required',
    icon: FileHeart,
    color: {
      bg: 'bg-rose-500/10',
      border: 'border-rose-500/25',
      text: 'text-rose-600 dark:text-rose-400',
      badgeBg: 'bg-rose-500/15',
      badgeText: 'text-rose-700 dark:text-rose-300',
      badgeBorder: 'border-rose-500/30',
    },
    explanation:
      'Sick leave exceeded 2 consecutive days. Under company handbook policy, HR requires an official medical certificate on file.',
    recommendedAction:
      'Collect the doctor’s certificate from the employee, then enter the document reference number or storage link below.',
  },
  negative_balance: {
    title: 'Overdrawn Leave Balance',
    shortLabel: 'Overdrawn Balances',
    actionRequired: true,
    statusBadge: 'Action Required',
    icon: Scale,
    color: {
      bg: 'bg-red-500/10',
      border: 'border-red-500/25',
      text: 'text-red-600 dark:text-red-400',
      badgeBg: 'bg-red-500/15',
      badgeText: 'text-red-700 dark:text-red-300',
      badgeBorder: 'border-red-500/30',
    },
    explanation:
      'Employee leave balance has dropped below 0 days. Paid leave entitlements (SL/CL/PL) are capped and cannot remain negative.',
    recommendedAction:
      'Click Adjust Balance to credit the shortfall back or convert excess days to Leave Without Pay (LWP).',
  },
  half_day_shortfall: {
    title: 'Half-Day Attendance Shortfall',
    shortLabel: 'Attendance Shortfalls',
    actionRequired: false,
    statusBadge: 'Review Attendance',
    icon: Clock,
    color: {
      bg: 'bg-amber-500/10',
      border: 'border-amber-500/25',
      text: 'text-amber-600 dark:text-amber-400',
      badgeBg: 'bg-amber-500/15',
      badgeText: 'text-amber-700 dark:text-amber-300',
      badgeBorder: 'border-amber-500/30',
    },
    explanation:
      'Half-day leave was approved, but the employee’s biometric attendance recorded fewer than 4 hours (240 mins) worked on the remaining half.',
    recommendedAction:
      'Review attendance punch logs to check for missed punches or regularize worked hours before payroll cutoff.',
  },
  lwp_conversion: {
    title: 'Automated LWP Conversion',
    shortLabel: 'Policy Notices (LWP)',
    actionRequired: false,
    statusBadge: 'Recorded LWP',
    icon: FileSpreadsheet,
    color: {
      bg: 'bg-blue-500/10',
      border: 'border-blue-500/25',
      text: 'text-blue-600 dark:text-blue-400',
      badgeBg: 'bg-blue-500/15',
      badgeText: 'text-blue-700 dark:text-blue-300',
      badgeBorder: 'border-blue-500/30',
    },
    explanation:
      'This leave was recorded as Leave Without Pay (LWP). Review the recorded reason and dates.',
    recommendedAction:
      'This record is available for payroll review and audit.',
  },
  early_probation_pl: {
    title: 'Probation Planned Leave (Legacy)',
    shortLabel: 'Probation PL',
    actionRequired: false,
    statusBadge: 'Historical Audit',
    icon: History,
    color: {
      bg: 'bg-purple-500/10',
      border: 'border-purple-500/25',
      text: 'text-purple-600 dark:text-purple-400',
      badgeBg: 'bg-purple-500/15',
      badgeText: 'text-purple-700 dark:text-purple-300',
      badgeBorder: 'border-purple-500/30',
    },
    explanation:
      'Historical record of Planned Leave taken during the 4-month probation withholding period before the automated LWP policy engine was activated.',
    recommendedAction:
      'No immediate action required unless correcting past leave records. Can adjust balance if necessary.',
  },
};

const CURRENT_FY_START_YEAR = getFYStartYear();

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'U';
}

export default function ViolationsPage() {
  const [violations, setViolations] = useState<Violation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters & Search
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<FilterCategory>('all');
  const [showGuidance, setShowGuidance] = useState(true);

  // Certificate resolution
  const [certDrafts, setCertDrafts] = useState<Record<string, string>>({});
  const [certSaving, setCertSaving] = useState<string | null>(null);
  const [certSuccess, setCertSuccess] = useState<Record<string, boolean>>({});
  const [certError, setCertError] = useState<Record<string, string>>({});

  async function load(isRefresh = false) {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/leave/violations');
      const text = await res.text();
      const data = text ? JSON.parse(text) : {};
      if (!res.ok) {
        setError(data.error || `Could not load exceptions (${res.status}).`);
        return;
      }
      setViolations(data.violations ?? []);
    } catch {
      setError('Could not reach the server — check your connection and retry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    void load();
    function onChanged() { void load(true); }
    window.addEventListener('leave:directory-changed', onChanged);
    return () => window.removeEventListener('leave:directory-changed', onChanged);
  }, []);

  async function resolveCertificate(v: Violation) {
    const url = (certDrafts[v.id] || '').trim();
    if (!url) {
      setCertError((s) => ({ ...s, [v.id]: 'Please enter a certificate reference or document note.' }));
      return;
    }

    setCertSaving(v.id);
    setCertError((s) => ({ ...s, [v.id]: '' }));

    try {
      const res = await fetch('/api/leave/violations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leave_request_id: v.leaveRequestId, medical_certificate_url: url }),
      });
      const text = await res.text();
      const data = text ? JSON.parse(text) : {};
      if (!res.ok) {
        setCertError((s) => ({ ...s, [v.id]: data.error || `Could not save (${res.status}).` }));
        return;
      }

      setCertSuccess((s) => ({ ...s, [v.id]: true }));
      setTimeout(async () => {
        await load(true);
        setCertSuccess((s) => ({ ...s, [v.id]: false }));
      }, 1000);
    } catch {
      setCertError((s) => ({ ...s, [v.id]: 'Could not reach the server — check your connection and retry.' }));
    } finally {
      setCertSaving(null);
    }
  }

  // Counts & Metrics
  const metrics = useMemo(() => {
    const total = violations.length;
    const missingCert = violations.filter((v) => v.type === 'missing_certificate').length;
    const negativeBal = violations.filter((v) => v.type === 'negative_balance').length;
    const actionRequired = missingCert + negativeBal;
    const lwp = violations.filter((v) => v.type === 'lwp_conversion').length;
    const shortfall = violations.filter((v) => v.type === 'half_day_shortfall').length;
    const earlyProbation = violations.filter((v) => v.type === 'early_probation_pl').length;

    return {
      total,
      actionRequired,
      missingCert,
      negativeBal,
      lwp,
      shortfall,
      earlyProbation,
    };
  }, [violations]);

  // Filtered List
  const filteredViolations = useMemo(() => {
    const q = search.trim().toLowerCase();

    return violations.filter((v) => {
      // Category Filter
      if (selectedCategory === 'action_required') {
        if (v.type !== 'missing_certificate' && v.type !== 'negative_balance') return false;
      } else if (selectedCategory !== 'all') {
        if (v.type !== selectedCategory) return false;
      }

      // Search Query
      if (q) {
        const matchName = v.employeeName.toLowerCase().includes(q);
        const matchCode = v.employeeCode.toLowerCase().includes(q);
        const matchSummary = v.summary.toLowerCase().includes(q);
        const matchDetail = v.detail.toLowerCase().includes(q);
        if (!matchName && !matchCode && !matchSummary && !matchDetail) return false;
      }

      return true;
    });
  }, [violations, selectedCategory, search]);

  // CSV Export
  function exportCSV() {
    if (violations.length === 0) return;

    const headers = [
      'Type',
      'Category',
      'Action Required',
      'Employee Code',
      'Employee Name',
      'Summary',
      'Policy Detail',
      'Occurred Date',
    ];

    const rows = violations.map((v) => {
      const config = CATEGORY_CONFIGS[v.type];
      return [
        v.type,
        config?.title || v.type,
        config?.actionRequired ? 'YES' : 'NO',
        `"${v.employeeCode.replace(/"/g, '""')}"`,
        `"${v.employeeName.replace(/"/g, '""')}"`,
        `"${v.summary.replace(/"/g, '""')}"`,
        `"${v.detail.replace(/"/g, '""')}"`,
        v.occurredOn,
      ];
    });

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `policy_exceptions_export_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const hasActiveFilters = selectedCategory !== 'all' || search.trim().length > 0;

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header */}
      <LeavePageHeader
        icon={<ShieldAlert size={20} />}
        title="Policy Exceptions & Violations"
        description="Audit compliance flags, verify pending medical certificates, correct overdrawn balances, and review automated leave policy logs."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => load(true)}
              disabled={loading || refreshing}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-all shadow-xs disabled:opacity-50"
              title="Refresh exception derivations from real database records"
            >
              <RefreshCw size={13} className={refreshing ? 'animate-spin text-[var(--accent)]' : ''} />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>

            {violations.length > 0 && (
              <button
                type="button"
                onClick={exportCSV}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-all shadow-xs"
                title="Download all exception records as CSV"
              >
                <Download size={13} />
                Export CSV
              </button>
            )}
          </div>
        }
      />

      {/* Error Banner */}
      {error && (
        <div className="flex items-center gap-3 bg-red-900/30 border border-red-500/30 text-red-700 dark:text-red-300 text-xs rounded-xl px-4 py-3">
          <AlertCircle size={16} className="shrink-0" />
          <p className="flex-1">{error}</p>
          <button
            type="button"
            onClick={() => load()}
            className="text-xs font-bold underline hover:opacity-80"
          >
            Retry
          </button>
        </div>
      )}

      {/* Guidance Banner (Clarifying Confusion) */}
      {showGuidance && (
        <div className="relative bg-gradient-to-r from-blue-500/10 via-[var(--bg-card)] to-amber-500/10 border border-blue-500/20 rounded-2xl p-4 text-xs text-[var(--text-muted)] leading-relaxed shadow-xs">
          <button
            type="button"
            onClick={() => setShowGuidance(false)}
            className="absolute top-3 right-3 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 rounded-lg"
            title="Dismiss notice"
          >
            <X size={14} />
          </button>
          <div className="flex items-start gap-3 max-w-4xl">
            <div className="w-7 h-7 rounded-lg bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
              <Info size={16} />
            </div>
            <div className="space-y-1">
              <p className="font-semibold text-[var(--text-primary)] text-sm">
                Understanding Compliance Exceptions vs. Automated Policy Logs
              </p>
              <p>
                Not every item in this tab is an error. We separate flags into two distinct categories:
              </p>
              <div className="grid sm:grid-cols-2 gap-3 pt-1">
                <div className="bg-[var(--bg-surface)]/70 border border-[var(--border-subtle)] rounded-xl p-2.5">
                  <span className="font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    Action Required
                  </span>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">
                    Pending medical certificates or negative balances that require HR intervention to resolve.
                  </p>
                </div>
                <div className="bg-[var(--bg-surface)]/70 border border-[var(--border-subtle)] rounded-xl p-2.5">
                  <span className="font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-blue-500" />
                    Automated Policy Logs (LWP)
                  </span>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">
                    System-enforced rules (e.g. converting leaves with zero balance to LWP). Handled cleanly — shown for payroll awareness.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Executive KPI Metric Tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {/* Metric 1: Action Required */}
        <button
          type="button"
          onClick={() => setSelectedCategory(selectedCategory === 'action_required' ? 'all' : 'action_required')}
          className={`text-left rounded-2xl border p-4 transition-all duration-200 relative overflow-hidden group ${
            selectedCategory === 'action_required'
              ? 'border-rose-500 ring-2 ring-rose-500/30 bg-rose-500/10 shadow-md'
              : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-rose-500/50 hover:bg-[var(--bg-elevated)] shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Action Required
            </span>
            <div className="w-6 h-6 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <ShieldAlert size={13} />
            </div>
          </div>
          <p className="text-2xl font-black text-[var(--text-primary)] mt-2">
            {metrics.actionRequired}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
            Needs HR resolution
          </p>
        </button>

        {/* Metric 2: Missing Certificates */}
        <button
          type="button"
          onClick={() => setSelectedCategory(selectedCategory === 'missing_certificate' ? 'all' : 'missing_certificate')}
          className={`text-left rounded-2xl border p-4 transition-all duration-200 relative overflow-hidden group ${
            selectedCategory === 'missing_certificate'
              ? 'border-rose-500 ring-2 ring-rose-500/30 bg-rose-500/10 shadow-md'
              : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-rose-500/50 hover:bg-[var(--bg-elevated)] shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Missing Certs
            </span>
            <div className="w-6 h-6 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <FileHeart size={13} />
            </div>
          </div>
          <p className="text-2xl font-black text-[var(--text-primary)] mt-2">
            {metrics.missingCert}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
            SL &gt; 2 days pending doc
          </p>
        </button>

        {/* Metric 3: Overdrawn Balances */}
        <button
          type="button"
          onClick={() => setSelectedCategory(selectedCategory === 'negative_balance' ? 'all' : 'negative_balance')}
          className={`text-left rounded-2xl border p-4 transition-all duration-200 relative overflow-hidden group ${
            selectedCategory === 'negative_balance'
              ? 'border-red-500 ring-2 ring-red-500/30 bg-red-500/10 shadow-md'
              : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-red-500/50 hover:bg-[var(--bg-elevated)] shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Overdrawn
            </span>
            <div className="w-6 h-6 rounded-lg bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center">
              <Scale size={13} />
            </div>
          </div>
          <p className="text-2xl font-black text-[var(--text-primary)] mt-2">
            {metrics.negativeBal}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
            Negative SL/CL/PL
          </p>
        </button>

        {/* Metric 4: Policy Notices (LWP) */}
        <button
          type="button"
          onClick={() => setSelectedCategory(selectedCategory === 'lwp_conversion' ? 'all' : 'lwp_conversion')}
          className={`text-left rounded-2xl border p-4 transition-all duration-200 relative overflow-hidden group ${
            selectedCategory === 'lwp_conversion'
              ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-500/10 shadow-md'
              : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-blue-500/50 hover:bg-[var(--bg-elevated)] shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Policy (LWP)
            </span>
            <div className="w-6 h-6 rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <FileSpreadsheet size={13} />
            </div>
          </div>
          <p className="text-2xl font-black text-[var(--text-primary)] mt-2">
            {metrics.lwp}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
            Auto-handled policy logs
          </p>
        </button>

        {/* Metric 5: Attendance Shortfalls */}
        <button
          type="button"
          onClick={() => setSelectedCategory(selectedCategory === 'half_day_shortfall' ? 'all' : 'half_day_shortfall')}
          className={`text-left rounded-2xl border p-4 transition-all duration-200 relative overflow-hidden group ${
            selectedCategory === 'half_day_shortfall'
              ? 'border-amber-500 ring-2 ring-amber-500/30 bg-amber-500/10 shadow-md'
              : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-amber-500/50 hover:bg-[var(--bg-elevated)] shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Shortfalls
            </span>
            <div className="w-6 h-6 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Clock size={13} />
            </div>
          </div>
          <p className="text-2xl font-black text-[var(--text-primary)] mt-2">
            {metrics.shortfall}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
            Worked &lt; 4h on half-day
          </p>
        </button>
      </div>

      {/* Search and Category Filter Toolbar */}
      <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-4 space-y-3.5 shadow-sm">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by employee name, code, or description…"
              className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl pl-9 pr-9 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30 focus:border-[var(--accent)] transition-all"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Reset Action */}
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('all');
                setSearch('');
              }}
              className="text-xs font-semibold text-[var(--accent)] hover:text-[var(--accent-hover)] transition-colors px-2 py-1 shrink-0 self-end sm:self-center"
            >
              Reset Filters
            </button>
          )}
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-[var(--border-subtle)]">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mr-1">
            Category:
          </span>

          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              selectedCategory === 'all'
                ? 'bg-[var(--accent)] text-white shadow-xs'
                : 'bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)]'
            }`}
          >
            All Items
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                selectedCategory === 'all' ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
              }`}
            >
              {metrics.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedCategory('action_required')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              selectedCategory === 'action_required'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30 hover:bg-rose-500/20'
            }`}
          >
            <ShieldAlert size={12} />
            Action Required
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                selectedCategory === 'action_required' ? 'bg-white/20 text-white' : 'bg-rose-500/20 text-rose-600 dark:text-rose-300 font-bold'
              }`}
            >
              {metrics.actionRequired}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedCategory('missing_certificate')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              selectedCategory === 'missing_certificate'
                ? 'bg-[var(--accent)] text-white shadow-xs'
                : 'bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)]'
            }`}
          >
            <FileHeart size={12} />
            Medical Certs
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                selectedCategory === 'missing_certificate' ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)]'
              }`}
            >
              {metrics.missingCert}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedCategory('negative_balance')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              selectedCategory === 'negative_balance'
                ? 'bg-[var(--accent)] text-white shadow-xs'
                : 'bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)]'
            }`}
          >
            <Scale size={12} />
            Overdrawn Balances
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                selectedCategory === 'negative_balance' ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)]'
              }`}
            >
              {metrics.negativeBal}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedCategory('lwp_conversion')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              selectedCategory === 'lwp_conversion'
                ? 'bg-[var(--accent)] text-white shadow-xs'
                : 'bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)]'
            }`}
          >
            <FileSpreadsheet size={12} />
            Policy Logs (LWP)
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                selectedCategory === 'lwp_conversion' ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)]'
              }`}
            >
              {metrics.lwp}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedCategory('half_day_shortfall')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              selectedCategory === 'half_day_shortfall'
                ? 'bg-[var(--accent)] text-white shadow-xs'
                : 'bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)]'
            }`}
          >
            <Clock size={12} />
            Shortfalls
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                selectedCategory === 'half_day_shortfall' ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)]'
              }`}
            >
              {metrics.shortfall}
            </span>
          </button>

          {metrics.earlyProbation > 0 && (
            <button
              type="button"
              onClick={() => setSelectedCategory('early_probation_pl')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                selectedCategory === 'early_probation_pl'
                  ? 'bg-[var(--accent)] text-white shadow-xs'
                  : 'bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)]'
              }`}
            >
              <History size={12} />
              Probation PL
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                  selectedCategory === 'early_probation_pl' ? 'bg-white/20 text-white' : 'bg-[var(--bg-elevated)]'
                }`}
              >
                {metrics.earlyProbation}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      {loading ? (
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-12 text-center shadow-sm">
          <div className="w-10 h-10 border-3 border-[var(--accent)] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-[var(--text-primary)]">Loading compliance exceptions…</p>
          <p className="text-xs text-[var(--text-muted)] mt-1">Checking policy derivations against attendance and leave balances</p>
        </div>
      ) : violations.length === 0 ? (
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-12 text-center shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 flex items-center justify-center mx-auto mb-4">
            <ShieldCheck size={28} />
          </div>
          <h2 className="text-lg font-bold text-[var(--text-primary)]">100% Policy Compliant! 🎉</h2>
          <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto mt-1.5">
            No open violations or policy exceptions found across all employee leave balances and attendance records.
          </p>
        </div>
      ) : filteredViolations.length === 0 ? (
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-12 text-center shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border)] flex items-center justify-center text-[var(--text-muted)] mx-auto mb-3">
            <Filter size={20} />
          </div>
          <h2 className="text-base font-bold text-[var(--text-primary)]">No matching exceptions</h2>
          <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto mt-1">
            No policy records match your current filter criteria.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('all');
              setSearch('');
            }}
            className="mt-4 px-4 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)] px-1">
            <span className="flex items-center gap-1.5 font-medium">
              <SlidersHorizontal size={12} />
              Showing <strong className="text-[var(--text-primary)]">{filteredViolations.length}</strong> of {violations.length} total exceptions
            </span>
            {hasActiveFilters && (
              <span className="text-[11px] text-[var(--accent)] font-semibold">Filtered view</span>
            )}
          </div>

          {filteredViolations.map((v) => {
            const config = CATEGORY_CONFIGS[v.type];
            const Icon = config?.icon || AlertCircle;
            const isCertSuccess = certSuccess[v.id];

            return (
              <div
                key={v.id}
                className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl p-5 shadow-sm hover:shadow-md hover:border-[var(--accent)]/40 transition-all duration-200"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
                  {/* Left Column: Details & Context */}
                  <div className="space-y-3 flex-1 min-w-0">
                    {/* Header Chips */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* Category Badge */}
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${config.color.badgeBg} ${config.color.badgeText} ${config.color.badgeBorder}`}
                      >
                        <Icon size={12} />
                        {config.title}
                      </span>

                      {/* Action Required vs Auto-Handled Status */}
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                          config.actionRequired
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            config.actionRequired ? 'bg-rose-500 animate-pulse' : 'bg-emerald-500'
                          }`}
                        />
                        {config.statusBadge}
                      </span>

                      {/* Occurred Date */}
                      <span className="text-[11px] text-[var(--text-muted)]">
                        Occurred: <strong className="text-[var(--text-primary)]">{formatOrdinalDate(v.occurredOn)}</strong>
                      </span>
                    </div>

                    {/* Employee Identity & Summary */}
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <div className="w-6 h-6 rounded-lg bg-[var(--accent)]/15 text-[var(--accent)] flex items-center justify-center text-[10px] font-bold">
                          {initials(v.employeeName)}
                        </div>
                        <span className="text-sm font-bold text-[var(--text-primary)]">
                          {v.employeeName}
                        </span>
                        <span className="text-xs text-[var(--text-muted)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-0.5 rounded-md font-mono">
                          {v.employeeCode}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-[var(--text-primary)] leading-snug">
                        {v.summary}
                      </h3>
                    </div>

                    {/* Plain-English Explanation & Policy Context */}
                    <div className="bg-[var(--bg-surface)]/80 border border-[var(--border-subtle)] rounded-xl p-3 text-xs space-y-1.5">
                      <p className="text-[var(--text-primary)] font-medium leading-relaxed">
                        {v.detail}
                      </p>
                      <div className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)] flex items-start gap-1.5">
                        <Info size={13} className="shrink-0 mt-0.5 text-[var(--accent)]" />
                        <span>
                          <strong className="text-[var(--text-primary)]">Policy Rule: </strong>
                          {config.explanation}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Actions / Resolution */}
                  <div className="lg:w-80 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] lg:pl-5 flex flex-col justify-between">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                        Resolution & Impact
                      </p>

                      {/* 1. Missing Medical Certificate Form */}
                      {v.type === 'missing_certificate' && (
                        <div className="space-y-2">
                          <label className="block text-[11px] font-medium text-[var(--text-primary)]">
                            Record Doctor Certificate
                          </label>
                          <div className="relative">
                            <FileText size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                            <input
                              type="text"
                              value={certDrafts[v.id] || ''}
                              onChange={(e) => setCertDrafts((s) => ({ ...s, [v.id]: e.target.value }))}
                              placeholder="Cert #, Doc ID, or Drive file ref…"
                              disabled={certSaving === v.id || isCertSuccess}
                              className="w-full bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl pl-8 pr-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30 focus:border-[var(--accent)]"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => resolveCertificate(v)}
                            disabled={certSaving === v.id || isCertSuccess}
                            className={`w-full inline-flex items-center justify-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl transition-all shadow-xs ${
                              isCertSuccess
                                ? 'bg-emerald-600 text-white'
                                : 'bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50'
                            }`}
                          >
                            {isCertSuccess ? (
                              <>
                                <Check size={14} /> Certificate Recorded!
                              </>
                            ) : certSaving === v.id ? (
                              'Saving Reference…'
                            ) : (
                              'Mark Certificate Received'
                            )}
                          </button>
                          {certError[v.id] && (
                            <p className="text-red-400 text-[11px] mt-1 font-medium">{certError[v.id]}</p>
                          )}
                          <p className="text-[10px] text-[var(--text-muted)] leading-tight">
                            Saving a certificate reference marks this SL fully compliant and resolves the item.
                          </p>
                        </div>
                      )}

                      {/* 2. Negative Balance / Early Probation PL -> Adjust Balance */}
                      {(v.type === 'negative_balance' || v.type === 'early_probation_pl') && (
                        <div className="space-y-2.5">
                          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                            {config.recommendedAction}
                          </p>
                          <div className="pt-1">
                            <AdjustBalanceButton
                              employeeId={v.employeeId}
                              employeeName={v.employeeName}
                              fyStartYear={CURRENT_FY_START_YEAR}
                            />
                          </div>
                          <p className="text-[10px] text-[var(--text-muted)] leading-tight">
                            Use Adjust Balance to credit leave days or rebalance entitlements for FY{CURRENT_FY_START_YEAR}.
                          </p>
                        </div>
                      )}

                      {/* 3. LWP Conversion -> Informational / Payroll Audit */}
                      {v.type === 'lwp_conversion' && (
                        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl p-3 space-y-1.5">
                          <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold text-xs">
                            <CheckCircle2 size={14} />
                            <span>Auto-Resolved by Policy</span>
                          </div>
                          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                            Already booked as Leave Without Pay. No manual correction required; will be deducted during monthly payroll calculation.
                          </p>
                        </div>
                      )}

                      {/* 4. Half-Day Attendance Shortfall */}
                      {v.type === 'half_day_shortfall' && (
                        <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 space-y-1.5">
                          <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-semibold text-xs">
                            <Clock size={14} />
                            <span>Attendance Discrepancy</span>
                          </div>
                          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                            Worked duration was under 4 hours. Check Biometric Attendance to review punch logs or regularize timesheet.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
