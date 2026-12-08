import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/routing/app.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { anonymous } from '../test-support/helpers.js';
import {
  collectDueInvoiceRuns, firstInvoiceRunDate, nextInvoiceRunDate
} from '../src/recurring/invoice-schedule.js';
import { expandInvoiceTemplate } from '../src/recurring/invoice-template.js';
import { processDueRecurringInvoices } from '../src/jobs/recurring-invoice-worker.js';

const TOKEN = 'test-api-token';

function setup() {
  const store = createMemoryStore();
  const app = createApp({ store, apiAccessToken: TOKEN, buildEnv: 'local' });
  const api = (method, path) => anonymous(app)[method](path).set('Authorization', `Bearer ${TOKEN}`);
  return { store, api };
}

const dayRule = (day, extra = {}) => ({ day_of_month: day, last_day: false, start_date: '2026-01-01', end_date: null, run_time: '09:00', ...extra });

test('monthly run dates clamp to the length of the month', () => {
  assert.equal(nextInvoiceRunDate(dayRule(31), '2026-01-31'), '2026-02-28');
  assert.equal(nextInvoiceRunDate(dayRule(31), '2026-02-28'), '2026-03-31');
  assert.equal(nextInvoiceRunDate(dayRule(30), '2028-01-30'), '2028-02-29');
  assert.equal(nextInvoiceRunDate({ ...dayRule(null), last_day: true }, '2026-02-10'), '2026-02-28');
  assert.equal(nextInvoiceRunDate({ ...dayRule(null), last_day: true }, '2026-02-28'), '2026-03-31');
  assert.equal(nextInvoiceRunDate(dayRule(15, { end_date: '2026-03-01' }), '2026-02-15'), null);
});

test('the first run respects the start date and the time of day', () => {
  assert.equal(firstInvoiceRunDate(dayRule(10), '2026-03-10', '08:59'), '2026-03-10');
  assert.equal(firstInvoiceRunDate(dayRule(10), '2026-03-10', '09:00'), '2026-04-10');
  assert.equal(firstInvoiceRunDate(dayRule(10, { start_date: '2026-06-01' }), '2026-03-20', '12:00'), '2026-06-10');
  assert.equal(firstInvoiceRunDate(dayRule(10), '2026-03-11', '00:00'), '2026-04-10');
});

test('due runs catch up missed months and advance the schedule', () => {
  const rule = dayRule(1, { next_date: '2026-01-01' });
  const due = collectDueInvoiceRuns(rule, '2026-03-05', '10:00');
  assert.deepEqual(due.runs, ['2026-01-01', '2026-02-01', '2026-03-01']);
  assert.equal(due.next_date, '2026-04-01');
  assert.equal(due.active, true);
  const ended = collectDueInvoiceRuns({ ...rule, end_date: '2026-02-15' }, '2026-03-05', '10:00');
  assert.deepEqual(ended.runs, ['2026-01-01', '2026-02-01']);
  assert.equal(ended.active, false);
  assert.deepEqual(collectDueInvoiceRuns({ ...rule, next_date: '2026-03-05' }, '2026-03-05', '08:00').runs, []);
});

test('invoice templates expand relative to the run date', () => {
  assert.equal(
    expandInvoiceTemplate('Retainer for {current_month} {current_year} (last: {last_month}) issued {today}, {yesterday}', '2026-01-01'),
    'Retainer for January 2026 (last: December) issued 2026-01-01, 2025-12-31'
  );
});

test('recurring invoice API validates, schedules, and updates rules', async () => {
  const { store, api } = setup();
  const [client] = (await store.getSnapshot({ clients: ['id'] })).clients;
  const body = {
    name: 'Monthly retainer', client_id: client.id, day_of_month: 'last', run_time: '07:30', delivery: 'send',
    description: 'Services for {current_month}', start_date: '2026-01-01',
    line_items: [{ description: 'Retainer', hours: '', rate: '', total: '1500' }]
  };
  assert.equal((await api('post', '/v1/recurring-invoices').send({ ...body, day_of_month: 32 })).status, 400);
  assert.equal((await api('post', '/v1/recurring-invoices').send({ ...body, run_time: '25:00' })).status, 400);
  assert.equal((await api('post', '/v1/recurring-invoices').send({ ...body, delivery: 'later' })).status, 400);
  assert.equal((await api('post', '/v1/recurring-invoices').send({ ...body, client_id: 9999 })).status, 400);
  const created = await api('post', '/v1/recurring-invoices').send(body);
  assert.equal(created.status, 201);
  assert.equal(created.body.last_day, true);
  assert.equal(created.body.day_of_month, null);
  assert.equal(created.body.line_items[0].total, 1500);
  assert.ok(created.body.next_date > '2026-01-01');
  const id = created.body.id;
  const updated = await api('patch', `/v1/recurring-invoices/${id}`).send({ day_of_month: 15, delivery: 'draft' });
  assert.equal(updated.body.last_day, false);
  assert.equal(updated.body.day_of_month, 15);
  assert.ok(updated.body.next_date.endsWith('-15'));
  const paused = await api('patch', `/v1/recurring-invoices/${id}`).send({ active: false });
  assert.equal(paused.body.active, false);
  assert.equal((await api('patch', `/v1/recurring-invoices/${id}`).send({ bogus: 1 })).status, 400);
  assert.equal((await api('get', '/v1/recurring-invoices')).body.length, 1);
  assert.equal((await api('delete', `/v1/recurring-invoices/${id}`)).status, 204);
  assert.equal((await api('get', `/v1/recurring-invoices/${id}`)).status, 404);
  const history = await api('get', '/v1/history?entity_type=recurring_invoice');
  assert.equal(history.status, 200);
});

test('due recurring invoices are created once, templated, and optionally sent', async () => {
  const { store } = setup();
  const [client] = (await store.getSnapshot({ clients: ['id', 'currentrate'] })).clients;
  const base = {
    client_id: client.id, last_day: false, run_time: '09:00', currency: 'USD', start_date: '2026-01-01', end_date: null,
    description: 'Work for {current_month} {current_year}', active: true,
    line_items: [{ description: 'Hours in {last_month}', hours: 2, rate: 100, total: null }, { description: 'Hosting', hours: null, rate: null, total: 25 }]
  };
  const draftRule = await store.createRecurringInvoiceRule({ ...base, name: 'Draft', day_of_month: 5, delivery: 'draft', next_date: '2026-03-05' });
  const sendRule = await store.createRecurringInvoiceRule({ ...base, name: 'Send', day_of_month: 5, delivery: 'send', next_date: '2026-03-05' });
  const futureRule = await store.createRecurringInvoiceRule({ ...base, name: 'Later', day_of_month: 20, delivery: 'send', next_date: '2026-03-20' });
  const sent = [];
  const sendInvoiceEmail = async ({ invoice }) => { sent.push(invoice.id); return { recipient: 'billing@example.com' }; };
  const now = new Date('2026-03-05T16:00:00Z'); // 10:00 in America/Chicago
  const original = process.env.TZ;
  process.env.TZ = 'America/Chicago';
  try {
    assert.equal(await processDueRecurringInvoices(store, { sendInvoiceEmail, now }), 2);
    assert.equal(await processDueRecurringInvoices(store, { sendInvoiceEmail, now }), 0);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
  const invoices = (await store.getSnapshot({ invoices: true })).invoices.filter((invoice) => invoice.id > 3);
  assert.equal(invoices.length, 2);
  const [draft, delivered] = invoices;
  assert.equal(draft.status, 'draft');
  assert.equal(delivered.status, 'sent');
  assert.deepEqual(sent, [delivered.id]);
  assert.equal(draft.date, '2026-03-05');
  assert.equal(draft.cost, 225);
  assert.equal(draft.description, 'Work for March 2026');
  const lines = await store.getInvoiceLines(draft.id);
  assert.equal(lines[0].description, 'Hours in February');
  assert.equal(lines[0].total, 200);
  assert.equal((await store.getRecurringInvoiceRule(draftRule.id)).next_date, '2026-04-05');
  assert.equal((await store.getRecurringInvoiceRule(sendRule.id)).last_invoice_id, delivered.id);
  assert.equal((await store.getRecurringInvoiceRule(futureRule.id)).last_invoice_id, null);
});

test('a failed email leaves the invoice as a draft and records the error', async () => {
  const { store } = setup();
  const [client] = (await store.getSnapshot({ clients: ['id'] })).clients;
  const rule = await store.createRecurringInvoiceRule({
    name: 'Send', client_id: client.id, day_of_month: 1, last_day: false, run_time: '00:00', delivery: 'send',
    currency: 'USD', description: null, line_items: [{ description: 'Fee', total: 10 }], start_date: '2026-01-01',
    end_date: null, next_date: '2026-03-01', active: true
  });
  const sendInvoiceEmail = async () => { throw new Error('SMTP down'); };
  await processDueRecurringInvoices(store, { sendInvoiceEmail, now: new Date('2026-03-01T12:00:00Z') });
  const invoices = (await store.getSnapshot({ invoices: true })).invoices.filter((invoice) => invoice.id > 3);
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].status, 'draft');
  assert.match((await store.getRecurringInvoiceRule(rule.id)).last_error, /SMTP down/);
});

test('a recurring invoice rule starts with the client\'s archive-time setting unless told otherwise', async () => {
  const { api } = setup();
  const rule = (extra) => ({ name: 'Retainer', client_id: 1, day_of_month: 5, start_date: '2026-01-01', line_items: [], ...extra });
  // Clients archive time on invoices unless they opted out.
  assert.equal((await api('post', '/v1/recurring-invoices').send(rule({}))).body.archive_time, true);
  const optedOut = await api('post', '/v1/clients').send({ name: 'Retainer Co', archive_time_on_invoice: false });
  const followsClient = await api('post', '/v1/recurring-invoices').send(rule({ client_id: optedOut.body.id }));
  assert.equal(followsClient.body.archive_time, false);
  // An explicit value wins either way.
  assert.equal((await api('post', '/v1/recurring-invoices').send(rule({ client_id: optedOut.body.id, archive_time: true }))).body.archive_time, true);
  assert.equal((await api('post', '/v1/recurring-invoices').send(rule({ archive_time: false }))).body.archive_time, false);
  assert.equal((await api('post', '/v1/recurring-invoices').send(rule({ archive_time: 'yes' }))).status, 400);

  // It can be changed later, and changing the client alone does not reset it.
  const patched = await api('patch', `/v1/recurring-invoices/${followsClient.body.id}`).send({ archive_time: true });
  assert.equal(patched.body.archive_time, true);
  assert.equal((await api('patch', `/v1/recurring-invoices/${followsClient.body.id}`).send({ client_id: 1 })).body.archive_time, true);
  assert.equal((await api('patch', `/v1/recurring-invoices/${followsClient.body.id}`).send({ archive_time: null })).status, 400);
  const history = await api('get', `/v1/history?entity_type=recurring_invoice&entity_id=${followsClient.body.id}`);
  assert.deepEqual(history.body.items.find((item) => item.changes.archive_time && item.action === 'updated').changes.archive_time, { from: false, to: true });
});

test('a recurring invoice archives the client\'s open time up to its date when the rule says so', async () => {
  const { store } = setup();
  const log = (client_id, date, minutes, billable = true) => store.createTimeEntry({ client_id, date, minutes, billable });
  const earlier = await log(1, '2026-03-01', 90);
  const onTheDay = await log(1, '2026-03-05', 30, false);
  const afterwards = await log(1, '2026-03-06', 60);
  const otherClient = await log(2, '2026-03-01', 45);
  const base = {
    client_id: 1, last_day: false, run_time: '09:00', currency: 'USD', start_date: '2026-01-01', end_date: null, description: null,
    active: true, line_items: [{ description: 'Retainer', hours: null, rate: null, total: 100 }], day_of_month: 5, delivery: 'draft', next_date: '2026-03-05'
  };
  const keepsOpen = await store.createRecurringInvoiceRule({ ...base, name: 'Leaves time open', client_id: 2, archive_time: false });
  const archives = await store.createRecurringInvoiceRule({ ...base, name: 'Archives time', archive_time: true });
  const original = process.env.TZ;
  process.env.TZ = 'America/Chicago';
  try {
    assert.equal(await processDueRecurringInvoices(store, { now: new Date('2026-03-05T16:00:00Z') }), 2);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
  const invoiceId = (await store.getRecurringInvoiceRule(archives.id)).last_invoice_id;
  const entry = async (created) => store.getTimeEntry(created.id);
  // Billable and unbillable time up to the invoice date is archived on it; later time and other clients' time are not.
  assert.equal((await entry(earlier)).invoice_id, invoiceId);
  assert.equal((await entry(onTheDay)).invoice_id, invoiceId);
  assert.equal((await entry(afterwards)).invoice_id, null);
  assert.equal((await entry(otherClient)).invoice_id, null);
  assert.equal((await store.getRecurringInvoiceRule(keepsOpen.id)).last_error, null);
});

test('time that cannot be archived is reported without losing the invoice', async () => {
  const { store } = setup();
  await store.createTimeEntry({ client_id: 1, date: '2026-03-01', minutes: 30, billable: true });
  const rule = await store.createRecurringInvoiceRule({
    client_id: 1, name: 'Archives time', last_day: false, run_time: '09:00', currency: 'USD', start_date: '2026-01-01', end_date: null,
    description: null, active: true, line_items: [{ description: 'Retainer', hours: null, rate: null, total: 100 }], day_of_month: 5,
    delivery: 'send', archive_time: true, next_date: '2026-03-05'
  });
  store.archiveTimeEntries = async () => { throw new Error('database is busy'); };
  const original = process.env.TZ;
  process.env.TZ = 'America/Chicago';
  try {
    const sendInvoiceEmail = async () => { throw new Error('mail is down'); };
    assert.equal(await processDueRecurringInvoices(store, { sendInvoiceEmail, now: new Date('2026-03-05T16:00:00Z') }), 1);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
  const saved = await store.getRecurringInvoiceRule(rule.id);
  assert.ok(saved.last_invoice_id);
  assert.match(saved.last_error, /its time could not be archived: database is busy/);
  assert.match(saved.last_error, /not sent: mail is down/);
});
