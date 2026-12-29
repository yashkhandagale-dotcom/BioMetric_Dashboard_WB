'use client';
import { useEffect, useState } from 'react';

async function send(action: string, subscription?: PushSubscription) {
  const response = await fetch('/api/leave/payroll-push', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, subscription }),
  });
  if (!response.ok) throw new Error('Could not update browser reminders. Try again on a private device.');
  return response.json();
}

export default function PayrollPush() {
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    async function check() {
      if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
        setMessage('Browser push is unavailable here.');
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration('/leave-payroll/');
      const sub = await reg?.pushManager.getSubscription();
      if (sub) setActive((await send('status', sub)).active);
      setBusy(false);
    }
    void check().catch(() => setMessage('Browser reminders unavailable.'));
  }, []);
  async function toggle() {
    setBusy(true);
    setMessage('');
    try {
      if (!active && await Notification.requestPermission() !== 'granted') {
        setMessage('Allow notifications in browser settings.');
        return;
      }
      const reg = await navigator.serviceWorker.register('/leave-payroll-sw.js', { scope: '/leave-payroll/' });
      const installing = reg.installing ?? reg.waiting;
      if (!reg.active && installing) {
        await new Promise<void>((resolve, reject) => {
          const check = () => {
            if (installing.state === 'activated') resolve();
            if (installing.state === 'redundant') reject(new Error('Browser push setup failed.'));
          };
          installing.addEventListener('statechange', check);
          check();
        });
      }
      const old = await reg.pushManager.getSubscription();
      if (active) {
        if (old) {
          await send('remove', old);
          await old.unsubscribe();
        }
        setActive(false);
      } else {
        if (old) await old.unsubscribe();
        const { key } = await send('key');
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        await send('subscribe', sub);
        setActive(true);
      }
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Push unavailable.'); }
    finally { setBusy(false); }
  }
  return <div className="px-3 py-2 text-xs">
    <button type="button" disabled={busy} onClick={toggle} className="font-semibold text-[var(--accent)]">
      {active ? 'Disable payroll reminders' : 'Enable payroll reminders'}
    </button>
    <p className="mt-1 text-[var(--text-muted)]">{message || '24th · 7 AM IST. One private browser only. Reminders stay on after sign-out.'}</p>
  </div>;
}
