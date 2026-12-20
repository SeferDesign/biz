import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoginThrottle } from '../src/auth/login-throttle.js';

test('the throttle locks after the allowed failures, forgets them after the window, and clears on success', () => {
  let time = 0;
  const throttle = createLoginThrottle({ maxFailures: 3, windowMs: 1000, now: () => time });
  for (let attempt = 0; attempt < 2; attempt += 1) throttle.recordFailure('a@example.test');
  assert.equal(throttle.isLocked('a@example.test'), false);
  throttle.recordFailure('a@example.test');
  assert.equal(throttle.isLocked('a@example.test'), true);
  assert.equal(throttle.isLocked('b@example.test'), false);

  time = 1001;
  assert.equal(throttle.isLocked('a@example.test'), false);

  throttle.recordFailure('a@example.test');
  throttle.recordSuccess('a@example.test');
  throttle.recordFailure('a@example.test');
  throttle.recordFailure('a@example.test');
  assert.equal(throttle.isLocked('a@example.test'), false);
});

test('the throttle stays bounded when many addresses fail', () => {
  const throttle = createLoginThrottle({ maxFailures: 1, maxTracked: 3 });
  for (let index = 0; index < 10; index += 1) throttle.recordFailure(`user${index}@example.test`);
  assert.equal(throttle.isLocked('user9@example.test'), true);
  assert.equal(throttle.isLocked('user0@example.test'), false);
});
