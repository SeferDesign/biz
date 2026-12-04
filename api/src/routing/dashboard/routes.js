import { Router } from 'express';
import { withInvoiceDisplayIds } from '@seferbiz/company';
import { businessDate } from '../../date.js';

const overdueAfterDays = 30;
const upcomingLimit = 5;
const money = (value) => Math.round(value * 100) / 100;
const dismissalKeyPattern = /^(draft|overdue|scheduled|failed):\d{1,18}(:\d{4}-\d{2}-\d{2})?$/;
const idsFor = (keys, kind) => keys.filter((key) => key.startsWith(`${kind}:`)).map((key) => Number(key.split(':')[1]));

function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

// What the next invoice from a rule will total; blank rates use the client's current rate.
function estimateRuleAmount(rule, client) {
  return money((rule.line_items || []).reduce((sum, line) => {
    if (line.total != null) return sum + Number(line.total);
    const rate = line.rate ?? client?.currentrate;
    return line.hours != null && rate != null ? sum + Number(line.hours) * Number(rate) : sum;
  }, 0));
}

async function buildTriage(store) {
  const today = businessDate();
  const dismissals = await store.listTriageDismissals();
  const dismissed = new Set(dismissals);
  const [{ drafts, overdue }, rules] = await Promise.all([
    store.getInvoiceTriage({
      overdueBefore: addDays(today, -overdueAfterDays),
      dismissed: { drafts: idsFor(dismissals, 'draft'), overdue: idsFor(dismissals, 'overdue') }
    }),
    store.listRecurringInvoiceRules()
  ]);
  const withIds = (section, kind) => ({
    ...section,
    items: section.items.map((invoice) => ({
      ...withInvoiceDisplayIds(invoice, invoice.client_name),
      dismiss_key: `${kind}:${invoice.id}`,
      days_old: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${String(invoice.date).slice(0, 10)}T00:00:00Z`)) / 86_400_000)
    }))
  });
  const describe = async (rule) => {
    const client = await store.getClient(rule.client_id);
    return {
      id: rule.id, name: rule.name, client_id: rule.client_id, client_name: client?.name, delivery: rule.delivery,
      next_date: rule.next_date, currency: rule.currency, amount: estimateRuleAmount(rule, client),
      last_error: rule.last_error
    };
  };
  const scheduleKey = (rule) => `scheduled:${rule.id}:${rule.next_date}`;
  const failureKey = (rule) => `failed:${rule.id}:${rule.last_run_date || 'none'}`;
  const allScheduled = rules.filter((rule) => rule.active && rule.next_date)
    .sort((left, right) => left.next_date.localeCompare(right.next_date) || left.id - right.id);
  const scheduled = allScheduled.filter((rule) => !dismissed.has(scheduleKey(rule)));
  const allFailed = rules.filter((rule) => rule.last_error);
  const failed = allFailed.filter((rule) => !dismissed.has(failureKey(rule)));
  return {
    overdue_after_days: overdueAfterDays,
    drafts: withIds(drafts, 'draft'),
    overdue: withIds(overdue, 'overdue'),
    scheduled: await Promise.all(scheduled.slice(0, upcomingLimit).map(async (rule) =>
      ({ ...await describe(rule), dismiss_key: scheduleKey(rule) }))),
    scheduled_count: scheduled.length,
    failed_rules: await Promise.all(failed.map(async (rule) => ({ ...await describe(rule), dismiss_key: failureKey(rule) }))),
    dismissed_count: drafts.hidden + overdue.hidden + (allScheduled.length - scheduled.length) + (allFailed.length - failed.length)
  };
}

export default function dashboardRouter(store) {
  const router = Router();
  router.get('/dashboard', async (req, res) => {
    const summary = await store.getDashboardSummary();
    summary.recentInvoices = summary.recentInvoices.map((invoice) =>
      withInvoiceDisplayIds(invoice, invoice.client_name));
    summary.triage = await buildTriage(store);
    return res.json(summary);
  });
  router.post('/triage/dismissals', async (req, res) => {
    const itemKey = req.body?.item_key;
    if (typeof itemKey !== 'string' || !dismissalKeyPattern.test(itemKey)) {
      return res.status(400).json({ error: 'A valid triage item key is required' });
    }
    await store.dismissTriageItem(itemKey);
    return res.status(201).json({ item_key: itemKey });
  });
  router.delete('/triage/dismissals', async (req, res) => {
    return res.json({ restored: await store.restoreTriageDismissals() });
  });
  return router;
}
