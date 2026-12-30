'use client';

import PayrollPush from './PayrollPush';
import { Suspense, use, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link, { useLinkStatus } from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Wallet,
  LayoutGrid,
  CalendarDays,
  ClipboardCheck,
  BarChart3,
  ShieldAlert,
  Building2,
  Users,
  ArrowLeft,
  ChevronDown,
  Lock,
  LogOut,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  CalendarPlus,
  Home,
  CalendarClock,
  FileSpreadsheet,
  Award,
  LoaderCircle,
  Menu,
  X,
} from 'lucide-react';
import LeaveThemeSync from './LeaveThemeSync';
import NotificationBell from './NotificationBell';
import ApplyLeaveDrawer from './ApplyLeaveDrawer';
import WfhApplyDrawer from './WfhApplyDrawer';
import EmployeeHelpChat from './EmployeeHelpChat';
import type { ApplySubmitResult, ApplyLeaveInitialValues } from './ApplyLeaveForm';
import type { WfhSubmitResult, WfhApplyInitialValues } from './WfhApplyForm';

export type LeaveRole = 'employee' | 'lead' | 'manager' | 'hr' | 'hr_super_admin';

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  exact?: boolean;
};

type NavGroup = { label: string; items: NavItem[] };

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-card)]';
const MENU_ITEM_CLASS =
  'flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60';

// One place that decides which tabs a role gets to see. Every subtree
// layout (me/team/approvals/admin) renders this same shell with the
// signed-in employee's role — so the set of tabs, their order, their
// icons, and the active-state logic are identical no matter which page
// of the feature you're actually looking at.
function navGroups(role: LeaveRole): NavGroup[] {
  const isApprover = role === 'manager' || role === 'lead';
  const isHr = role === 'hr_super_admin';
  const showPersonal = role !== 'hr_super_admin';

  const groups: NavGroup[] = [];
  if (showPersonal) {
    groups.push({
      label: 'Personal',
      items: [
        { href: '/leave/me', label: 'My Leave', icon: Wallet, exact: true },
        { href: '/leave/attendance', label: 'Attendance', icon: CalendarClock },
        { href: '/leave/team-calendar', label: 'Team Leave', icon: Users },
      ],
    });
  }

  if (isApprover) {
    groups.push({
      label: 'Team',
      items: [
        { href: '/leave/approvals', label: 'Approvals', icon: ClipboardCheck },
        { href: '/leave/team', label: 'My Team', icon: Users },
      ],
    });
  }

  if (isHr) {
    groups.push({
      label: 'Organization-wide',
      items: [
        { href: '/leave/admin', label: 'Leave Balances', icon: LayoutGrid, exact: true },
        { href: '/leave/admin/history', label: 'Leave Tracker', icon: CalendarDays },
        ...(!showPersonal ? [{ href: '/leave/team-calendar', label: 'Team Leave', icon: Users }] : []),
        { href: '/leave/admin/reports/payable-days', label: 'Payable Days', icon: FileSpreadsheet },
        { href: '/leave/admin/reports/year-end-settlement', label: 'Year-End Review', icon: Award },
        { href: '/leave/approvals', label: 'Approvals', icon: ClipboardCheck },
        { href: '/leave/admin/analytics', label: 'Analytics', icon: BarChart3 },
        { href: '/leave/admin/violations', label: 'Policy Exceptions', icon: ShieldAlert },
        { href: '/leave/admin/organization', label: 'Organization', icon: Building2 },
        { href: '/leave/admin/config', label: 'Leave Configuration', icon: Settings },
        // "Create Login" nav item hidden per HR's request — the
        // Acknowledge & Set Up flow (NewJoinersPanel on /leave/admin)
        // now links a login automatically for anyone who signed in
        // with Google, and Add Employee (also hidden, same reasoning)
        // covers the rest. Still accessible at /leave/admin/bulk-logins.
        // { href: '/leave/admin/bulk-logins', label: 'Create Login', icon: KeyRound },
      ],
    });
  }

  return groups;
}

function isActive(pathname: string, item: NavItem) {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

const pageScrollPositions = new Map<string, number>();

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'U';
}

function TabIcon({ item, active, size }: { item: NavItem; active: boolean; size: number }) {
  const { pending } = useLinkStatus();
  const Icon = item.icon;
  if (pending) {
    return (
      <span role="status" className="inline-flex shrink-0">
        <LoaderCircle size={size} className="motion-safe:animate-spin" aria-hidden="true" />
        <span className="sr-only">Loading {item.label}</span>
      </span>
    );
  }
  return <Icon size={size} className={active ? 'text-white' : 'text-[var(--text-muted)]'} aria-hidden="true" />;
}

function ApprovalsBadge({
  count,
  updatedCount,
  active,
  collapsed,
}: {
  count: Promise<number>;
  updatedCount?: number;
  active: boolean;
  collapsed?: boolean;
}) {
  const initialCount = use(count);
  const pendingCount = updatedCount ?? initialCount;
  if (!pendingCount) return null;
  const label = pendingCount + ' pending leave ' + (pendingCount === 1 ? 'request' : 'requests');
  if (collapsed) {
    return (
      <span
        aria-label={label}
        className="absolute right-2 top-2 size-2 rounded-full bg-amber-500 ring-2 ring-[var(--bg-card)]"
      />
    );
  }
  return (
    <span
      aria-label={label}
      className={
        'inline-flex min-w-5 h-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold tabular-nums text-white ' +
        (active ? 'bg-white/25' : 'bg-amber-600 dark:bg-amber-500')
      }
    >
      {pendingCount}
    </span>
  );
}

function NavLink({
  item,
  pathname,
  collapsed,
  pendingApprovalsCountPromise,
  updatedCount,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  collapsed: boolean;
  pendingApprovalsCountPromise?: Promise<number>;
  updatedCount?: number;
  onNavigate?: () => void;
}) {
  const active = isActive(pathname, item);
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      prefetch={['/leave/me', '/leave/team-calendar', '/leave/attendance'].includes(item.href) ? true : undefined}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? item.label : undefined}
      title={collapsed ? item.label : undefined}
      className={`group relative flex min-h-[44px] items-center gap-2 rounded-xl px-2.5 py-2 text-sm font-medium transition-all duration-150 motion-reduce:transition-none ${FOCUS_RING} ${
        collapsed ? 'justify-center' : 'justify-between'
      } ${
        active
          ? 'bg-gradient-to-r from-[var(--accent)] to-[var(--accent-hover)] text-white shadow-md shadow-[var(--accent)]/20'
          : 'text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
      }`}
    >
      <span className={`flex min-w-0 items-center ${collapsed ? '' : 'gap-3'}`}>
        <TabIcon item={item} active={active} size={17} />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </span>
      {item.href === '/leave/approvals' && pendingApprovalsCountPromise && (
        <Suspense fallback={null}>
          <ApprovalsBadge
            count={pendingApprovalsCountPromise}
            updatedCount={updatedCount}
            active={active}
            collapsed={collapsed}
          />
        </Suspense>
      )}
    </Link>
  );
}

const ROLE_LABEL: Record<LeaveRole, string> = {
  employee: 'Employee',
  lead: 'Lead',
  manager: 'Manager',
  hr: 'HR',
  hr_super_admin: 'HR Admin',
};

export default function LeaveShell({
  employeeName,
  role,
  pendingApprovalsCountPromise,
  children,
}: {
  employeeName: string;
  role: LeaveRole;
  pendingApprovalsCountPromise?: Promise<number>;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [updatedCount, setUpdatedCount] = useState<{ source: Promise<number>; value: number }>();
  const pendingCountOverride = updatedCount?.source === pendingApprovalsCountPromise ? updatedCount?.value : undefined;
  useEffect(() => {
    if (!pendingApprovalsCountPromise) return;
    const source = pendingApprovalsCountPromise;
    let controller: AbortController | undefined;
    async function refreshCount() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      try {
        const response = await fetch('/api/leave/approvals/count', { signal: request.signal });
        if (!response.ok) return;
        const { count } = await response.json();
        if (!request.signal.aborted && Number.isInteger(count)) setUpdatedCount({ source, value: count });
      } catch {
        // Keep the last count when the request is interrupted.
      }
    }
    window.addEventListener('leave:approval-count-changed', refreshCount);
    return () => {
      controller?.abort();
      window.removeEventListener('leave:approval-count-changed', refreshCount);
    };
  }, [pendingApprovalsCountPromise]);

  const contentRef = useRef<HTMLElement>(null);
  const scrollKey = JSON.stringify([employeeName, role, pathname]);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || !window.matchMedia('(min-width: 768px)').matches) return;
    const target = pageScrollPositions.get(scrollKey) ?? 0;
    content.scrollTop = target;
    if (content.scrollTop >= target) return;

    const body = content.firstElementChild;
    if (!body) return;
    const observer = new ResizeObserver(() => {
      content.scrollTop = target;
      if (content.scrollTop >= target) observer.disconnect();
    });
    observer.observe(body);
    const stop = () => observer.disconnect();
    content.addEventListener('wheel', stop, { once: true, passive: true });
    content.addEventListener('pointerdown', stop, { once: true });
    return () => {
      observer.disconnect();
      content.removeEventListener('wheel', stop);
      content.removeEventListener('pointerdown', stop);
    };
  }, [scrollKey]);

  const router = useRouter();
  const groups = navGroups(role);
  const flatItems = groups.flatMap((g) => g.items);
  const activeItem = flatItems.find((item) => isActive(pathname, item));
  const canReturnToDashboard = role !== 'employee';
  const showPersonal = role !== 'hr_super_admin';

  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const desktopMenuRef = useRef<HTMLDivElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

  // Close mobile nav drawer whenever the route changes
  useEffect(() => {
    setMobileNavOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  // "Apply for Leave" / "Apply for WFH" — available from any /leave/** page.
  const [applyLeaveOpen, setApplyLeaveOpen] = useState(false);
  const [applyLeavePrefill, setApplyLeavePrefill] = useState<ApplyLeaveInitialValues | undefined>(undefined);
  const [applyWfhOpen, setApplyWfhOpen] = useState(false);
  const [applyWfhPrefill, setApplyWfhPrefill] = useState<WfhApplyInitialValues | undefined>(undefined);

  // "Apply" and "Reapply" flows dispatch these custom events
  useEffect(() => {
    function onLeaveOpen(e: Event) {
      const detail = (e as CustomEvent<ApplyLeaveInitialValues | undefined>).detail;
      setApplyLeavePrefill(detail);
      setApplyLeaveOpen(true);
    }
    function onWfhReapply(e: Event) {
      const detail = (e as CustomEvent<WfhApplyInitialValues>).detail;
      setApplyWfhPrefill(detail);
      setApplyWfhOpen(true);
    }
    window.addEventListener('leave:open', onLeaveOpen as EventListener);
    window.addEventListener('leave:reapply', onLeaveOpen as EventListener);
    window.addEventListener('wfh:reapply', onWfhReapply as EventListener);
    return () => {
      window.removeEventListener('leave:open', onLeaveOpen as EventListener);
      window.removeEventListener('leave:reapply', onLeaveOpen as EventListener);
      window.removeEventListener('wfh:reapply', onWfhReapply as EventListener);
    };
  }, []);

  function openApplyLeave() {
    setMobileNavOpen(false);
    setApplyLeavePrefill(undefined);
    setApplyLeaveOpen(true);
  }
  function closeApplyLeave() {
    setApplyLeaveOpen(false);
    setApplyLeavePrefill(undefined);
  }
  function handleApplyLeaveSuccess(_result: ApplySubmitResult) {
    window.dispatchEvent(new CustomEvent('leave:changed'));
  }

  function openApplyWfh() {
    setMobileNavOpen(false);
    setApplyWfhPrefill(undefined);
    setApplyWfhOpen(true);
  }
  function closeApplyWfh() {
    setApplyWfhOpen(false);
    setApplyWfhPrefill(undefined);
  }
  function handleApplyWfhSuccess(_result: WfhSubmitResult) {
    window.dispatchEvent(new CustomEvent('wfh:applied'));
  }

  // Collapsed = icon-only rail
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const stored = window.localStorage.getItem('leave-sidebar-collapsed');
    if (stored === '1') setCollapsed(true);
  }, []);
  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem('leave-sidebar-collapsed', next ? '1' : '0');
      return next;
    });
  }

  useEffect(() => {
    function onClickAway(e: MouseEvent) {
      const target = e.target as Node;
      const inDesktop = desktopMenuRef.current?.contains(target);
      const inMobile = mobileMenuRef.current?.contains(target);
      if (!inDesktop && !inMobile) setMenuOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setMobileNavOpen(false);
      }
    }
    document.addEventListener('mousedown', onClickAway);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickAway);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  async function handleSignOut() {
    await fetch('/api/auth/signout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  }

  const UserMenu = (
    <div className="relative" ref={desktopMenuRef}>
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={collapsed ? `Account menu for ${employeeName}` : undefined}
        title={collapsed ? employeeName : undefined}
        className={`flex min-h-[44px] w-full items-center rounded-xl text-left transition-colors duration-150 hover:bg-[var(--bg-elevated)] motion-reduce:transition-none ${FOCUS_RING} ${
          collapsed ? 'justify-center py-1.5' : 'gap-2.5 px-2 py-1.5'
        }`}
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-xs font-bold text-white shadow-md shadow-[var(--accent)]/25">
          {initials(employeeName)}
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">{employeeName}</span>
              <span className="block truncate text-[11px] font-medium text-[var(--text-muted)]">{ROLE_LABEL[role]}</span>
            </span>
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={`shrink-0 text-[var(--text-muted)] transition-transform duration-150 motion-reduce:transition-none ${
                menuOpen ? 'rotate-180' : ''
              }`}
            />
          </>
        )}
      </button>

      {menuOpen && (
        <div
          role="menu"
          className={`absolute bottom-full z-50 mb-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-1.5 shadow-[var(--shadow-elevation)] ${
            collapsed ? 'left-0 w-[210px]' : 'left-0 w-full min-w-[210px]'
          }`}
        >
          <div className="mb-1 border-b border-[var(--border-subtle)] px-3 py-2">
            <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{employeeName}</p>
            <p className="truncate text-[11px] text-[var(--text-muted)]">{ROLE_LABEL[role]}</p>
          </div>
          <PayrollPush />
          <div className="my-1 border-t border-[var(--border-subtle)]" />
          <Link
            href="/leave/change-password"
            role="menuitem"
            onClick={() => setMenuOpen(false)}
            className={`${MENU_ITEM_CLASS} text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]`}
          >
            <Lock size={15} className="text-[var(--text-muted)]" aria-hidden="true" />
            Change Password
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={handleSignOut}
            className={`${MENU_ITEM_CLASS} text-red-600 hover:bg-red-500/10 dark:text-red-400`}
          >
            <LogOut size={15} aria-hidden="true" />
            Sign Out
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--bg-surface)] text-[var(--text-primary)] md:flex md:h-screen md:overflow-hidden">
      {/* ────────── Desktop sidebar ────────────────────────────────── */}
      <aside
        aria-label="Leave Tracker sidebar"
        className={`hidden h-screen shrink-0 flex-col border-r border-[var(--border)] transition-[width] duration-200 motion-reduce:transition-none md:sticky md:top-0 md:flex ${
          collapsed ? 'w-[72px]' : 'w-[260px]'
        }`}
        style={{
          background: 'linear-gradient(180deg, var(--bg-card) 0%, var(--bg-elevated) 100%)',
        }}
      >
        {/* Brand header */}
        <div className={`pb-4 pt-5 ${collapsed ? 'px-2' : 'px-4'}`}>
          <div className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3 px-1'}`}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-sm font-bold text-white shadow-md shadow-[var(--accent)]/25">
              L
            </span>
            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-bold tracking-tight text-[var(--text-primary)]">Leave Tracker</p>
                <p className="truncate text-[11px] font-medium text-[var(--text-muted)]">WonderBiz Technologies</p>
              </div>
            )}
          </div>
          {canReturnToDashboard && (
            <Link
              href="/"
              aria-label={collapsed ? 'Back to Dashboard' : undefined}
              title={collapsed ? 'Dashboard' : undefined}
              className={`mt-4 flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]/70 text-xs font-semibold text-[var(--text-muted)] transition-colors duration-150 hover:border-[var(--accent)]/40 hover:bg-[var(--accent-subtle)] hover:text-[var(--text-primary)] motion-reduce:transition-none ${FOCUS_RING} ${
                collapsed ? 'w-full justify-center py-2' : 'px-3 py-1.5'
              }`}
            >
              <ArrowLeft size={13} aria-hidden="true" />
              {!collapsed && 'Dashboard'}
            </Link>
          )}
        </div>

        {/* Quick-apply CTA buttons */}
        {showPersonal && !collapsed && (
          <div className="mb-3 px-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={openApplyLeave}
                className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[var(--accent)] to-[var(--accent-hover)] px-3 py-2 text-xs font-semibold text-white shadow-md shadow-[var(--accent)]/20 transition-all duration-150 hover:opacity-95 motion-reduce:transition-none ${FOCUS_RING}`}
              >
                <CalendarPlus size={14} aria-hidden="true" />
                Leave
              </button>
              <button
                type="button"
                onClick={openApplyWfh}
                className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent)]/50 hover:bg-[var(--bg-elevated)] motion-reduce:transition-none ${FOCUS_RING}`}
              >
                <Home size={14} aria-hidden="true" />
                WFH
              </button>
            </div>
          </div>
        )}

        {/* Navigation */}
        <nav
          aria-label="Leave sections"
          className={`scroll-thin flex-1 space-y-5 overflow-y-auto py-2 ${collapsed ? 'px-2' : 'px-3'}`}
        >
          {groups
            .filter((g) => g.label === 'Personal')
            .map((group) => (
              <div key={group.label}>
                {!collapsed && (
                  <p className="px-2.5 pb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                    {group.label}
                  </p>
                )}
                <div className="space-y-1">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.href + item.label}
                      item={item}
                      pathname={pathname}
                      collapsed={collapsed}
                      pendingApprovalsCountPromise={pendingApprovalsCountPromise}
                      updatedCount={pendingCountOverride}
                    />
                  ))}
                </div>
              </div>
            ))}

          {/* Collapsed quick-apply icons */}
          {showPersonal && collapsed && (
            <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2">
              <button
                type="button"
                onClick={openApplyLeave}
                aria-label="Apply for Leave"
                title="Apply for Leave"
                className={`flex min-h-[44px] w-full items-center justify-center rounded-xl text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--accent-subtle)] motion-reduce:transition-none ${FOCUS_RING}`}
              >
                <CalendarPlus size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={openApplyWfh}
                aria-label="Apply for WFH"
                title="Apply for WFH"
                className={`flex min-h-[44px] w-full items-center justify-center rounded-xl text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] motion-reduce:transition-none ${FOCUS_RING}`}
              >
                <Home size={18} aria-hidden="true" />
              </button>
            </div>
          )}

          {groups
            .filter((g) => g.label !== 'Personal')
            .map((group) => (
              <div key={group.label}>
                {!collapsed && (
                  <p className="px-2.5 pb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                    {group.label}
                  </p>
                )}
                <div className="space-y-1">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.href + item.label}
                      item={item}
                      pathname={pathname}
                      collapsed={collapsed}
                      pendingApprovalsCountPromise={pendingApprovalsCountPromise}
                      updatedCount={pendingCountOverride}
                    />
                  ))}
                </div>
              </div>
            ))}
        </nav>

        {/* Footer */}
        <div className={`space-y-2 border-t border-[var(--border)] py-3 ${collapsed ? 'px-2' : 'px-3'}`}>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`flex min-h-[38px] w-full items-center gap-2 rounded-xl text-xs font-medium text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] motion-reduce:transition-none ${FOCUS_RING} ${
              collapsed ? 'justify-center px-0' : 'px-2.5'
            }`}
          >
            {collapsed ? (
              <PanelLeftOpen size={16} aria-hidden="true" />
            ) : (
              <>
                <PanelLeftClose size={16} aria-hidden="true" />
                <span>Collapse sidebar</span>
              </>
            )}
          </button>
          <div className={`flex items-center gap-2 ${collapsed ? 'flex-col' : ''}`}>
            <div className={collapsed ? 'w-full' : 'min-w-0 flex-1'}>{UserMenu}</div>
            <NotificationBell collapsed={collapsed} />
            <LeaveThemeSync />
          </div>
        </div>
      </aside>

      {/* ────────── Mobile top bar ──────────────────────────────────── */}
      <header
        className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg-card)]/95 backdrop-blur-md md:hidden"
      >
        <div className="flex h-14 items-center justify-between gap-2 px-2.5 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setMobileNavOpen((v) => !v);
              }}
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              aria-controls="mobile-leave-nav"
              title={mobileNavOpen ? 'Close menu' : 'Open menu'}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-transparent text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border)] hover:bg-[var(--bg-elevated)] motion-reduce:transition-none ${FOCUS_RING}`}
            >
              {mobileNavOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
            </button>
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-[11px] font-bold text-white shadow-sm">
                L
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold leading-tight text-[var(--text-primary)]">
                  {activeItem?.label ?? 'Leave Tracker'}
                </p>
                <p className="truncate text-[10px] font-medium text-[var(--text-muted)]">
                  Leave Tracker
                </p>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            {showPersonal && (
              <div className="hidden items-center gap-1.5 sm:flex">
                <button
                  type="button"
                  onClick={openApplyLeave}
                  aria-label="Apply for Leave"
                  title="Apply for Leave"
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-gradient-to-r from-[var(--accent)] to-[var(--accent-hover)] px-3 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-95 ${FOCUS_RING}`}
                >
                  <CalendarPlus size={14} aria-hidden="true" />
                  Leave
                </button>
                <button
                  type="button"
                  onClick={openApplyWfh}
                  aria-label="Apply for WFH"
                  title="Apply for WFH"
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]/40 hover:bg-[var(--bg-elevated)] ${FOCUS_RING}`}
                >
                  <Home size={14} aria-hidden="true" />
                  WFH
                </button>
              </div>
            )}
            <NotificationBell collapsed={false} />
            <LeaveThemeSync />
            <div className="relative" ref={mobileMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  setMenuOpen((v) => !v);
                }}
                aria-label="Account menu"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title={employeeName}
                className={`flex h-11 w-11 items-center justify-center rounded-xl transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none ${FOCUS_RING}`}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-[11px] font-bold text-white shadow-md shadow-[var(--accent)]/25">
                  {initials(employeeName)}
                </span>
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-50 mt-2 w-60 max-w-[calc(100vw-1rem)] rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-1.5 shadow-[var(--shadow-elevation)]"
                >
                  <div className="mb-1 border-b border-[var(--border-subtle)] px-3 py-2.5">
                    <p className="truncate text-sm font-semibold text-[var(--text-primary)]">{employeeName}</p>
                    <p className="truncate text-[11px] font-medium text-[var(--text-muted)]">{ROLE_LABEL[role]}</p>
                  </div>
                  <PayrollPush />
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <Link
                    href="/leave/change-password"
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                    className={`${MENU_ITEM_CLASS} text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]`}
                  >
                    <Lock size={15} className="text-[var(--text-muted)]" aria-hidden="true" />
                    Change Password
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleSignOut}
                    className={`${MENU_ITEM_CLASS} text-red-600 hover:bg-red-500/10 dark:text-red-400`}
                  >
                    <LogOut size={15} aria-hidden="true" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* ────────── Mobile collapsible navigation drawer ───────────── */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-[45] flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Leave navigation menu"
        >
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none"
          />
          <aside
            id="mobile-leave-nav"
            className="relative z-10 flex h-full w-[min(300px,86vw)] flex-col border-r border-[var(--border)] bg-[var(--bg-card)] shadow-[var(--shadow-elevation)]"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-xs font-bold text-white shadow-md shadow-[var(--accent)]/25">
                  L
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-[var(--text-primary)]">Leave Tracker</p>
                  <p className="truncate text-[11px] font-medium text-[var(--text-muted)]">WonderBiz Technologies</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                title="Close menu"
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${FOCUS_RING}`}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="scroll-thin flex-1 space-y-5 overflow-y-auto px-3 py-4">
              {canReturnToDashboard && (
                <Link
                  href="/"
                  onClick={() => setMobileNavOpen(false)}
                  className={`flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-muted)] transition-colors hover:border-[var(--accent)]/40 hover:bg-[var(--accent-subtle)] hover:text-[var(--text-primary)] ${FOCUS_RING}`}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Back to Dashboard
                </Link>
              )}

              {showPersonal && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={openApplyLeave}
                    className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[var(--accent)] to-[var(--accent-hover)] px-3 py-2 text-xs font-semibold text-white shadow-md shadow-[var(--accent)]/20 transition-opacity hover:opacity-95 ${FOCUS_RING}`}
                  >
                    <CalendarPlus size={15} aria-hidden="true" />
                    Apply Leave
                  </button>
                  <button
                    type="button"
                    onClick={openApplyWfh}
                    className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--bg-elevated)] ${FOCUS_RING}`}
                  >
                    <Home size={15} aria-hidden="true" />
                    Apply WFH
                  </button>
                </div>
              )}

              <nav aria-label="Mobile leave sections" className="space-y-5">
                {groups.map((group) => (
                  <div key={group.label}>
                    <p className="px-2.5 pb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--text-muted)]">
                      {group.label}
                    </p>
                    <div className="space-y-1">
                      {group.items.map((item) => (
                        <NavLink
                          key={item.href + item.label}
                          item={item}
                          pathname={pathname}
                          collapsed={false}
                          pendingApprovalsCountPromise={pendingApprovalsCountPromise}
                          updatedCount={pendingCountOverride}
                          onNavigate={() => setMobileNavOpen(false)}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </nav>
            </div>
          </aside>
        </div>
      )}

      {/* ────────── Page content ────────────────────────────────────── */}
      <main
        ref={contentRef}
        onScroll={(event) => {
          pageScrollPositions.set(scrollKey, event.currentTarget.scrollTop);
        }}
        className="scroll-thin min-w-0 flex-1 md:h-screen md:min-h-0 md:overflow-y-auto"
      >
        <div
          className={`mx-auto max-w-[1400px] px-4 py-6 sm:px-6 sm:py-8 lg:px-10 ${
            role === 'employee' ? 'pb-24' : ''
          }`}
        >
          {children}
        </div>
      </main>

      {applyLeaveOpen && (
        <ApplyLeaveDrawer onClose={closeApplyLeave} onSuccess={handleApplyLeaveSuccess} initialValues={applyLeavePrefill} />
      )}
      {applyWfhOpen && (
        <WfhApplyDrawer onClose={closeApplyWfh} onSuccess={handleApplyWfhSuccess} initialValues={applyWfhPrefill} />
      )}
      {(role === 'employee' || role === 'manager' || role === 'lead') && <EmployeeHelpChat role={role} />}
    </div>
  );
}
