import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { SESSION_TTL_SECONDS, createSessionToken, hashSessionToken } from '../src/auth/session.js';
import { createApp } from '../src/routing/app.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, anonymous } from '../test-support/helpers.js';

const api = 'https://api.example.test';
const redirectUri = 'https://client.example.test/callback';

async function setup() {
  const store = createMemoryStore();
  store.users.push({ id: 1, email: 'owner@example.test' });
  const sessionToken = createSessionToken();
  await store.createUserSession(1, hashSessionToken(sessionToken), SESSION_TTL_SECONDS);
  const app = createApp({
    store,
    apiAccessToken: TEST_API_ACCESS_TOKEN,
    buildEnv: 'local',
    publicAppUrl: 'https://app.example.test',
    publicApiUrl: api
  });
  const session = { Authorization: `Bearer ${sessionToken}` };

  const register = (body = {}) => anonymous(app).post('/v1/oauth/register').send({ client_name: 'Test client', redirect_uris: [redirectUri], ...body });
  const pkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
  };
  const authorizeParams = (clientId, challenge, extra = {}) => ({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', ...extra
  });
  const token = (body) => anonymous(app).post('/v1/oauth/token')
    .set('Content-Type', 'application/x-www-form-urlencoded')
    .send(new URLSearchParams(body).toString());

  // Registers a client and walks it through approval, returning its token response.
  async function connect({ scope, granted } = {}) {
    const clientId = (await register()).body.client_id;
    const { verifier, challenge } = pkce();
    const approved = await anonymous(app).post('/v1/auth/oauth/authorization').set(session).send({
      ...authorizeParams(clientId, challenge, scope === undefined ? {} : { scope }),
      approve: true,
      granted_scopes: granted ?? ['read']
    });
    assert.equal(approved.status, 200, approved.text);
    const code = new URL(approved.body.redirect_to).searchParams.get('code');
    const exchanged = await token({ grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirectUri, code_verifier: verifier });
    return { clientId, code, verifier, exchanged, tokens: exchanged.body };
  }
  const bearer = (value) => ({ Authorization: `Bearer ${value}` });

  return { app, store, session, register, pkce, authorizeParams, token, connect, bearer };
}

test('discovery documents point clients at the sign-in endpoints', async () => {
  const { app } = await setup();
  const resource = await anonymous(app).get('/.well-known/oauth-protected-resource/v1/mcp');
  assert.equal(resource.status, 200);
  assert.equal(resource.body.resource, `${api}/v1/mcp`);
  assert.deepEqual(resource.body.authorization_servers, [api]);
  assert.deepEqual(resource.body.scopes_supported, ['read', 'write']);
  assert.equal(resource.headers['access-control-allow-origin'], '*');

  const server = await anonymous(app).get('/.well-known/oauth-authorization-server');
  assert.equal(server.body.issuer, api);
  assert.equal(server.body.authorization_endpoint, 'https://app.example.test/oauth/authorize');
  assert.equal(server.body.token_endpoint, `${api}/v1/oauth/token`);
  assert.equal(server.body.registration_endpoint, `${api}/v1/oauth/register`);
  assert.deepEqual(server.body.code_challenge_methods_supported, ['S256']);

  const unconfigured = createApp({ store: createMemoryStore(), apiAccessToken: TEST_API_ACCESS_TOKEN });
  assert.equal((await anonymous(unconfigured).get('/.well-known/oauth-authorization-server')).status, 404);
});

test('an unauthenticated MCP request is told where to sign in', async () => {
  const { app } = await setup();
  const rejected = await anonymous(app).post('/v1/mcp').send({});
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers['www-authenticate'], `Bearer resource_metadata="${api}/.well-known/oauth-protected-resource/v1/mcp"`);
  assert.equal((await anonymous(app).get('/v1/clients')).headers['www-authenticate'], 'Bearer');
});

test('clients register as public clients with validated redirect URIs', async () => {
  const { register } = await setup();
  const created = await register({ redirect_uris: [redirectUri, 'http://127.0.0.1:8123/callback', 'cursor://app/callback'] });
  assert.equal(created.status, 201);
  assert.match(created.body.client_id, /^sbc_/);
  assert.equal(created.body.token_endpoint_auth_method, 'none');
  for (const bad of [[], ['http://example.test/callback'], ['javascript:alert(1)'], ['https://client.example.test/cb#frag'], ['not a url'], 'https://x.test']) {
    const rejected = await register({ redirect_uris: bad });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error, 'invalid_redirect_uri');
  }
  assert.equal((await register({ token_endpoint_auth_method: 'client_secret_basic' })).body.error, 'invalid_client_metadata');
  assert.equal((await register({ client_name: '\u0007  ' })).body.client_name, 'Unnamed application');
});

test('the consent page can look up a request and rejects a bad one', async () => {
  const { app, session, register, pkce, authorizeParams } = await setup();
  const clientId = (await register({ client_name: 'Claude' })).body.client_id;
  const { challenge } = pkce();
  const lookup = (params) => anonymous(app).get('/v1/auth/oauth/authorization').set(session).query(params);

  assert.equal((await anonymous(app).get('/v1/auth/oauth/authorization').query(authorizeParams(clientId, challenge))).status, 401);
  const asked = await lookup(authorizeParams(clientId, challenge));
  assert.equal(asked.status, 200);
  assert.equal(asked.body.client.client_name, 'Claude');
  // With no scope requested the person chooses, starting from read only.
  assert.deepEqual(asked.body.available_scopes, ['read', 'write']);
  assert.deepEqual(asked.body.selected_scopes, ['read']);
  assert.deepEqual((await lookup(authorizeParams(clientId, challenge, { scope: 'read' }))).body.available_scopes, ['read']);
  assert.deepEqual((await lookup(authorizeParams(clientId, challenge, { scope: 'write' }))).body.available_scopes, ['read', 'write']);

  const errorFor = async (params) => (await lookup(params)).body.code;
  assert.equal(await errorFor(authorizeParams('sbc_unknown', challenge)), 'invalid_client');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { redirect_uri: 'https://evil.example.test/callback' })), 'invalid_redirect_uri');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { response_type: 'token' })), 'unsupported_response_type');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { code_challenge_method: 'plain' })), 'invalid_request');
  assert.equal(await errorFor(authorizeParams(clientId, 'short')), 'invalid_request');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { scope: 'read admin' })), 'invalid_scope');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { resource: 'https://other.example.test/mcp' })), 'invalid_target');
  assert.equal((await lookup(authorizeParams(clientId, challenge, { resource: `${api}/v1/mcp` }))).status, 200);
});

test('loopback clients may use any port', async () => {
  const { app, session, register, pkce, authorizeParams } = await setup();
  const clientId = (await register({ redirect_uris: ['http://127.0.0.1/callback'] })).body.client_id;
  const { challenge } = pkce();
  const params = authorizeParams(clientId, challenge, { redirect_uri: 'http://127.0.0.1:49152/callback' });
  assert.equal((await anonymous(app).get('/v1/auth/oauth/authorization').set(session).query(params)).status, 200);
});

test('denying sends the client back with access_denied and issues nothing', async () => {
  const { app, session, register, pkce, authorizeParams, store } = await setup();
  const clientId = (await register()).body.client_id;
  const denied = await anonymous(app).post('/v1/auth/oauth/authorization').set(session)
    .send({ ...authorizeParams(clientId, pkce().challenge), approve: false });
  const target = new URL(denied.body.redirect_to);
  assert.equal(target.origin + target.pathname, redirectUri);
  assert.equal(target.searchParams.get('error'), 'access_denied');
  assert.equal(target.searchParams.get('state'), 'xyz');
  assert.equal(target.searchParams.get('code'), null);
  assert.deepEqual(await store.getOAuthGrantsByUser(1), []);
});

test('the granted scopes must come from what was offered, and read is required', async () => {
  const { app, session, register, pkce, authorizeParams } = await setup();
  const clientId = (await register()).body.client_id;
  const approve = (scope, granted) => anonymous(app).post('/v1/auth/oauth/authorization').set(session)
    .send({ ...authorizeParams(clientId, pkce().challenge, { scope }), approve: true, granted_scopes: granted });
  assert.equal((await approve('read', ['read', 'write'])).status, 400);
  assert.equal((await approve('read write', ['write'])).status, 400);
  assert.equal((await approve('read write', ['read', 'nope'])).status, 400);
  assert.equal((await approve('read write', undefined)).status, 400);
  assert.equal((await approve('read write', ['read'])).status, 200);
});

test('a code is exchanged once, with the matching PKCE verifier, for tokens limited to the granted scopes', async () => {
  const { app, token, connect, bearer } = await setup();
  const { exchanged, tokens, code, clientId, verifier } = await connect({ scope: 'read write', granted: ['read'] });
  assert.equal(exchanged.status, 200);
  assert.equal(exchanged.headers['cache-control'], 'no-store');
  assert.equal(tokens.token_type, 'Bearer');
  assert.equal(tokens.scope, 'read');
  assert.equal(tokens.expires_in, 3600);
  assert.match(tokens.access_token, /^sbo_/);
  assert.match(tokens.refresh_token, /^sbr_/);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(tokens.access_token))).status, 200);

  const replay = await token({ grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirectUri, code_verifier: verifier });
  assert.equal(replay.status, 400);
  assert.equal(replay.body.error, 'invalid_grant');
});

test('a code cannot be exchanged with the wrong verifier, redirect, or client', async () => {
  const { app, session, register, pkce, authorizeParams, token } = await setup();
  const clientId = (await register()).body.client_id;
  const otherClientId = (await register()).body.client_id;
  const issue = async () => {
    const { verifier, challenge } = pkce();
    const approved = await anonymous(app).post('/v1/auth/oauth/authorization').set(session)
      .send({ ...authorizeParams(clientId, challenge), approve: true, granted_scopes: ['read'] });
    return { verifier, code: new URL(approved.body.redirect_to).searchParams.get('code') };
  };
  const exchange = (body) => token({ grant_type: 'authorization_code', redirect_uri: redirectUri, ...body });

  let { code, verifier } = await issue();
  assert.equal((await exchange({ client_id: clientId, code, code_verifier: pkce().verifier })).status, 400);
  ({ code, verifier } = await issue());
  assert.equal((await exchange({ client_id: clientId, code, code_verifier: verifier, redirect_uri: 'https://client.example.test/other' })).status, 400);
  ({ code, verifier } = await issue());
  assert.equal((await exchange({ client_id: otherClientId, code, code_verifier: verifier })).status, 400);
  ({ code, verifier } = await issue());
  assert.equal((await exchange({ client_id: clientId, code, code_verifier: 'short' })).status, 400);
  ({ code, verifier } = await issue());
  assert.equal((await exchange({ client_id: clientId, code, code_verifier: verifier })).status, 200);

  assert.equal((await exchange({ client_id: 'sbc_unknown', code, code_verifier: verifier })).status, 401);
  assert.equal((await token({ grant_type: 'password', client_id: clientId })).body.error, 'unsupported_grant_type');
});

test('read-only tokens can read but not change anything; write tokens can do both', async () => {
  const { app, connect, bearer } = await setup();
  const readOnly = (await connect({ granted: ['read'] })).tokens;
  const readWrite = (await connect({ scope: 'read write', granted: ['read', 'write'] })).tokens;

  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(readOnly.access_token))).status, 200);
  const blocked = await anonymous(app).post('/v1/clients').set(bearer(readOnly.access_token)).send({ name: 'Nope Inc.' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'insufficient_scope');
  assert.match(blocked.headers['www-authenticate'], /insufficient_scope/);
  assert.equal((await anonymous(app).delete('/v1/clients/1').set(bearer(readOnly.access_token))).status, 403);

  assert.equal(readWrite.scope, 'read write');
  assert.equal((await anonymous(app).post('/v1/clients').set(bearer(readWrite.access_token)).send({ name: 'Yes Inc.' })).status, 201);
});

test('OAuth tokens are accepted by the MCP endpoint, which lists tools to match their scopes', async () => {
  const { app, connect, bearer } = await setup();
  const list = async (tokens) => (await anonymous(app).post('/v1/mcp')
    .set({ ...bearer(tokens.access_token), Accept: 'application/json, text/event-stream' })
    .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })).body.result.tools.map((tool) => tool.name);

  const readOnly = await list((await connect()).tokens);
  assert.ok(readOnly.includes('list_clients') && readOnly.includes('biz_api_openapi'));
  assert.ok(!readOnly.includes('log_time') && !readOnly.includes('update_client'));

  const readWrite = await list((await connect({ scope: 'read write', granted: ['read', 'write'] })).tokens);
  assert.ok(readWrite.includes('list_clients') && readWrite.includes('log_time') && readWrite.includes('update_client'));
});

test('OAuth tokens cannot use the account routes', async () => {
  const { app, connect, bearer } = await setup();
  const { access_token: accessToken } = (await connect({ scope: 'read write', granted: ['read', 'write'] })).tokens;
  assert.equal((await anonymous(app).get('/v1/auth/api-keys').set(bearer(accessToken))).status, 401);
  assert.equal((await anonymous(app).get('/v1/auth/oauth/grants').set(bearer(accessToken))).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/oauth/authorization').set(bearer(accessToken)).send({})).status, 401);
});

test('refresh tokens rotate, and replaying a spent one revokes the grant', async () => {
  const { app, connect, token, bearer } = await setup();
  const { clientId, tokens } = await connect({ scope: 'read write', granted: ['read', 'write'] });

  const refreshed = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.body.scope, 'read write');
  assert.notEqual(refreshed.body.access_token, tokens.access_token);
  assert.notEqual(refreshed.body.refresh_token, tokens.refresh_token);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(refreshed.body.access_token))).status, 200);

  const replay = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  assert.equal(replay.status, 400);
  assert.equal(replay.body.error, 'invalid_grant');
  // The leak ends everything the grant issued, including the newest tokens.
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(refreshed.body.access_token))).status, 401);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshed.body.refresh_token })).status, 400);
});

test('a refresh token only works for the client it was issued to', async () => {
  const { register, connect, token } = await setup();
  const { tokens } = await connect();
  const other = (await register()).body.client_id;
  assert.equal((await token({ grant_type: 'refresh_token', client_id: other, refresh_token: tokens.refresh_token })).status, 400);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: other, refresh_token: tokens.access_token })).status, 400);
});

test('expired access tokens are rejected', async () => {
  const { app, store, connect, bearer } = await setup();
  const { access_token: accessToken } = (await connect()).tokens;
  for (const entry of store.oauthTokens) entry.expires_at = Date.now() - 1000;
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(accessToken))).status, 401);
});

test('people list and revoke their connected apps, which stops the tokens working', async () => {
  const { app, session, connect, bearer } = await setup();
  const { tokens } = await connect({ scope: 'read write', granted: ['read', 'write'] });
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(tokens.access_token))).status, 200);

  const listed = await anonymous(app).get('/v1/auth/oauth/grants').set(session);
  assert.equal(listed.body.length, 1);
  assert.equal(listed.body[0].client_name, 'Test client');
  assert.equal(listed.body[0].scope, 'read write');
  assert.ok(listed.body[0].last_used_at);

  assert.equal((await anonymous(app).delete('/v1/auth/oauth/grants/999').set(session)).status, 404);
  assert.equal((await anonymous(app).delete(`/v1/auth/oauth/grants/${listed.body[0].id}`).set(session)).status, 204);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(tokens.access_token))).status, 401);
  assert.deepEqual((await anonymous(app).get('/v1/auth/oauth/grants').set(session)).body, []);
});

test('a client can revoke its own tokens', async () => {
  const { app, connect, token, bearer } = await setup();
  const { clientId, tokens } = await connect();
  const revoked = await anonymous(app).post('/v1/oauth/revoke').set('Content-Type', 'application/x-www-form-urlencoded')
    .send(new URLSearchParams({ token: tokens.refresh_token }).toString());
  assert.equal(revoked.status, 200);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(tokens.access_token))).status, 401);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token })).status, 400);
  assert.equal((await anonymous(app).post('/v1/oauth/revoke').send({ token: 'unknown' })).status, 200);
});

test('the open endpoints accept requests from any origin and registration is rate limited', async () => {
  const { app } = await setup();
  const preflight = await anonymous(app).options('/v1/oauth/token').set('Origin', 'https://inspector.example.test');
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], '*');
  const browser = await anonymous(app).post('/v1/oauth/register').set('Origin', 'https://inspector.example.test')
    .send({ redirect_uris: [redirectUri] });
  assert.equal(browser.status, 201);
  // Cookie-authenticated routes still refuse unknown origins.
  assert.equal((await anonymous(app).post('/v1/auth/oauth/authorization').set('Origin', 'https://inspector.example.test').set('Cookie', 'biz_session=x').send({})).status, 403);

  const limited = createApp({ store: createMemoryStore(), apiAccessToken: TEST_API_ACCESS_TOKEN, publicAppUrl: 'https://app.example.test', rateLimits: { register: { limit: 2 } } });
  const attempt = () => anonymous(limited).post('/v1/oauth/register').send({ redirect_uris: [redirectUri] });
  assert.equal((await attempt()).status, 201);
  assert.equal((await attempt()).status, 201);
  assert.equal((await attempt()).status, 429);
  // Signing in has its own budget.
  assert.equal((await anonymous(limited).post('/v1/auth/login').send({})).status, 401);
});
