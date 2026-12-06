import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import supertest from 'supertest';
import bcrypt from 'bcryptjs';
import Stripe from 'stripe';
import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { companyInfo } from '@seferbiz/company';
import { createSessionToken, generateTotpCode, hashSessionToken, SESSION_TTL_SECONDS, validOtpTimestep } from '../src/auth/session.js';
import { seedUser } from '../src/db/seed.js';
import { createApp } from '../src/routing/app.js';
import { toCsv } from '../src/routing/shared/csv.js';
import { sendInvoiceEmail } from '../src/email/invoice-mailer.js';
import { sendPaymentNotification } from '../src/email/payment-notification-mailer.js';
import { businessDate } from '../src/date.js';
import { createMemoryStore } from '../test-support/memory-store.js';

const TEST_API_ACCESS_TOKEN = 'test-api-token';

function encryptOtpSecret(secret, encryptionKey) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(encryptionKey, salt, 2000, 32, 'sha1');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return {
    encrypted_otp_secret: encrypted.toString('base64'),
    encrypted_otp_secret_iv: iv.toString('base64'),
    encrypted_otp_secret_salt: salt.toString('base64')
  };
}

function request(app) {
  const agent = supertest(app);
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const original = agent[method].bind(agent);
    agent[method] = (...args) => original(...args).set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`);
  }
  return agent;
}

function createTestApp(options = {}) {
  return createApp({ store: createMemoryStore(), apiAccessToken: TEST_API_ACCESS_TOKEN, buildEnv: 'local', ...options });
}

test('API rate limiting returns retry metadata and excludes health and preflight requests', async () => {
  const app = createTestApp({ rateLimits: { api: { limit: 2 } } });
  assert.equal((await request(app).get('/v1/clients')).status, 200);
  assert.equal((await request(app).get('/v1/clients')).status, 200);
  const limited = await request(app).get('/v1/clients');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  assert.ok(limited.headers.ratelimit);
  assert.equal(limited.headers['x-powered-by'], undefined);
  assert.equal((await supertest(app).get('/v1/health')).status, 200);
  assert.equal((await supertest(app).options('/v1/clients')).status, 204);
});

test('authentication and password reset have separate stricter limits', async () => {
  const app = createTestApp({ rateLimits: { auth: { limit: 3 }, reset: { limit: 1 } } });
  assert.equal((await supertest(app).post('/v1/auth/password-reset').send({})).status, 202);
  assert.equal((await supertest(app).post('/v1/auth/password-reset').send({})).status, 429);
  assert.equal((await supertest(app).post('/v1/auth/login').send({})).status, 401);
  assert.equal((await supertest(app).post('/v1/auth/login').send({})).status, 429);
  assert.equal((await request(app).get('/v1/clients')).status, 200);
});

test('trusted proxies separate clients by IP while untrusted forwarded headers cannot bypass limits', async () => {
  const trusted = createTestApp({ trustProxy: 'loopback', rateLimits: { api: { limit: 1 } } });
  assert.equal((await supertest(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.1')).status, 401);
  assert.equal((await supertest(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.1')).status, 429);
  assert.equal((await supertest(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.2')).status, 401);
  // Say so explicitly: the default reads TRUST_PROXY, which the dev container sets.
  const untrusted = createTestApp({ trustProxy: false, rateLimits: { api: { limit: 1 } } });
  assert.equal((await supertest(untrusted).get('/v1/clients')).status, 401);
  assert.equal((await supertest(untrusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.3')).status, 429);
});

test('verified users have separate limits behind a shared proxy and sessions share their user limit', async () => {
  const store = createMemoryStore();
  store.users.push({ id: 1, email: 'one@example.com' }, { id: 2, email: 'two@example.com' });
  const tokens = [createSessionToken(), createSessionToken(), createSessionToken()];
  for (const [index, token] of tokens.entries()) {
    await store.createUserSession(index === 2 ? 2 : 1, hashSessionToken(token), SESSION_TTL_SECONDS);
  }
  const app = createTestApp({ store, rateLimits: { api: { limit: 1 } } });
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', `Bearer ${tokens[0]}`)).status, 200);
  assert.equal((await supertest(app).get('/v1/clients').set('Cookie', `biz_session=${tokens[1]}`)).status, 429);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', `Bearer ${tokens[2]}`)).status, 200);
  assert.equal((await supertest(app).get('/v1/clients').set('Authorization', `Bearer ${createSessionToken()}`)).status, 401);
  assert.equal((await supertest(app).get('/v1/clients').set('Authorization', `Bearer ${createSessionToken()}`)).status, 429);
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
  assert.equal((await supertest(app).patch('/v1/clients/1').set('Cookie', cookie).set('Origin', 'https://evil.example').send({ name: 'Blocked' })).status, 403);
  assert.equal((await supertest(app).patch('/v1/clients/1').set('Cookie', cookie).send({ name: 'Blocked' })).status, 403);
  assert.equal((await supertest(app).post('/v1/auth/login').set('Origin', 'https://evil.example').send({})).status, 403);
  assert.equal((await supertest(app).patch('/v1/clients/1').set('Cookie', cookie).set('Authorization', 'Basic invalid').set('Origin', 'https://evil.example').send({ name: 'Blocked' })).status, 403);
  assert.equal((await request(app).patch('/v1/clients/1').send({ name: 'Allowed' })).status, 200);
  const allowed = await supertest(app).patch('/v1/clients/1').set('Cookie', cookie).set('Origin', 'https://web.example').send({ name: 'Allowed' });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers['access-control-allow-origin'], 'https://web.example');
  assert.equal((await supertest(app).patch('/v1/clients/1').set('Cookie', cookie).set('Host', 'api.example').set('Origin', 'http://api.example').send({ name: 'Allowed' })).status, 200);
});

test('API security headers and parser errors do not expose internal details or query tokens', async () => {
  const app = createTestApp();
  const health = await supertest(app).get('/v1/health');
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
  assert.equal((await supertest(app).get('/v1/openapi.json')).status, 200);
  assert.equal((await supertest(app).get('/v1/docs/')).status, 200);
  assert.equal((await request(app).get('/health')).status, 404);
  assert.equal((await request(app).get('/clients')).status, 404);
  assert.equal((await request(app).get('/expenses')).status, 404);
});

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

test('backup status reports persisted host backup metadata without exposing its file path', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'biz-backup-status-'));
  const statusFile = join(directory, 'status.json');
  try {
    await writeFile(statusFile, JSON.stringify({
      state: 'failed',
      last_attempt_at: '2026-10-30T08:03:00Z',
      last_successful_at: '2026-10-29T08:04:00Z',
      last_successful_key: 'mysql/biz-2026-10-29T080400Z.sql.gz',
      last_error: 'Backup command failed (exit status 2)',
      private_field: '/private/host/path'
    }));
    const app = createTestApp({ backupStatusFile: statusFile });
    const result = await request(app).get('/v1/system/backup-status');

    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      configured: true,
      state: 'failed',
      last_attempt_at: '2026-10-30T08:03:00Z',
      last_successful_at: '2026-10-29T08:04:00Z',
      last_successful_key: 'mysql/biz-2026-10-29T080400Z.sql.gz',
      last_error: 'Backup command failed (exit status 2)'
    });
    assert.equal((await readFile(statusFile, 'utf8')).includes('/private/host/path'), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('backup status distinguishes local unconfigured and first-deploy pending states', async () => {
  const unconfigured = await request(createTestApp()).get('/v1/system/backup-status');
  assert.deepEqual(unconfigured.body, { configured: false, state: 'unavailable' });

  const pending = await request(createTestApp({ backupStatusFile: '/missing/biz-backup-status.json' }))
    .get('/v1/system/backup-status');
  assert.deepEqual(pending.body, { configured: true, state: 'pending' });
});

test('manual backup requests are authenticated, queued once, and rejected while running', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'biz-backup-trigger-'));
  const statusFile = join(directory, 'status.json');
  const triggerFile = join(directory, 'request');
  try {
    await writeFile(statusFile, JSON.stringify({ state: 'running' }));
    const app = createTestApp({ backupStatusFile: statusFile, backupTriggerFile: triggerFile });

    assert.equal((await supertest(app).post('/v1/system/backup')).status, 401);
    assert.equal((await request(app).post('/v1/system/backup')).status, 409);

    await writeFile(statusFile, JSON.stringify({ state: 'success' }));
    const queued = await request(app).post('/v1/system/backup');
    assert.equal(queued.status, 202);
    assert.deepEqual(queued.body, { state: 'queued' });
    assert.match(await readFile(triggerFile, 'utf8'), /^\d{4}-\d{2}-\d{2}T/);
    assert.equal((await request(app).post('/v1/system/backup')).status, 409);

    const unconfigured = await request(createTestApp()).post('/v1/system/backup');
    assert.equal(unconfigured.status, 503);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Swagger is unavailable outside local builds while API routes remain authenticated', async () => {
  const app = createTestApp({ buildEnv: 'prod' });

  assert.equal((await supertest(app).get('/v1/openapi.json')).status, 401);
  assert.equal((await supertest(app).get('/v1/docs/')).status, 401);
  assert.equal((await request(app).get('/v1/openapi.json')).status, 404);
  assert.equal((await request(app).get('/v1/docs/')).status, 404);
  assert.equal((await supertest(app).get('/v1/invoices')).status, 401);
  assert.equal((await request(app).get('/v1/invoices')).status, 200);
});

test('API authentication protects resources while preserving public and access-token routes', async () => {
  const store = createMemoryStore();
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const client = await store.getClient(1);
  const invoice = await store.getInvoice(1);
  client.access_token = 'client-link-token';
  invoice.access_token = 'invoice-link-token';

  assert.equal((await supertest(app).get('/v1/health')).status, 200);
  assert.equal((await supertest(app).get('/v1/invoices')).status, 401);
  assert.equal((await supertest(app).get('/v1/invoices').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 200);
  assert.equal((await supertest(app).get('/v1/clients/1?access_token=client-link-token')).status, 200);
  assert.equal((await supertest(app).get('/v1/clients/1?access_token=wrong-token')).status, 401);
  assert.equal((await supertest(app).get('/v1/clients/1/invoices?access_token=client-link-token')).status, 200);
  assert.equal((await supertest(app).get('/v1/clients?access_token=client-link-token')).status, 401);
  assert.equal((await supertest(app).post('/v1/clients?access_token=client-link-token').send({ name: 'Blocked' })).status, 401);
  assert.equal((await supertest(app).post('/v1/clients/1/access-token?access_token=client-link-token')).status, 401);
  assert.equal((await supertest(app).get('/v1/invoices/1?access_token=invoice-link-token')).status, 200);
  assert.equal((await supertest(app).get('/v1/invoices/3?access_token=client-link-token')).status, 200);
  assert.equal((await supertest(app).get('/v1/invoices/2?access_token=client-link-token')).status, 401);
  assert.equal((await supertest(app).get('/v1/invoices/1/lines?access_token=invoice-link-token')).status, 200);
  assert.equal((await supertest(app).get('/v1/invoices/1/email?access_token=invoice-link-token')).status, 401);
  assert.equal((await supertest(app).post('/v1/invoices/1/access-token?access_token=invoice-link-token')).status, 401);

  client.stripe_customer_id = 'cus_private';
  client.currentrate = 150;
  client.payment_terms = 'Net 60';
  const publicInvoice = (await supertest(app).get('/v1/invoices/1?access_token=invoice-link-token')).body;
  assert.equal(publicInvoice.client.name, 'Acme Inc.');
  assert.equal(publicInvoice.client.payment_terms, 'Net 60');
  assert.equal(publicInvoice.status, 'due');
  assert.equal(publicInvoice.access_token, undefined);
  assert.equal(publicInvoice.client_id, undefined);
  const publicClient = (await supertest(app).get('/v1/clients/1?access_token=client-link-token')).body;
  assert.equal(publicClient.name, 'Acme Inc.');
  assert.equal(publicClient.payment_terms, 'Net 60');
  assert.equal(publicClient.stripe_customer_id, undefined);
  assert.equal(publicClient.currentrate, undefined);
  assert.equal(publicClient.access_token, undefined);
  const adminInvoice = (await supertest(app).get('/v1/invoices/1').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).body;
  assert.equal(adminInvoice.access_token, 'invoice-link-token');
  const created = await supertest(app).post('/v1/invoices/2/access-token').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`);
  assert.equal(created.body.access_token, 'invoice-token-2');
  assert.equal((await supertest(app).post('/v1/invoices/999/access-token').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 404);
  const clientLink = await supertest(app).post('/v1/clients/1/access-token').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`);
  assert.equal(clientLink.body.access_token, 'client-link-token');
  assert.equal((await supertest(app).post('/v1/clients/999/access-token').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 404);
  const publicInvoices = await supertest(app).get('/v1/clients/1/invoices?access_token=client-link-token');
  assert.deepEqual(publicInvoices.body.map((invoice) => invoice.id), [3]);
  assert.equal(publicInvoices.body[0].access_token, undefined);
});

test('database API keys can authenticate requests and update last_used_at', async () => {
  const store = createMemoryStore();
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const user = {
    id: 70,
    email: 'apikey@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  await store.createApiKey(user.id, { label: 'CLI', key: 'managed-key-1' });

  const denied = await supertest(app).get('/v1/invoices').set('Authorization', 'Bearer wrong-key');
  assert.equal(denied.status, 401);

  const allowed = await supertest(app).get('/v1/invoices').set('Authorization', 'Bearer managed-key-1');
  assert.equal(allowed.status, 200);

  const [stored] = await store.getApiKeysByUser(user.id);
  assert.equal(Boolean(stored.last_used_at), true);
});

test('signed-in users can create, update, list, and delete API keys', async () => {
  const store = createMemoryStore();
  const user = {
    id: 71,
    email: 'owner-api-keys@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });

  const login = await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${login.body.access_token}`;

  assert.equal((await supertest(app).get('/v1/auth/api-keys')).status, 401);
  const created = await supertest(app).post('/v1/auth/api-keys').set('Authorization', authorization).send({
    label: 'Integration Key',
    key: 'integration-key-1'
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.label, 'Integration Key');
  assert.equal(created.body.key, 'integration-key-1');
  assert.equal(created.body.last_used_at, null);

  const duplicate = await supertest(app).post('/v1/auth/api-keys').set('Authorization', authorization).send({
    label: 'Duplicate',
    key: 'integration-key-1'
  });
  assert.equal(duplicate.status, 409);

  const listed = await supertest(app).get('/v1/auth/api-keys').set('Authorization', authorization);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.length, 1);

  const updated = await supertest(app)
    .patch(`/v1/auth/api-keys/${created.body.id}`)
    .set('Authorization', authorization)
    .send({ label: 'Production Key', key: 'integration-key-2' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.label, 'Production Key');
  assert.equal(updated.body.key, 'integration-key-2');

  assert.equal((await supertest(app).get('/v1/invoices').set('Authorization', 'Bearer integration-key-1')).status, 401);
  assert.equal((await supertest(app).get('/v1/invoices').set('Authorization', 'Bearer integration-key-2')).status, 200);

  const removed = await supertest(app)
    .delete(`/v1/auth/api-keys/${created.body.id}`)
    .set('Authorization', authorization);
  assert.equal(removed.status, 204);
  assert.equal((await supertest(app).get('/v1/auth/api-keys').set('Authorization', authorization)).body.length, 0);
});

test('session tokens are high-entropy opaque values and only their hashes are persisted', () => {
  const first = createSessionToken();
  const second = createSessionToken();

  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, second);
  assert.match(hashSessionToken(first), /^[a-f0-9]{64}$/);
  assert.notEqual(hashSessionToken(first), first);
  assert.equal(hashSessionToken('not-a-session-token'), null);
});

test('user sessions can be listed and individually revoked, and logout revokes the current session', async () => {
  const store = createMemoryStore();
  const firstUser = {
    id: 72,
    email: 'session-owner@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  const secondUser = {
    id: 73,
    email: 'other-session-owner@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(firstUser, secondUser);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const firstLogin = await supertest(app).post('/v1/auth/login').send({ email: firstUser.email, password: 'example123' });
  const secondLogin = await supertest(app).post('/v1/auth/login').send({ email: firstUser.email, password: 'example123' });
  const otherLogin = await supertest(app).post('/v1/auth/login').send({ email: secondUser.email, password: 'example123' });
  const firstAuth = `Bearer ${firstLogin.body.access_token}`;
  const secondAuth = `Bearer ${secondLogin.body.access_token}`;
  const otherAuth = `Bearer ${otherLogin.body.access_token}`;

  assert.equal((await supertest(app).post('/v1/auth/logout')
    .set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 401);

  const listed = await supertest(app).get('/v1/auth/sessions').set('Authorization', firstAuth);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.length, 2);
  const currentSession = listed.body.find((session) => session.current);
  const otherSession = listed.body.find((session) => !session.current);
  assert.ok(currentSession);
  assert.ok(otherSession);

  assert.equal((await supertest(app).delete(`/v1/auth/sessions/${currentSession.id}`).set('Authorization', otherAuth)).status, 404);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 200);

  assert.equal((await supertest(app).delete(`/v1/auth/sessions/${otherSession.id}`).set('Authorization', firstAuth)).status, 204);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', secondAuth)).status, 401);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 200);

  assert.equal((await supertest(app).post('/v1/auth/logout').set('Authorization', firstAuth)).status, 204);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 401);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', otherAuth)).status, 200);
});

test('legacy user credentials establish expiring API sessions and enforce OTP replay protection', async () => {
  const store = createMemoryStore();
  const apiAccessToken = TEST_API_ACCESS_TOKEN;
  const otpKey = 'legacy-otp-encryption-key-for-test';
  const user = {
    id: 7,
    email: 'owner@example.test',
    encrypted_password: await bcrypt.hash('correct horse', 4),
    otp_required_for_login: true,
    consumed_timestep: null,
    ...encryptOtpSecret('JBSWY3DPEHPK3PXP', otpKey)
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken, otpSecretEncryptionKey: otpKey });

  assert.equal((await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'incorrect', otp_attempt: '000000' })).status, 401);
  assert.equal((await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse' })).status, 401);

  const otp = generateTotpCode('JBSWY3DPEHPK3PXP');
  const login = await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse', otp_attempt: otp });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.id, user.id);
  const sessionCookie = login.headers['set-cookie'].find((cookie) => cookie.startsWith('biz_session='));
  assert.match(sessionCookie, /Max-Age=2592000;/);
  assert.match(sessionCookie, /HttpOnly/);
  const restartedApp = createApp({ store, apiAccessToken, otpSecretEncryptionKey: otpKey });
  assert.equal((await supertest(restartedApp).get('/v1/auth/session').set('Cookie', sessionCookie.split(';')[0])).status, 200);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', `Bearer ${login.body.access_token}`)).status, 200);
  assert.equal((await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse', otp_attempt: otp })).status, 401);
});

test('seedUser creates the requested bcrypt account without replacing an existing account', async () => {
  const inserts = [];
  const database = {
    async execute(query, values) {
      inserts.push({ query, values });
    }
  };

  assert.equal(await seedUser(database), true);
  assert.equal(inserts.length, 1);
  assert.match(inserts[0].query, /ON DUPLICATE KEY UPDATE id = id/);
  assert.equal(inserts[0].values[0], 'rob@seferdesign.com');
  assert.equal(await bcrypt.compare('example123', inserts[0].values[1]), true);
});

test('web-managed OTP can be set up, enabled, required at login, and disabled', async () => {
  const store = createMemoryStore();
  const otpKey = 'web-otp-encryption-test-key';
  const user = {
    id: 8,
    email: 'rob@seferdesign.com',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false,
    consumed_timestep: null
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN, otpSecretEncryptionKey: otpKey });
  assert.equal((await supertest(app).get('/v1/auth/security')).status, 401);
  assert.equal((await supertest(app).post('/v1/auth/otp/setup').send({})).status, 401);
  const login = await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const session = `Bearer ${login.body.access_token}`;

  const initial = await supertest(app).get('/v1/auth/security').set('Authorization', session);
  assert.deepEqual(initial.body, { otp_enabled: false, otp_configured: false, passkeys: [] });
  const setup = await supertest(app).post('/v1/auth/otp/setup').set('Authorization', session);
  assert.equal(setup.status, 200);
  assert.match(setup.body.secret, /^[A-Z2-7]{32}$/);
  assert.match(setup.body.otpauth_uri, /^otpauth:\/\/totp\//);

  const code = generateTotpCode(setup.body.secret);
  const enabled = await supertest(app).post('/v1/auth/otp/enable').set('Authorization', session).send({ otp_attempt: code });
  assert.deepEqual(enabled.body, { otp_enabled: true, otp_configured: true, passkeys: [] });
  assert.equal((await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' })).status, 401);
  assert.equal((await supertest(app).post('/v1/auth/otp/disable').set('Authorization', session).send({ otp_attempt: '000000' })).status, 401);

  user.consumed_timestep = Math.floor(Date.now() / 30_000) - 1;
  assert.notEqual(validOtpTimestep(await store.getUserOtpSettings(user.id), generateTotpCode(setup.body.secret), otpKey), null);
  const disabled = await supertest(app).post('/v1/auth/otp/disable').set('Authorization', session)
    .send({ otp_attempt: generateTotpCode(setup.body.secret) });
  assert.deepEqual(disabled.body, { otp_enabled: false, otp_configured: false, passkeys: [] });
});

test('passkeys can be registered, used for passwordless sign-in, and removed', async () => {
  const store = createMemoryStore();
  const user = {
    id: 81,
    email: 'passkey@example.test',
    first_name: 'Passkey',
    last_name: 'Owner',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  let registrationOptions;
  const webAuthn = {
    async generateRegistrationOptions(options) {
      registrationOptions = options;
      return { challenge: 'registration-challenge', rpID: options.rpID };
    },
    async generateAuthenticationOptions(options) {
      assert.deepEqual(options, { rpID: 'biz.example', userVerification: 'required' });
      return { challenge: 'authentication-challenge', rpID: options.rpID };
    },
    async verifyRegistrationResponse(options) {
      assert.equal(options.expectedOrigin, 'https://biz.example');
      assert.equal(options.expectedRPID, 'biz.example');
      return options.response.challenge === options.expectedChallenge
        ? {
          verified: true,
          registrationInfo: {
            credential: { id: options.response.id, publicKey: Buffer.from('public-key'), counter: 0 }
          }
        }
        : { verified: false };
    },
    async verifyAuthenticationResponse(options) {
      assert.equal(options.expectedOrigin, 'https://biz.example');
      assert.equal(options.expectedRPID, 'biz.example');
      assert.equal(options.credential.counter, 0);
      return {
        verified: options.response.challenge === options.expectedChallenge,
        authenticationInfo: { newCounter: 1 }
      };
    }
  };
  const app = createApp({
    store,
    apiAccessToken: TEST_API_ACCESS_TOKEN,
    publicAppUrl: 'https://biz.example',
    webAuthn
  });
  assert.equal((await supertest(app).post('/v1/auth/passkeys/registration/options')).status, 401);

  const passwordLogin = await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${passwordLogin.body.access_token}`;
  const registration = await supertest(app).post('/v1/auth/passkeys/registration/options').set('Authorization', authorization);
  assert.equal(registration.status, 200);
  assert.equal(registration.body.publicKey.challenge, 'registration-challenge');
  assert.equal(registrationOptions.rpID, 'biz.example');
  assert.equal(registrationOptions.userName, user.email);
  assert.deepEqual(registrationOptions.authenticatorSelection, { residentKey: 'required', userVerification: 'required' });

  const registered = await supertest(app).post('/v1/auth/passkeys/registration/verify')
    .set('Authorization', authorization)
    .send({
      challenge_id: registration.body.challenge_id,
      name: 'MacBook',
      credential: { id: 'passkey-credential', challenge: 'registration-challenge', response: { transports: ['internal'] } }
    });
  assert.equal(registered.status, 201);
  assert.equal(registered.body.name, 'MacBook');

  const settings = await supertest(app).get('/v1/auth/security').set('Authorization', authorization);
  assert.equal(settings.body.passkeys.length, 1);
  assert.equal(settings.body.passkeys[0].name, 'MacBook');
  const nextRegistration = await supertest(app).post('/v1/auth/passkeys/registration/options').set('Authorization', authorization);
  assert.deepEqual(registrationOptions.excludeCredentials, [{ id: 'passkey-credential', transports: ['internal'] }]);
  assert.equal(nextRegistration.status, 200);

  const authentication = await supertest(app).post('/v1/auth/passkeys/authentication/options');
  assert.equal(authentication.status, 200);
  const passkeyLogin = await supertest(app).post('/v1/auth/passkeys/authentication/verify').send({
    challenge_id: authentication.body.challenge_id,
    credential: { id: 'passkey-credential', challenge: 'authentication-challenge' }
  });
  assert.equal(passkeyLogin.status, 200);
  assert.equal(passkeyLogin.body.user.id, user.id);
  const replay = await supertest(app).post('/v1/auth/passkeys/authentication/verify').send({
    challenge_id: authentication.body.challenge_id,
    credential: { id: 'passkey-credential', challenge: 'authentication-challenge' }
  });
  assert.equal(replay.status, 401);

  const passkeyId = settings.body.passkeys[0].id;
  assert.equal((await supertest(app).delete(`/v1/auth/passkeys/${passkeyId}`).set('Authorization', authorization)).status, 204);
  assert.deepEqual((await supertest(app).get('/v1/auth/security').set('Authorization', authorization)).body.passkeys, []);
});

test('password reset is non-enumerating, single-use, and changes the Devise-compatible password', async () => {
  const store = createMemoryStore();
  const user = {
    id: 9,
    email: 'reset@example.test',
    encrypted_password: await bcrypt.hash('old-password', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  let resetEmail;
  const app = createApp({
    store,
    apiAccessToken: TEST_API_ACCESS_TOKEN,
    sendResetEmail: async (message) => { resetEmail = message; }
  });

  const unknown = await supertest(app).post('/v1/auth/password-reset').send({ email: 'unknown@example.test' });
  const login = await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const requested = await supertest(app).post('/v1/auth/password-reset').send({ email: user.email });
  assert.equal(unknown.status, 202);
  assert.deepEqual(requested.body, unknown.body);
  assert.equal(resetEmail.email, user.email);
  assert.equal(resetEmail.token.length, 43);
  assert.notEqual(user.reset_password_token, resetEmail.token);

  const reset = await supertest(app).post('/v1/auth/password-reset/confirm').send({
    token: resetEmail.token,
    password: 'new-password'
  });
  assert.equal(reset.status, 200);
  assert.equal(await bcrypt.compare('new-password', user.encrypted_password), true);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', `Bearer ${login.body.access_token}`)).status, 401);
  assert.equal(user.reset_password_token, null);
  assert.equal((await supertest(app).post('/v1/auth/password-reset/confirm').send({
    token: resetEmail.token,
    password: 'another-password'
  })).status, 400);
});

test('signed-in users can change passwords only after verifying the current password', async () => {
  const store = createMemoryStore();
  const user = {
    id: 10,
    email: 'change@example.test',
    encrypted_password: await bcrypt.hash('old-password', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const login = await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const otherLogin = await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const authorization = `Bearer ${login.body.access_token}`;

  assert.equal((await supertest(app).post('/v1/auth/password').send({ current_password: 'old-password', new_password: 'new-password' })).status, 401);
  assert.equal((await supertest(app).post('/v1/auth/password').set('Authorization', authorization)
    .send({ current_password: 'wrong-password', new_password: 'new-password' })).status, 401);
  assert.equal((await supertest(app).post('/v1/auth/password').set('Authorization', authorization)
    .send({ current_password: 'old-password', new_password: 'new-password' })).status, 200);
  assert.equal(await bcrypt.compare('new-password', user.encrypted_password), true);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', authorization)).status, 200);
  assert.equal((await supertest(app).get('/v1/auth/session').set('Authorization', `Bearer ${otherLogin.body.access_token}`)).status, 401);
});

test('signed-in users can view and update first and last name with blank defaults', async () => {
  const store = createMemoryStore();
  const user = {
    id: 11,
    email: 'profile@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const login = await supertest(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${login.body.access_token}`;

  const profile = await supertest(app).get('/v1/auth/profile').set('Authorization', authorization);
  assert.equal(profile.status, 200);
  assert.equal(profile.body.user.first_name, '');
  assert.equal(profile.body.user.last_name, '');

  const updated = await supertest(app).patch('/v1/auth/profile').set('Authorization', authorization).send({
    first_name: '  Rob  ',
    last_name: ' Sefer '
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.user.first_name, 'Rob');
  assert.equal(updated.body.user.last_name, 'Sefer');

  const session = await supertest(app).get('/v1/auth/session').set('Authorization', authorization);
  assert.equal(session.status, 200);
  assert.equal(session.body.user.first_name, 'Rob');
  assert.equal(session.body.user.last_name, 'Sefer');

  const blanked = await supertest(app).patch('/v1/auth/profile').set('Authorization', authorization).send({
    first_name: null,
    last_name: ''
  });
  assert.equal(blanked.status, 200);
  assert.equal(blanked.body.user.first_name, '');
  assert.equal(blanked.body.user.last_name, '');
});

test('GET /v1/invoices returns an invoice list', async () => {
  const app = createTestApp();

  const response = await request(app).get('/v1/invoices');

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body));
});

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
      name: 'Bright Studio', email: 'billing@bright.example',
      email_accounting_2: 'ap@bright.example', email_accounting_3: 'owner@bright.example',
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

test('invoice email includes the tokenized client portal link', async () => {
  let message;
  const previousPublicAppUrl = process.env.PUBLIC_APP_URL;
  process.env.PUBLIC_APP_URL = 'https://biz.example';
  try {
    await sendInvoiceEmail({
      invoice: { id: 10, client_id: 1, date: '2025-04-10', cost: 125, currency: 'USD' },
      client: { id: 1, name: 'Bright Studio', email: 'billing@bright.example', access_token: 'client-link-token' },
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
  assert.deepEqual(invoices.body.items.map((invoice) => invoice.status), ['draft', 'sent']);
  assert.equal(invoices.body.total, 3);
  assert.equal(expenses.body.total, 2);
  assert.equal(expenses.body.items[0].vendor_name, 'Office Depot');
  assert.equal(vendors.body.total, 2);
  assert.equal(vendors.body.items[0].expense_count, 1);
  assert.equal(Array.isArray((await request(app).get('/v1/clients')).body), true);
  assert.equal((await request(app).get('/v1/invoices?page=0')).status, 400);
});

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

test('client history records actor, redacted changes, updates, and deletion', async () => {
  const app = createTestApp();
  const created = await request(app).post('/v1/clients').send({ name: 'History Client', federalein: 'secret-ein' });
  const updated = await request(app).patch(`/v1/clients/${created.body.id}`).send({ name: 'Renamed Client' });
  const removed = await request(app).delete(`/v1/clients/${created.body.id}`);
  const response = await request(app).get(`/v1/history?entity_type=client&entity_id=${created.body.id}`);

  assert.equal(created.status, 201);
  assert.equal(updated.status, 200);
  assert.equal(removed.status, 204);
  assert.deepEqual(response.body.items.map((item) => item.action), ['deleted', 'updated', 'created']);
  assert.equal(response.body.items[0].source, 'api_access_token');
  assert.equal(response.body.items[0].actor_email, null);
  assert.deepEqual(response.body.items[1].changes.name, { from: 'History Client', to: 'Renamed Client' });
  assert.equal(JSON.stringify(response.body).includes('secret-ein'), false);
  const secondPage = await request(app).get(`/v1/history?entity_type=client&entity_id=${created.body.id}&page=2&page_size=1`);
  assert.equal(secondPage.body.total, 3);
  assert.equal(secondPage.body.items.length, 1);
  assert.equal((await request(app).get('/v1/history?entity_type=unknown')).status, 400);
});

test('history attributes changes to the signed-in user', async () => {
  const store = createMemoryStore();
  const user = { id: 21, email: 'history@example.com', first_name: 'Alex', last_name: 'Smith' };
  const token = createSessionToken();
  store.users.push(user);
  await store.createUserSession(user.id, hashSessionToken(token), SESSION_TTL_SECONDS);
  const app = createTestApp({ store });
  const created = await supertest(app)
    .post('/v1/vendors')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'Session Vendor' });
  const history = await request(app).get(`/v1/history?entity_type=vendor&entity_id=${created.body.id}`);

  assert.equal(created.status, 201);
  assert.equal(history.body.items[0].actor_user_id, user.id);
  assert.equal(history.body.items[0].actor_email, user.email);
  assert.equal(history.body.items[0].actor_first_name, user.first_name);
  assert.equal(history.body.items[0].actor_last_name, user.last_name);
  assert.equal(history.body.items[0].source, 'user_session');
  assert.equal(history.body.items[0].entity_name, 'Session Vendor');
});

test('invoice, expense, vendor, and year changes appear in the history feed', async () => {
  const app = createTestApp();
  const vendor = await request(app).post('/v1/vendors').send({ name: 'History Vendor', notes: 'Initial' });
  const expense = await request(app).post('/v1/expenses').send({
    name: 'History Expense', vendor_id: vendor.body.id, date: '2026-01-05', cost: 25, account: 'Business'
  });
  const updatedExpense = await request(app).patch(`/v1/expenses/${expense.body.id}`).send({ cost: 30 });
  const bulkCreated = await request(app).post('/v1/expenses/bulk').send({ expenses: [{
    name: 'Bulk History Expense', vendor_id: vendor.body.id, date: '2026-01-07', cost: 10, account: 'Business'
  }] });
  const bulkExpense = bulkCreated.body.expenses[0];
  await request(app).patch('/v1/expenses/bulk').send({ expenses: [{
    id: bulkExpense.id, name: bulkExpense.name, vendor_id: bulkExpense.vendor_id,
    date: bulkExpense.date, cost: 15, account: bulkExpense.account
  }] });
  const invoice = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2026-01-06', cost: 200 });
  await request(app).post(`/v1/invoices/${invoice.body.id}/lines`).send({ description: 'First line', total: 100 });
  await request(app).put(`/v1/invoices/${invoice.body.id}/lines`).send([
    { description: 'Replacement line', total: 200 }
  ]);
  const year = await request(app).post('/v1/years').send({ year: 2026, goal_year: 30000 });
  await request(app).patch(`/v1/years/${year.body.id}`).send({ goal_year: 36000 });
  await request(app).patch(`/v1/vendors/${vendor.body.id}`).send({ notes: 'Updated' });
  const history = await request(app).get('/v1/history?page_size=100');
  const types = history.body.items.map((item) => item.entity_type);

  assert.equal(updatedExpense.body.cost, 30);
  assert.ok(types.includes('vendor'));
  assert.ok(types.includes('expense'));
  assert.ok(types.includes('invoice'));
  assert.ok(types.includes('year'));
  assert.ok(history.body.items.some((item) => item.action === 'line_created'));
  assert.ok(history.body.items.some((item) => item.action === 'lines_replaced'));
  assert.ok(history.body.items.some((item) => item.entity_type === 'expense' && item.action === 'created'));
  const expenseEntry = history.body.items.find((item) => item.entity_type === 'expense' && item.entity_id === expense.body.id);
  assert.equal(expenseEntry.entity_name, 'History Expense');
  assert.equal(expenseEntry.vendor_name, 'History Vendor');
  const invoiceEntry = history.body.items.find((item) => item.entity_type === 'invoice');
  assert.equal(invoiceEntry.client_name, 'Acme Inc.');
  assert.ok(history.body.items.some((item) => item.entity_type === 'year' && item.changes.goal_year.to.toString() === '36000'));
  assert.equal((await request(app).get(`/v1/history?entity_type=invoice&entity_id=${invoice.body.id}`)).body.total, 3);
});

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

function createFakeStripe() {
  const sessions = new Map();
  const created = [];
  const expired = [];
  return {
    sessions,
    created,
    expired,
    webhooks: new Stripe('sk_test_placeholder').webhooks,
    paymentIntents: {
      async retrieve(id) { return { id, last_payment_error: { message: 'The customer bank account has insufficient funds.' } }; }
    },
    customers: {
      async create() { return { id: 'cus_test' }; },
      async update() {}
    },
    checkout: {
      sessions: {
        async create(params) {
          const id = `cs_test_${created.length + 1}`;
          const session = { id, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', payment_status: 'unpaid', metadata: params.metadata };
          sessions.set(id, session);
          created.push(params);
          return session;
        },
        async retrieve(id) {
          if (!sessions.has(id)) throw Object.assign(new Error('No such checkout session'), { code: 'resource_missing' });
          return sessions.get(id);
        },
        async expire(id) {
          sessions.get(id).status = 'expired';
          expired.push(id);
        }
      }
    }
  };
}

test('Stripe embedded checkout charges card fees, confirms payment, and accepts signed webhooks', async () => {
  const store = createMemoryStore();
  const stripe = createFakeStripe();
  const webhookSecret = 'whsec_test_secret';
  const app = createApp({
    store,
    apiAccessToken: TEST_API_ACCESS_TOKEN,
    stripe,
    stripeWebhookSecret: webhookSecret,
    publicAppUrl: 'https://biz.example.test',
    sendPaymentNotification: async () => {}
  });
  (await store.getInvoice(1)).access_token = 'invoice-link-token';

  const options = await supertest(app).get('/v1/invoices/1/payment-options?access_token=invoice-link-token');
  assert.equal(options.status, 200);
  assert.equal(options.body.enabled, true);
  assert.deepEqual(options.body.methods.map((method) => [method.method, method.fee_cents, method.total_cents]), [
    ['card', 3615, 123615],
    ['us_bank_account', 500, 120500]
  ]);
  const invoice = await store.getInvoice(1);
  invoice.cost = 100;
  const lowerAmountOptions = await supertest(app).get('/v1/invoices/1/payment-options?access_token=invoice-link-token');
  assert.deepEqual(lowerAmountOptions.body.methods.map((method) => [method.method, method.fee_cents, method.total_cents]), [
    ['card', 330, 10330],
    ['us_bank_account', 81, 10081]
  ]);
  invoice.cost = 1200;
  assert.equal((await supertest(app).post('/v1/invoices/1/checkout?access_token=wrong').send({ method: 'card' })).status, 401);
  assert.equal((await supertest(app).post('/v1/invoices/1/checkout?access_token=invoice-link-token').send({ method: 'paypal' })).status, 400);

  const card = await supertest(app).post('/v1/invoices/1/checkout?access_token=invoice-link-token').send({ method: 'card' });
  assert.equal(card.status, 201);
  assert.equal(card.body.url, 'https://checkout.stripe.com/c/pay/cs_test_1');
  assert.equal(stripe.created[0].ui_mode, undefined);
  assert.equal(stripe.created[0].customer, 'cus_test');
  assert.deepEqual(stripe.created[0].line_items.map((item) => item.price_data.unit_amount), [120000, 3615]);
  assert.match(stripe.created[0].success_url, /^https:\/\/biz\.example\.test\/invoices\/1\?access_token=invoice-link-token&checkout_session_id=\{CHECKOUT_SESSION_ID\}$/);
  assert.equal(stripe.created[0].cancel_url, 'https://biz.example.test/invoices/1?access_token=invoice-link-token&checkout=canceled');

  const bank = await supertest(app).post('/v1/invoices/1/checkout?access_token=invoice-link-token').send({ method: 'us_bank_account' });
  assert.equal(bank.status, 201);
  assert.deepEqual(stripe.expired, ['cs_test_1']);
  assert.deepEqual(stripe.created[1].line_items.map((item) => [item.price_data.product_data.name, item.price_data.unit_amount]), [
    ['Invoice acmeinc-100001', 120000],
    ['ACH processing fee', 500]
  ]);
  assert.equal((await store.getInvoice(1)).stripe_session_id, 'cs_test_2');

  const unpaid = await supertest(app).get('/v1/invoices/1/stripe?session_id=cs_test_2&access_token=invoice-link-token');
  assert.equal(unpaid.body.status, 'open');
  assert.equal((await supertest(app).get('/v1/invoices/2/stripe?session_id=cs_test_2').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 400);

  Object.assign(stripe.sessions.get('cs_test_2'), { status: 'complete', payment_status: 'paid' });
  const confirmed = await supertest(app).get('/v1/invoices/1/stripe?session_id=cs_test_2&access_token=invoice-link-token');
  assert.equal(confirmed.body.status, 'paid');
  assert.equal((await store.getInvoice(1)).paymenttype, 'Stripe ACH');
  assert.ok(store.history.some((item) => item.action === 'payment_received' && item.source === 'stripe'));
  assert.equal((await supertest(app).post('/v1/invoices/1/checkout?access_token=invoice-link-token').send({ method: 'card' })).status, 409);

  const payload = JSON.stringify({
    id: 'evt_test', object: 'event', type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_9', object: 'checkout.session', payment_status: 'paid', metadata: { invoice_id: '2', payment_method: 'card' } } }
  });
  const badSignature = await supertest(app).post('/v1/stripe/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', 't=1,v1=bad').send(payload);
  assert.equal(badSignature.status, 400);
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: webhookSecret });
  const webhook = await supertest(app).post('/v1/stripe/webhook').set('Content-Type', 'application/json').set('Stripe-Signature', signature).send(payload);
  assert.equal(webhook.status, 200);
  assert.equal((await store.getInvoice(2)).status, 'paid');
  assert.equal((await store.getInvoice(2)).paymenttype, 'Stripe');
});

test('ACH payments are tracked from submission through success or failure', async () => {
  const store = createMemoryStore();
  const stripe = createFakeStripe();
  const webhookSecret = 'whsec_test_secret';
  const notifications = [];
  const app = createApp({
    store,
    apiAccessToken: TEST_API_ACCESS_TOKEN,
    stripe,
    stripeWebhookSecret: webhookSecret,
    publicAppUrl: 'https://biz.example.test',
    sendPaymentNotification: async (message) => { notifications.push(message); }
  });
  const sendEvent = (type, object) => {
    const payload = JSON.stringify({ id: `evt_${type}`, object: 'event', type, data: { object } });
    return supertest(app).post('/v1/stripe/webhook').set('Content-Type', 'application/json')
      .set('Stripe-Signature', stripe.webhooks.generateTestHeaderString({ payload, secret: webhookSecret })).send(payload);
  };
  const session = (id, invoiceId, paymentStatus) => ({
    id, object: 'checkout.session', payment_status: paymentStatus, payment_intent: `pi_${id}`,
    amount_total: 98050, currency: 'usd', metadata: { invoice_id: String(invoiceId), payment_method: 'us_bank_account' }
  });
  const auth = { Authorization: `Bearer ${TEST_API_ACCESS_TOKEN}` };

  assert.equal((await sendEvent('checkout.session.completed', session('cs_ach_1', 2, 'unpaid'))).status, 200);
  assert.equal((await store.getInvoice(2)).payment_status, 'processing');
  assert.notEqual((await store.getInvoice(2)).status, 'paid');
  const options = await supertest(app).get('/v1/invoices/2/payment-options').set(auth);
  assert.equal(options.body.enabled, false);
  assert.equal(options.body.processing, true);
  assert.equal((await supertest(app).post('/v1/invoices/2/checkout').set(auth).send({ method: 'card' })).status, 409);

  await sendEvent('checkout.session.async_payment_succeeded', session('cs_ach_1', 2, 'paid'));
  await sendEvent('checkout.session.completed', session('cs_ach_1', 2, 'unpaid'));
  const payments = (await supertest(app).get('/v1/invoices/2/payments').set(auth)).body;
  assert.equal(payments.length, 1);
  assert.equal(payments[0].status, 'succeeded');
  assert.equal(payments[0].amount, 980.5);
  assert.equal((await store.getInvoice(2)).paymenttype, 'Stripe ACH');

  await sendEvent('checkout.session.completed', session('cs_ach_2', 1, 'unpaid'));
  await sendEvent('checkout.session.async_payment_failed', session('cs_ach_2', 1, 'unpaid'));
  const failed = (await supertest(app).get('/v1/invoices/1/payments').set(auth)).body[0];
  assert.equal(failed.status, 'failed');
  assert.match(failed.failure_message, /insufficient funds/);
  assert.equal((await supertest(app).get('/v1/invoices/1/payment-options').set(auth)).body.enabled, true);
  assert.deepEqual(notifications.map(({ payment, invoice }) => [invoice.id, payment.status]), [
    [2, 'processing'], [2, 'succeeded'], [1, 'processing'], [1, 'failed']
  ]);
  assert.equal(notifications[0].client.name, 'Northwind');

  const sent = [];
  await sendPaymentNotification({ ...notifications[0], livemode: false }, { sendMail: async (mail) => sent.push(mail) });
  assert.match(sent[0].subject, /ACH payment submitted: Invoice northwind-100002 \(Northwind, \$980\.50\)/);
  assert.match(sent[0].text, /dashboard\.stripe\.com\/test\/payments\/pi_cs_ach_1/);
});

test('clients, vendors, years, and expenses support validated CRUD', async () => {
  const app = createTestApp();

  assert.equal((await request(app).post('/v1/clients').send({ contact: 'No name' })).status, 400);
  const createdClient = await request(app).post('/v1/clients').send({
    name: 'Bright Studio',
    contact: 'Jamie Bright',
    email_accounting: 'billing@bright.example',
    email_accounting_2: 'ap@bright.example',
    email_accounting_3: 'owner@bright.example'
  });
  assert.equal(createdClient.status, 201);
  assert.equal(createdClient.body.payment_terms, 'Net 15');
  assert.equal(createdClient.body.email_accounting_2, 'ap@bright.example');
  assert.equal(createdClient.body.email_accounting_3, 'owner@bright.example');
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
  const line = await request(app).post(`/v1/invoices/${created.body.id}/lines`).send({ description: 'Design', total: 750 });
  assert.equal(line.status, 201);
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

test('remote MCP endpoint requires authentication and lists tools in production builds', async () => {
  const app = createTestApp({ buildEnv: 'prod' });
  const message = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  const accept = 'application/json, text/event-stream';

  assert.equal((await supertest(app).post('/v1/mcp').set('Accept', accept).send(message)).status, 401);

  const listed = await supertest(app)
    .post('/v1/mcp')
    .set('Accept', accept)
    .set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)
    .send(message);
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.result.tools.map((tool) => tool.name).sort(), ['biz_api_openapi', 'biz_api_request']);
});

test('time entries support CRUD, validation, filtering, totals, and history', async () => {
  const app = createTestApp();
  const created = await request(app).post('/v1/time-entries').send({ client_id: 1, minutes: 90, description: 'Wireframes', date: '2025-04-01', time: '09:30' });
  assert.equal(created.status, 201);
  assert.equal(created.body.time, '09:30');
  assert.equal(created.body.client_name, 'Acme Inc.');
  assert.equal(created.body.billable, true);
  assert.equal(created.body.invoice_id, null);
  const defaultDate = await request(app).post('/v1/time-entries').send({ client_id: 2, minutes: '120', billable: false });
  assert.equal(defaultDate.status, 201);
  assert.equal(defaultDate.body.date, businessDate());
  assert.match(defaultDate.body.time, /^([01]\d|2[0-3]):[0-5]\d$/);
  assert.equal(defaultDate.body.minutes, 120);

  for (const invalid of [
    {}, { client_id: 1 }, { client_id: 99, minutes: 30 }, { client_id: 1, minutes: 0 }, { client_id: 1, minutes: 1441 },
    { client_id: 1, minutes: 1.5 }, { client_id: 1, minutes: 'abc' }, { client_id: 1, minutes: '' }, { client_id: 1, minutes: true },
    { client_id: 1, hours: 2 }, { client_id: 1, minutes: 30, date: '2025-02-31' }, { client_id: 1, minutes: 30, time: '25:00' }, { client_id: 1, minutes: 30, time: '9:30' }, { client_id: 1, minutes: 30, billable: 'yes' }
  ]) {
    assert.equal((await request(app).post('/v1/time-entries').send(invalid)).status, 400, JSON.stringify(invalid));
  }

  const all = await request(app).get('/v1/time-entries');
  assert.deepEqual(all.body.map((entry) => entry.id), [defaultDate.body.id, created.body.id]);
  const acme = await request(app).get('/v1/time-entries?client_id=1&from=2025-04-01&to=2025-04-30&page=1&page_size=10');
  assert.equal(acme.body.total, 1);
  assert.equal(acme.body.total_minutes, 90);
  assert.equal((await request(app).get('/v1/time-entries?billable=false')).body.length, 1);
  assert.equal((await request(app).get('/v1/time-entries?archived=true')).body.length, 0);
  assert.equal((await request(app).get('/v1/time-entries?archived=false')).body.length, 2);
  assert.equal((await request(app).get('/v1/time-entries?client_id=abc')).status, 400);
  assert.equal((await request(app).get('/v1/time-entries?archived=maybe')).status, 400);
  assert.equal((await request(app).get('/v1/time-entries?from=yesterday')).status, 400);
  assert.equal((await request(app).get('/v1/time-entries?page=0')).status, 400);

  const patched = await request(app).patch(`/v1/time-entries/${created.body.id}`).send({ minutes: 135, time: '' });
  assert.equal(patched.body.minutes, 135);
  assert.equal(patched.body.time, null);
  assert.equal((await request(app).patch(`/v1/time-entries/${created.body.id}`).send({ time: '7pm' })).status, 400);
  assert.equal((await request(app).patch(`/v1/time-entries/${created.body.id}`).send({ minutes: null })).status, 400);
  assert.equal((await request(app).patch(`/v1/time-entries/${created.body.id}`).send({})).status, 400);
  assert.equal((await request(app).patch('/v1/time-entries/999').send({ minutes: 30 })).status, 404);
  assert.equal((await request(app).put(`/v1/time-entries/${created.body.id}`).send({ client_id: 2, minutes: 180 })).status, 400);
  const replaced = await request(app).put(`/v1/time-entries/${created.body.id}`).send({ client_id: 2, minutes: 180, date: '2025-04-02', description: 'Moved' });
  assert.equal(replaced.body.client_name, 'Northwind');

  const history = await request(app).get('/v1/history?entity_type=time_entry');
  assert.deepEqual(history.body.items.map((item) => item.action), ['updated', 'updated', 'created', 'created']);
  assert.equal(history.body.items[0].client_name, 'Northwind');

  assert.equal((await request(app).delete(`/v1/time-entries/${created.body.id}`)).status, 204);
  assert.equal((await request(app).get(`/v1/time-entries/${created.body.id}`)).status, 404);
  assert.equal((await request(app).delete(`/v1/time-entries/${created.body.id}`)).status, 404);
});

test('time entries on the same day list latest first, with untimed entries last', async () => {
  const app = createTestApp();
  const log = async (time) => (await request(app).post('/v1/time-entries').send({ client_id: 1, minutes: 30, date: '2025-07-01', time })).body.id;
  const [morning, evening, untimed, noon] = [await log('08:15'), await log('18:00'), await log(''), await log('12:00')];
  assert.deepEqual((await request(app).get('/v1/time-entries')).body.map((entry) => entry.id), [evening, noon, morning, untimed]);
  assert.equal((await request(app).get(`/v1/time-entries/${untimed}`)).body.time, null);
});

test('time entry deletes are soft and the CSV export is one readable row per entry', async () => {
  const app = createTestApp();
  await request(app).post('/v1/time-entries').send({ client_id: 1, minutes: 90, description: 'Later, "quoted"', date: '2025-04-02', time: '10:15' });
  await request(app).post('/v1/time-entries').send({ client_id: 2, minutes: 120, billable: false, date: '2025-04-01', time: '' });
  const gone = await request(app).post('/v1/time-entries').send({ client_id: 1, minutes: 60, date: '2025-04-03', time: '11:00' });
  assert.equal((await request(app).delete(`/v1/time-entries/${gone.body.id}`)).status, 204);
  assert.equal((await request(app).patch(`/v1/time-entries/${gone.body.id}`).send({ minutes: 120 })).status, 404);

  const csv = await request(app).get('/v1/time-entries/csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  const lines = csv.text.trim().split('\r\n');
  assert.equal(lines[0], 'date,time,client id,client,minutes,billable,invoice,description,id');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^2025-04-01,,2,Northwind,120,no,,,[0-9a-f-]{36}$/);
  assert.match(lines[2], /^2025-04-02,10:15,1,Acme Inc\.,90,yes,,"Later, ""quoted""",[0-9a-f-]{36}$/);
  assert.equal((await request(app).get('/v1/time-entries/csv?from=nope')).status, 400);
});

test('time entry sync is idempotent, resolves conflicts by latest update, and carries deletes', async () => {
  const app = createTestApp();
  const uuid = '0b7f6c52-3f4e-4f1b-9a52-1f0e5d3c7a11';
  const entry = { uuid, client_id: 1, date: '2025-05-01', time: '14:05', minutes: 75, description: 'Offline', billable: true, updated_at: '2025-05-01T10:00:00.000Z' };

  const first = await request(app).post('/v1/time-entries/sync').send({ entries: [entry] });
  assert.equal(first.status, 200);
  assert.equal(first.body.applied, 1);
  assert.equal(first.body.entries.length, 1);
  assert.equal(first.body.entries[0].uuid, uuid);
  assert.equal(first.body.entries[0].client_name, 'Acme Inc.');
  assert.equal(first.body.entries[0].time, '14:05');
  assert.equal((await request(app).post('/v1/time-entries/sync').send({ entries: [entry] })).body.applied, 0);
  assert.equal((await request(app).get('/v1/time-entries')).body.length, 1);

  // An older edit loses; a newer one wins.
  const stale = await request(app).post('/v1/time-entries/sync').send({ entries: [{ ...entry, minutes: 540, updated_at: '2025-05-01T09:00:00Z' }] });
  assert.equal(stale.body.applied, 0);
  assert.equal(stale.body.entries[0].minutes, 75);
  const newer = await request(app).post('/v1/time-entries/sync').send({ entries: [{ ...entry, minutes: 120, updated_at: '2025-05-01T11:00:00Z' }] });
  assert.equal(newer.body.applied, 1);
  assert.equal((await request(app).get(`/v1/time-entries/${newer.body.entries[0].id}`)).body.minutes, 120);

  // Pulling only returns what changed since the cursor, including entries made elsewhere.
  const cursor = newer.body.server_time;
  const web = await request(app).post('/v1/time-entries').send({ client_id: 2, minutes: 180, date: '2025-05-02' });
  const pulled = await request(app).post('/v1/time-entries/sync').send({ since: cursor });
  // The entry just pushed may come back too (it is stamped a moment after the cursor); nothing older does.
  const pushedId = newer.body.entries[0].id;
  assert.ok(pulled.body.entries.some((item) => item.id === web.body.id));
  assert.ok(pulled.body.entries.every((item) => [web.body.id, pushedId].includes(item.id)));

  // A delete from the server side reaches the client as a tombstone; a delete from the client wins over older edits.
  assert.equal((await request(app).delete(`/v1/time-entries/${web.body.id}`)).status, 204);
  const tombstones = await request(app).post('/v1/time-entries/sync').send({ since: cursor });
  assert.equal(tombstones.body.entries.find((item) => item.id === web.body.id).deleted_at !== null, true);
  const deleted = await request(app).post('/v1/time-entries/sync').send({ entries: [{ uuid, updated_at: '2025-05-01T12:00:00Z', deleted_at: '2025-05-01T12:00:00Z' }] });
  assert.equal(deleted.body.applied, 1);
  assert.equal((await request(app).get('/v1/time-entries')).body.length, 0);
  assert.equal((await request(app).post('/v1/time-entries/sync').send({ entries: [{ ...entry, updated_at: '2025-05-01T10:30:00Z' }] })).body.applied, 0);
  // A tombstone for an entry this server never saw is ignored.
  const unknown = await request(app).post('/v1/time-entries/sync').send({ entries: [{ uuid: '11111111-2222-4333-8444-555555555555', updated_at: '2025-05-01T12:00:00Z', deleted_at: '2025-05-01T12:00:00Z' }] });
  assert.equal(unknown.body.applied, 0);

  const history = await request(app).get('/v1/history?entity_type=time_entry');
  assert.ok(history.body.items.some((item) => item.action === 'created'));
  assert.ok(history.body.items.some((item) => item.action === 'deleted'));
});

test('time entry sync rejects bad requests without applying anything', async () => {
  const app = createTestApp();
  const good = { uuid: '0b7f6c52-3f4e-4f1b-9a52-1f0e5d3c7a11', client_id: 1, date: '2025-05-01', minutes: 60, updated_at: '2025-05-01T10:00:00Z' };
  const future = new Date(Date.now() + 3600_000).toISOString();
  for (const body of [
    { entries: 'nope' }, { since: 'yesterday' }, { entries: [null] }, { entries: Array(501).fill(good) },
    { entries: [good, { ...good, uuid: 'abc' }] }, { entries: [{ ...good, updated_at: '2025-05-01' }] },
    { entries: [{ ...good, updated_at: future }] }, { entries: [{ ...good, client_id: 99 }] },
    { entries: [{ ...good, minutes: 0 }] }, { entries: [{ ...good, date: '2025-13-01' }] }, { entries: [{ ...good, time: '24:00' }] },
    { entries: [{ ...good, deleted_at: 'whenever' }] }
  ]) {
    assert.equal((await request(app).post('/v1/time-entries/sync').send(body)).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await request(app).get('/v1/time-entries')).body.length, 0);
});

test('creating an invoice can archive a client\'s open time, billable or not, and deleting the invoice reopens it', async () => {
  const app = createTestApp();
  const log = (body) => request(app).post('/v1/time-entries').send({ date: '2025-06-01', ...body });
  await log({ client_id: 1, minutes: 20 });
  await log({ client_id: 1, minutes: 20 });
  await log({ client_id: 1, minutes: 20 });
  await log({ client_id: 1, minutes: 45, billable: false });
  await log({ client_id: 2, minutes: 600 });
  const summary = async (clientId) => (await request(app).get(`/v1/time-entries/summary?client_id=${clientId}`)).body[0];
  assert.deepEqual(await summary(1), {
    client_id: 1, client_name: 'Acme Inc.', open_billable_minutes: 60, open_billable_entries: 3, open_unbillable_minutes: 45,
    open_unbillable_entries: 1, archived_billable_minutes: 0, archived_unbillable_minutes: 0
  });
  assert.equal((await request(app).get('/v1/time-entries/summary')).body.length, 2);
  assert.equal((await request(app).get('/v1/time-entries/summary?client_id=x')).status, 400);

  // Without archive_time, creating an invoice leaves time alone.
  const plain = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2025-06-02', cost: 100, status: 'draft' });
  assert.equal(plain.status, 201);
  assert.equal((await summary(1)).open_billable_minutes, 60);

  const invoice = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2025-06-02', cost: 100, status: 'draft', archive_time: true });
  assert.equal(invoice.status, 201);
  const archived = await summary(1);
  assert.deepEqual(
    [archived.open_billable_minutes, archived.open_unbillable_minutes, archived.archived_billable_minutes, archived.archived_unbillable_minutes],
    [0, 0, 60, 45]
  );
  assert.equal((await summary(2)).open_billable_minutes, 600);
  const onInvoice = (await request(app).get('/v1/time-entries?archived=true')).body;
  assert.equal(onInvoice.length, 4);
  assert.ok(onInvoice.every((entry) => entry.invoice_id === invoice.body.id));
  // New time starts a fresh open balance.
  await log({ client_id: 1, minutes: 30 });
  await log({ client_id: 1, minutes: 10, billable: false });
  const fresh = await summary(1);
  assert.deepEqual([fresh.open_billable_minutes, fresh.open_unbillable_minutes], [30, 10]);

  // Deleting the invoice reopens its time, and sync clients are told.
  const cursor = new Date().toISOString();
  assert.equal((await request(app).delete(`/v1/invoices/${invoice.body.id}`)).status, 204);
  const reopened = await summary(1);
  assert.deepEqual([reopened.open_billable_minutes, reopened.open_unbillable_minutes], [90, 55]);
  const released = await request(app).post('/v1/time-entries/sync').send({ since: new Date(Date.parse(cursor) - 1000).toISOString() });
  assert.equal(released.body.entries.filter((entry) => entry.invoice_id === null && entry.minutes === 20).length, 3);

  // Clients cannot set invoice_id through sync.
  const uuid = '0b7f6c52-3f4e-4f1b-9a52-1f0e5d3c7a11';
  const synced = await request(app).post('/v1/time-entries/sync').send({ entries: [{ uuid, client_id: 1, date: '2025-06-03', minutes: 15, invoice_id: 1, updated_at: new Date().toISOString() }] });
  assert.equal(synced.body.entries.find((entry) => entry.uuid === uuid).invoice_id, null);
});

test('a client whose time is not billable makes new time unbillable unless an entry says otherwise', async () => {
  const app = createTestApp();
  const retainer = await request(app).post('/v1/clients').send({ name: 'Retainer Co', time_billable: false });
  assert.equal(retainer.body.time_billable, false);
  const log = (body) => request(app).post('/v1/time-entries').send({ client_id: retainer.body.id, minutes: 30, ...body });
  assert.equal((await log({})).body.billable, false);
  assert.equal((await log({ billable: true })).body.billable, true);
  assert.equal((await request(app).post('/v1/time-entries').send({ client_id: 1, minutes: 30 })).body.billable, true);

  // A synced new entry that does not say takes the client's default too; one that does keeps its own.
  const entry = (uuid, extra = {}) => ({ uuid, client_id: retainer.body.id, date: '2025-06-01', minutes: 15, updated_at: new Date().toISOString(), ...extra });
  const synced = await request(app).post('/v1/time-entries/sync').send({ entries: [
    entry('0b7f6c52-3f4e-4f1b-9a52-1f0e5d3c7a11'), entry('0b7f6c52-3f4e-4f1b-9a52-1f0e5d3c7a12', { billable: true })
  ] });
  const byUuid = (uuid) => synced.body.entries.find((item) => item.uuid === uuid);
  assert.equal(byUuid('0b7f6c52-3f4e-4f1b-9a52-1f0e5d3c7a11').billable, false);
  assert.equal(byUuid('0b7f6c52-3f4e-4f1b-9a52-1f0e5d3c7a12').billable, true);

  // Changing the setting only affects time logged afterwards.
  await request(app).patch(`/v1/clients/${retainer.body.id}`).send({ time_billable: true });
  assert.equal((await log({})).body.billable, true);
  assert.equal((await request(app).get(`/v1/time-entries?client_id=${retainer.body.id}&billable=false`)).body.length, 2);
});

test('clients default to archiving time on invoices, and the time settings can be changed', async () => {
  const app = createTestApp();
  const created = await request(app).post('/v1/clients').send({ name: 'Timey', archive_time_on_invoice: false, time_billable: false });
  assert.equal(created.status, 201);
  assert.equal(created.body.archive_time_on_invoice, false);
  assert.equal((await request(app).patch(`/v1/clients/${created.body.id}`).send({ archive_time_on_invoice: true })).body.archive_time_on_invoice, true);
  for (const field of ['time_billable', 'archive_time_on_invoice']) {
    for (const bad of ['yes', 1, null]) {
      assert.equal((await request(app).post('/v1/clients').send({ name: 'Bad', [field]: bad })).status, 400, `${field} ${bad}`);
      assert.equal((await request(app).patch(`/v1/clients/${created.body.id}`).send({ [field]: bad })).status, 400, `${field} ${bad}`);
      assert.equal((await request(app).put(`/v1/clients/${created.body.id}`).send({ name: 'Timey', [field]: bad })).status, 400, `${field} ${bad}`);
    }
  }
  const history = await request(app).get(`/v1/history?entity_type=client&entity_id=${created.body.id}`);
  assert.deepEqual(history.body.items.find((item) => item.action === 'updated').changes.archive_time_on_invoice, { from: false, to: true });
});

test('omni-search finds time entries by description, client, or date, newest first, without crowding out other results', async () => {
  const app = createTestApp();
  const log = (body) => request(app).post('/v1/time-entries').send({ client_id: 1, minutes: 90, ...body });
  const wireframes = await log({ description: 'Homepage wireframes', date: '2025-04-01', time: '14:05' });
  await log({ description: 'Unbillable planning', date: '2025-04-02', time: '09:30', billable: false });
  const gone = await log({ description: 'Wireframes deleted', date: '2025-04-03' });
  await request(app).delete(`/v1/time-entries/${gone.body.id}`);

  const byDescription = await request(app).get('/v1/search?q=wireframes');
  assert.deepEqual(byDescription.body.results.map((item) => item.type), ['Time entry']);
  assert.equal(byDescription.body.results[0].href, `/time/${wireframes.body.id}`);
  assert.equal(byDescription.body.results[0].title, 'Homepage wireframes');
  assert.equal(byDescription.body.results[0].detail, 'Acme Inc. · 2025-04-01 2:05 PM · 1.50 h · open');

  const planning = await request(app).get('/v1/search?q=planning');
  assert.equal(planning.body.results[0].detail, 'Acme Inc. · 2025-04-02 9:30 AM · 1.50 h · unbillable · open');

  // The client matches first, then its time entries, newest first.
  const byClient = (await request(app).get('/v1/search?q=acme')).body.results;
  assert.equal(byClient[0].type, 'Client');
  assert.deepEqual(byClient.filter((item) => item.type === 'Time entry').map((item) => item.title), ['Unbillable planning', 'Homepage wireframes']);
  assert.equal((await request(app).get('/v1/search?q=2025-04-01')).body.results.find((item) => item.type === 'Time entry').title, 'Homepage wireframes');

  // Many entries with the same phrase are capped, so other kinds of results still fit.
  for (let index = 0; index < 8; index += 1) await log({ description: 'Design review', date: `2025-05-0${index + 1}` });
  const crowded = (await request(app).get('/v1/search?q=design')).body.results;
  assert.equal(crowded.filter((item) => item.type === 'Time entry').length, 4);

  // An entry with no description is titled by its client and hours.
  await log({ date: '2025-06-01' });
  const untitled = (await request(app).get('/v1/search?q=2025-06-01')).body.results.find((item) => item.type === 'Time entry');
  assert.equal(untitled.title, 'Acme Inc. · 1.50 h');
});

test('omni-search always leaves room for a few time entries, even when other matches could fill every slot', async () => {
  const app = createTestApp();
  const ids = [];
  for (let index = 1; index <= 14; index += 1) ids.push((await request(app).post('/v1/clients').send({ name: `Qux Client ${index}` })).body.id);
  for (let index = 1; index <= 6; index += 1) {
    await request(app).post('/v1/time-entries').send({ client_id: ids[0], minutes: 30, description: `Qux planning ${index}`, date: `2025-07-0${index}` });
  }
  const results = (await request(app).get('/v1/search?q=qux')).body.results;
  assert.equal(results.length, 12);
  // Nine other matches and the three newest time entries; a fourth entry would need a free slot.
  assert.equal(results.filter((item) => item.type === 'Client').length, 9);
  assert.deepEqual(results.filter((item) => item.type === 'Time entry').map((item) => item.title).sort(), ['Qux planning 4', 'Qux planning 5', 'Qux planning 6']);
  // With room to spare, time entries get up to four.
  const roomy = (await request(app).get('/v1/search?q=planning')).body.results;
  assert.equal(roomy.length, 4);
  assert.ok(roomy.every((item) => item.type === 'Time entry'));
});

test('an entry stored in the same millisecond as a sync cursor is still delivered by the next pull', async (t) => {
  // Freeze the clock so the cursor and the next write share one millisecond, as they can on a fast machine.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-01T12:00:00.000Z') });
  const app = createTestApp();
  const first = await request(app).post('/v1/time-entries/sync').send({});
  assert.equal(first.body.server_time, '2026-06-01T12:00:00.000Z');
  const web = await request(app).post('/v1/time-entries').send({ client_id: 1, minutes: 30, date: '2026-06-01' });
  assert.equal(web.status, 201);
  const pulled = await request(app).post('/v1/time-entries/sync').send({ since: first.body.server_time });
  assert.ok(pulled.body.entries.some((entry) => entry.id === web.body.id), 'the entry made in the cursor\'s millisecond is not lost');
  // Delivering it again is harmless: syncing is idempotent.
  assert.equal((await request(app).post('/v1/time-entries/sync').send({ since: first.body.server_time, entries: pulled.body.entries.map(({ uuid, client_id, date, minutes, updated_at }) => ({ uuid, client_id, date, minutes, updated_at })) })).body.applied, 0);
});

test('a client or invoice link can neither reach nor see anything about logged time', async () => {
  const store = createMemoryStore();
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  // Client 1 has every kind of time and both time settings, marked so a leak is easy to spot.
  const client = await store.getClient(1);
  Object.assign(client, { access_token: 'client-link-token', time_billable: false, archive_time_on_invoice: false });
  (await store.getInvoice(1)).access_token = 'invoice-link-token';
  const log = (extra) => store.createTimeEntry({ client_id: 1, date: '2025-06-01', time: '09:00', minutes: 90, description: 'SECRET internal note', ...extra });
  await log({});
  await log({ billable: false });
  await log({});
  await store.archiveTimeEntries(1, 1);
  await log({});

  // 1. Every time-related route, and the places time could surface, refuse a link token however it is presented.
  const routes = [
    ['get', '/v1/time-entries'], ['get', '/v1/time-entries/1'], ['get', '/v1/time-entries/summary'], ['get', '/v1/time-entries/summary?client_id=1'],
    ['get', '/v1/time-entries/csv'], ['post', '/v1/time-entries/sync'], ['post', '/v1/time-entries'], ['put', '/v1/time-entries/1'],
    ['patch', '/v1/time-entries/1'], ['delete', '/v1/time-entries/1'], ['get', '/v1/search?q=secret'], ['get', '/v1/history?entity_type=time_entry'],
    ['get', '/v1/recurring-invoices'], ['post', '/v1/recurring-invoices'], ['get', '/v1/dashboard'], ['patch', '/v1/clients/1'], ['post', '/v1/invoices']
  ];
  for (const query of ['access_token=client-link-token', 'access_token=invoice-link-token', 'access_token=wrong']) {
    for (const [method, path] of routes) {
      const url = `${path}${path.includes('?') ? '&' : '?'}${query}`;
      const response = await supertest(app)[method](url).send({ client_id: 1, minutes: 30, entries: [], name: 'x' });
      assert.equal(response.status, 401, `${method.toUpperCase()} ${url}`);
      assert.doesNotMatch(JSON.stringify(response.body), /SECRET|billable|archive/i, `${method.toUpperCase()} ${url}`);
    }
  }

  // 2. What a link does show carries no time field and no time text, including the client's time settings.
  const timeWords = /time_?billable|archive|billable|minutes|time_entr|SECRET/i;
  const views = {
    'client page': await supertest(app).get('/v1/clients/1?access_token=client-link-token'),
    'client invoices': await supertest(app).get('/v1/clients/1/invoices?access_token=client-link-token'),
    'invoice (client link)': await supertest(app).get('/v1/invoices/1?access_token=client-link-token'),
    'invoice (invoice link)': await supertest(app).get('/v1/invoices/1?access_token=invoice-link-token'),
    'invoice lines': await supertest(app).get('/v1/invoices/1/lines?access_token=invoice-link-token')
  };
  const keysOf = (value) => (Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : []);
  for (const [name, response] of Object.entries(views)) {
    assert.equal(response.status, 200, name);
    assert.doesNotMatch(JSON.stringify(response.body), timeWords, `${name} mentions time`);
    assert.deepEqual(keysOf(response.body).filter((key) => /time|billable|archive|minute/i.test(key)), [], `${name} has a time field`);
  }
  // The client view is exactly the whitelisted fields, so a new column added to clients can never reach a client by accident.
  assert.deepEqual(Object.keys(views['client page'].body).filter((key) => !['id', 'name', 'contact', 'site_url', 'address1', 'address2', 'city', 'state', 'zipcode', 'international', 'intinfo', 'email_accounting', 'email_accounting_2', 'email_accounting_3', 'payment_terms', 'email'].includes(key)), []);

  // 3. The same requests as the signed-in owner do see the time data, so the checks above are not passing for lack of any.
  const owner = await request(app).get('/v1/time-entries');
  assert.equal(owner.status, 200);
  assert.ok(owner.body.length >= 4 && owner.body.some((entry) => entry.description === 'SECRET internal note'));
  assert.equal((await request(app).get('/v1/clients/1')).body.time_billable, false);
});
