import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calendarYears, clientSeries, dailyTotals, defaultGrouping, levelFor, levelThresholds, resolveRange, summarize, timelineRows, todayIn,
  weekdayRows
} from '../lib/time-chart-data.js';

const entry = (date, minutes, client_id = 1, billable = true) => ({ date, minutes, client_id, client_name: `Client ${client_id}`, billable });

test('presets resolve to inclusive ranges ending today', () => {
  assert.deepEqual(resolveRange({ range: '30d' }, '2026-12-05'), { preset: '30d', from: '2026-11-06', to: '2026-12-05' });
  assert.deepEqual(resolveRange({}, '2026-12-05'), { preset: '90d', from: '2026-09-07', to: '2026-12-05' });
  assert.deepEqual(resolveRange({ range: '6m' }, '2026-12-05'), { preset: '6m', from: '2026-06-06', to: '2026-12-05' });
  assert.deepEqual(resolveRange({ range: '12m' }, '2026-12-05'), { preset: '12m', from: '2025-12-06', to: '2026-12-05' });
  assert.deepEqual(resolveRange({ range: 'ytd' }, '2026-12-05'), { preset: 'ytd', from: '2026-01-01', to: '2026-12-05' });
  assert.deepEqual(resolveRange({ range: 'all' }, '2026-12-05'), { preset: 'all', from: null, to: '2026-12-05' });
  assert.equal(resolveRange({ range: 'bogus' }, '2026-12-05').preset, '90d');
});

test('a custom range wins over a preset, swaps backwards dates, and ignores junk', () => {
  assert.deepEqual(resolveRange({ range: '30d', from: '2026-01-01', to: '2026-02-01' }, '2026-12-05'), { preset: 'custom', from: '2026-01-01', to: '2026-02-01' });
  assert.deepEqual(resolveRange({ from: '2026-03-01', to: '2026-02-01' }, '2026-12-05'), { preset: 'custom', from: '2026-02-01', to: '2026-03-01' });
  assert.deepEqual(resolveRange({ from: '2026-03-01' }, '2026-12-05'), { preset: 'custom', from: '2026-03-01', to: '2026-12-05' });
  assert.equal(resolveRange({ from: 'nope', to: '2026-13-45' }, '2026-12-05').preset, '90d');
});

test('today follows the business time zone', () => {
  const now = new Date('2026-12-05T03:00:00Z');
  assert.equal(todayIn('America/Chicago', now), '2026-12-04');
  assert.equal(todayIn('UTC', now), '2026-12-05');
  assert.equal(todayIn('Not/AZone', now), '2026-12-05');
});

test('summaries total minutes exactly and find the busiest day', () => {
  const entries = [entry('2026-12-01', 20), entry('2026-12-01', 25, 2, false), entry('2026-12-03', 90)];
  const summary = summarize(entries, '2026-12-01', '2026-12-05');
  assert.equal(summary.total, 135);
  assert.equal(summary.billable, 110);
  assert.equal(summary.unbillable, 25);
  assert.equal(summary.activeDays, 2);
  assert.equal(summary.spanDays, 5);
  assert.equal(summary.averagePerActiveDay, 67.5);
  assert.deepEqual(summary.busiest, { date: '2026-12-03', minutes: 90 });
  assert.equal(summarize([], '2026-12-01', '2026-12-05').busiest, null);
});

test('calendar levels come from the quartiles of days that have time', () => {
  const totals = new Map([['a', 30], ['b', 60], ['c', 90], ['d', 120]]);
  const thresholds = levelThresholds(totals);
  assert.deepEqual([0, 30, 60, 90, 120].map((minutes) => levelFor(minutes, thresholds)), [0, 1, 2, 3, 4]);
  assert.deepEqual(levelThresholds(new Map()), [0, 0, 0]);
});

test('the calendar lays out weeks Sunday first and leaves cells outside the range empty', () => {
  // 2026-12-02 is a Wednesday.
  const [block] = calendarYears(dailyTotals([entry('2026-12-02', 60)]), '2026-12-02', '2026-12-09');
  assert.equal(block.year, 2026);
  assert.equal(block.weeks.length, 2);
  assert.deepEqual(block.weeks[0].map((cell) => cell?.date ?? null), [null, null, null, '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  assert.equal(block.weeks[0][3].minutes, 60);
  assert.equal(block.weeks[0][3].level, 1);
  assert.equal(block.weeks[1][3].date, '2026-12-09');
  assert.equal(block.weeks[1][4], null);
  assert.equal(block.monthLabels[0], 'Dec');
});

test('a range crossing a year boundary gets one calendar block per year', () => {
  const blocks = calendarYears(new Map(), '2025-12-20', '2026-01-10');
  assert.deepEqual(blocks.map((block) => block.year), [2025, 2026]);
  assert.equal(blocks[0].weeks.flat().filter(Boolean).at(-1).date, '2025-12-31');
  assert.equal(blocks[1].weeks.flat().filter(Boolean)[0].date, '2026-01-01');
  assert.deepEqual(calendarYears(new Map(), null, '2026-01-10'), []);
});

test('grouping defaults to day, week, or month by range length', () => {
  assert.equal(defaultGrouping('2026-11-06', '2026-12-05'), 'day');
  assert.equal(defaultGrouping('2026-09-07', '2026-12-05'), 'week');
  assert.equal(defaultGrouping('2025-01-01', '2026-12-05'), 'month');
});

test('the busiest clients get a series and the rest are grouped as Other', () => {
  const entries = [1, 2, 3, 4, 5, 6].flatMap((id) => [entry('2026-12-01', id * 10, id)]);
  const series = clientSeries(entries, 4);
  assert.deepEqual(series.map((item) => item.key), ['c6', 'c5', 'c4', 'c3', 'other']);
  assert.equal(series.at(-1).minutes, 30);
  assert.equal(clientSeries(entries.slice(0, 5), 4).length, 5);
});

test('timeline rows fill empty periods and convert minutes to hours per client', () => {
  const entries = [entry('2026-12-01', 30, 1), entry('2026-12-01', 90, 2), entry('2026-12-03', 60, 1)];
  const series = clientSeries(entries);
  const days = timelineRows(entries, series, '2026-11-30', '2026-12-03', 'day');
  assert.deepEqual(days.map((row) => row.start), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
  assert.equal(days[1].c1, 0.5);
  assert.equal(days[1].c2, 1.5);
  assert.equal(days[1].total, 2);
  assert.equal(days[2].total, 0);
  const weeks = timelineRows(entries, series, '2026-11-30', '2026-12-03', 'week');
  assert.deepEqual(weeks.map((row) => row.start), ['2026-11-29']);
  assert.equal(weeks[0].total, 3);
  const months = timelineRows(entries, series, '2026-11-30', '2026-12-03', 'month');
  assert.deepEqual(months.map((row) => row.start), ['2026-11-01', '2026-12-01']);
  assert.equal(months[1].total, 3);
});

test('weekday rows start on Monday and add up hours', () => {
  // 2026-12-06 is a Sunday, 2026-12-07 a Monday.
  const rows = weekdayRows([entry('2026-12-06', 60), entry('2026-12-07', 30), entry('2026-12-07', 30), entry('2026-12-14', 60)]);
  assert.deepEqual(rows.map((row) => row.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(rows[0].hours, 2);
  assert.equal(rows[0].days, 2);
  assert.equal(rows[6].hours, 1);
});
