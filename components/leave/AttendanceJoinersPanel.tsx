'use client';

import { useState } from 'react';
import { UserPlus } from 'lucide-react';

type Joiner = { id: string; name: string; code: string; office: string; department: string };
type Team = { department: string; manager: string };

export default function AttendanceJoinersPanel({ employees, teams, defaultProbation }: {
  employees: Joiner[]; teams: Team[]; defaultProbation: number;
}) {
  const [acknowledged, setAcknowledged] = useState<ReadonlySet<string>>(new Set());
  const remaining = employees.filter(employee => !acknowledged.has(employee.id));
  const [selected, setSelected] = useState<Joiner | null>(null);
  const [joiningDate, setJoiningDate] = useState('');
  const [department, setDepartment] = useState('');
  const [probationMonths, setProbationMonths] = useState(String(defaultProbation));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const manager = teams.find((team) => team.department === department)?.manager;
  const inputClass = 'mt-1 block w-full rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-2 text-sm';

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || saving) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/leave/admin/attendance-joiners/acknowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeId: selected.id, joiningDate, department, probationMonths: Number(probationMonths) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not acknowledge the employee.');
      setMessage(selected.name + ' was acknowledged.');
      setSelected(null);
      setAcknowledged(ids => new Set(ids).add(selected.id));
      window.dispatchEvent(new CustomEvent('leave:directory-changed'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not acknowledge the employee.');
    } finally {
      setSaving(false);
    }
  }

  if (!remaining.length && !message) return null;
  return (
    <section className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
      <h2 className="flex items-center gap-2 font-semibold"><UserPlus size={18} className="text-[var(--accent)]" aria-hidden="true" /> Employees awaiting acknowledgement</h2>
      {message && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{message}</p>}
      <ul className="max-h-64 divide-y divide-[var(--border)] overflow-y-auto">
        {remaining.map((employee) => (
          <li key={employee.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
            <span><strong>{employee.name}</strong> <span className="text-[var(--text-muted)]">{employee.code} · {employee.office}</span></span>
            <button type="button" disabled={saving} className="rounded-lg border border-[var(--border)] px-3 py-1.5 font-semibold text-[var(--accent)]" onClick={() => {
              setSelected(employee);
              setJoiningDate('');
              setDepartment(teams.some((team) => team.department === employee.department) ? employee.department : '');
              setProbationMonths(String(defaultProbation));
              setError('');
              setMessage('');
            }}>Acknowledge</button>
          </li>
        ))}
      </ul>
      {selected && (
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]/40 p-4">
          <h3 className="text-sm font-semibold">Set up {selected.name}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-medium">Joining date
              <input required type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} className={inputClass} />
            </label>
            <label className="text-xs font-medium">Team
              <select required value={department} onChange={(e) => setDepartment(e.target.value)} className={inputClass}>
                <option value="">Select a team</option>
                {teams.map((team) => <option key={team.department} value={team.department}>{team.department}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium">Probation months
              <input required type="number" min="0" step="1" value={probationMonths} onChange={(e) => setProbationMonths(e.target.value)} className={inputClass} />
            </label>
          </div>
          <p className="text-sm text-[var(--text-muted)]">{manager ? 'Assigned manager: ' + manager : 'Choose a team with an assigned manager.'}</p>
          {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={saving || !manager} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Confirm acknowledgement'}</button>
            <button type="button" disabled={saving} onClick={() => setSelected(null)} className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold">Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}
