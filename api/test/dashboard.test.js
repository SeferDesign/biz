import test from 'node:test';
import assert from 'node:assert/strict';
import { businessDate } from '../src/date.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { request, createTestApp } from '../test-support/helpers.js';

test('dashboard triage lists drafts, stale unsent invoices, and upcoming recurring invoices', async () => {
  const app = createTestApp();
  const today = businessDate();
  const inTwoDays = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  const daysAgo = (days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  const sentOld = (await request(app).post('/v1/invoices').send({ client_id: 1, date: daysAgo(45), cost: 500, status: 'sent' })).body;
  await request(app).post('/v1/invoices').send({ client_id: 1, date: daysAgo(10), cost: 70, status: 'sent' });
  await request(app).post('/v1/recurring-invoices').send({
    name: 'Retainer', client_id: 1, day_of_month: Number(inTwoDays.slice(8)), start_date: today, line_items: [{ description: 'Retainer', total: 900 }]
  });
  const { triage } = (await request(app).get('/v1/dashboard')).body;
  assert.equal(triage.drafts.count, 1);
  assert.equal(triage.drafts.items[0].id, 1);
  assert.deepEqual(triage.overdue.items.map((invoice) => invoice.id), [2, sentOld.id]);
  assert.equal(triage.overdue.count, 2);
  assert.equal(triage.overdue.items.at(-1).days_old, 45);
  assert.equal(triage.scheduled.length, 1);
  assert.equal(triage.scheduled[0].amount, 900);
  assert.equal(triage.scheduled[0].client_name, 'Acme Inc.');
  assert.deepEqual(triage.failed_rules, []);
  assert.equal(triage.dismissed_count, 0);
  assert.ok(triage.drafts.items[0].dismiss_key.startsWith('draft:'));
});

test('an invoice is overdue the day after its client payment terms run out', async () => {
  const app = createTestApp();
  const today = businessDate();
  const daysAgo = (days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  const expected = [];
  for (const days of [15, 30, 60, 90]) {
    const client = (await request(app).post('/v1/clients').send({ name: `Net ${days}`, payment_terms: `Net ${days}` })).body;
    await request(app).post('/v1/invoices').send({ client_id: client.id, date: daysAgo(days), cost: 10, status: 'sent' });
    expected.push((await request(app).post('/v1/invoices').send({ client_id: client.id, date: daysAgo(days + 1), cost: 20, status: 'sent' })).body.id);
  }
  const { overdue } = (await request(app).get('/v1/dashboard')).body.triage;
  // The seeded sent invoice (id 2) is long past due.
  assert.equal(overdue.count, expected.length + 1);
  assert.equal(overdue.total - overdue.items.find((invoice) => invoice.id === 2).total, 80);
});

test('triage upcoming includes scheduled invoices on any date and only recurring invoices due within a week', async () => {
  const app = createTestApp();
  const today = businessDate();
  const daysAhead = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const rule = (name, date) => request(app).post('/v1/recurring-invoices').send({
    name, client_id: 1, day_of_month: Number(date.slice(8)), start_date: date, line_items: [{ description: name, total: 100 }]
  });
  await rule('Soon', daysAhead(3));
  await rule('Later', daysAhead(20));
  const draft = { client_id: 1, date: today, cost: 250, status: 'draft', scheduled_time: '09:00' };
  await request(app).post('/v1/invoices').send({ ...draft, scheduled_date: daysAhead(1) });
  await request(app).post('/v1/invoices').send({ ...draft, scheduled_date: daysAhead(200) });
  const { triage } = (await request(app).get('/v1/dashboard')).body;
  assert.deepEqual(triage.scheduled.map((item) => [item.kind, item.date]),
    [['invoice', daysAhead(1)], ['recurring', daysAhead(3)], ['invoice', daysAhead(200)]]);
  assert.equal(triage.scheduled_count, 3);
  assert.equal(triage.scheduled[0].amount, 250);
  assert.ok(triage.scheduled[0].dismiss_key.startsWith('scheduled-invoice:'));
  assert.equal((await request(app).post('/v1/triage/dismissals').send({ item_key: triage.scheduled[0].dismiss_key })).status, 201);
  assert.equal((await request(app).get('/v1/dashboard')).body.triage.scheduled_count, 2);
});

test('triage items can be dismissed and restored', async () => {
  const app = createTestApp();
  const today = businessDate();
  const inTwoDays = new Date(Date.parse(`${today}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  await request(app).post('/v1/recurring-invoices').send({
    name: 'Retainer', client_id: 1, day_of_month: Number(inTwoDays.slice(8)), start_date: today, line_items: [{ description: 'Retainer', total: 900 }]
  });
  const triage = async () => (await request(app).get('/v1/dashboard')).body.triage;
  const before = await triage();
  assert.deepEqual([before.drafts.count, before.overdue.count, before.scheduled_count], [1, 1, 1]);
  for (const key of [before.drafts.items[0].dismiss_key, before.overdue.items[0].dismiss_key, before.scheduled[0].dismiss_key]) {
    assert.equal((await request(app).post('/v1/triage/dismissals').send({ item_key: key })).status, 201);
  }
  const after = await triage();
  assert.deepEqual([after.drafts.count, after.overdue.count, after.scheduled_count], [0, 0, 0]);
  assert.equal(after.dismissed_count, 3);
  assert.equal((await request(app).post('/v1/triage/dismissals').send({ item_key: 'draft:1; DROP' })).status, 400);
  assert.equal((await request(app).delete('/v1/triage/dismissals')).body.restored, 3);
  assert.equal((await triage()).dismissed_count, 0);
  assert.equal((await triage()).drafts.count, 1);
});

test('dashboard endpoint returns compact totals and recent invoice labels', async () => {
  const store = createMemoryStore();
  const year = new Date().getUTCFullYear();
  await store.createExpense({ name: 'Actual dashboard expense', date: `${year}-01-10`, cost: 10 });
  await store.createExpense({ name: 'Planned dashboard expense', date: `${year}-01-11`, cost: 900, is_planned: true });
  const app = createTestApp({ store });
  const response = await request(app).get('/v1/dashboard');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body.openInvoices, { count: 2, total: 2180.5 });
  assert.equal(response.body.recentInvoices.length, 3);
  assert.equal(response.body.recentInvoices[0].client_name, 'Acme Inc.');
  assert.equal(response.body.recentInvoices[0].display_id, 'acmeinc-100003');
  assert.equal(typeof response.body.yearRevenue, 'number');
  assert.equal(typeof response.body.monthlyExpenses, 'object');
  assert.equal(response.body.yearExpenses, 10);
});

test('dashboard and year detail include payments through the business date in run-rate revenue', async () => {
  const store = createMemoryStore();
  const today = businessDate();
  const year = Number(today.slice(0, 4));
  const tomorrow = new Date(`${today}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const nextDate = tomorrow.toISOString().slice(0, 10);
  if (!await store.getYear(year)) await store.createYear({ year, taxrate: 0 });
  const app = createTestApp({ store });
  const baseline = (await request(app).get('/v1/dashboard')).body.yearRevenueToDate;
  await store.createInvoice({ status: 'paid', date: `${year - 1}-12-31`, paiddate: today, cost: 100 });
  await store.createInvoice({ status: 'paid', date: today, paiddate: nextDate, cost: 300 });
  await store.createInvoice({ status: 'sent', date: today, cost: 500 });

  const dashboard = await request(app).get('/v1/dashboard');
  const detail = await request(app).get(`/v1/years/${year}`);
  assert.equal(dashboard.status, 200);
  assert.equal(detail.status, 200);
  assert.equal(dashboard.body.asOf, today);
  assert.equal(detail.body.asOf, today);
  assert.equal(dashboard.body.yearRevenueToDate, baseline + 100);
  assert.equal(detail.body.income_to_date, dashboard.body.yearRevenueToDate);
});
