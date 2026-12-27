import test from 'node:test';
import assert from 'node:assert/strict';
import { companyInfo } from '@seferbiz/company';
import { createApp } from '../src/routing/app.js';
import { sendInvoiceEmail } from '../src/email/invoice-mailer.js';
import { createInvoicePdf } from '../src/pdf/invoice-pdf.js';
import { inflateSync } from 'node:zlib';
import { businessDate } from '../src/date.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, request, createTestApp } from '../test-support/helpers.js';

test('invoice templates support global and per-client CRUD and scoped listing', async () => {
  const app = createTestApp();
  const clientTemplate = await request(app).post('/v1/invoice-templates').send({
    name: 'Acme monthly',
    description: 'Monthly work for Acme',
    client_id: 1
  });
  const globalTemplate = await request(app).post('/v1/invoice-templates').send({
    name: 'General',
    description: 'General work'
  });

  assert.equal(clientTemplate.status, 201);
  assert.equal(globalTemplate.status, 201);
  assert.deepEqual((await request(app).get('/v1/invoice-templates?client_id=1')).body.map((item) => item.name), ['General', 'Acme monthly']);
  assert.deepEqual((await request(app).get('/v1/invoice-templates?client_id=2')).body.map((item) => item.name), ['General']);
  assert.equal((await request(app).get('/v1/invoice-templates?client_id=0')).status, 400);
  assert.equal((await request(app).post('/v1/invoice-templates').send({ name: '', description: 'Missing name' })).status, 400);
  assert.equal((await request(app).post('/v1/invoice-templates').send({ name: 'Bad client', description: 'Text', client_id: 99 })).status, 400);

  const updated = await request(app).patch(`/v1/invoice-templates/${clientTemplate.body.id}`).send({
    name: 'Shared now',
    client_id: null
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.client_id, null);
  assert.equal((await request(app).delete(`/v1/invoice-templates/${globalTemplate.body.id}`)).status, 204);
  assert.equal((await request(app).delete('/v1/invoice-templates/999')).status, 404);
});

test('GET /v1/invoices returns an invoice list', async () => {
  const app = createTestApp();

  const response = await request(app).get('/v1/invoices');

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body));
});

test('invoice PDF endpoint returns a downloadable PDF document', async () => {
  const app = createTestApp();
  const response = await request(app).get('/v1/invoices/1/pdf').buffer(true).parse((res, callback) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers['content-type'], 'application/pdf');
  assert.match(response.headers['content-disposition'], /attachment; filename="Invoice-100001\.pdf"/);
  assert.equal(response.body.subarray(0, 5).toString(), '%PDF-');
});

test('invoice email includes the generated invoice PDF attachment', async () => {
  let message;
  await sendInvoiceEmail({
    invoice: { id: 10, client_id: 1, date: '2025-04-10', cost: 125, currency: 'USD' },
    client: {
      name: 'Bright Studio',
      people: [
        { name: 'Billing', email: 'billing@bright.example', include_on_invoices: true },
        { name: 'AP', email: 'ap@bright.example', include_on_invoices: true },
        { name: 'Owner', email: 'owner@bright.example', include_on_invoices: true }
      ],
      payment_terms: 'Net 90'
    },
    lines: [{ description: 'Design', hours: 1, rate: 125, total: 125 }]
  }, {
    async sendMail(value) {
      message = value;
    }
  });

  assert.equal(message.attachments.length, 1);
  assert.equal(message.attachments[0].filename, 'Invoice-100010.pdf');
  assert.equal(message.attachments[0].contentType, 'application/pdf');
  assert.equal(message.attachments[0].content.subarray(0, 5).toString(), '%PDF-');
  assert.match(message.text, /Payment Terms: Net 90/);
  const ownerContact = `${companyInfo.personMain.first_name} ${companyInfo.personMain.last_name} <${companyInfo.personMain.email}>`;
  assert.equal(message.replyTo, ownerContact);
  assert.deepEqual(message.cc, ['ap@bright.example', 'owner@bright.example']);
  assert.deepEqual(message.bcc, [ownerContact]);
});

test('invoice email goes to the first included person and copies the other included people, once each', async () => {
  let message;
  await sendInvoiceEmail({
    invoice: { id: 10, client_id: 1, date: '2025-04-10', cost: 125, currency: 'USD' },
    client: {
      name: 'Bright Studio',
      people: [
        { name: 'Left out', email: 'intern@bright.example', include_on_invoices: false },
        { name: 'Billing', email: 'billing@bright.example', include_on_invoices: true },
        { name: 'No email', email: null, include_on_invoices: true },
        { name: 'Same as billing', email: 'Billing@Bright.example', include_on_invoices: true },
        { name: 'AP', email: 'ap@bright.example', include_on_invoices: true },
        { name: 'CFO', email: 'cfo@bright.example', include_on_invoices: true },
        { name: 'Repeat', email: 'CFO@bright.example', include_on_invoices: true }
      ]
    },
    lines: []
  }, { async sendMail(value) { message = value; } });

  assert.equal(message.to, 'billing@bright.example');
  assert.deepEqual(message.cc, ['ap@bright.example', 'cfo@bright.example']);
});

test('invoice email needs a person included on invoices who has an email', async () => {
  const noOne = { async sendMail() {} };
  const invoice = { id: 10, client_id: 1, date: '2025-04-10', cost: 125, currency: 'USD' };
  for (const people of [[], undefined, [{ name: 'Left out', email: 'a@bright.example', include_on_invoices: false }], [{ name: 'No email', email: null, include_on_invoices: true }]]) {
    await assert.rejects(sendInvoiceEmail({ invoice, client: { name: 'Bright Studio', people }, lines: [] }, noOne), /billing email/);
  }
});

test('invoice email handles people stored as JSON text', async () => {
  let message;
  await sendInvoiceEmail({
    invoice: { id: 10, client_id: 1, date: '2025-04-10', cost: 125, currency: 'USD' },
    client: { name: 'Bright Studio', people: JSON.stringify([{ name: 'A', email: 'a@bright.example', include_on_invoices: true }, { name: 'B', email: 'b@bright.example', include_on_invoices: true }]) },
    lines: []
  }, { async sendMail(value) { message = value; } });
  assert.equal(message.to, 'a@bright.example');
  assert.deepEqual(message.cc, ['b@bright.example']);
});

test('invoice email includes the tokenized client portal link', async () => {
  let message;
  const previousPublicAppUrl = process.env.PUBLIC_APP_URL;
  process.env.PUBLIC_APP_URL = 'https://biz.example';
  try {
    await sendInvoiceEmail({
      invoice: { id: 10, client_id: 1, date: '2025-04-10', cost: 125, currency: 'USD' },
      client: { id: 1, name: 'Bright Studio', people: [{ name: 'Billing', email: 'billing@bright.example', include_on_invoices: true }], access_token: 'client-link-token' },
      lines: []
    }, {
      async sendMail(value) {
        message = value;
      }
    });
  } finally {
    if (previousPublicAppUrl === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = previousPublicAppUrl;
  }

  assert.match(message.text, /View all Bright Studio invoices: https:\/\/biz\.example\/clients\/1\?access_token=client-link-token/);
});

test('invoices can be scheduled as drafts and are emailed once at their send time', async () => {
  const store = createMemoryStore();
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN, buildEnv: 'local' });
  const base = { client_id: 1, date: '2026-03-10', cost: 100, status: 'draft' };
  assert.equal((await request(app).post('/v1/invoices').send({ ...base, scheduled_date: '2026-03-10' })).status, 400);
  assert.equal((await request(app).post('/v1/invoices').send({ ...base, scheduled_time: '09:00' })).status, 400);
  assert.equal((await request(app).post('/v1/invoices').send({ ...base, scheduled_date: '2026-03-10', scheduled_time: '9am' })).status, 400);
  assert.equal((await request(app).post('/v1/invoices').send({ ...base, status: 'sent', scheduled_date: '2026-03-10', scheduled_time: '09:00' })).status, 400);
  const created = await request(app).post('/v1/invoices').send({ ...base, scheduled_date: '2026-03-10', scheduled_time: '09:00' });
  assert.equal(created.status, 201);
  assert.equal(created.body.scheduled_time, '09:00');
  const sent = [];
  const sendInvoiceEmail = async ({ invoice }) => { sent.push(invoice.id); return { recipient: 'billing@acme.com' }; };
  const { processDueScheduledInvoices } = await import('../src/jobs/recurring-invoice-worker.js');
  const original = process.env.TZ;
  process.env.TZ = 'UTC';
  try {
    assert.equal(await processDueScheduledInvoices(store, { sendInvoiceEmail, now: new Date('2026-03-10T08:59:00Z') }), 0);
    assert.equal(await processDueScheduledInvoices(store, { sendInvoiceEmail, now: new Date('2026-03-10T09:00:00Z') }), 1);
    assert.equal(await processDueScheduledInvoices(store, { sendInvoiceEmail, now: new Date('2026-03-10T09:05:00Z') }), 0);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
  assert.deepEqual(sent, [created.body.id]);
  const invoice = (await request(app).get(`/v1/invoices/${created.body.id}`)).body;
  assert.equal(invoice.status, 'sent');
  assert.equal(invoice.scheduled_date, null);
  const later = await request(app).post('/v1/invoices').send({ ...base, scheduled_date: '2026-03-12', scheduled_time: '09:00' });
  const cancelled = await request(app).patch(`/v1/invoices/${later.body.id}`).send({ status: 'sent' });
  assert.equal(cancelled.body.scheduled_date, null);
});

test('paged invoice lists can filter recent, past, and upcoming invoices', async () => {
  const app = createTestApp();
  const today = businessDate();
  const daysFromToday = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const create = (date, status = 'draft') => request(app).post('/v1/invoices').send({ client_id: 1, date, cost: 10, status });
  const upcoming = (await create(daysFromToday(10))).body;
  const recentPaid = (await create(daysFromToday(-5), 'paid')).body;
  const staleUnpaid = (await create(daysFromToday(-800), 'sent')).body;
  const ids = async (query) => (await request(app).get(`/v1/invoices?page=1&page_size=50&${query}`)).body.items.map((invoice) => invoice.id);

  assert.deepEqual(await ids('future=true'), [upcoming.id]);
  const recent = await ids('recent=true');
  assert.ok(recent.includes(recentPaid.id) && recent.includes(staleUnpaid.id));
  assert.ok(!recent.includes(upcoming.id));
  assert.ok(!recent.includes(3), 'old paid invoices are not recent');
  const past = await ids('inactive=true');
  assert.ok(past.includes(3) && past.includes(staleUnpaid.id) && !past.includes(upcoming.id));
  assert.ok((await ids('')).includes(upcoming.id));
});

test('paged invoice lists show unpaid invoices by date, then paid invoices by paid date, and filter by status', async () => {
  const app = createTestApp();
  const base = { client_id: 1, cost: 10 };
  const make = async (fields) => (await request(app).post('/v1/invoices').send({ ...base, ...fields })).body.id;
  // Invoice dates and paid dates deliberately disagree, so each sort has to use the right one.
  const paidEarlyDate = await make({ date: '2025-01-05', status: 'paid', paid: true, paiddate: '2025-03-01' });
  const paidLateDate = await make({ date: '2025-02-20', status: 'paid', paid: true, paiddate: '2025-02-25' });
  const oldDraft = await make({ date: '2025-01-10', status: 'draft' });
  const newSent = await make({ date: '2025-02-10', status: 'sent' });
  const newDraft = await make({ date: '2025-02-15', status: 'draft' });
  const ids = async (query) => (await request(app).get(`/v1/invoices?page=1&page_size=100&inactive=true&${query}`)).body.items.map((invoice) => invoice.id);

  const all = await ids('');
  const mine = [newDraft, newSent, oldDraft, paidEarlyDate, paidLateDate];
  assert.deepEqual(all.filter((id) => mine.includes(id)), mine);
  assert.deepEqual((await ids('status=paid')).filter((id) => mine.includes(id)), [paidEarlyDate, paidLateDate]);
  assert.deepEqual((await ids('status=sent')).filter((id) => mine.includes(id)), [newSent]);
  assert.deepEqual((await ids('status=draft')).filter((id) => mine.includes(id)), [newDraft, oldDraft]);

  const invalid = await request(app).get('/v1/invoices?page=1&status=overdue');
  assert.equal(invalid.status, 400);
});

test('invoice, expense, and vendor endpoints return useful responses', async () => {
  const deliveries = [];
  const app = createTestApp({ sendInvoiceEmail: async (message) => {
    deliveries.push(message);
    return { recipient: message.client.email };
  } });

  const email = await request(app).post('/v1/invoices/1/email');
  const invalidStripe = await request(app).get('/v1/invoices/1/stripe');
  const expenseList = await request(app).get('/v1/expenses?inactive=true');
  const vendorList = await request(app).get('/v1/vendors');
  const forgedPlanned = await request(app).post('/v1/expenses').send({
    name: 'Forged plan', date: '2026-01-01', cost: 100, is_planned: true
  });

  assert.equal(email.status, 200);
  assert.equal(email.body.status, 'sent');
  assert.equal(email.body.recipient, 'billing@acme.com');
  assert.ok(email.body.email_send.sent_at);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].lines.length, 2);
  const resent = await request(app).post('/v1/invoices/1/email');
  const emailSends = await request(app).get('/v1/invoices/1/email-sends');
  assert.equal(resent.status, 200);
  assert.equal(emailSends.body.length, 2);
  assert.equal(emailSends.body[0].recipient, 'billing@acme.com');
  assert.ok(emailSends.body[0].sent_at);
  assert.equal(invalidStripe.status, 400);
  assert.equal(expenseList.status, 200);
  assert.equal(forgedPlanned.status, 400);
  assert.equal(expenseList.body.length, 2);
  assert.equal(vendorList.status, 200);
  assert.deepEqual(vendorList.body.map((vendor) => vendor.name), ['Adobe', 'Office Depot']);
  assert.equal((await request(app).get('/v1/invoices/999/email')).status, 404);
});

test('invoice emails mark drafts sent without changing sent or paid invoices', async () => {
  for (const status of ['draft', 'sent', 'paid']) {
    const store = createMemoryStore();
    await store.updateInvoice(1, { status, paid: status === 'paid' });
    let deliveries = 0;
    const app = createTestApp({ store, sendInvoiceEmail: async () => {
      deliveries += 1;
      return { recipient: 'billing@acme.com' };
    } });

    const response = await request(app).post('/v1/invoices/1/email');
    const invoice = await request(app).get('/v1/invoices/1');

    assert.equal(response.status, 200);
    assert.equal(invoice.body.status, status === 'draft' ? 'sent' : status);
    assert.equal(Boolean(invoice.body.paid), status === 'paid');
    assert.equal(deliveries, 1);
    assert.equal((await request(app).get('/v1/invoices/1/email-sends')).body.length, 1);
  }
});

test('invoice email failures are reported instead of claiming delivery', async () => {
  const store = createMemoryStore();
  await store.updateInvoice(1, { status: 'draft', paid: false });
  const app = createTestApp({ store, sendInvoiceEmail: async () => { throw new Error('SMTP unavailable'); } });
  const response = await request(app).post('/v1/invoices/1/email');

  assert.equal(response.status, 502);
  assert.deepEqual(response.body, { error: 'SMTP unavailable' });
  assert.equal((await request(app).get('/v1/invoices/1')).body.status, 'draft');
  assert.deepEqual((await request(app).get('/v1/invoices/1/email-sends')).body, []);
});

test('invoices support validated CRUD and cascade line removal', async () => {
  const app = createTestApp();

  assert.equal((await request(app).post('/v1/invoices').send({ client_id: 1 })).status, 400);
  const created = await request(app).post('/v1/invoices').send({
    client_id: 1,
    date: '2025-04-10',
    total: 750,
    description: 'Brand identity work',
    status: 'sent'
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.status, 'sent');
  const line = await request(app).put(`/v1/invoices/${created.body.id}/lines`).send([{ description: 'Design', total: 750 }]);
  assert.equal(line.status, 200);
  assert.equal((await request(app).get(`/v1/invoices/${created.body.id}`)).body.description, 'Brand identity work');
  const updated = await request(app).patch(`/v1/invoices/${created.body.id}`).send({ status: 'paid', paiddate: '2025-04-12' });
  assert.equal(updated.body.status, 'paid');
  assert.equal(updated.body.paid, true);
  assert.equal((await request(app).patch(`/v1/invoices/${created.body.id}`).send({ status: 'unknown' })).status, 400);
  assert.equal((await request(app).delete(`/v1/invoices/${created.body.id}`)).status, 204);
  assert.equal((await request(app).get(`/v1/invoices/${created.body.id}`)).status, 404);
  assert.equal((await request(app).get(`/v1/invoices/${created.body.id}/lines`)).body.length, 0);
});

test('invoice lines can be replaced on edit and invalid replacements are rejected', async () => {
  const app = createTestApp();
  const endpoint = '/v1/invoices/1/lines';

  const updated = await request(app).put(endpoint).send([
    { description: 'Updated design', hours: 2, rate: 150, total: 300 },
    { description: 'Hosting', total: 25 }
  ]);
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.body.map((line) => [line.description, line.total]), [
    ['Updated design', 300],
    ['Hosting', 25]
  ]);

  assert.equal((await request(app).put(endpoint).send([{ description: 'Bad hours', hours: 'many' }])).status, 400);
  assert.deepEqual((await request(app).get(endpoint)).body.map((line) => line.description), ['Updated design', 'Hosting']);
  assert.deepEqual((await request(app).put(endpoint).send([])).body, []);
  assert.equal((await request(app).put('/v1/invoices/999/lines').send([])).status, 404);
});

test('an invoice can be created and updated together with its line items', async () => {
  const app = createTestApp();
  const lines = [{ description: 'Design', hours: 2, rate: 100, total: 200 }, { description: ' Hosting ', total: 50 }];

  const created = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2026-03-01', cost: 250, line_items: lines });
  assert.equal(created.status, 201);
  const saved = (await request(app).get(`/v1/invoices/${created.body.id}/lines`)).body;
  assert.deepEqual(saved.map((line) => [line.description, Number(line.total)]), [['Design', 200], ['Hosting', 50]]);

  const patched = await request(app).patch(`/v1/invoices/${created.body.id}`).send({ cost: 100, line_items: [{ description: 'Only', total: 100 }] });
  assert.equal(patched.status, 200);
  assert.deepEqual((await request(app).get(`/v1/invoices/${created.body.id}/lines`)).body.map((line) => line.description), ['Only']);

  // Lines alone are enough for a PATCH; an invoice that is left unchanged keeps its fields.
  const linesOnly = await request(app).patch(`/v1/invoices/${created.body.id}`).send({ line_items: [] });
  assert.equal(linesOnly.status, 200);
  assert.deepEqual((await request(app).get(`/v1/invoices/${created.body.id}/lines`)).body, []);
  assert.equal(Number(linesOnly.body.cost), 100);
});

test('invalid line items reject the whole invoice save', async () => {
  const app = createTestApp();
  const before = (await request(app).get('/v1/invoices')).body.length;

  const create = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2026-03-01', cost: 10, line_items: [{ hours: 'lots' }] });
  const notAnArray = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2026-03-01', cost: 10, line_items: 'x' });
  const patch = await request(app).patch('/v1/invoices/1').send({ cost: 1, line_items: [{ total: 'x' }] });

  assert.equal(create.status, 400);
  assert.equal(notAnArray.status, 400);
  assert.equal(patch.status, 400);
  assert.equal((await request(app).get('/v1/invoices')).body.length, before);
  assert.notEqual(Number((await request(app).get('/v1/invoices/1')).body.cost), 1);
});

test('emailing an invoice is a POST only, so a link or a read-only credential cannot send it', async () => {
  const app = createTestApp();
  const response = await request(app).get('/v1/invoices/1/email');
  assert.equal(response.status, 404);
  assert.equal((await request(app).get('/v1/invoices/1/email-sends')).status, 200);
});

test('an invoice marked paid without a paid date is dated today, and an existing date is kept', async () => {
  const app = createTestApp();
  const today = businessDate();
  const created = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2025-01-05', cost: 50, status: 'paid' });
  assert.equal(created.status, 201);
  assert.equal(created.body.paiddate, today);

  const draft = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2025-01-05', cost: 50, status: 'sent' });
  assert.equal(draft.body.paiddate ?? null, null);
  const marked = await request(app).patch(`/v1/invoices/${draft.body.id}`).send({ status: 'paid' });
  assert.equal(marked.body.paiddate, today);

  const dated = await request(app).patch(`/v1/invoices/${draft.body.id}`).send({ status: 'paid', paiddate: '2025-02-01' });
  assert.equal(dated.body.paiddate, '2025-02-01');
  const again = await request(app).patch(`/v1/invoices/${draft.body.id}`).send({ status: 'paid' });
  assert.equal(again.body.paiddate, '2025-02-01');
});

test('invoice line totals are stored in whole cents', async () => {
  const app = createTestApp();
  const response = await request(app).post('/v1/invoices').send({
    client_id: 1, date: '2025-01-05', cost: 50.01,
    line_items: [{ description: 'Work', hours: 0.5, rate: 33.33, total: 16.665 }, { description: 'More', total: 33.335 }]
  });
  assert.equal(response.status, 201);
  const lines = (await request(app).get(`/v1/invoices/${response.body.id}/lines`)).body;
  assert.deepEqual(lines.map((line) => Number(line.total)), [16.67, 33.34]);
});

test('a draft being sent goes out as an unpaid invoice, through the one delivery path', async () => {
  const store = createMemoryStore();
  await store.updateInvoice(1, { status: 'draft', paid: false });
  let pdf;
  const app = createTestApp({ store, sendInvoiceEmail: async ({ invoice, client, lines }) => {
    pdf = await createInvoicePdf({ invoice, client, lines });
    return { recipient: 'billing@acme.com' };
  } });

  assert.equal((await request(app).post('/v1/invoices/1/email')).status, 200);
  assert.equal((await request(app).get('/v1/invoices/1')).body.status, 'sent');
  const text = pdfText(pdf);
  assert.match(text, /Status: Unpaid/);
  assert.doesNotMatch(text, /draft/i);
});

// The text of a pdfkit document: its page streams are deflated, with the text as hex strings.
function pdfText(pdf) {
  const streams = [...pdf.toString('latin1').matchAll(/stream\n([\s\S]*?)\nendstream/g)];
  return streams.map(([, data]) => {
    try {
      return inflateSync(Buffer.from(data, 'latin1')).toString('latin1');
    } catch {
      return '';
    }
  }).join('').replace(/\[([^\]]*)\] TJ/g, (match, parts) => (
    [...parts.matchAll(/<([0-9a-f]*)>/g)].map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1')).join('')
  ));
}

test('invoice emails show the amount in the invoice currency', async () => {
  let message;
  await sendInvoiceEmail({
    invoice: { id: 10, client_id: 1, date: '2026-04-10', cost: 1250, currency: 'EUR' },
    client: { name: 'Bright Studio', people: [{ name: 'A', email: 'a@bright.example', include_on_invoices: true }] },
    lines: []
  }, { async sendMail(value) { message = value; } });
  assert.match(message.text, /Amount: €1,250\.00/);
});
