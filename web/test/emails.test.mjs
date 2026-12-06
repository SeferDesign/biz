import test from 'node:test';
import assert from 'node:assert/strict';
import { formatEmails, parseEmails } from '../lib/emails.js';

test('the combined email field splits into billing and additional addresses in order', () => {
  assert.deepEqual(parseEmails('billing@x.com, ap@x.com, boss@x.com'), { emails: ['billing@x.com', 'ap@x.com', 'boss@x.com'], error: null });
  assert.deepEqual(parseEmails('a@x.com').emails, ['a@x.com']);
  assert.deepEqual(parseEmails('').emails, []);
  assert.deepEqual(parseEmails(null).emails, []);
});

test('commas, semicolons, spaces, and new lines all separate addresses; repeats are dropped', () => {
  assert.deepEqual(parseEmails('a@x.com;b@x.com\nc@x.com').emails, ['a@x.com', 'b@x.com', 'c@x.com']);
  assert.deepEqual(parseEmails('  a@x.com ,, b@x.com  ').emails, ['a@x.com', 'b@x.com']);
  assert.deepEqual(parseEmails('a@x.com, A@X.com, b@x.com').emails, ['a@x.com', 'b@x.com']);
});

test('more than three addresses, or a malformed one, is an error', () => {
  assert.match(parseEmails('a@x.com, b@x.com, c@x.com, d@x.com').error, /up to 3/);
  assert.match(parseEmails('a@x.com, nope').error, /"nope" is not a valid email/);
  assert.match(parseEmails('a@x, b@x.com').error, /"a@x"/);
  assert.equal(parseEmails('a@x.com, a@x.com, b@x.com, c@x.com').error, null);
});

test('stored columns show as one field, skipping blanks, and round-trip', () => {
  assert.equal(formatEmails(['a@x.com', null, 'c@x.com']), 'a@x.com, c@x.com');
  assert.equal(formatEmails([null, undefined, '']), '');
  assert.equal(formatEmails(['a@x.com', 'b@x.com', 'c@x.com']), 'a@x.com, b@x.com, c@x.com');
  const stored = ['a@x.com', 'b@x.com', 'c@x.com'];
  assert.deepEqual(parseEmails(formatEmails(stored)).emails, stored);
});
