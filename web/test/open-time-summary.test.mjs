import test from 'node:test';
import assert from 'node:assert/strict';
import { openTimeSummary } from '../lib/open-time-summary.js';

const row = (client_id, billable, unbillable, client_name = `Client ${client_id}`) => ({
  client_id, client_name, open_billable_minutes: billable, open_unbillable_minutes: unbillable,
  archived_billable_minutes: 999, archived_unbillable_minutes: 999
});

test('one row per client with open time, and column totals', () => {
  const { rows, totals } = openTimeSummary([row(1, 90, 30), row(2, 0, 45), row(3, 120, 0)]);
  assert.deepEqual(rows.map((r) => [r.clientId, r.billable, r.unbillable, r.total]), [[1, 90, 30, 120], [2, 0, 45, 45], [3, 120, 0, 120]]);
  assert.deepEqual(totals, { billable: 210, unbillable: 75, total: 285 });
});

test('clients with only archived time are left out, and archived time is never counted', () => {
  const { rows, totals } = openTimeSummary([row(1, 0, 0), row(2, 60, 0)]);
  assert.deepEqual(rows.map((r) => r.clientId), [2]);
  assert.equal(totals.total, 60);
});

test('no summary gives an empty table with zero totals', () => {
  for (const input of [[], undefined, null]) {
    assert.deepEqual(openTimeSummary(input), { rows: [], totals: { billable: 0, unbillable: 0, total: 0 } });
  }
});
