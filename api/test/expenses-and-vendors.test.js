import test from 'node:test';
import assert from 'node:assert/strict';
import { businessDate } from '../src/date.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { request, createTestApp } from '../test-support/helpers.js';

test('recurring expense rules create a planned occurrence and support pausing and resuming', async () => {
  const app = createTestApp();
  const missingVendor = await request(app).post('/v1/recurring-expenses').send({
    name: 'Monthly software', start_date: '2027-01-31', cost: 50,
    account: 'Business', interval_unit: 'month', interval_count: 1
  });
  assert.equal(missingVendor.status, 400);
  const created = await request(app).post('/v1/recurring-expenses').send({
    name: 'Monthly software', vendor_id: 1, start_date: '2027-01-31', cost: 50,
    account: 'Business', interval_unit: 'month', interval_count: 1
  });

  assert.equal(created.status, 201);
  assert.equal(created.body.rule.next_date, '2027-01-31');
  assert.equal(created.body.expense.is_planned, true);
  assert.equal(created.body.expense.date, '2027-01-31');
  const fetched = await request(app).get(`/v1/recurring-expenses/${created.body.rule.id}`);
  assert.equal(fetched.body.name, 'Monthly software');
  const updated = await request(app).patch(`/v1/recurring-expenses/${created.body.rule.id}`).send({ cost: 60 });
  assert.equal(updated.body.cost, 60);
  assert.equal((await request(app).get('/v1/expenses?all=true')).body.find((expense) => expense.is_planned).cost, 60);
  const paused = await request(app).patch(`/v1/recurring-expenses/${created.body.rule.id}`).send({ active: false });
  assert.equal(paused.body.active, false);
  assert.equal((await request(app).get('/v1/expenses?all=true')).body.some((expense) => expense.is_planned), false);
  const resumed = await request(app).patch(`/v1/recurring-expenses/${created.body.rule.id}`).send({ active: true });
  assert.equal(resumed.body.active, true);
  assert.equal((await request(app).get('/v1/expenses?all=true')).body.filter((expense) => expense.is_planned).length, 1);
  assert.equal((await request(app).post('/v1/recurring-expenses').send({ name: 'Missing frequency' })).status, 400);
});

test('vendors used by expenses or recurring rules cannot be deleted', async () => {
  const app = createTestApp();
  const vendor = await request(app).post('/v1/vendors').send({ name: 'Recurring Vendor' });
  const expense = await request(app).post('/v1/expenses').send({
    name: 'One-off service', vendor_id: vendor.body.id, date: '2098-01-01', cost: 50, account: 'Business'
  });
  assert.equal(expense.status, 201);
  assert.equal((await request(app).delete(`/v1/vendors/${vendor.body.id}`)).status, 409);
  assert.equal((await request(app).delete(`/v1/expenses/${expense.body.id}`)).status, 204);
  const rule = await request(app).post('/v1/recurring-expenses').send({
    name: 'Monthly service', vendor_id: vendor.body.id, start_date: '2099-01-01', cost: 50,
    account: 'Business', interval_unit: 'month', interval_count: 1
  });

  assert.equal(rule.status, 201);
  assert.equal((await request(app).delete(`/v1/vendors/${vendor.body.id}`)).status, 409);
  assert.equal((await request(app).get(`/v1/vendors/${vendor.body.id}`)).status, 200);
});

test('recurring expense catch-up activates overdue plans once and creates the next period', async () => {
  const store = createMemoryStore();
  const { rule } = await store.createRecurringExpenseRule({
    name: 'Monthly supplies', vendor_id: 2, start_date: '2025-01-31', cost: 25,
    account: 'Business', interval_unit: 'month', interval_count: 1
  });

  assert.equal(await store.processDueRecurringExpenses('2025-02-28'), 2);
  assert.equal(await store.processDueRecurringExpenses('2025-02-28'), 0);
  const expenses = (await store.getSnapshot()).expenses.filter((expense) => expense.recurring_rule_id === rule.id);
  assert.deepEqual(expenses.map(({ date, is_planned }) => [date, is_planned]), [
    ['2025-01-31', false], ['2025-02-28', false], ['2025-03-31', true]
  ]);
});

test('a next-business-day occurrence stays upcoming until the business date changes', async () => {
  const previousTimezone = process.env.TZ;
  process.env.TZ = 'America/Chicago';
  try {
    const today = businessDate();
    const tomorrowDate = new Date(`${today}T00:00:00Z`);
    tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
    const tomorrow = tomorrowDate.toISOString().slice(0, 10);
    const store = createMemoryStore();
    const { rule, expense } = await store.createRecurringExpenseRule({
      name: 'Tomorrow service', vendor_id: 1, start_date: tomorrow, cost: 50,
      account: 'Business', interval_unit: 'month', interval_count: 1
    });

    const upcoming = await store.listExpenses({ pageSize: 20, offset: 0, filter: 'future' });
    const past = await store.listExpenses({ pageSize: 20, offset: 0, filter: 'inactive' });
    assert.ok(upcoming.items.some((item) => item.id === expense.id));
    assert.equal(past.items.some((item) => item.id === expense.id), false);
    assert.equal(await store.processDueRecurringExpenses(today), 0);
    assert.equal((await store.getExpense(expense.id)).is_planned, true);
    assert.equal(await store.processDueRecurringExpenses(tomorrow), 1);
    assert.equal((await store.getExpense(expense.id)).is_planned, false);
    assert.ok((await store.getRecurringExpenseRule(rule.id)).next_date > tomorrow);
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});

test('deleting a planned occurrence skips it while leaving the recurring rule active', async () => {
  const store = createMemoryStore();
  const app = createTestApp({ store });
  const created = await request(app).post('/v1/recurring-expenses').send({
    name: 'Annual license', vendor_id: 1, start_date: '2099-01-31', cost: 120, account: 'Business',
    interval_unit: 'year', interval_count: 1
  });

  assert.equal((await request(app).delete(`/v1/expenses/${created.body.expense.id}`)).status, 204);
  assert.equal(await store.processDueRecurringExpenses('2099-01-31'), 0);
  const rule = await store.getRecurringExpenseRule(created.body.rule.id);
  const plans = (await store.getSnapshot()).expenses.filter((expense) =>
    expense.recurring_rule_id === rule.id && expense.is_planned);
  assert.equal(rule.active, true);
  assert.equal(rule.next_date, '2100-01-31');
  assert.deepEqual(plans.map((expense) => expense.date), ['2100-01-31']);
});

test('deleting a recurring rule removes planned expenses but preserves past actual expenses', async () => {
  const store = createMemoryStore();
  const app = createTestApp({ store });
  const created = await request(app).post('/v1/recurring-expenses').send({
    name: 'Monthly archive service', vendor_id: 1, start_date: '2099-01-31', cost: 40,
    account: 'Business', interval_unit: 'month', interval_count: 1
  });
  const actual = await store.createExpense({
    name: created.body.rule.name, vendor_id: 1, date: '2025-01-31', cost: 40,
    account: 'Business', is_planned: false, recurring_rule_id: created.body.rule.id
  });
  const deleted = await request(app).delete(`/v1/recurring-expenses/${created.body.rule.id}`);
  const expenses = (await store.getSnapshot()).expenses;

  assert.equal(deleted.status, 204);
  assert.equal(await store.getRecurringExpenseRule(created.body.rule.id), undefined);
  assert.equal(expenses.some((expense) => expense.id === created.body.expense.id), false);
  assert.deepEqual(expenses.find((expense) => expense.id === actual.id), {
    ...actual,
    recurring_rule_id: null
  });
  assert.equal(store.history.some((entry) => entry.entity_type === 'recurring_expense' && entry.action === 'deleted'), true);
});

test('a recurring rule that is already due activates when it is saved', async () => {
  const app = createTestApp();
  const today = businessDate();
  const created = await request(app).post('/v1/recurring-expenses').send({
    name: 'Hosting', vendor_id: 1, start_date: today, cost: 10, account: 'Business', interval_unit: 'month', interval_count: 1
  });

  assert.equal(created.status, 201);
  assert.equal(created.body.expense.is_planned, false);
  assert.ok(created.body.rule.next_date > today);
});

test('expenses can be narrowed to one vendor', async () => {
  const app = createTestApp();
  const vendor = (await request(app).post('/v1/vendors').send({ name: 'Only mine' })).body;
  await request(app).post('/v1/expenses').send({ name: 'Mine', vendor_id: vendor.id, date: businessDate(), cost: 1 });
  await request(app).post('/v1/expenses').send({ name: 'Theirs', vendor_id: 1, date: businessDate(), cost: 2 });

  for (const query of ['inactive=true', 'all=true', 'page=1']) {
    const { body } = await request(app).get(`/v1/expenses?${query}&vendor_id=${vendor.id}`);
    assert.deepEqual((body.items ?? body).map((expense) => expense.name), ['Mine'], query);
  }
  assert.equal((await request(app).get('/v1/expenses?vendor_id=x')).status, 400);
});

test('clients, vendors, years, and expenses support validated CRUD', async () => {
  const app = createTestApp();

  assert.equal((await request(app).post('/v1/clients').send({ city: 'No name' })).status, 400);
  const createdClient = await request(app).post('/v1/clients').send({
    name: 'Bright Studio',
    people: [
      { name: 'Jamie Bright', email: 'billing@bright.example', include_on_invoices: true },
      { name: 'AP', email: 'ap@bright.example', include_on_invoices: true }
    ]
  });
  assert.equal(createdClient.status, 201);
  assert.equal(createdClient.body.payment_terms, 'Net 15');
  assert.equal(createdClient.body.people[1].email, 'ap@bright.example');
  assert.equal(createdClient.body.email, 'billing@bright.example');
  assert.equal((await request(app).get(`/v1/clients/${createdClient.body.id}`)).body.name, 'Bright Studio');
  assert.equal((await request(app).patch(`/v1/clients/${createdClient.body.id}`).send({ payment_terms: 'Net 60' })).body.payment_terms, 'Net 60');
  assert.equal((await request(app).patch(`/v1/clients/${createdClient.body.id}`).send({ payment_terms: 'Net 45' })).status, 400);
  assert.equal((await request(app).patch(`/v1/clients/${createdClient.body.id}`).send({ preferred_paymenttype: 'Credit Card' })).body.preferred_paymenttype, 'Credit Card');
  assert.equal((await request(app).patch(`/v1/clients/${createdClient.body.id}`).send({ preferred_paymenttype: 'Wire transfer' })).status, 400);
  assert.equal((await request(app).patch(`/v1/clients/${createdClient.body.id}`).send({ preferred_paymenttype: '' })).body.preferred_paymenttype, null);
  assert.equal((await request(app).patch(`/v1/clients/${createdClient.body.id}`).send({ city: 'Chicago' })).body.city, 'Chicago');
  assert.equal((await request(app).delete(`/v1/clients/${createdClient.body.id}`)).status, 204);
  assert.equal((await request(app).get(`/v1/clients/${createdClient.body.id}`)).status, 404);

  const createdVendor = await request(app).post('/v1/vendors').send({ name: 'Studio Supply', category: 'Supplies' });
  assert.equal(createdVendor.status, 201);
  assert.equal((await request(app).patch(`/v1/vendors/${createdVendor.body.id}`).send({ notes: 'Local supplier' })).body.notes, 'Local supplier');
  assert.equal((await request(app).delete(`/v1/vendors/${createdVendor.body.id}`)).status, 204);
  assert.equal((await request(app).get(`/v1/vendors/${createdVendor.body.id}`)).status, 404);

  assert.equal((await request(app).post('/v1/years').send({ year: 'not-a-year' })).status, 400);
  const createdYear = await request(app).post('/v1/years').send({ year: 2026, taxrate: 0.3, goal_year: 36000 });
  assert.equal(createdYear.status, 201);
  assert.equal(createdYear.body.goals_months.length, 12);
  assert.equal((await request(app).patch(`/v1/years/${createdYear.body.id}`).send({ taxrate: 0.35 })).body.taxrate, 0.35);
  assert.equal((await request(app).delete(`/v1/years/${createdYear.body.id}`)).status, 204);
  assert.equal((await request(app).get(`/v1/years/${createdYear.body.id}`)).status, 404);

  assert.equal((await request(app).post('/v1/expenses').send({ name: 'Invalid expense' })).status, 400);
  assert.equal((await request(app).post('/v1/expenses').send({
    name: 'Missing vendor', date: '2025-03-03', cost: 20, account: 'Business'
  })).status, 400);
  assert.equal((await request(app).post('/v1/expenses').send({ name: 'Invalid account', date: '2025-03-03', cost: 20, account: 'Personal-ish' })).status, 400);
  const createdExpense = await request(app).post('/v1/expenses').send({
    name: 'Domain renewal',
    vendor_id: 1,
    date: '2025-03-03',
    cost: 28.5,
    account: 'Business'
  });
  assert.equal(createdExpense.status, 201);
  assert.equal((await request(app).get(`/v1/expenses/${createdExpense.body.id}`)).body.name, 'Domain renewal');
  assert.equal((await request(app).patch(`/v1/expenses/${createdExpense.body.id}`).send({ cost: 30 })).body.cost, 30);
  assert.equal((await request(app).delete(`/v1/expenses/${createdExpense.body.id}`)).status, 204);
  assert.equal((await request(app).get(`/v1/expenses/${createdExpense.body.id}`)).status, 404);
});

test('expenses support transactional bulk creation and updates', async () => {
  const store = createMemoryStore();
  const hasVendor = store.hasVendor.bind(store);
  let activeVendorLookups = 0;
  let maximumVendorLookups = 0;
  store.hasVendor = async (id) => {
    activeVendorLookups += 1;
    maximumVendorLookups = Math.max(maximumVendorLookups, activeVendorLookups);
    try {
      return await hasVendor(id);
    } finally {
      activeVendorLookups -= 1;
    }
  };
  const app = createTestApp({ store });
  const before = await request(app).get('/v1/expenses?all=true');
  assert.equal((await request(app).post('/v1/expenses/bulk').send({ expenses: [{
    name: 'No vendor', date: '2025-05-31', cost: 50, account: 'Business'
  }] })).status, 400);
  const created = await request(app).post('/v1/expenses/bulk').send({ expenses: [
    { name: 'Annual hosting', vendor_id: 1, date: '2025-06-01', cost: 120, account: 'Business' },
    { name: 'Domain renewal', vendor_id: 2, date: '2025-06-02', cost: 18, account: 'Business' },
    { name: 'Hosting add-on', vendor_id: '1', date: '2025-06-03', cost: 12, account: 'Business' }
  ] });

  assert.equal(created.status, 201);
  assert.equal(created.body.expenses.length, 3);
  assert.equal(maximumVendorLookups, 2);
  assert.equal((await request(app).get('/v1/expenses?all=true')).body.length, before.body.length + 3);

  const updated = await request(app).patch('/v1/expenses/bulk').send({ expenses: created.body.expenses.map((expense) => ({
    ...expense,
    cost: Number(expense.cost) + 1
  })) });
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.body.expenses.map((expense) => expense.cost), [121, 19, 13]);

  const missingRow = await request(app).patch('/v1/expenses/bulk').send({ expenses: [
    { ...updated.body.expenses[0], cost: 999 },
    { ...updated.body.expenses[1], id: 999, cost: 999 }
  ] });
  assert.equal(missingRow.status, 404);
  assert.equal((await request(app).get(`/v1/expenses/${updated.body.expenses[0].id}`)).body.cost, 121);
  assert.equal((await request(app).post('/v1/expenses/bulk').send({ expenses: [{ name: 'Missing fields' }] })).status, 400);
});
