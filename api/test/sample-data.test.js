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
    assert.ok(Number.isInteger(entry.minutes) && entry.minutes >= 15 && entry.minutes <= 360 && entry.minutes % 15 === 0);
    assert.ok(entry.date >= '2026-09-06' && entry.date <= '2026-12-05');
    assert.ok(entry.description);
    assert.match(entry.time, /^(0[89]|1[0-7]):[0-5]\d$/);
  }
  assert.ok(entries.some((entry) => entry.billable) && entries.some((entry) => !entry.billable));
  assert.ok(new Set(entries.map((entry) => entry.client_id)).size > 1);
  assert.ok(entries.every((entry) => entry.invoice_id === null));
});

test('sample entries on one day are in time order', () => {
  const byDay = Map.groupBy(buildTimeEntries(clock, [1, 2, 3]), (entry) => entry.date);
  for (const day of byDay.values()) assert.deepEqual(day.map((entry) => entry.time), day.map((entry) => entry.time).toSorted());
});

test('old sample time is archived on a later invoice for the same client; recent time is not', () => {
  const invoices = [{ id: 7, client_id: 1, date: '2026-12-01' }, { id: 8, client_id: 1, date: '2026-10-01' }, { id: 9, client_id: 2, date: '2026-12-01' }];
  const entries = buildTimeEntries(clock, [1, 2], invoices);
  const archived = entries.filter((entry) => entry.invoice_id !== null);
  assert.ok(archived.length > 0 && archived.length < entries.length);
  for (const entry of archived) {
    const invoice = invoices.find((candidate) => candidate.id === entry.invoice_id);
    assert.equal(invoice.client_id, entry.client_id);
    assert.ok(invoice.date >= entry.date);
    assert.ok(entry.date <= '2026-11-05');
    // It is the earliest such invoice.
    assert.ok(invoices.every((other) => other.client_id !== entry.client_id || other.date < entry.date || other.date >= invoice.date));
  }
  assert.ok(entries.some((entry) => !entry.billable && entry.invoice_id !== null) || entries.every((entry) => entry.billable));
  assert.ok(entries.filter((entry) => entry.date > '2026-11-05').every((entry) => entry.invoice_id === null));
});

test('retainer clients get only unbillable sample time', () => {
  const entries = buildTimeEntries(clock, [1, 2, 3], [], [1]);
  assert.ok(entries.filter((entry) => entry.client_id === 1).length > 0);
  assert.ok(entries.filter((entry) => entry.client_id === 1).every((entry) => entry.billable === false));
  assert.ok(entries.filter((entry) => entry.client_id !== 1).some((entry) => entry.billable));
});

test('the full sample data includes time entries, with the retainer client unbillable, without changing the other records', () => {
  const sample = buildSampleData(clock);
  assert.ok(sample.timeEntries.length > 60);
  assert.ok(sample.timeEntries.every((entry) => sample.clients.some((client) => client.id === entry.client_id)));
  const retainerIds = sample.clients.filter((client) => client.time_billable === false).map((client) => client.id);
  assert.ok(retainerIds.length > 0);
  assert.ok(sample.timeEntries.filter((entry) => retainerIds.includes(entry.client_id)).every((entry) => !entry.billable));
  assert.ok(sample.timeEntries.filter((entry) => !retainerIds.includes(entry.client_id)).some((entry) => entry.billable));
});
