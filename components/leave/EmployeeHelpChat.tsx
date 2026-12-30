'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bot, CalendarDays, Check, ChevronDown, CircleHelp, LoaderCircle, MessageCircle, Send, Sparkles, X } from 'lucide-react';
import { currentMonthKey } from '@/lib/leaveCalendar';

type ChatMessage = {
  role: 'assistant' | 'user';
  text: string;
  kind?: 'rule' | 'personal' | 'fallback';
  period?: string;
  link?: { label: string; href: string };
};

const STARTERS = [
  'How are my attendance numbers calculated?',
  'Show my leave balance',
  'Check my submitted requests',
  'What is Unmarked Leave?',
];

export default function EmployeeHelpChat() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [attendanceMonth, setAttendanceMonth] = useState(currentMonthKey());
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: 'assistant', text: 'Hi! I can help explain attendance and leave rules, check your own balances and requests, and point you to the right place in the app.', kind: 'rule' },
  ]);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      inputRef.current?.focus();
    }
  }, [messages, open, pending]);

  async function ask(rawQuestion: string) {
    const question = rawQuestion.trim();
    if (!question || pending) return;
    setInput('');
    setMessages((current) => [...current, { role: 'user', text: question }]);
    setPending(true);
    try {
      const response = await fetch('/api/leave/me/help', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, month: attendanceMonth }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'I couldn’t get an answer right now. Please try again.');
      setMessages((current) => [...current, {
        role: 'assistant',
        text: data.answer || 'I couldn’t find an answer for that. Try asking about attendance, leave, or your requests.',
        kind: data.kind,
        period: data.period,
        link: data.link,
      }]);
    } catch (error) {
      setMessages((current) => [...current, {
        role: 'assistant',
        text: error instanceof Error ? error.message : 'I couldn’t get an answer right now. Please try again.',
        kind: 'fallback',
      }]);
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void ask(input);
  }

  return (
    <div className="fixed bottom-4 right-4 z-[70] sm:bottom-6 sm:right-6">
      {open && (
        <section
          aria-label="Employee app help chat"
          className="mb-3 flex h-[min(680px,calc(100dvh-6.5rem))] w-[min(390px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[26px] border border-[var(--border)] bg-[var(--bg-card)] shadow-[0_24px_80px_rgba(0,0,0,.24)] ring-1 ring-black/5"
        >
          <header className="relative overflow-hidden border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-4">
            <div className="pointer-events-none absolute -right-8 -top-12 h-36 w-36 rounded-full bg-[var(--accent)]/10 blur-2xl" />
            <div className="relative flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-white shadow-md shadow-[var(--accent)]/25">
                  <Bot size={20} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-bold text-[var(--text-primary)]">Employee help</h2>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />App and policy guidance</p>
                </div>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close help chat" className="rounded-xl p-2 text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]">
                <X size={17} />
              </button>
            </div>
          </header>

          <div className="scroll-thin flex-1 space-y-3 overflow-y-auto bg-[var(--bg-surface)]/60 px-3.5 py-4 sm:px-4">
            {messages.map((message, index) => (
              <div key={`${index}-${message.role}`} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[88%] rounded-2xl px-3.5 py-3 text-[13px] leading-relaxed shadow-sm ${message.role === 'user'
                  ? 'rounded-br-md bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)] text-white'
                  : 'rounded-bl-md border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]'}`}>
                  <p className="whitespace-pre-wrap">{message.text}</p>
                  {message.period && <p className="mt-2 flex items-center gap-1.5 border-t border-[var(--border)] pt-2 text-[10px] text-[var(--text-muted)]"><CalendarDays size={11} />Period used: {message.period}</p>}
                  {message.kind === 'personal' && !message.period && <p className="mt-2 flex items-center gap-1.5 border-t border-[var(--border)] pt-2 text-[10px] text-[var(--text-muted)]"><Check size={11} />Based on your signed-in account</p>}
                  {message.link && <Link href={message.link.href} onClick={() => setOpen(false)} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline">{message.link.label} <span aria-hidden="true">→</span></Link>}
                </div>
              </div>
            ))}
            {messages.length === 1 && !pending && (
              <div className="pt-1">
                <p className="mb-2 flex items-center gap-1.5 px-1 text-[10px] font-bold uppercase tracking-[.12em] text-[var(--text-muted)]"><Sparkles size={12} className="text-[var(--accent)]" />Try asking</p>
                <div className="flex flex-wrap gap-2">
                  {STARTERS.map((starter) => <button key={starter} type="button" onClick={() => void ask(starter)} className="rounded-full border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2 text-left text-[11px] font-medium text-[var(--text-primary)] transition hover:border-[var(--accent)]/50 hover:bg-[var(--accent)]/5">{starter}</button>)}
                </div>
              </div>
            )}
            {pending && <div className="flex justify-start"><div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-3 text-xs text-[var(--text-muted)]"><LoaderCircle size={14} className="animate-spin text-[var(--accent)]" />Checking your app information…</div></div>}
            <div ref={endRef} />
          </div>

          <form onSubmit={submit} className="border-t border-[var(--border)] bg-[var(--bg-card)] p-3">
            <div className="flex items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-1.5 pl-3 focus-within:border-[var(--accent)]/60 focus-within:ring-2 focus-within:ring-[var(--accent)]/10">
              <input ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} maxLength={500} placeholder="Ask about your app or data…" aria-label="Ask employee help" className="min-w-0 flex-1 bg-transparent py-2 text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]" />
              <button type="submit" disabled={!input.trim() || pending} aria-label="Send question" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">
                <Send size={15} />
              </button>
            </div>
            <p className="mt-2 text-center text-[10px] text-[var(--text-muted)]">Answers are limited to this app, its rules, and your own work data.</p>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={open ? 'Close employee help' : 'Open employee help'}
        aria-expanded={open}
        className={`group flex h-14 items-center gap-2.5 rounded-full border border-white/20 px-4 text-white shadow-xl shadow-[var(--accent)]/25 transition duration-200 hover:-translate-y-0.5 hover:shadow-2xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--accent)]/25 ${open ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]' : 'bg-gradient-to-br from-[var(--accent)] to-[var(--accent-hover)]'}`}
      >
        <span className={`flex h-8 w-8 items-center justify-center rounded-full ${open ? 'bg-[var(--bg-surface)] text-[var(--accent)]' : 'bg-white/15'}`}>{open ? <ChevronDown size={17} /> : <MessageCircle size={18} />}</span>
        <span className="pr-1 text-sm font-semibold">{open ? 'Close help' : 'Need help?'}</span>
        {!open && <CircleHelp size={15} className="opacity-80" />}
      </button>
    </div>
  );
}
