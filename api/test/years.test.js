import test from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from '../src/routing/shared/csv.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { request, createTestApp } from '../test-support/helpers.js';

test('year endpoints return records and report totals', async () => {
  const store = createMemoryStore();
  const app = createTestApp({ store });
  await store.createExpense({ name: 'Planned equipment', date: '2025-03-20', cost: 5000, is_planned: true });

  const years = await request(app).get('/v1/years');
  const income = await request(app).get('/v1/years/2025/income');
  const yearExpenses = await request(app).get('/v1/years/2025/expenses');
  const year = await request(app).get('/v1/years/2025');
  const edit = await request(app).get('/v1/years/1/edit');
  const calendarEdit = await request(app).get('/v1/years/2025/edit');
  const form = await request(app).get('/v1/years/new');

  assert.equal(years.status, 200);
  assert.equal(years.body[0].year, 2025);
  assert.equal(years.body[0].income_total, 2150);
  assert.equal(years.body[0].expenses_total, 102.49);
  assert.equal(income.body.total, 2150);
  assert.equal(yearExpenses.body.total, 102.49);
  assert.equal(yearExpenses.body.expenses.some((expense) => expense.name === 'Planned equipment'), false);
  assert.equal(year.body.net_income, 2047.51);
  assert.equal(edit.body.year.year, 2025);
  assert.deepEqual(calendarEdit.body, edit.body);
  assert.equal(form.body.year.goals_months.length, 12);
  assert.equal((await request(app).get('/v1/years/1900')).status, 404);
});

test('year income ranks clients by total paid and counts their invoices by payment year', async () => {
  const store = createMemoryStore();
  const app = createTestApp({ store });
  await store.createInvoice({ client_id: 2, status: 'paid', date: '2024-12-31', paiddate: '2025-01-02', cost: 1300.12 });
  await store.createInvoice({ client_id: 2, status: 'paid', date: '2025-01-04', paiddate: '2025-01-05', cost: 1000.19 });
  await store.createInvoice({ client_id: 1, status: 'paid', date: '2025-12-31', paiddate: '2026-01-02', cost: 500 });
  await store.createInvoice({ client_id: null, status: 'paid', date: '2025-02-01', paiddate: '2025-02-02', cost: 15 });

  const income = await request(app).get('/v1/years/2025/income');
  assert.equal(income.status, 200);
  assert.deepEqual(income.body.clients, [
    { id: 2, name: 'Northwind', invoice_count: 2, total: 2300.31 },
    { id: 1, name: 'Acme Inc.', invoice_count: 1, total: 2150 }
  ]);
  assert.equal(income.body.total, 4465.31);
  assert.deepEqual((await request(app).get('/v1/years/2024/income')).body.clients, []);
});

test('year CSV exports list paid invoices and expenses', async () => {
  const app = createTestApp();

  const income = await request(app).get('/v1/years/2025/income/csv');
  const expenses = await request(app).get('/v1/years/2025/expenses/csv');

  assert.equal(income.status, 200);
  assert.match(income.headers['content-type'], /^text\/csv/);
  assert.equal(income.headers['content-disposition'], 'attachment; filename="2025paidinvoices.csv"');
  assert.equal(income.text.split('\r\n')[0], 'Paid Date,Client,Amount,Payment Type,Description');
  assert.equal(expenses.headers['content-disposition'], 'attachment; filename="2025expenses.csv"');
  assert.equal(expenses.text.split('\r\n')[0], 'Date,Item,Vendor,Category,Account,Cost,Description');
  assert.ok(expenses.text.split('\r\n').length > 2);
  assert.equal((await request(app).get('/v1/years/1900/income/csv')).status, 404);
  assert.equal(toCsv(['A', 'B'], [['x, "y"', '=SUM(1)'], [-5, null]]), 'A,B\r\n"x, ""y""",\'=SUM(1)\r\n-5,\r\n');
});

test('best performances rank paid income by the month, quarter and year it was paid', async () => {
  const store = createMemoryStore();
  const app = createTestApp({ store });
  await store.createYear({ year: 2024, taxrate: 0, goal_year: 0, goals_months: Array(12).fill(0) });
  const client = await store.createClient({ name: 'Ranker' });
  const paid = (paiddate, cost) => store.createInvoice({ client_id: client.id, date: '2024-01-01', cost, paid: true, status: 'paid', paiddate });
  await paid('2024-02-10', 500);
  await paid('2024-03-20', 300);
  await paid('2024-05-02', 100);
  await store.createInvoice({ client_id: client.id, date: '2024-02-01', cost: 9999, status: 'sent' });

  const { status, body } = await request(app).get('/v1/years/best');

  assert.equal(status, 200);
  const incomes = (rows) => rows.map((row) => row.income);
  assert.deepEqual(body.months.find((row) => row.year === 2024 && row.month === 2), { year: 2024, month: 2, income: 500 });
  assert.deepEqual(body.quarters.find((row) => row.year === 2024 && row.quarter === 1), { year: 2024, quarter: 1, income: 800 });
  assert.deepEqual(body.years.find((row) => row.year === 2024), { year: 2024, income: 900 });
  assert.equal(body.months.length, 8);
  for (const rows of [body.months, body.quarters, body.years]) assert.deepEqual(incomes(rows), incomes(rows).toSorted((a, b) => b - a));
});

test('Schedule C files expenses by vendor category, halves meals, counts both accounts and leaves out Charity', async () => {
  const store = createMemoryStore();
  const app = createTestApp({ store });
  const vendor = async (category) => (await store.createVendor({ name: `${category} vendor`, category })).id;
  const [meals, charity, software] = [await vendor('Meals and Entertainment'), await vendor('Charity'), await vendor('Web Service')];
  const spend = (vendor_id, cost, extra) => store.createExpense({ name: 'Expense', vendor_id, date: '2025-04-01', cost, account: 'Business', ...extra });
  const before = (await request(app).get('/v1/years/2025/schedule-c')).body;
  await spend(meals, 100.05);
  await spend(charity, 40);
  await spend(software, 30);
  await spend(software, 25, { account: 'Personal' });
  await spend(software, 999, { is_planned: true });
  await spend(await vendor('Rent'), 200);

  const report = (await request(app).get('/v1/years/2025/schedule-c')).body;
  const line = (number) => report.lines.find((row) => row.line === number);
  assert.equal(report.gross_receipts, 2150);
  assert.equal(line('24b').spent, 100.05);
  assert.equal(line('24b').amount, 50.03);
  assert.deepEqual(line('27b').categories.find((row) => row.category === 'Web Service'), { category: 'Web Service', spent: 55, amount: 55 });
  assert.equal(line('20b').amount, 200);
  assert.equal(report.total_expenses, Math.round((before.total_expenses + 305.03) * 100) / 100);
  assert.equal(report.net_profit, Math.round((2150 - report.total_expenses) * 100) / 100);
  assert.deepEqual(report.excluded, [{ reason: 'Charity', amount: 40 }]);

  const csv = await request(app).get('/v1/years/2025/schedule-c/csv');
  assert.equal(csv.headers['content-disposition'], 'attachment; filename="2025schedulec.csv"');
  assert.match(csv.text, /^Line,Description,Category,Amount\r\n1,Gross receipts,,2150\r\n/);
  assert.match(csv.text, /24b,Deductible meals,Meals and Entertainment,50\.03/);
  assert.equal((await request(app).get('/v1/years/1900/schedule-c')).status, 404);
});

test('Schedule C adds Stripe processing fees, fees and refunds, and lists what needs a look', async () => {
  const store = createMemoryStore();
  const vendor = (await store.createVendor({ name: 'Host', category: 'Web Service' })).id;
  const spend = (date, cost, extra) => store.createExpense({ name: 'Hosting', vendor_id: vendor, date, cost, account: 'Business', ...extra });
  for (const month of ['01', '02', '03', '05', '06', '07', '08', '09', '10', '11', '12']) await spend(`2025-${month}-02`, 10);
  await spend('2025-01-02', 10);
  await spend('2025-06-20', 3000);
  await spend('2025-06-21', 5, { vendor_id: null });
  await spend('2025-06-22', 9, { name: 'Stripe fees' });
  const at = (date) => Date.parse(`${date}T12:00:00Z`) / 1000;
  const sale = (date, cents, fee, invoice, extra) => ({
    type: 'charge', created: at(date), amount: cents, fee,
    source: { id: `ch_${cents}`, amount: cents, currency: 'usd', status: 'succeeded', metadata: invoice ? { invoice_id: String(invoice), payment_method: 'card' } : {}, ...extra }
  });
  // Invoice 3 is paid and $2,150.00; a card pays $2,214.52 for it.
  const ledger = [
    sale('2025-03-15', 221452, 6452, 3),
    sale('2025-04-01', 5000, 175, null),
    sale('2025-04-02', 7000, 0, 3, { status: 'failed' }),
    { type: 'payment_failure_refund', created: at('2025-04-05'), amount: -7000, fee: 0 },
    { type: 'refund', created: at('2025-05-01'), amount: -2000, fee: 0 },
    { type: 'stripe_fee', created: at('2025-05-02'), amount: -100, fee: 0 },
    { type: 'payout', created: at('2025-05-03'), amount: -100000, fee: 0 },
    sale('2024-12-30', 999, 9, null)
  ];
  const stripe = { balanceTransactions: { list: () => (async function* list() { yield* ledger; }()) } };

  const report = (await request(createTestApp({ store, stripe })).get('/v1/years/2025/schedule-c')).body;
  assert.equal(report.processing_fees, 64.52);
  assert.equal(report.gross_receipts, 2214.52);
  assert.equal(report.returns, 20);
  assert.deepEqual(report.stripe, { status: 'ok', charges: 2264.52, fees: 67.27, refunds: 20 });
  assert.equal(report.lines.find((row) => row.line === '10').amount, 67.27);
  assert.equal(report.net_profit, Math.round((2214.52 - 20 - report.total_expenses) * 100) / 100);
  const group = (key) => report.checklist.find((entry) => entry.key === key)?.items;
  assert.equal(group('vendors').length, 1);
  assert.equal(group('duplicates')[0].detail, '2 on 2025-01-02');
  assert.equal(group('gaps')[0].detail, 'Nothing in Apr');
  assert.equal(group('equipment')[0].amount, 3000);
  assert.equal(group('stripe_expenses')[0].amount, 9);
  assert.deepEqual(group('stripe_unmatched').map((item) => item.amount), [50]);
  assert.equal(group('stripe_mismatched'), undefined);

  const broken = { balanceTransactions: { list: () => { throw new Error('no permission'); } } };
  const without = (await request(createTestApp({ store, stripe: broken })).get('/v1/years/2025/schedule-c')).body;
  assert.deepEqual(without.stripe, { status: 'unavailable' });
  assert.equal(without.gross_receipts, 2150);
});
