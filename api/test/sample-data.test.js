import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSampleData, buildTimeEntries } from '../src/db/sample-data.js';

const clock = new Date('2026-12-05T18:00:00Z');
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;

test('sample time entries are valid, varied, and identical on every run', () => {
  const clientIds = [1, 2, 3, 4];
  const entries = buildTimeEntries(clock, clientIds);
  assert.deepEqual(entries, buildTimeEntries(clock, clientIds));
  assert.ok(entries.length > 60);
  assert.equal(new Set(entries.map((entry) => entry.uuid)).size, entries.length);
  for (const entry of entries) {
    assert.match(entry.uuid, uuidPattern);
    assert.ok(clientIds.includes(entry.client_id));
    assert.ok(entry.hours >= 0.25 && entry.hours <= 6 && entry.hours * 4 === Math.round(entry.hours * 4));
    assert.ok(entry.date >= '2026-09-06' && entry.date <= '2026-12-05');
    assert.ok(entry.description);
  }
  assert.ok(entries.some((entry) => entry.billable) && entries.some((entry) => !entry.billable));
  assert.ok(new Set(entries.map((entry) => entry.client_id)).size > 1);
});

test('the full sample data includes time entries without changing the other records', () => {
  const sample = buildSampleData(clock);
  assert.equal(sample.timeEntries.length, buildTimeEntries(clock, sample.clients.map((client) => client.id)).length);
  assert.ok(sample.timeEntries.every((entry) => sample.clients.some((client) => client.id === entry.client_id)));
});
