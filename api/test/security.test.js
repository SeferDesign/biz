import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, hashSessionToken, SESSION_TTL_SECONDS } from '../src/auth/session.js';
import { createApp } from '../src/routing/app.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, anonymous, request, createTestApp } from '../test-support/helpers.js';

test('API rate limiting returns retry metadata and excludes health and preflight requests', async () => {
  const app = createTestApp({ rateLimits: { api: { limit: 2 } } });
  assert.equal((await request(app).get('/v1/clients')).status, 200);
  assert.equal((await request(app).get('/v1/clients')).status, 200);
  const limited = await request(app).get('/v1/clients');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  assert.ok(limited.headers.ratelimit);
  assert.equal(limited.headers['x-powered-by'], undefined);
  assert.equal((await anonymous(app).get('/v1/health')).status, 200);
  assert.equal((await anonymous(app).options('/v1/clients')).status, 204);
});

test('authentication and password reset have separate stricter limits', async () => {
  const app = createTestApp({ rateLimits: { auth: { limit: 3 }, reset: { limit: 1 } } });
  assert.equal((await anonymous(app).post('/v1/auth/password-reset').send({})).status, 202);
  assert.equal((await anonymous(app).post('/v1/auth/password-reset').send({})).status, 429);
  assert.equal((await anonymous(app).post('/v1/auth/login').send({})).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/login').send({})).status, 429);
  assert.equal((await request(app).get('/v1/clients')).status, 200);
});

test('trusted proxies separate clients by IP while untrusted forwarded headers cannot bypass limits', async () => {
  const trusted = createTestApp({ trustProxy: 'loopback', rateLimits: { api: { limit: 1 } } });
  assert.equal((await anonymous(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.1')).status, 401);
  assert.equal((await anonymous(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.1')).status, 429);
  assert.equal((await anonymous(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.2')).status, 401);
  // Say so explicitly: the default reads TRUST_PROXY, which the dev container sets.
  const untrusted = createTestApp({ trustProxy: false, rateLimits: { api: { limit: 1 } } });
  assert.equal((await anonymous(untrusted).get('/v1/clients')).status, 401);
  assert.equal((await anonymous(untrusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.3')).status, 429);
});

test('verified users have separate limits behind a shared proxy and sessions share their user limit', async () => {
  const store = createMemoryStore();
  store.users.push({ id: 1, email: 'one@example.com' }, { id: 2, email: 'two@example.com' });
  const tokens = [createSessionToken(), createSessionToken(), createSessionToken()];
  for (const [index, token] of tokens.entries()) {
    await store.createUserSession(index === 2 ? 2 : 1, hashSessionToken(token), SESSION_TTL_SECONDS);
  }
  const app = createTestApp({ store, rateLimits: { api: { limit: 1 } } });
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${tokens[0]}`)).status, 200);
  assert.equal((await anonymous(app).get('/v1/clients').set('Cookie', `biz_session=${tokens[1]}`)).status, 429);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${tokens[2]}`)).status, 200);
  assert.equal((await anonymous(app).get('/v1/clients').set('Authorization', `Bearer ${createSessionToken()}`)).status, 401);
  assert.equal((await anonymous(app).get('/v1/clients').set('Authorization', `Bearer ${createSessionToken()}`)).status, 429);
  assert.equal((await request(app).get('/v1/clients')).status, 200);
});

test('cookie-authenticated writes reject untrusted or missing origins but bearer clients still work', async () => {
  const store = createMemoryStore();
  const user = { id: 1, email: 'user@example.com' };
  const token = createSessionToken();
  store.users.push(user);
  await store.createUserSession(user.id, hashSessionToken(token), SESSION_TTL_SECONDS);
  const app = createTestApp({ store, corsAllowedOrigins: ['https://web.example'] });
  const cookie = `biz_session=${token}`;
  assert.equal((await anonymous(app).patch('/v1/clients/1').set('Cookie', cookie).set('Origin', 'https://evil.example').send({ name: 'Blocked' })).status, 403);
  assert.equal((await anonymous(app).patch('/v1/clients/1').set('Cookie', cookie).send({ name: 'Blocked' })).status, 403);
  assert.equal((await anonymous(app).post('/v1/auth/login').set('Origin', 'https://evil.example').send({})).status, 403);
  assert.equal((await anonymous(app).patch('/v1/clients/1').set('Cookie', cookie).set('Authorization', 'Basic invalid').set('Origin', 'https://evil.example').send({ name: 'Blocked' })).status, 403);
  assert.equal((await request(app).patch('/v1/clients/1').send({ name: 'Allowed' })).status, 200);
  const allowed = await anonymous(app).patch('/v1/clients/1').set('Cookie', cookie).set('Origin', 'https://web.example').send({ name: 'Allowed' });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers['access-control-allow-origin'], 'https://web.example');
  assert.equal((await anonymous(app).patch('/v1/clients/1').set('Cookie', cookie).set('Host', 'api.example').set('Origin', 'http://api.example').send({ name: 'Allowed' })).status, 200);
});

test('API security headers and parser errors do not expose internal details or query tokens', async () => {
  const app = createTestApp();
  const health = await anonymous(app).get('/v1/health');
  assert.equal(health.headers['x-content-type-options'], 'nosniff');
  assert.equal(health.headers['referrer-policy'], 'no-referrer');
  assert.equal(health.headers['cache-control'], 'no-store');
  const malformed = await request(app).post('/v1/clients').set('Content-Type', 'application/json').send('{');
  assert.equal(malformed.status, 400);
  assert.deepEqual(malformed.body, { error: 'Invalid JSON body' });
  const oversized = await request(app).post('/v1/clients').send({ name: 'x'.repeat(110_000) });
  assert.equal(oversized.status, 413);
  assert.deepEqual(oversized.body, { error: 'Request body is too large' });
  const missing = await request(app).get('/v1/missing?access_token=private');
  assert.equal(missing.status, 404);
  assert.equal(JSON.stringify(missing.body).includes('private'), false);
});

test('all API endpoints are exposed under /v1', async () => {
  const app = createTestApp();

  assert.equal((await request(app).get('/v1/health')).status, 200);
  assert.equal((await anonymous(app).get('/v1/openapi.json')).status, 200);
  assert.equal((await anonymous(app).get('/v1/docs/')).status, 200);
  assert.equal((await request(app).get('/health')).status, 404);
  assert.equal((await request(app).get('/clients')).status, 404);
  assert.equal((await request(app).get('/expenses')).status, 404);
});

test('Swagger is unavailable outside local builds while API routes remain authenticated', async () => {
  const app = createTestApp({ buildEnv: 'prod' });

  assert.equal((await anonymous(app).get('/v1/openapi.json')).status, 401);
  assert.equal((await anonymous(app).get('/v1/docs/')).status, 401);
  assert.equal((await request(app).get('/v1/openapi.json')).status, 404);
  assert.equal((await request(app).get('/v1/docs/')).status, 404);
  assert.equal((await anonymous(app).get('/v1/invoices')).status, 401);
  assert.equal((await request(app).get('/v1/invoices')).status, 200);
});

test('API authentication protects resources while preserving public and access-token routes', async () => {
  const store = createMemoryStore();
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const client = await store.getClient(1);
  const invoice = await store.getInvoice(1);
  client.access_token = 'client-link-token';
  Object.assign(invoice, { access_token: 'invoice-link-token', status: 'sent' });

  assert.equal((await anonymous(app).get('/v1/health')).status, 200);
  assert.equal((await anonymous(app).get('/v1/invoices')).status, 401);
  assert.equal((await anonymous(app).get('/v1/invoices').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 200);
  assert.equal((await anonymous(app).get('/v1/clients/1?access_token=client-link-token')).status, 200);
  assert.equal((await anonymous(app).get('/v1/clients/1?access_token=wrong-token')).status, 401);
  assert.equal((await anonymous(app).get('/v1/clients/1/invoices?access_token=client-link-token')).status, 200);
  assert.equal((await anonymous(app).get('/v1/clients?access_token=client-link-token')).status, 401);
  assert.equal((await anonymous(app).post('/v1/clients?access_token=client-link-token').send({ name: 'Blocked' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/clients/1/access-token?access_token=client-link-token')).status, 401);
  assert.equal((await anonymous(app).get('/v1/invoices/1?access_token=invoice-link-token')).status, 200);
  assert.equal((await anonymous(app).get('/v1/invoices/3?access_token=client-link-token')).status, 200);
  assert.equal((await anonymous(app).get('/v1/invoices/2?access_token=client-link-token')).status, 401);
  assert.equal((await anonymous(app).get('/v1/invoices/1/lines?access_token=invoice-link-token')).status, 200);
  assert.equal((await anonymous(app).get('/v1/invoices/1/email?access_token=invoice-link-token')).status, 401);
  assert.equal((await anonymous(app).post('/v1/invoices/1/access-token?access_token=invoice-link-token')).status, 401);

  client.stripe_customer_id = 'cus_private';
  client.currentrate = 150;
  client.payment_terms = 'Net 60';
  const publicInvoice = (await anonymous(app).get('/v1/invoices/1?access_token=invoice-link-token')).body;
  assert.equal(publicInvoice.client.name, 'Acme Inc.');
  assert.equal(publicInvoice.client.payment_terms, 'Net 60');
  assert.equal(publicInvoice.status, 'due');
  assert.equal(publicInvoice.access_token, undefined);
  assert.equal(publicInvoice.client_id, undefined);
  const publicClient = (await anonymous(app).get('/v1/clients/1?access_token=client-link-token')).body;
  assert.equal(publicClient.name, 'Acme Inc.');
  assert.equal(publicClient.payment_terms, 'Net 60');
  assert.equal(publicClient.stripe_customer_id, undefined);
  assert.equal(publicClient.currentrate, undefined);
  assert.equal(publicClient.access_token, undefined);
  const adminInvoice = (await anonymous(app).get('/v1/invoices/1').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).body;
  assert.equal(adminInvoice.access_token, 'invoice-link-token');
  const created = await anonymous(app).post('/v1/invoices/2/access-token').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`);
  assert.equal(created.body.access_token, 'invoice-token-2');
  assert.equal((await anonymous(app).post('/v1/invoices/999/access-token').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 404);
  const clientLink = await anonymous(app).post('/v1/clients/1/access-token').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`);
  assert.equal(clientLink.body.access_token, 'client-link-token');
  assert.equal((await anonymous(app).post('/v1/clients/999/access-token').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 404);
  invoice.status = 'draft';
  const publicInvoices = await anonymous(app).get('/v1/clients/1/invoices?access_token=client-link-token');
  assert.deepEqual(publicInvoices.body.map((invoice) => invoice.id), [3]);
  assert.equal(publicInvoices.body[0].access_token, undefined);
});

test('remote MCP endpoint requires authentication and lists tools in production builds', async () => {
  const app = createTestApp({ buildEnv: 'prod' });
  const message = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  const accept = 'application/json, text/event-stream';

  assert.equal((await anonymous(app).post('/v1/mcp').set('Accept', accept).send(message)).status, 401);

  const listed = await anonymous(app)
    .post('/v1/mcp')
    .set('Accept', accept)
    .set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)
    .send(message);
  assert.equal(listed.status, 200);
  const fullNames = listed.body.result.tools.map((tool) => tool.name);
  for (const name of ['list_clients', 'log_time', 'update_client']) assert.ok(fullNames.includes(name), name);
  assert.ok(!fullNames.some((name) => name.startsWith('biz_api_')));
});

test('the remote MCP endpoint only lists the read tools for a read-only API key or OAuth token', async () => {
  const store = createMemoryStore();
  store.users.push({ id: 1, email: 'owner@example.com' });
  await store.createApiKey(1, { label: 'Reader', key: 'read-only-key', scope: 'read' });
  await store.createApiKey(1, { label: 'Writer', key: 'full-key', scope: 'read write' });
  const app = createTestApp({ store });
  const list = async (token) => (await anonymous(app).post('/v1/mcp')
    .set('Accept', 'application/json, text/event-stream').set('Authorization', `Bearer ${token}`)
    .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })).body.result.tools.map((tool) => tool.name);

  const readOnly = await list('read-only-key');
  assert.ok(readOnly.includes('list_clients') && readOnly.includes('search'));
  for (const name of ['log_time', 'update_client', 'update_invoice', 'email_invoice', 'create_expense']) assert.ok(!readOnly.includes(name), name);
  const full = await list('full-key');
  for (const name of ['log_time', 'update_client', 'update_invoice', 'mark_invoice_paid']) assert.ok(full.includes(name), name);
});

test('record links do not open, or take payment for, a draft invoice', async () => {
  const store = createMemoryStore();
  const app = createTestApp({ store });
  const invoice = await store.getInvoice(1);
  Object.assign(invoice, { access_token: 'invoice-link-token', status: 'draft', paid: false });
  Object.assign(await store.getClient(invoice.client_id), { access_token: 'client-link-token' });

  for (const token of ['invoice-link-token', 'client-link-token']) {
    for (const path of ['', '/lines', '/pdf', '/payment-options']) {
      assert.equal((await anonymous(app).get(`/v1/invoices/1${path}?access_token=${token}`)).status, 401, `${token} ${path}`);
    }
    assert.equal((await anonymous(app).post(`/v1/invoices/1/checkout?access_token=${token}`).send({})).status, 401);
  }
  assert.equal((await request(app).get('/v1/invoices/1')).status, 200);
  invoice.status = 'sent';
  assert.equal((await anonymous(app).get('/v1/invoices/1?access_token=client-link-token')).status, 200);
});
