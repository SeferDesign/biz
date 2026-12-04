const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export const runTimePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const maxCatchUpRuns = 12;

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function monthDate(year, month, rule) {
  const lastDay = daysInMonth(year, month);
  const day = rule.last_day ? lastDay : Math.min(Number(rule.day_of_month), lastDay);
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

// First run date on or after `from` (or strictly after it) that respects the
// rule's start/end dates. Days beyond a month's length fall back to its last day.
export function nextInvoiceRunDate(rule, from, { inclusive = false } = {}) {
  if (!datePattern.test(from) || !datePattern.test(rule.start_date)) {
    throw new Error('Invalid recurring invoice schedule');
  }
  const earliest = from < rule.start_date ? rule.start_date : from;
  const strict = !inclusive && earliest === from;
  const base = new Date(`${earliest}T00:00:00Z`);
  for (let offset = 0; offset < 14; offset += 1) {
    const candidate = monthDate(base.getUTCFullYear(), base.getUTCMonth() + offset, rule);
    if (candidate < earliest || (strict && candidate === earliest)) continue;
    if (rule.end_date && candidate > rule.end_date) return null;
    return candidate;
  }
  return null;
}

export function isRunDue(date, runTime, today, nowTime) {
  return date < today || (date === today && runTime <= nowTime);
}

// The next run that has not happened yet, as of the given business date and time.
export function firstInvoiceRunDate(rule, today, nowTime) {
  const candidate = nextInvoiceRunDate(rule, today, { inclusive: true });
  if (candidate && isRunDue(candidate, rule.run_time, today, nowTime)) {
    return nextInvoiceRunDate(rule, candidate);
  }
  return candidate;
}

// Occurrences that are due now (oldest first) plus the rule's state after them.
export function collectDueInvoiceRuns(rule, today, nowTime) {
  const runs = [];
  let nextDate = rule.next_date;
  while (nextDate && isRunDue(nextDate, rule.run_time, today, nowTime) && runs.length < maxCatchUpRuns) {
    runs.push(nextDate);
    nextDate = nextInvoiceRunDate(rule, nextDate);
  }
  if (nextDate && isRunDue(nextDate, rule.run_time, today, nowTime)) {
    nextDate = firstInvoiceRunDate(rule, today, nowTime);
  }
  return { runs, next_date: nextDate, active: Boolean(nextDate) };
}
