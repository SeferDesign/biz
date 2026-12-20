import test from 'node:test';
import assert from 'node:assert/strict';
import { roundMoney } from '../lib/utils.js';

test('roundMoney rounds half cents up where a plain Math.round of a float product rounds them down', () => {
  assert.equal(Math.round(1.005 * 100) / 100, 1);
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(0.5 * 33.33), 16.67);
  assert.equal(roundMoney(12), 12);
});
