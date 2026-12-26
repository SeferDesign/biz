import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultTaxYear } from '../lib/tax-year.js';

test('the tax year is last year through April, then this one', () => {
  assert.equal(defaultTaxYear([2027, 2026], '2027-04-15'), 2026);
  assert.equal(defaultTaxYear([2027, 2026], '2027-05-01'), 2027);
  assert.equal(defaultTaxYear([2026], '2026-02-01'), 2026);
});
