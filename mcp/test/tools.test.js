import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/server.js';
import { tools, toolsFor } from '../src/tools.js';

// An MCP client wired straight to the server, with a fake API that records what the tools ask of it.
async function connect({ scopes, reply = () => ({ status: 200, body: { ok: true } }) } = {}) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url: new URL(url), method: options.method, body: options.body === undefined ? undefined : JSON.parse(options.body) });
    const { status, body } = reply(requests.at(-1));
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  const server = createMcpServer({ apiUrl: 'https://api.example.test/v1', token: 'secret', scopes, fetchImpl });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, requests, close: () => client.close() };
}

const names = async (client) => (await client.listTools()).tools.map((tool) => tool.name);

test('every tool is named once, described, and annotated for what it does', () => {
  assert.equal(new Set(tools.map((tool) => tool.name)).size, tools.length);
  for (const tool of tools) {
    assert.match(tool.name, /^[a-z_]+$/);
    assert.ok(tool.description.length > 30, `${tool.name} needs a real description`);
    assert.ok(tool.title);
    assert.ok(['read', 'write'].includes(tool.access));
    // The annotation must agree with the access, or a client would auto-approve a write.
    assert.equal(tool.annotations.readOnlyHint, tool.access === 'read', tool.name);
    if (tool.access === 'write') assert.equal(typeof tool.annotations.destructiveHint, 'boolean', tool.name);
  }
  assert.ok(tools.filter((tool) => tool.access === 'read').every((tool) => tool.request({}).method === undefined), 'reads are GETs');
});

test('a full-access connection sees every tool, and a read-only one only the read tools', async () => {
  const full = await connect({ scopes: ['read', 'write'] });
  const fullNames = await names(full.client);
  assert.ok(tools.every((tool) => fullNames.includes(tool.name)));
  assert.equal(fullNames.length, tools.length);
  await full.close();

  const readOnly = await connect({ scopes: ['read'] });
  const readNames = await names(readOnly.client);
  assert.deepEqual(readNames.sort(), toolsFor(['read']).map((tool) => tool.name).sort());
  for (const write of ['log_time', 'update_client', 'update_invoice', 'email_invoice', 'create_expense']) assert.ok(!readNames.includes(write), write);
  await readOnly.close();

  // The stdio server cannot know the token's scopes, so it offers everything and lets the API decide.
  const unknown = await connect({});
  assert.equal((await names(unknown.client)).length, tools.length);
  await unknown.close();
});

test('there are tools for updating as well as creating', () => {
  const writes = tools.filter((tool) => tool.access === 'write').map((tool) => tool.name);
  for (const name of ['update_time_entry', 'update_client', 'update_vendor', 'update_expense', 'update_invoice', 'replace_invoice_lines', 'mark_invoice_paid']) {
    assert.ok(writes.includes(name), name);
  }
});

// Each row is a tool call and the single API request it must make.
const calls = [
  ['list_clients', {}, 'GET', '/v1/clients?page=1&page_size=25'],
  ['get_client', { id: 3 }, 'GET', '/v1/clients/3'],
  ['list_client_invoices', { client_id: 3 }, 'GET', '/v1/clients/3/invoices'],
  ['list_invoices', {}, 'GET', '/v1/invoices?page=1&page_size=25&recent=true'],
  ['list_invoices', { filter: 'all', page: 2 }, 'GET', '/v1/invoices?page=2&page_size=25'],
  ['list_invoices', { filter: 'future' }, 'GET', '/v1/invoices?page=1&page_size=25&future=true'],
  ['list_invoices', { status: 'paid' }, 'GET', '/v1/invoices?page=1&page_size=25&status=paid&recent=true'],
  ['get_invoice', { id: 9 }, 'GET', '/v1/invoices/9'],
  ['get_invoice_lines', { invoice_id: 9 }, 'GET', '/v1/invoices/9/lines'],
  ['list_time_entries', { client_id: 1, from: '2026-01-01', billable: false, archived: false }, 'GET', '/v1/time-entries?client_id=1&from=2026-01-01&billable=false&archived=false&page=1&page_size=25'],
  ['get_time_summary', {}, 'GET', '/v1/time-entries/summary'],
  ['get_time_summary', { client_id: 4 }, 'GET', '/v1/time-entries/summary?client_id=4'],
  ['list_expenses', {}, 'GET', '/v1/expenses?page=1&page_size=25'],
  ['list_expenses', { filter: 'future' }, 'GET', '/v1/expenses?page=1&page_size=25&future=true'],
  ['list_expenses', { vendor_id: 3 }, 'GET', '/v1/expenses?page=1&page_size=25&vendor_id=3'],
  ['get_expense', { id: 5 }, 'GET', '/v1/expenses/5'],
  ['list_vendors', { page_size: 100 }, 'GET', '/v1/vendors?page=1&page_size=100'],
  ['get_vendor', { id: 6 }, 'GET', '/v1/vendors/6'],
  ['list_years', {}, 'GET', '/v1/years'],
  ['get_year', { year: 2026 }, 'GET', '/v1/years/2026'],
  ['get_schedule_c', { year: 2026 }, 'GET', '/v1/years/2026/schedule-c'],
  ['get_invoice_payments', { invoice_id: 9 }, 'GET', '/v1/invoices/9/payments'],
  ['list_recurring_invoices', {}, 'GET', '/v1/recurring-invoices'],
  ['list_recurring_expenses', {}, 'GET', '/v1/recurring-expenses'],
  ['list_history', { entity_type: 'invoice', entity_id: 9 }, 'GET', '/v1/history?entity_type=invoice&entity_id=9&page=1&page_size=25'],
  ['get_dashboard', {}, 'GET', '/v1/dashboard'],
  ['search', { query: 'alpha' }, 'GET', '/v1/search?q=alpha'],
  ['log_time', { client_id: 1, minutes: 90, description: 'Wireframes' }, 'POST', '/v1/time-entries', { client_id: 1, minutes: 90, description: 'Wireframes' }],
  ['update_time_entry', { id: 7, minutes: 45, billable: false }, 'PATCH', '/v1/time-entries/7', { minutes: 45, billable: false }],
  ['create_client', { name: 'Acme', payment_terms: 'Net 30' }, 'POST', '/v1/clients', { name: 'Acme', payment_terms: 'Net 30' }],
  ['update_client', { id: 2, currentrate: 150, city: null }, 'PATCH', '/v1/clients/2', { currentrate: 150, city: null }],
  ['update_client', { id: 2, people: [{ name: 'Dana', email: 'dana@acme.example', include_on_invoices: true }, { name: 'Sam' }] }, 'PATCH', '/v1/clients/2', { people: [{ name: 'Dana', email: 'dana@acme.example', include_on_invoices: true }, { name: 'Sam' }] }],
  ['create_vendor', { name: 'Figma', category: 'Software' }, 'POST', '/v1/vendors', { name: 'Figma', category: 'Software' }],
  ['update_vendor', { id: 6, notes: null }, 'PATCH', '/v1/vendors/6', { notes: null }],
  ['create_expense', { name: 'Domain', vendor_id: 6, date: '2026-03-01', cost: 12.5 }, 'POST', '/v1/expenses', { name: 'Domain', vendor_id: 6, date: '2026-03-01', cost: 12.5 }],
  ['update_expense', { id: 5, cost: 20, account: 'Personal' }, 'PATCH', '/v1/expenses/5', { cost: 20, account: 'Personal' }],
  ['create_invoice', { client_id: 1, date: '2026-03-01', cost: 900, archive_time: true }, 'POST', '/v1/invoices', { client_id: 1, date: '2026-03-01', cost: 900, archive_time: true }],
  ['update_invoice', { id: 9, cost: 1000, scheduled_date: '', scheduled_time: '' }, 'PATCH', '/v1/invoices/9', { cost: 1000, scheduled_date: '', scheduled_time: '' }],
  ['replace_invoice_lines', { invoice_id: 9, lines: [{ description: 'Design', hours: 2, rate: 100, total: 200, hourly: true }] }, 'PUT', '/v1/invoices/9/lines', [{ description: 'Design', hours: 2, rate: 100, total: 200, hourly: true }]],
  ['mark_invoice_paid', { id: 9, paiddate: '2026-03-10', paymenttype: 'ACH' }, 'PATCH', '/v1/invoices/9', { status: 'paid', paiddate: '2026-03-10', paymenttype: 'ACH' }],
  ['mark_invoice_paid', { id: 9 }, 'PATCH', '/v1/invoices/9', { status: 'paid' }],
  ['set_recurring_invoice_active', { id: 4, active: false }, 'PATCH', '/v1/recurring-invoices/4', { active: false }],
  ['set_recurring_expense_active', { id: 5, active: true }, 'PATCH', '/v1/recurring-expenses/5', { active: true }],
  ['email_invoice', { id: 9 }, 'POST', '/v1/invoices/9/email', undefined]
];

for (const [name, args, method, path, body] of calls) {
  test(`${name} ${JSON.stringify(args)} makes one ${method} to ${path}`, async () => {
    const { client, requests, close } = await connect({ scopes: ['read', 'write'] });
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, JSON.stringify(result.content));
    assert.equal(requests.length, 1);
    const [made] = requests;
    assert.equal(made.method, method);
    assert.equal(`${made.url.pathname}${made.url.search}`, path);
    assert.deepEqual(made.body, body);
    assert.deepEqual(JSON.parse(result.content[0].text), { ok: true });
    await close();
  });
}

test('every tool is covered by a call above', () => {
  const covered = new Set(calls.map(([name]) => name));
  assert.deepEqual(tools.map((tool) => tool.name).filter((name) => !covered.has(name)), []);
});

test('bad input is refused before anything reaches the API', async () => {
  const { client, requests, close } = await connect({ scopes: ['read', 'write'] });
  for (const [name, args] of [
    ['log_time', { client_id: 1 }],
    ['log_time', { client_id: 1, minutes: 0 }],
    ['log_time', { client_id: 1, minutes: 30, date: 'yesterday' }],
    ['update_client', { id: 1, payment_terms: 'Net 45' }],
    ['create_expense', { name: 'x', vendor_id: 1, date: '2026-03-01', cost: 'a lot' }],
    ['get_client', { id: 0 }],
    ['search', { query: 'a' }],
    ['list_clients', { page_size: 500 }]
  ]) {
    const result = await client.callTool({ name, arguments: args }).catch((error) => ({ isError: true, content: [{ text: error.message }] }));
    assert.equal(result.isError, true, `${name} ${JSON.stringify(args)} should be refused`);
  }
  assert.equal(requests.length, 0);
  await close();
});

test('an API error comes back as a readable error, with a hint when the connection is read-only', async () => {
  const failing = await connect({ scopes: ['read', 'write'], reply: () => ({ status: 400, body: { error: 'Client not found' } }) });
  const failed = await failing.client.callTool({ name: 'log_time', arguments: { client_id: 99, minutes: 30 } });
  assert.equal(failed.isError, true);
  assert.equal(failed.content[0].text, 'Biz API error (HTTP 400): Client not found.');
  await failing.close();

  const readOnly = await connect({ scopes: ['read', 'write'], reply: () => ({ status: 403, body: { error: 'This credential only has read access', code: 'insufficient_scope' } }) });
  const refused = await readOnly.client.callTool({ name: 'update_client', arguments: { id: 1, currentrate: 5 } });
  assert.match(refused.content[0].text, /HTTP 403.*only has read access.*reconnect with write access/);
  await readOnly.close();
});

test('there is no generic way to call the API: only the curated tools are offered', async () => {
  for (const scopes of [['read'], ['read', 'write'], undefined]) {
    const { client, close } = await connect({ scopes });
    const listed = await names(client);
    assert.ok(!listed.some((name) => name.startsWith('biz_api_')), JSON.stringify(scopes));
    await close();
  }
});
