import test from 'node:test';
import assert from 'node:assert/strict';
import { PostgrestClient } from '@supabase/postgrest-js';
import { getDashboardWorkforceEvents } from '../lib/leaveSupabase/dashboardWorkforceEvents.ts';

const rows = Array.from({ length: 2001 }, (_, i) => ({
  event_type: 'wfh',
  event_date: '2026-12-15',
  note: i === 2000 ? 'Final page' : null,
  employee: { employee_code: String(i + 1), office: 'MUM' },
}));
const start = '2026-12-01';
const end = '2026-12-31';

test('dashboard events continue past the row cap and deduplicate across pages', async () => {
  const offsets = [];
  const source = [...rows.slice(0, 1000), rows[0], ...rows.slice(1000)];
  const db = new PostgrestClient('http://localhost', {
    fetch(input) {
      const { searchParams } = new URL(input);
      assert.equal(searchParams.get('order'), 'id.asc');
      assert.deepEqual(searchParams.getAll('event_date'), [`gte.${start}`, `lte.${end}`]);
      const offset = Number(searchParams.get('offset'));
      const limit = Math.min(Number(searchParams.get('limit')), 1000);
      offsets.push(offset);
      return Promise.resolve(Response.json(source.slice(offset, offset + limit)));
    },
  });

  const { events, error } = await getDashboardWorkforceEvents(db, start, end);

  assert.equal(error, null);
  assert.deepEqual(offsets, [0, 1000, 2000]);
  assert.equal(events.length, 2001);
  assert.deepEqual(events.at(-1), {
    employeeCode: '2001', officeCode: 'MUM', date: '2026-12-15', eventType: 'wfh', note: 'Final page',
  });
});

test('dashboard events return an error if a later page cannot be loaded', async () => {
  const db = new PostgrestClient('http://localhost', {
    fetch(input) {
      const offset = Number(new URL(input).searchParams.get('offset'));
      return Promise.resolve(offset === 0
        ? Response.json(rows.slice(0, 1000))
        : Response.json({ message: 'Page unavailable' }, { status: 400 }));
    },
  });

  const { events, error } = await getDashboardWorkforceEvents(db, start, end);

  assert.equal(error.message, 'Page unavailable');
  assert.deepEqual(events, []);
});
