import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/routing/app.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, anonymous, request, createTestApp } from '../test-support/helpers.js';

test('GET /v1/clients starts with the 10 most recent clients by activity', async () => {
  const store = createMemoryStore();
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });

  const created = [];
  for (let offset = 0; offset < 11; offset += 1) {
    created.push(await store.createClient({ name: `Recent Client ${offset + 1}` }));
  }

  for (let offset = 0; offset < created.length; offset += 1) {
    created[offset].created_at = `2026-01-${String(offset + 1).padStart(2, '0')}T00:00:00Z`;
  }

  const activityInvoice = await store.createInvoice({ client_id: created[0].id, total: 250, date: '2026-02-01' });
  activityInvoice.created_at = '2026-02-01T00:00:00Z';

  const response = await request(app).get('/v1/clients');

  assert.equal(response.status, 200);
  assert.deepEqual(response.body.slice(0, 10).map((client) => client.id), [
    created[0].id,
    created[10].id,
    created[9].id,
    created[8].id,
    created[7].id,
    created[6].id,
    created[5].id,
    created[4].id,
    created[3].id,
    created[2].id
  ]);
});

test('omni-search finds clients, vendors, expenses, invoices, and line items', async () => {
  const app = createTestApp();

  const client = await request(app).get('/v1/search?q=acme');
  const vendorAndExpense = await request(app).get('/v1/search?q=office');
  const line = await request(app).get('/v1/search?q=development');
  const invoiceNumber = await request(app).get('/v1/search?q=acmeinc-100001');
  const year = await request(app).get('/v1/search?q=2025');
  const empty = await request(app).get('/v1/search?q=nomatch');
  const tooShort = await request(app).get('/v1/search?q=a');

  assert.equal(client.status, 200);
  assert.equal(client.body.results[0].type, 'Client');
  assert.equal(client.body.results[0].href, '/clients/1');
  assert.deepEqual(vendorAndExpense.body.results.map((item) => item.type), ['Vendor', 'Expense']);
  assert.equal(line.body.results[0].type, 'Line item');
  assert.equal(line.body.results[0].href, '/invoices/1');
  assert.equal(invoiceNumber.body.results[0].type, 'Invoice');
  assert.equal(invoiceNumber.body.results[0].title, 'acmeinc-100001');
  assert.equal(year.body.results.find((item) => item.type === 'Year').href, '/years/2025');
  assert.deepEqual(empty.body.results, []);
  assert.equal(tooShort.status, 400);
});

test('clients support one optional parent and reject invalid or cyclic relationships', async () => {
  const app = createTestApp();

  const parent = await request(app).post('/v1/clients').send({ name: 'Parent Co' });
  const child = await request(app).post('/v1/clients').send({ name: 'Child Co', parent_id: parent.body.id });
  assert.equal(parent.status, 201);
  assert.equal(child.status, 201);
  assert.equal(child.body.parent_id, parent.body.id);

  const self = await request(app).patch(`/v1/clients/${parent.body.id}`).send({ parent_id: parent.body.id });
  assert.equal(self.status, 400);
  assert.equal(self.body.error, 'A client cannot be its own parent');

  const cycle = await request(app).patch(`/v1/clients/${parent.body.id}`).send({ parent_id: child.body.id });
  assert.equal(cycle.status, 400);
  assert.equal(cycle.body.error, 'Parent client relationship would create a cycle');

  const cleared = await request(app).patch(`/v1/clients/${child.body.id}`).send({ parent_id: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.parent_id, null);

  const missing = await request(app).post('/v1/clients').send({ name: 'Orphan Co', parent_id: 999 });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, 'Parent client not found');
});

test('resource lists support pagination without changing unpaged responses', async () => {
  const app = createTestApp();
  const clients = await request(app).get('/v1/clients?page=1&page_size=1');
  const invoices = await request(app).get('/v1/invoices?page=1&page_size=2');
  const expenses = await request(app).get('/v1/expenses?inactive=true&page=1&page_size=1');
  const vendors = await request(app).get('/v1/vendors?page=1&page_size=1');

  assert.deepEqual([clients.body.total, clients.body.page, clients.body.pageSize, clients.body.items.length], [2, 1, 1, 1]);
  assert.deepEqual(invoices.body.items.map((invoice) => invoice.status), ['sent', 'draft']);
  assert.equal(invoices.body.total, 3);
  assert.equal(expenses.body.total, 2);
  assert.equal(expenses.body.items[0].vendor_name, 'Office Depot');
  assert.equal(vendors.body.total, 2);
  assert.equal(vendors.body.items[0].expense_count, 1);
  assert.equal(Array.isArray((await request(app).get('/v1/clients')).body), true);
  assert.equal((await request(app).get('/v1/invoices?page=0')).status, 400);
});

test('a client keeps a list of people, which the API validates and cleans', async () => {
  const app = createTestApp();
  const created = await request(app).post('/v1/clients').send({ name: 'People Co' });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.people, []);

  const saved = await request(app).patch(`/v1/clients/${created.body.id}`).send({
    people: [
      { name: '  Dana Lee ', email: ' dana@people.example ', include_on_invoices: true },
      { name: 'Sam Roe' },
      { name: 'Ari Fox', email: '', include_on_invoices: false }
    ]
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.people, [
    { name: 'Dana Lee', email: 'dana@people.example', include_on_invoices: true },
    { name: 'Sam Roe', email: null, include_on_invoices: false },
    { name: 'Ari Fox', email: null, include_on_invoices: false }
  ]);
  assert.deepEqual((await request(app).get(`/v1/clients/${created.body.id}`)).body.people, saved.body.people);

  for (const bad of [
    'Dana',
    [null],
    [{ email: 'a@b.example' }],
    [{ name: '  ' }],
    [{ name: 'Dana', email: 'not-an-email' }],
    [{ name: 'Dana', email: 5 }],
    [{ name: 'Dana', include_on_invoices: 'yes' }],
    [{ name: 'Dana', include_on_invoices: true }],
    Array.from({ length: 26 }, (_, index) => ({ name: `Person ${index}` }))
  ]) {
    const response = await request(app).patch(`/v1/clients/${created.body.id}`).send({ people: bad });
    assert.equal(response.status, 400, JSON.stringify(bad));
  }
  assert.equal((await request(app).post('/v1/clients').send({ name: 'Bad', people: [{ name: '' }] })).status, 400);
  assert.deepEqual((await request(app).get(`/v1/clients/${created.body.id}`)).body.people, saved.body.people);

  const cleared = await request(app).patch(`/v1/clients/${created.body.id}`).send({ people: null });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body.people, []);
});

test('people are private: the client portal view leaves them out', async () => {
  const app = createTestApp();
  const created = await request(app).post('/v1/clients').send({ name: 'Private Co', people: [{ name: 'Dana', email: 'dana@private.example', include_on_invoices: true }] });
  assert.equal(created.status, 201);
  const token = (await request(app).post(`/v1/clients/${created.body.id}/access-token`)).body.access_token;
  const portal = await anonymous(app).get(`/v1/clients/${created.body.id}?access_token=${token}`);
  assert.equal(portal.status, 200);
  assert.equal(portal.body.people, undefined);
});

test('an older client that saves the accounting emails still works: they become included people and the columns mirror people', async () => {
  const app = createTestApp();
  const created = await request(app).post('/v1/clients').send({
    name: 'Legacy Co', contact: 'Jamie', email_accounting: 'billing@legacy.example', email_accounting_2: 'ap@legacy.example'
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.people, [
    { name: 'billing', email: 'billing@legacy.example', include_on_invoices: true },
    { name: 'ap', email: 'ap@legacy.example', include_on_invoices: true }
  ]);
  assert.equal(created.body.email_accounting_2, 'ap@legacy.example');

  // The people are renamed in the new way; an old client then changes only the second address.
  await request(app).patch(`/v1/clients/${created.body.id}`).send({
    people: [{ name: 'Dana Lee', email: 'billing@legacy.example', include_on_invoices: true }, { name: 'Sam', email: 'ap@legacy.example', include_on_invoices: true }]
  });
  const patched = await request(app).patch(`/v1/clients/${created.body.id}`).send({ email_accounting_2: 'owner@legacy.example' });
  assert.equal(patched.status, 200);
  assert.deepEqual(patched.body.people, [
    { name: 'Dana Lee', email: 'billing@legacy.example', include_on_invoices: true },
    { name: 'owner', email: 'owner@legacy.example', include_on_invoices: true },
    { name: 'Sam', email: 'ap@legacy.example', include_on_invoices: false }
  ]);
  assert.equal(patched.body.email_accounting, 'billing@legacy.example');
  assert.equal(patched.body.email_accounting_2, 'owner@legacy.example');
  assert.equal(patched.body.email_accounting_3, null);

  const bad = await request(app).patch(`/v1/clients/${created.body.id}`).send({ email_accounting: 'not an email' });
  assert.equal(bad.status, 400);
});

test('saving people rewrites the accounting email columns, and wins over emails sent with it', async () => {
  const app = createTestApp();
  const created = await request(app).post('/v1/clients').send({ name: 'Mirror Co' });
  const saved = await request(app).patch(`/v1/clients/${created.body.id}`).send({
    email_accounting: 'ignored@mirror.example',
    people: [
      { name: 'Out', email: 'out@mirror.example', include_on_invoices: false },
      { name: 'First', email: 'first@mirror.example', include_on_invoices: true },
      { name: 'Second', email: 'second@mirror.example', include_on_invoices: true }
    ]
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.email_accounting, 'first@mirror.example');
  assert.equal(saved.body.email_accounting_2, 'second@mirror.example');
  assert.equal(saved.body.email_accounting_3, null);
  const cleared = await request(app).patch(`/v1/clients/${created.body.id}`).send({ people: [] });
  assert.equal(cleared.body.email_accounting, null);
});

test('omni-search finds a client by the name or email of one of its people', async () => {
  const app = createTestApp();
  await request(app).post('/v1/clients').send({ name: 'Findable Co', people: [{ name: 'Wanda Zxqv', email: 'wanda@findable.example', include_on_invoices: false }] });
  for (const term of ['zxqv', 'wanda@findable']) {
    const response = await request(app).get(`/v1/search?q=${term}`);
    assert.equal(response.status, 200);
    assert.ok(response.body.results.some((item) => item.type === 'Client' && item.title === 'Findable Co' && item.detail.startsWith('Wanda Zxqv')), term);
  }
});
