import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration, invoiceHours, openTimeLines, parseDuration } from '../lib/duration.js';

// api.js refuses to load without an API URL.
process.env.NEXT_PUBLIC_API_URL ??= 'http://api.test';
const { formatHours, formatTime } = await import('../lib/api.js');

test('durations parse minutes, hours, combined, and clock forms', () => {
  const cases = {
    '90': 90, ' 45 ': 45, '30m': 30, '30 min': 30, '1.5h': 90, '2h': 120, '2 hours': 120, '0.25h': 15,
    '1h30m': 90, '1h 30m': 90, '1 hr 5 mins': 65, '1:30': 90, '0:45': 45, '24h': 1440, '1H30M': 90
  };
  for (const [text, minutes] of Object.entries(cases)) assert.equal(parseDuration(text), minutes, text);
});

test('durations reject anything unclear or out of range', () => {
  for (const text of ['', ' ', 'abc', '0', '-15', '1.5', '1:75', '25h', '1441', '1h-5m', 'h', 'm', '1h30', '90 minutes later', null, undefined]) {
    assert.equal(parseDuration(text), null, String(text));
  }
});

test('durations format for editing and round-trip through the parser', () => {
  assert.equal(formatDuration(90), '1h 30m');
  assert.equal(formatDuration(45), '45m');
  assert.equal(formatDuration(120), '2h');
  assert.equal(formatDuration(1440), '24h');
  assert.equal(formatDuration(''), '');
  assert.equal(formatDuration(null), '');
  for (const minutes of [1, 20, 59, 60, 61, 90, 725, 1440]) assert.equal(parseDuration(formatDuration(minutes)), minutes);
});

test('minutes convert to hours for display only', () => {
  assert.equal(formatHours(90), '1.50');
  assert.equal(formatHours(20), '0.33');
  assert.equal(formatHours(0), '0.00');
  assert.equal(formatHours(undefined), '0.00');
  // Three 20-minute entries are exactly one hour; three 0.33h entries would be 0.99.
  assert.equal(formatHours(20 + 20 + 20), '1.00');
});

test('times of day show in US 12-hour format', () => {
  const cases = { '00:00': '12:00 AM', '00:30': '12:30 AM', '09:05': '9:05 AM', '11:59': '11:59 AM', '12:00': '12:00 PM', '14:05': '2:05 PM', '23:45': '11:45 PM' };
  for (const [stored, shown] of Object.entries(cases)) assert.equal(formatTime(stored), shown, stored);
  // Older rows may carry seconds; missing or malformed values show the empty marker.
  assert.equal(formatTime('14:05:30'), '2:05 PM');
  for (const value of [null, undefined, '', '24:00', '7pm']) assert.equal(formatTime(value), '—', String(value));
});

test('open billable time is invoiced rounded up to the next half hour, at least an hour', () => {
  const cases = { 1: 1, 20: 1, 59: 1, 60: 1, 61: 1.5, 90: 1.5, 91: 2, 120: 2, 121: 2.5, 725: 12.5, 1440: 24 };
  for (const [minutes, hours] of Object.entries(cases)) assert.equal(invoiceHours(Number(minutes)), hours, `${minutes} min`);
  // Nothing open means nothing to prefill.
  for (const value of [0, -5, null, undefined, 'abc']) assert.equal(invoiceHours(value), 0, String(value));
});

test('a new invoice line bills the chosen client’s open time at its rate', () => {
  assert.deepEqual(openTimeLines({ currentrate: '100.00' }, 100), [{ description: 'Hourly Work', hours: 2, rate: 100, total: 200 }]);
  assert.deepEqual(openTimeLines({ currentrate: 80 }, 100, 3), [{ description: 'Hourly Work', hours: 3, rate: 80, total: 240 }]);
  assert.deepEqual(openTimeLines({ currentrate: 80 }, 0), [{ description: '', hours: '', rate: '', total: '' }]);
});
