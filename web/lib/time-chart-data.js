// Pure helpers behind the time charts page: date ranges, per-day totals, calendar grids, and chart series.
// Entries are what GET /v1/time-entries returns ({ date: 'YYYY-MM-DD', minutes, client_id, client_name, billable }).
// All dates are plain 'YYYY-MM-DD' strings handled in UTC, so the business time zone never shifts a day.

const dayMs = 24 * 60 * 60 * 1000;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthYearFormat = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export const rangePresets = [
  { value: '30d', label: '30 days', days: 30 },
  { value: '90d', label: '90 days', days: 90 },
  { value: '6m', label: '6 months', months: 6 },
  { value: '12m', label: '12 months', months: 12 },
  { value: 'ytd', label: 'This year' },
  { value: 'all', label: 'All time' }
];
export const defaultRange = '90d';

export function parseDate(value) {
  return datePattern.test(value || '') ? Date.parse(`${value}T00:00:00Z`) : NaN;
}

export function isoDate(time) {
  return new Date(time).toISOString().slice(0, 10);
}

export function addDays(date, days) {
  return isoDate(parseDate(date) + days * dayMs);
}

function addMonths(date, months) {
  const parsed = new Date(parseDate(date));
  return isoDate(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth() + months, parsed.getUTCDate()));
}

export function daysBetween(from, to) {
  return Math.round((parseDate(to) - parseDate(from)) / dayMs);
}

// Today's date in the business time zone (falls back to UTC).
export function todayIn(timeZone, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return isoDate(now.getTime());
  }
}

// Turns the page's search params into { preset, from, to }. "All time" has from = null (the caller can use the first entry).
// A custom range (from/to) wins over a preset; unreadable values fall back to the default preset.
export function resolveRange({ range, from, to } = {}, today) {
  const hasFrom = !Number.isNaN(parseDate(from));
  const hasTo = !Number.isNaN(parseDate(to));
  if (hasFrom || hasTo) {
    const start = hasFrom ? from : null;
    const end = hasTo ? to : today;
    return start && start > end
      ? { preset: 'custom', from: end, to: start }
      : { preset: 'custom', from: start, to: end };
  }
  const preset = rangePresets.find((item) => item.value === range) || rangePresets.find((item) => item.value === defaultRange);
  if (preset.value === 'all') return { preset: preset.value, from: null, to: today };
  if (preset.value === 'ytd') return { preset: preset.value, from: `${today.slice(0, 4)}-01-01`, to: today };
  if (preset.days) return { preset: preset.value, from: addDays(today, 1 - preset.days), to: today };
  return { preset: preset.value, from: addDays(addMonths(today, -preset.months), 1), to: today };
}

export function sumMinutes(entries) {
  return entries.reduce((total, entry) => total + Number(entry.minutes || 0), 0);
}

export function dailyTotals(entries) {
  const totals = new Map();
  for (const entry of entries) {
    const date = String(entry.date || '').slice(0, 10);
    if (datePattern.test(date)) totals.set(date, (totals.get(date) || 0) + Number(entry.minutes || 0));
  }
  return totals;
}

// Headline numbers for the filtered entries over `from`..`to`.
export function summarize(entries, from, to) {
  const days = dailyTotals(entries);
  const total = sumMinutes(entries);
  const billable = sumMinutes(entries.filter((entry) => entry.billable));
  let busiest = null;
  for (const [date, minutes] of days) if (!busiest || minutes > busiest.minutes) busiest = { date, minutes };
  return {
    total,
    billable,
    unbillable: total - billable,
    entries: entries.length,
    activeDays: days.size,
    spanDays: from && to ? Math.max(daysBetween(from, to) + 1, 1) : days.size,
    averagePerActiveDay: days.size ? total / days.size : 0,
    busiest
  };
}

// Calendar heatmap level (0 = nothing, 1 to 4 = lightest to darkest) from the quartiles of the days that have time.
export function levelThresholds(totals) {
  const values = [...totals.values()].filter((minutes) => minutes > 0).sort((first, second) => first - second);
  if (values.length === 0) return [0, 0, 0];
  const at = (fraction) => values[Math.max(Math.ceil(values.length * fraction) - 1, 0)];
  return [at(0.25), at(0.5), at(0.75)];
}

export function levelFor(minutes, thresholds) {
  if (!minutes) return 0;
  if (minutes <= thresholds[0]) return 1;
  if (minutes <= thresholds[1]) return 2;
  if (minutes <= thresholds[2]) return 3;
  return 4;
}

// One block per calendar year touched by from..to; each block is columns of weeks (Sunday first) of 7 cells.
// A cell is null outside the range, otherwise { date, minutes, level }.
export function calendarYears(totals, from, to) {
  if (!from || !to || from > to) return [];
  const thresholds = levelThresholds(totals);
  const blocks = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year += 1) {
    const start = from > `${year}-01-01` ? from : `${year}-01-01`;
    const end = to < `${year}-12-31` ? to : `${year}-12-31`;
    const firstColumn = addDays(start, -new Date(parseDate(start)).getUTCDay());
    const weeks = [];
    const monthLabels = [];
    for (let weekStart = firstColumn; weekStart <= end; weekStart = addDays(weekStart, 7)) {
      const cells = Array.from({ length: 7 }, (_, index) => {
        const date = addDays(weekStart, index);
        if (date < start || date > end) return null;
        const minutes = totals.get(date) || 0;
        return { date, minutes, level: levelFor(minutes, thresholds) };
      });
      const firstOfMonth = cells.find((cell) => cell && cell.date.endsWith('-01'));
      const label = firstOfMonth || (weeks.length === 0 ? cells.find(Boolean) : null);
      monthLabels.push(label ? monthFormat.format(parseDate(label.date)) : '');
      weeks.push(cells);
    }
    // Drop a month label that would sit right beside the previous one.
    const labels = monthLabels.map((label, index) => (label && index > 0 && monthLabels[index - 1] ? '' : label));
    blocks.push({ year, weeks, monthLabels: labels });
  }
  return blocks;
}

export function formatLongDay(date) {
  return longDayFormat.format(parseDate(date));
}

// Day for short ranges, week for up to about a year, month beyond that.
export function defaultGrouping(from, to) {
  const span = from && to ? daysBetween(from, to) + 1 : 0;
  return span <= 62 ? 'day' : span <= 400 ? 'week' : 'month';
}

function bucketStart(date, grouping) {
  if (grouping === 'day') return date;
  if (grouping === 'month') return `${date.slice(0, 7)}-01`;
  return addDays(date, -new Date(parseDate(date)).getUTCDay());
}

function bucketLabel(start, grouping) {
  if (grouping === 'month') return monthYearFormat.format(parseDate(start));
  return dayFormat.format(parseDate(start));
}

function nextBucket(start, grouping) {
  if (grouping === 'day') return addDays(start, 1);
  if (grouping === 'week') return addDays(start, 7);
  return addMonths(start, 1);
}

export const otherKey = 'other';

// The clients that get their own color: the busiest `limit`, and everything else is grouped as "Other".
// Returns [{ key, id, name, minutes }] busiest first, with a final "Other" row when needed.
export function clientSeries(entries, limit = 4) {
  const totals = new Map();
  for (const entry of entries) {
    const key = `c${entry.client_id}`;
    const row = totals.get(key) || { key, id: entry.client_id, name: entry.client_name || `Client ${entry.client_id}`, minutes: 0 };
    row.minutes += Number(entry.minutes || 0);
    totals.set(key, row);
  }
  const ranked = [...totals.values()].sort((first, second) => second.minutes - first.minutes || first.name.localeCompare(second.name));
  if (ranked.length <= limit + 1) return ranked;
  const rest = ranked.slice(limit);
  return [...ranked.slice(0, limit), { key: otherKey, id: null, name: `Other (${rest.length})`, minutes: sumMinutes(rest) }];
}

// Stacked-column rows, one per day/week/month from..to (empty periods included), with hours per client series.
export function timelineRows(entries, series, from, to, grouping) {
  const named = new Set(series.filter((item) => item.key !== otherKey).map((item) => item.key));
  const rows = new Map();
  if (from && to) {
    for (let start = bucketStart(from, grouping); start <= to; start = nextBucket(start, grouping)) {
      rows.set(start, { start, label: bucketLabel(start, grouping), total: 0 });
    }
  }
  for (const entry of entries) {
    const start = bucketStart(String(entry.date).slice(0, 10), grouping);
    if (!rows.has(start)) rows.set(start, { start, label: bucketLabel(start, grouping), total: 0 });
    const key = named.has(`c${entry.client_id}`) ? `c${entry.client_id}` : otherKey;
    const row = rows.get(start);
    row[key] = (row[key] || 0) + Number(entry.minutes || 0) / 60;
    row.total += Number(entry.minutes || 0) / 60;
  }
  return [...rows.values()].sort((first, second) => first.start.localeCompare(second.start));
}

// Hours per weekday (Monday first) across the entries, with how many of each weekday had any time.
export function weekdayRows(entries) {
  const days = dailyTotals(entries);
  const rows = weekdayNames.map((label) => ({ label, hours: 0, days: 0 }));
  for (const [date, minutes] of days) {
    const row = rows[new Date(parseDate(date)).getUTCDay()];
    row.hours += minutes / 60;
    row.days += 1;
  }
  return [...rows.slice(1), rows[0]];
}

export function rangeLabel(from, to) {
  const format = (date) => longDayFormat.format(parseDate(date));
  if (from && to) return `${format(from)} to ${format(to)}`;
  return to ? `Through ${format(to)}` : '';
}
