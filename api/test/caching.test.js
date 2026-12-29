import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, hashSessionToken, SESSION_TTL_SECONDS } from '../src/auth/session.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, anonymous, request, createTestApp } from '../test-support/helpers.js';

const stored = 'private, no-cache';

async function signedInApp() {
  const store = createMemoryStore();
  const user = { id: 1, email: 'owner@example.com' };
  store.users.push(user);
  const token = createSessionToken();
  await store.createUserSession(user.id, hashSessionToken(token), SESSION_TTL_SECONDS);
  return { app: createTestApp({ store }), token };
}

test('a signed-in read is revalidated, and unchanged data answers 304', async () => {
  const app = createTestApp();
  const first = await request(app).get('/v1/vendors');
  assert.equal(first.headers['cache-control'], stored);
  assert.match(first.headers.vary, /Authorization/);
  assert.match(first.headers.vary, /Cookie/);
  const again = await request(app).get('/v1/vendors').set('If-None-Match', first.headers.etag);
  assert.equal(again.status, 304);
  assert.equal(again.text, '');
  await request(app).post('/v1/vendors').send({ name: 'New vendor' });
  const changed = await request(app).get('/v1/vendors').set('If-None-Match', first.headers.etag);
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.etag, first.headers.etag);
});

test('revalidating does not skip authentication', async () => {
  const { app, token } = await signedInApp();
  const first = await anonymous(app).get('/v1/vendors').set('Authorization', `Bearer ${token}`);
  assert.equal(first.headers['cache-control'], stored);
  for (const bearer of ['wrong', '']) {
    const refused = await anonymous(app).get('/v1/vendors').set('Authorization', `Bearer ${bearer}`).set('If-None-Match', first.headers.etag);
    assert.equal(refused.status, 401);
    assert.equal(refused.headers['cache-control'], 'no-store');
  }
});

test('signing out clears what the browser kept', async () => {
  const { app, token } = await signedInApp();
  const out = await anonymous(app).post('/v1/auth/logout').set('Authorization', `Bearer ${token}`);
  assert.equal(out.status, 204);
  assert.equal(out.headers['clear-site-data'], '"cache"');
});

test('sign-in, token and secret-bearing responses are never stored', async () => {
  const { app, token } = await signedInApp();
  const signedIn = (path) => anonymous(app).get(path).set('Authorization', `Bearer ${token}`);
  const unstored = async (response, status = 200) => {
    const answer = await response;
    assert.equal(answer.status, status);
    assert.equal(answer.headers['cache-control'], 'no-store');
  };
  await unstored(signedIn('/v1/auth/session'));
  await unstored(signedIn('/v1/auth/api-keys'));
  await unstored(signedIn('/v1/vendors/999999'), 404);
  // The API token is not accepted from a URL.
  await unstored(anonymous(app).get('/v1/vendors').query({ access_token: TEST_API_ACCESS_TOKEN }), 401);

  const client = (await request(app).post('/v1/clients').send({ name: 'Linked' })).body;
  const { access_token: link } = (await request(app).post(`/v1/clients/${client.id}/access-token`)).body;
  await unstored(signedIn(`/v1/clients/${client.id}`));
  // Lists leave the link's token out, so they may be kept.
  const created = (await request(app).post('/v1/invoices').send({ client_id: client.id, date: '2026-01-02', cost: 5 })).body;
  await request(app).post(`/v1/invoices/${created.id}/access-token`);
  await unstored(signedIn(`/v1/invoices/${created.id}`));
  for (const path of ['/v1/clients', '/v1/clients?page=1', '/v1/invoices', '/v1/invoices?page=1',
    `/v1/clients/${client.id}/invoices?include_drafts=true`]) {
    const answer = await signedIn(path);
    assert.equal(answer.headers['cache-control'], stored, path);
    assert.ok((answer.body.items ?? answer.body).length, path);
    assert.doesNotMatch(answer.text, /access_token/, path);
  }
  // A record's public link.
  await unstored(anonymous(app).get(`/v1/clients/${client.id}`).query({ access_token: link }));
});
