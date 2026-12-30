'use client';

import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  Bot,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  LoaderCircle,
  MessageCircle,
  RotateCcw,
  Send,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { currentMonthKey, monthLabel } from '@/lib/leaveCalendar';

type ChatMessage = {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  kind?: 'rule' | 'personal' | 'team' | 'fallback';
  period?: string;
  teamLabel?: string;
  link?: { label: string; href: string };
  suggestions?: string[];
  teamOptions?: { key: string; label: string }[];
  pendingTeamQuestion?: string;
  timestamp?: string;
  isError?: boolean;
  retryQuestion?: string;
};

const EMPLOYEE_STARTERS = [
  'How are my attendance numbers calculated?',
  'Show my leave balance',
  'Check my submitted requests',
  'What is Unmarked Leave?',
  'What is the carry-forward / year-end rule?',
  'How do I apply for leave or WFH?',
];

const TEAM_STARTERS = [
  'Who is on leave today?',
  'Who has the most late arrivals this month?',
  'Who has shift shortfalls this month?',
];

type HelpRole = 'employee' | 'manager' | 'lead' | 'hr' | 'hr_super_admin';
type HelpScope = 'personal' | 'team';

const MAX_QUESTION_LENGTH = 500;
const NEAR_BOTTOM_THRESHOLD_PX = 100;
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-card)]';

function formatMessageTime(date = new Date()): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function makeMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function EmployeeHelpChat({ role }: { role: HelpRole }) {
  const canAskTeamQuestions = role === 'manager' || role === 'lead';
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attendanceMonth, setAttendanceMonth] = useState(currentMonthKey());
  const [scope, setScope] = useState<HelpScope>('personal');
  const [teamKey, setTeamKey] = useState<string | null>(null);
  const [teamLabel, setTeamLabel] = useState<string | null>(null);
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);
  const [showTopics, setShowTopics] = useState(false);
  const [viewportStyle, setViewportStyle] = useState<{ height: number; top: number } | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: canAskTeamQuestions
        ? 'Hi! I can help with your own leave and attendance, or answer questions about your assigned team.'
        : 'Hi! I can help explain attendance and leave rules, check your own balances and requests, and point you to the right place in the app.',
      kind: 'rule',
    },
  ]);

  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const isNearBottomRef = useRef(true);
  const shouldForceScrollRef = useRef(false);
  const prevOpenRef = useRef(false);

  // Assign a client-only timestamp to the welcome message after hydration
  useEffect(() => {
    const initialTime = formatMessageTime();
    setMessages((current) =>
      current.length === 1 && current[0].id === 'welcome' && !current[0].timestamp
        ? [{ ...current[0], timestamp: initialTime }]
        : current
    );
  }, []);

  useEffect(() => {
    const savedMonth = window.localStorage.getItem('leave-assistant-attendance-month');
    if (savedMonth && /^20\d{2}-(0[1-9]|1[0-2])$/.test(savedMonth)) setAttendanceMonth(savedMonth);
    function updateMonth(event: Event) {
      const month = (event as CustomEvent<{ month?: string }>).detail?.month;
      if (month && /^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) setAttendanceMonth(month);
    }
    window.addEventListener('leave:attendance-month', updateMonth);
    return () => window.removeEventListener('leave:attendance-month', updateMonth);
  }, []);

  // Track mobile visualViewport so the composer stays visible when the virtual keyboard opens
  useEffect(() => {
    if (!open) {
      setViewportStyle(null);
      return;
    }
    const mq = window.matchMedia('(max-width: 639px)');
    const vv = window.visualViewport;
    if (!vv) return;

    function syncViewport() {
      if (!mq.matches || !vv) {
        setViewportStyle(null);
        return;
      }
      setViewportStyle({ height: vv.height, top: vv.offsetTop });
    }

    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    mq.addEventListener('change', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
      mq.removeEventListener('change', syncViewport);
    };
  }, [open]);

  // Close with Escape and return focus to launcher when closing
  useEffect(() => {
    if (!open) {
      if (prevOpenRef.current) {
        launcherRef.current?.focus();
      }
      prevOpenRef.current = false;
      return;
    }
    prevOpenRef.current = true;

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Auto-resize textarea up to ~4 lines
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input, open]);

  const scrollToBottom = useCallback((instant = false) => {
    const behavior: ScrollBehavior = instant || prefersReducedMotion() ? 'auto' : 'smooth';
    endRef.current?.scrollIntoView({ behavior, block: 'end' });
    setHasUnreadBelow(false);
    isNearBottomRef.current = true;
  }, []);

  // Smart auto-scroll: follow new messages only when near bottom or just opened/sent
  useEffect(() => {
    if (!open) return;
    const el = scrollAreaRef.current;
    if (!el) return;

    if (shouldForceScrollRef.current) {
      shouldForceScrollRef.current = false;
      scrollToBottom(false);
      return;
    }

    if (isNearBottomRef.current) {
      scrollToBottom(false);
    } else {
      setHasUnreadBelow(true);
    }
  }, [messages, pending, open, scrollToBottom]);

  // Focus composer & jump to bottom whenever panel opens
  useEffect(() => {
    if (!open) return;
    isNearBottomRef.current = true;
    setHasUnreadBelow(false);
    const frame = requestAnimationFrame(() => {
      scrollToBottom(true);
      textareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, scrollToBottom]);

  function handleScroll() {
    const el = scrollAreaRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) setHasUnreadBelow(false);
  }

  async function ask(rawQuestion: string, selectedTeamKey?: string, displayText?: string) {
    const question = rawQuestion.trim();
    if (pending) return;
    if (!question) {
      setValidationError('Enter a question before sending.');
      textareaRef.current?.focus();
      return;
    }
    setValidationError(null);
    setShowTopics(false);
    setInput('');
    shouldForceScrollRef.current = true;
    setMessages((current) => [
      ...current,
      {
        id: makeMessageId('user'),
        role: 'user',
        text: displayText ?? question,
        timestamp: formatMessageTime(),
      },
    ]);
    setPending(true);
    try {
      const normalizedQuestion = question.toLowerCase();
      const explicitPersonalQuestion = /\bmy (attendance|leave|balance|request|requests|hours|average|late|early|carry forward|encashment|lapse)\b|\bmy own\b/.test(normalizedQuestion);
      const explicitTeamQuestion = /\b(team|department)\b|\bwho\b.{0,45}\b(leave|late|shift|shortfall)\b|\bmost\b.{0,25}\blate\b/.test(normalizedQuestion);
      const effectiveScope: HelpScope = canAskTeamQuestions && !explicitPersonalQuestion && (scope === 'team' || explicitTeamQuestion) ? 'team' : 'personal';
      const teamMode = canAskTeamQuestions && effectiveScope === 'team';
      if (canAskTeamQuestions && effectiveScope !== scope) {
        setScope(effectiveScope);
        setTeamKey(null);
        setTeamLabel(null);
      }
      const response = await fetch(teamMode ? '/api/leave/manager/help' : '/api/leave/me/help', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          month: attendanceMonth,
          ...(teamMode ? { teamKey: selectedTeamKey ?? (scope === 'team' ? teamKey ?? undefined : undefined) } : {}),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'I couldn’t get an answer right now. Please try again.');
      }
      if (typeof data.teamKey === 'string') setTeamKey(data.teamKey);
      if (typeof data.teamLabel === 'string') setTeamLabel(data.teamLabel);
      setMessages((current) => [
        ...current,
        {
          id: makeMessageId('assistant'),
          role: 'assistant',
          text:
            data.answer ||
            'I couldn’t find an answer for that. Try asking about attendance, leave, or your requests.',
          kind: data.kind,
          period: data.period,
          teamLabel: data.teamLabel,
          link: data.link,
          suggestions: Array.isArray(data.suggestions) ? data.suggestions : undefined,
          teamOptions: Array.isArray(data.teamOptions) ? data.teamOptions : undefined,
          pendingTeamQuestion: typeof data.pendingTeamQuestion === 'string' ? data.pendingTeamQuestion : undefined,
          timestamp: formatMessageTime(),
        },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: makeMessageId('error'),
          role: 'assistant',
          text:
            error instanceof Error
              ? error.message
              : 'I couldn’t get an answer right now. Please try again.',
          kind: 'fallback',
          isError: true,
          retryQuestion: question,
          timestamp: formatMessageTime(),
        },
      ]);
    } finally {
      setPending(false);
    }
  }

  function changeScope(nextScope: HelpScope) {
    if (scope === nextScope) return;
    setScope(nextScope);
    setTeamKey(null);
    setTeamLabel(null);
    setShowTopics(false);
    setMessages((current) => [
      ...current,
      {
        id: makeMessageId('assistant'),
        role: 'assistant',
        text: nextScope === 'team' ? 'Team questions selected. Ask about your assigned team.' : 'Personal questions selected. I’ll use your own account data.',
        kind: 'rule',
        timestamp: formatMessageTime(),
      },
    ]);
  }

  const activeStarters = canAskTeamQuestions && scope === 'team' ? TEAM_STARTERS : EMPLOYEE_STARTERS;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void ask(input);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void ask(input);
    }
  }

  const remainingChars = MAX_QUESTION_LENGTH - input.length;

  return (
    <>
      {open && (
        <section
          id="employee-help-chat-panel"
          role="dialog"
          aria-modal="false"
          aria-label={canAskTeamQuestions ? 'Manager app help chat' : 'Employee app help chat'}
          style={
            viewportStyle
              ? { height: `${viewportStyle.height}px`, top: `${viewportStyle.top}px` }
              : undefined
          }
          className="fixed inset-0 z-[70] flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--bg-card)] transition-opacity duration-200 motion-reduce:transition-none sm:inset-auto sm:bottom-[5.25rem] sm:right-6 sm:h-[min(640px,calc(100dvh-7rem))] sm:w-[min(400px,calc(100vw-2rem))] sm:rounded-2xl sm:border sm:border-[var(--border)] sm:shadow-[var(--shadow-elevation)]"
        >
          {/* ── Header ──────────────────────────────────────────── */}
          <header
            className="relative shrink-0 overflow-hidden border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 pb-3.5 pt-[max(0.875rem,env(safe-area-inset-top))] sm:pt-3.5"
          >
            <div
              className="pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full opacity-15 blur-2xl"
              style={{ background: 'radial-gradient(circle, var(--accent) 0%, transparent 70%)' }}
              aria-hidden="true"
            />
            <div className="relative flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-white shadow-md shadow-[var(--accent)]/25">
                  <Bot size={20} strokeWidth={2} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-bold tracking-tight text-[var(--text-primary)]">
                    {canAskTeamQuestions ? 'Manager help' : 'Employee help'}
                  </h2>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                      App &amp; policy guidance
                    </span>
                    <span className="hidden text-[var(--text-dim)] sm:inline" aria-hidden="true">
                      •
                    </span>
                    <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                      <CalendarDays size={11} aria-hidden="true" />
                      {teamLabel && scope === 'team' ? teamLabel : monthLabel(attendanceMonth)}
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {messages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowTopics(false);
                      setValidationError(null);
                      setTeamKey(null);
                      setTeamLabel(null);
                      setMessages([
                        {
                          id: 'welcome',
                          role: 'assistant',
                          text: canAskTeamQuestions
                            ? scope === 'team'
                              ? 'Hi! Ask about your assigned team, or switch to My data for your own leave and attendance.'
                              : 'Hi! I can help with your own leave and attendance, or answer questions about your assigned team.'
                            : 'Hi! I can help explain attendance and leave rules, check your own balances and requests, and point you to the right place in the app.',
                          kind: 'rule',
                          timestamp: formatMessageTime(),
                        },
                      ]);
                    }}
                    aria-label="Start new chat"
                    title="Start new chat"
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-transparent text-[var(--text-muted)] transition-colors duration-150 hover:border-[var(--border)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)] motion-reduce:transition-none ${FOCUS_RING}`}
                  >
                    <RotateCcw size={16} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close help chat"
                  title="Close help chat (Esc)"
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-transparent text-[var(--text-muted)] transition-colors duration-150 hover:border-[var(--border)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)] motion-reduce:transition-none ${FOCUS_RING}`}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
            {canAskTeamQuestions && (
              <div className="relative mt-3 grid grid-cols-2 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-1" role="group" aria-label="Choose help scope">
                <button
                  type="button"
                  aria-pressed={scope === 'personal'}
                  onClick={() => changeScope('personal')}
                  className={`min-h-[38px] rounded-lg px-3 text-xs font-semibold transition-colors ${scope === 'personal' ? 'bg-[var(--accent)] text-white shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                >
                  My data
                </button>
                <button
                  type="button"
                  aria-pressed={scope === 'team'}
                  onClick={() => changeScope('team')}
                  className={`min-h-[38px] rounded-lg px-3 text-xs font-semibold transition-colors ${scope === 'team' ? 'bg-[var(--accent)] text-white shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                >
                  My team
                </button>
              </div>
            )}
          </header>

          {/* ── Messages Container ──────────────────────────────── */}
          <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--bg-surface)]/70">
            <div
              ref={scrollAreaRef}
              onScroll={handleScroll}
              role="log"
              aria-live="polite"
              aria-relevant="additions"
              className="scroll-thin flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-4"
            >
              {messages.map((message) => {
                const isUser = message.role === 'user';
                const isError = Boolean(message.isError);
                return (
                  <div
                    key={message.id}
                    className={`flex items-end gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isUser && (
                      <div
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                          isError
                            ? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
                            : 'border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--accent)]'
                        }`}
                        aria-hidden="true"
                      >
                        {isError ? <AlertCircle size={14} /> : <Bot size={14} />}
                      </div>
                    )}

                    <div
                      role={isError ? 'alert' : undefined}
                      className={`max-w-[82%] sm:max-w-[84%] ${isUser ? 'items-end' : 'items-start'} flex flex-col gap-1`}
                    >
                      <div
                        className={`w-full rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed shadow-[var(--shadow-card)] ${
                          isUser
                            ? 'rounded-br-sm bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-white'
                            : isError
                            ? 'rounded-bl-sm border border-red-500/30 bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200'
                            : 'rounded-bl-sm border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{message.text}</p>

                        {message.period && (
                          <p className="mt-2 flex items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2 text-[11px] font-medium text-[var(--text-muted)]">
                            <CalendarDays size={12} className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
                            <span>Period used: {message.period}</span>
                          </p>
                        )}

                        {message.kind === 'personal' && !message.period && (
                          <p className="mt-2 flex items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2 text-[11px] font-medium text-[var(--text-muted)]">
                            <CheckCircle2 size={12} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                            <span>Based on your signed-in account</span>
                          </p>
                        )}
                        {message.kind === 'team' && message.teamLabel && (
                          <p className="mt-2 flex items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2 text-[11px] font-medium text-[var(--text-muted)]">
                            <CheckCircle2 size={12} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                            <span>Based on {message.teamLabel}</span>
                          </p>
                        )}

                        {(message.link || message.retryQuestion) && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2">
                            {message.link && (
                              <Link
                                href={message.link.href}
                                onClick={() => setOpen(false)}
                                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--accent)]/25 bg-[var(--accent-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition-colors duration-150 hover:border-[var(--accent)]/50 hover:bg-[var(--accent)] hover:text-white motion-reduce:transition-none ${FOCUS_RING}`}
                              >
                                {message.link.label}
                                <ArrowRight size={13} aria-hidden="true" />
                              </Link>
                            )}
                            {message.retryQuestion && (
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() => void ask(message.retryQuestion!)}
                                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-500/30 bg-[var(--bg-card)] px-2.5 py-1 text-xs font-semibold text-red-700 transition-colors duration-150 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-300 motion-reduce:transition-none ${FOCUS_RING}`}
                              >
                                <RotateCcw size={12} aria-hidden="true" />
                                Retry
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {!isUser && !isError && message.teamOptions?.length && (
                        <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Choose an assigned team">
                          {message.teamOptions.map((option) => (
                            <button
                              key={`${message.id}-${option.key}`}
                              type="button"
                              disabled={pending}
                              onClick={() => void ask(message.pendingTeamQuestion ?? '', option.key, option.label)}
                              className={`min-h-[40px] rounded-xl border border-[var(--accent)]/30 bg-[var(--bg-card)] px-3 py-2 text-left text-xs font-semibold text-[var(--text-primary)] shadow-[var(--shadow-card)] transition-colors duration-150 hover:border-[var(--accent)]/60 hover:bg-[var(--accent-subtle)] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {!isUser && !isError && (message.suggestions?.length || message.kind === 'fallback') && (
                        <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Suggested follow-up questions">
                          {(message.suggestions?.length ? message.suggestions : activeStarters).map((prompt) => (
                            <button
                              key={`${message.id}-${prompt}`}
                              type="button"
                              disabled={pending}
                              onClick={() => void ask(prompt)}
                              className={`min-h-[36px] rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-3 py-1.5 text-left text-[11px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-card)] transition-colors duration-150 hover:border-[var(--accent)]/50 hover:bg-[var(--accent-subtle)] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
                            >
                              {prompt}
                            </button>
                          ))}
                        </div>
                      )}

                      {message.timestamp && (
                        <span className="px-1 text-[10px] font-medium tabular-nums text-[var(--text-muted)]">
                          {isUser ? 'You' : 'Assistant'} · {message.timestamp}
                        </span>
                      )}
                    </div>

                    {isUser && (
                      <div
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--accent)]/30 bg-[var(--accent-subtle)] text-[var(--accent)]"
                        aria-hidden="true"
                      >
                        <User size={14} />
                      </div>
                    )}
                  </div>
                );
              })}

              {messages.length === 1 && !pending && (
                <div className="pt-2" role="group" aria-label="Suggested questions">
                  <p className="mb-2 flex items-center gap-1.5 px-1 text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    <Sparkles size={12} className="text-[var(--accent)]" aria-hidden="true" />
                    Try asking
                  </p>
                  <div className="grid grid-cols-1 gap-1.5">
                    {activeStarters.map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        onClick={() => void ask(starter)}
                        className={`group flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-2.5 text-left text-xs font-medium text-[var(--text-primary)] shadow-[var(--shadow-card)] transition-all duration-150 hover:border-[var(--accent)]/50 hover:bg-[var(--accent-subtle)] motion-reduce:transition-none ${FOCUS_RING}`}
                      >
                        <span>{starter}</span>
                        <ArrowRight
                          size={13}
                          aria-hidden="true"
                          className="shrink-0 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--accent)] motion-reduce:transition-none"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {pending && (
                <div className="flex items-end gap-2 justify-start" role="status" aria-live="polite">
                  <div
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--accent)]"
                    aria-hidden="true"
                  >
                    <Bot size={14} />
                  </div>
                  <div className="flex items-center gap-2 rounded-2xl rounded-bl-sm border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-2.5 text-xs font-medium text-[var(--text-muted)] shadow-[var(--shadow-card)]">
                    <LoaderCircle
                      size={14}
                      className="shrink-0 text-[var(--accent)] motion-safe:animate-spin"
                      aria-hidden="true"
                    />
                    <span>Checking your app information…</span>
                    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                      <span className="h-1 w-1 rounded-full bg-[var(--text-muted)] motion-safe:animate-bounce [animation-delay:0ms]" />
                      <span className="h-1 w-1 rounded-full bg-[var(--text-muted)] motion-safe:animate-bounce [animation-delay:150ms]" />
                      <span className="h-1 w-1 rounded-full bg-[var(--text-muted)] motion-safe:animate-bounce [animation-delay:300ms]" />
                    </span>
                  </div>
                </div>
              )}

              <div ref={endRef} />
            </div>

            {hasUnreadBelow && (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
                <button
                  type="button"
                  onClick={() => scrollToBottom(false)}
                  aria-label="Scroll to latest message"
                  className={`pointer-events-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] shadow-[var(--shadow-elevation)] transition-all duration-150 hover:border-[var(--accent)]/50 hover:text-[var(--accent)] motion-reduce:transition-none ${FOCUS_RING}`}
                >
                  <ArrowDown size={13} aria-hidden="true" />
                  Latest messages
                </button>
              </div>
            )}
          </div>

          {/* ── Composer ────────────────────────────────────────── */}
          <form
            onSubmit={submit}
            noValidate
            className="shrink-0 border-t border-[var(--border)] bg-[var(--bg-card)] px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3"
          >
            {messages.length > 1 && (
              <div className="mb-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowTopics((v) => !v)}
                    aria-expanded={showTopics}
                    className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors duration-150 motion-reduce:transition-none ${FOCUS_RING} ${
                      showTopics
                        ? 'border-[var(--accent)]/50 bg-[var(--accent-subtle)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--accent)]/40 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    {showTopics ? 'Hide quick questions' : 'Ask another topic'}
                  </button>
                </div>
                {showTopics && (
                  <div
                    role="group"
                    aria-label="Quick questions"
                    className="mt-2 flex flex-wrap gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-2"
                  >
                    {activeStarters.map((starter) => (
                      <button
                        key={`topic-${starter}`}
                        type="button"
                        disabled={pending}
                        onClick={() => void ask(starter)}
                        className={`min-h-[36px] rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-3 py-1 text-left text-[11px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent)]/50 hover:bg-[var(--accent-subtle)] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
                      >
                        {starter}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div
              className={`flex items-end gap-2 rounded-2xl border bg-[var(--bg-surface)] p-1.5 pl-3 transition-all duration-150 motion-reduce:transition-none ${
                validationError
                  ? 'border-red-500/60 ring-2 ring-red-500/15'
                  : 'border-[var(--border)] focus-within:border-[var(--accent)]/70 focus-within:ring-2 focus-within:ring-[var(--accent)]/20'
              }`}
            >
              <label htmlFor="employee-help-input" className="sr-only">
                Ask {canAskTeamQuestions ? 'manager' : 'employee'} help
              </label>
              <textarea
                id="employee-help-input"
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                  if (validationError && event.target.value.trim()) {
                    setValidationError(null);
                  }
                }}
                onKeyDown={handleKeyDown}
                maxLength={MAX_QUESTION_LENGTH}
                placeholder={scope === 'team' ? 'Ask about your assigned team…' : 'Ask about your app or data…'}
                aria-invalid={validationError ? true : undefined}
                aria-describedby={validationError ? 'employee-help-error' : 'employee-help-hint'}
                className="scroll-thin max-h-28 min-h-[38px] min-w-0 flex-1 resize-none bg-transparent py-2 text-sm leading-snug text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              <button
                type="submit"
                disabled={!input.trim() || pending}
                aria-label="Send question"
                title="Send question (Enter)"
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-white shadow-sm transition-all duration-150 hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none ${FOCUS_RING}`}
              >
                {pending ? (
                  <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden="true" />
                ) : (
                  <Send size={16} aria-hidden="true" />
                )}
              </button>
            </div>

            {validationError && (
              <p
                id="employee-help-error"
                role="alert"
                className="mt-1.5 flex items-center gap-1 px-1 text-[11px] font-medium text-red-600 dark:text-red-400"
              >
                <AlertCircle size={12} aria-hidden="true" />
                {validationError}
              </p>
            )}

            <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[10px] text-[var(--text-muted)]">
              <p id="employee-help-hint" className="truncate">
                <span className="hidden sm:inline">Enter to send · Shift+Enter for new line · </span>
                <span>{scope === 'team' ? 'Limited to this app and your assigned team.' : 'Limited to this app and your own data.'}</span>
              </p>
              {input.length >= 400 && (
                <span
                  className={`shrink-0 font-semibold tabular-nums ${
                    remainingChars <= 25 ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {remainingChars} left
                </span>
              )}
            </div>
          </form>
        </section>
      )}

      {/* ── Launcher Button ─────────────────────────────────────── */}
      <div
        className={`fixed bottom-4 right-4 sm:bottom-6 sm:right-6 ${
          open ? 'hidden sm:block sm:z-[70]' : 'z-40'
        }`}
      >
        <button
          ref={launcherRef}
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-label={open ? 'Close help chat' : canAskTeamQuestions ? 'Open manager help' : 'Open employee help'}
          aria-expanded={open}
          aria-controls="employee-help-chat-panel"
          title={open ? 'Close help chat' : canAskTeamQuestions ? 'Manager help' : 'Employee help'}
          className={`group flex min-h-[48px] min-w-[48px] items-center gap-2 rounded-full border px-3.5 shadow-[var(--shadow-elevation)] transition-all duration-200 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:px-4 ${FOCUS_RING} ${
            open
              ? 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--accent)]/50'
              : 'border-white/20 bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-white shadow-[var(--accent)]/30 hover:opacity-95'
          }`}
        >
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors duration-150 motion-reduce:transition-none ${
              open ? 'bg-[var(--accent-subtle)] text-[var(--accent)]' : 'bg-white/20 text-white'
            }`}
          >
            {open ? <ChevronDown size={18} aria-hidden="true" /> : <MessageCircle size={18} aria-hidden="true" />}
          </span>
          <span className="hidden pr-0.5 text-sm font-semibold sm:inline">
            {open ? 'Close help' : 'Need help?'}
          </span>
          {!open && <CircleHelp size={15} className="hidden opacity-85 sm:inline" aria-hidden="true" />}
        </button>
      </div>
    </>
  );
}
