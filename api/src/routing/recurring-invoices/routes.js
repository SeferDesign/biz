import { Router } from 'express';
import { hasText, isDate, isFiniteNumber, parseId } from '../shared/validation.js';
import { historyFields, writeHistory } from '../shared/history.js';
import { businessDate, businessTime } from '../../date.js';
import { firstInvoiceRunDate, runTimePattern } from '../../recurring/invoice-schedule.js';

const deliveries = new Set(['draft', 'send']);
const editableFields = new Set([
  'name', 'client_id', 'day_of_month', 'run_time', 'delivery', 'archive_time', 'currency', 'description',
  'line_items', 'start_date', 'end_date', 'active'
]);
const scheduleFields = ['day_of_month', 'run_time', 'start_date', 'end_date'];
const maxLineItems = 50;

function validateLineItems(lineItems) {
  if (!Array.isArray(lineItems) || lineItems.length > maxLineItems) return 'Line items must be a list of up to 50 items';
  const invalid = lineItems.some((line) => !line || typeof line !== 'object' || Array.isArray(line) ||
    (line.description !== undefined && line.description !== null && typeof line.description !== 'string') ||
    ['hours', 'rate', 'total'].some((field) => line[field] !== undefined && line[field] !== null &&
      line[field] !== '' && (!isFiniteNumber(line[field]) || Number(line[field]) < 0)));
  return invalid ? 'Line items contain invalid values' : null;
}

function validateRule(input) {
  if (!hasText(input.name)) return 'Name is required';
  if (!parseId(input.client_id)) return 'A valid client id is required';
  if (!input.last_day && !(Number.isInteger(input.day_of_month) && input.day_of_month >= 1 && input.day_of_month <= 31)) {
    return 'Day of month must be between 1 and 31, or "last"';
  }
  if (typeof input.run_time !== 'string' || !runTimePattern.test(input.run_time)) return 'Time must use HH:MM (24-hour)';
  if (!deliveries.has(input.delivery)) return 'Delivery must be "draft" or "send"';
  if (typeof input.archive_time !== 'boolean') return 'Archive time must be true or false';
  if (typeof input.currency !== 'string' || input.currency.length !== 3) return 'Currency must be a three-letter code';
  if (input.description !== null && input.description !== undefined && typeof input.description !== 'string') {
    return 'Description must be text';
  }
  if (!isDate(input.start_date)) return 'Start date must use YYYY-MM-DD';
  if (input.end_date && (!isDate(input.end_date) || input.end_date < input.start_date)) {
    return 'End date must be on or after the start date';
  }
  if (typeof input.active !== 'boolean') return 'Active must be a boolean';
  return validateLineItems(input.line_items);
}

function normalizeRule(input) {
  const normalized = { ...input };
  if (Object.hasOwn(input, 'day_of_month')) {
    const last = typeof input.day_of_month === 'string' && input.day_of_month.toLowerCase() === 'last';
    normalized.last_day = last;
    normalized.day_of_month = last ? null : (input.day_of_month === '' || input.day_of_month == null ? null : Number(input.day_of_month));
  }
  if (Object.hasOwn(input, 'client_id')) normalized.client_id = parseId(input.client_id);
  if (Object.hasOwn(input, 'name') && typeof input.name === 'string') normalized.name = input.name.trim();
  if (Object.hasOwn(input, 'run_time') && typeof input.run_time === 'string') normalized.run_time = input.run_time.slice(0, 5);
  if (Object.hasOwn(input, 'currency') && typeof input.currency === 'string') normalized.currency = input.currency.toUpperCase();
  if (Object.hasOwn(input, 'end_date')) normalized.end_date = input.end_date || null;
  if (Object.hasOwn(input, 'description')) normalized.description = input.description?.trim() || null;
  if (Object.hasOwn(input, 'line_items') && Array.isArray(input.line_items)) {
    normalized.line_items = input.line_items.map((line) => ({
      description: line?.description?.trim?.() || null,
      hours: line?.hours === '' || line?.hours == null ? null : Number(line.hours),
      rate: line?.rate === '' || line?.rate == null ? null : Number(line.rate),
      total: line?.total === '' || line?.total == null ? null : Number(line.total)
    }));
  }
  return normalized;
}

// A new rule archives the client's open time the way the client usually does when an invoice is created (on unless the
// client opted out), unless the request says otherwise.
async function archiveTimeDefault(store, clientId) {
  const setting = clientId ? (await store.getClient(clientId))?.archive_time_on_invoice : undefined;
  return !(setting === false || setting === 0);
}

export default function recurringInvoicesRouter(store) {
  const router = Router();

  // A rule that has no upcoming run (past its end date) is stored as inactive.
  function withSchedule(rule) {
    const nextDate = firstInvoiceRunDate(rule, businessDate(), businessTime());
    return { ...rule, next_date: nextDate, active: Boolean(rule.active && nextDate) };
  }

  router.get('/recurring-invoices', async (req, res) => {
    return res.json(await store.listRecurringInvoiceRules());
  });

  router.get('/recurring-invoices/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Recurring invoice id must be a positive integer' });
    const rule = await store.getRecurringInvoiceRule(id);
    if (!rule) return res.status(404).json({ error: 'Recurring invoice not found' });
    return res.json(rule);
  });

  router.post('/recurring-invoices', async (req, res) => {
    const input = normalizeRule({
      delivery: 'draft', currency: 'USD', run_time: '09:00', active: true, line_items: [], ...req.body
    });
    if (input.archive_time === undefined) input.archive_time = await archiveTimeDefault(store, input.client_id);
    const error = validateRule(input);
    if (error) return res.status(400).json({ error });
    if (!await store.hasClient(input.client_id)) return res.status(400).json({ error: 'Client not found' });
    const rule = await store.createRecurringInvoiceRule(withSchedule({ ...input, last_day: Boolean(input.last_day) }));
    await writeHistory(store, req, {
      entityType: 'recurring_invoice', entityId: rule.id, action: 'created',
      after: rule, fields: historyFields.recurringInvoice
    });
    return res.status(201).json(rule);
  });

  router.patch('/recurring-invoices/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Recurring invoice id must be a positive integer' });
    const current = await store.getRecurringInvoiceRule(id);
    if (!current) return res.status(404).json({ error: 'Recurring invoice not found' });
    const body = req.body || {};
    if (!Object.keys(body).length || Object.keys(body).some((key) => !editableFields.has(key))) {
      return res.status(400).json({ error: 'Provide supported recurring invoice fields' });
    }
    const input = normalizeRule(body);
    const before = structuredClone(current);
    const next = { ...current, ...input };
    const error = validateRule(next);
    if (error) return res.status(400).json({ error });
    if (input.client_id && !await store.hasClient(input.client_id)) return res.status(400).json({ error: 'Client not found' });
    const reschedule = scheduleFields.some((field) => Object.hasOwn(input, field)) ||
      (input.active === true && !current.active);
    const updates = reschedule ? withSchedule(next) : next;
    const rule = await store.updateRecurringInvoiceRule(id, {
      ...input,
      ...(reschedule ? { next_date: updates.next_date, active: updates.active } : {})
    });
    await writeHistory(store, req, {
      entityType: 'recurring_invoice', entityId: id, action: 'updated',
      before, after: rule, fields: historyFields.recurringInvoice
    });
    return res.json(rule);
  });

  router.delete('/recurring-invoices/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Recurring invoice id must be a positive integer' });
    const rule = await store.deleteRecurringInvoiceRule(id);
    if (!rule) return res.status(404).json({ error: 'Recurring invoice not found' });
    await writeHistory(store, req, {
      entityType: 'recurring_invoice', entityId: id, action: 'deleted',
      before: rule, fields: historyFields.recurringInvoice
    });
    return res.sendStatus(204);
  });

  return router;
}
