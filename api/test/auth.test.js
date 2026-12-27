import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { createSessionToken, generateTotpCode, hashSessionToken, validOtpTimestep } from '../src/auth/session.js';
import { seedUser } from '../src/db/seed.js';
import { createApp } from '../src/routing/app.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, anonymous, encryptOtpSecret } from '../test-support/helpers.js';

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

  const denied = await anonymous(app).get('/v1/invoices').set('Authorization', 'Bearer wrong-key');
  assert.equal(denied.status, 401);

  const allowed = await anonymous(app).get('/v1/invoices').set('Authorization', 'Bearer managed-key-1');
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

  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${login.body.access_token}`;

  const firstKey = 'integration-key-000000000000000-0001';
  const secondKey = 'integration-key-000000000000000-0002';
  assert.equal((await anonymous(app).get('/v1/auth/api-keys')).status, 401);
  const short = await anonymous(app).post('/v1/auth/api-keys').set('Authorization', authorization).send({ label: 'Short', key: 'test' });
  assert.equal(short.status, 400);
  assert.match(short.body.error, /at least 32/);
  const created = await anonymous(app).post('/v1/auth/api-keys').set('Authorization', authorization).send({
    label: 'Integration Key',
    key: firstKey
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.label, 'Integration Key');
  assert.equal(created.body.key, firstKey);
  assert.equal(created.body.last_used_at, null);

  const duplicate = await anonymous(app).post('/v1/auth/api-keys').set('Authorization', authorization).send({
    label: 'Duplicate',
    key: firstKey
  });
  assert.equal(duplicate.status, 409);

  const listed = await anonymous(app).get('/v1/auth/api-keys').set('Authorization', authorization);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.length, 1);
  // The value is shown once, when the key is created: the list carries a preview, and the store keeps only a digest.
  assert.equal(listed.body[0].key, undefined);
  assert.equal(listed.body[0].key_preview, 'inte...0001');
  assert.ok(!JSON.stringify(await store.getApiKeysByUser(user.id)).includes(firstKey));

  const updated = await anonymous(app)
    .patch(`/v1/auth/api-keys/${created.body.id}`)
    .set('Authorization', authorization)
    .send({ label: 'Production Key', key: secondKey });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.label, 'Production Key');
  assert.equal(updated.body.key, secondKey);

  assert.equal((await anonymous(app).get('/v1/invoices').set('Authorization', `Bearer ${firstKey}`)).status, 401);
  assert.equal((await anonymous(app).get('/v1/invoices').set('Authorization', `Bearer ${secondKey}`)).status, 200);

  const removed = await anonymous(app)
    .delete(`/v1/auth/api-keys/${created.body.id}`)
    .set('Authorization', authorization);
  assert.equal(removed.status, 204);
  assert.equal((await anonymous(app).get('/v1/auth/api-keys').set('Authorization', authorization)).body.length, 0);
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
  const firstLogin = await anonymous(app).post('/v1/auth/login').send({ email: firstUser.email, password: 'example123' });
  const secondLogin = await anonymous(app).post('/v1/auth/login').send({ email: firstUser.email, password: 'example123' });
  const otherLogin = await anonymous(app).post('/v1/auth/login').send({ email: secondUser.email, password: 'example123' });
  const firstAuth = `Bearer ${firstLogin.body.access_token}`;
  const secondAuth = `Bearer ${secondLogin.body.access_token}`;
  const otherAuth = `Bearer ${otherLogin.body.access_token}`;

  assert.equal((await anonymous(app).post('/v1/auth/logout')
    .set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 401);

  const listed = await anonymous(app).get('/v1/auth/sessions').set('Authorization', firstAuth);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.length, 2);
  const currentSession = listed.body.find((session) => session.current);
  const otherSession = listed.body.find((session) => !session.current);
  assert.ok(currentSession);
  assert.ok(otherSession);

  assert.equal((await anonymous(app).delete(`/v1/auth/sessions/${currentSession.id}`).set('Authorization', otherAuth)).status, 404);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 200);

  assert.equal((await anonymous(app).delete(`/v1/auth/sessions/${otherSession.id}`).set('Authorization', firstAuth)).status, 204);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', secondAuth)).status, 401);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 200);

  assert.equal((await anonymous(app).post('/v1/auth/logout').set('Authorization', firstAuth)).status, 204);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 401);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', otherAuth)).status, 200);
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

  assert.equal((await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'incorrect', otp_attempt: '000000' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse' })).status, 401);

  const otp = generateTotpCode('JBSWY3DPEHPK3PXP');
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse', otp_attempt: otp });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.id, user.id);
  const sessionCookie = login.headers['set-cookie'].find((cookie) => cookie.startsWith('biz_session='));
  assert.match(sessionCookie, /Max-Age=2592000;/);
  assert.match(sessionCookie, /HttpOnly/);
  const restartedApp = createApp({ store, apiAccessToken, otpSecretEncryptionKey: otpKey });
  assert.equal((await anonymous(restartedApp).get('/v1/auth/session').set('Cookie', sessionCookie.split(';')[0])).status, 200);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${login.body.access_token}`)).status, 200);
  assert.equal((await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse', otp_attempt: otp })).status, 401);
  const step = Math.floor(Date.now() / 30_000);
  const secret = 'JBSWY3DPEHPK3PXP';
  const stored = { ...user, consumed_timestep: step };
  // The consumed code and the one before it are refused; the next one is not, and is recorded as its own step.
  assert.equal(validOtpTimestep(stored, generateTotpCode(secret, step * 30_000), otpKey, step * 30_000), null);
  assert.equal(validOtpTimestep(stored, generateTotpCode(secret, (step - 1) * 30_000), otpKey, step * 30_000), null);
  assert.equal(validOtpTimestep(stored, generateTotpCode(secret, (step + 1) * 30_000), otpKey, step * 30_000), step + 1);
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
  assert.equal((await anonymous(app).get('/v1/auth/security')).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/otp/setup').send({})).status, 401);
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const session = `Bearer ${login.body.access_token}`;

  const initial = await anonymous(app).get('/v1/auth/security').set('Authorization', session);
  assert.deepEqual(initial.body, { otp_enabled: false, otp_configured: false, passkeys: [] });
  const setup = await anonymous(app).post('/v1/auth/otp/setup').set('Authorization', session);
  assert.equal(setup.status, 200);
  assert.match(setup.body.secret, /^[A-Z2-7]{32}$/);
  assert.match(setup.body.otpauth_uri, /^otpauth:\/\/totp\//);

  const code = generateTotpCode(setup.body.secret);
  const enabled = await anonymous(app).post('/v1/auth/otp/enable').set('Authorization', session).send({ otp_attempt: code });
  assert.deepEqual(enabled.body, { otp_enabled: true, otp_configured: true, passkeys: [] });
  assert.equal((await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/otp/disable').set('Authorization', session).send({ otp_attempt: '000000' })).status, 401);

  user.consumed_timestep = Math.floor(Date.now() / 30_000) - 1;
  assert.notEqual(validOtpTimestep(await store.getUserOtpSettings(user.id), generateTotpCode(setup.body.secret), otpKey), null);
  const disabled = await anonymous(app).post('/v1/auth/otp/disable').set('Authorization', session)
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
  assert.equal((await anonymous(app).post('/v1/auth/passkeys/registration/options')).status, 401);

  const passwordLogin = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${passwordLogin.body.access_token}`;
  const registration = await anonymous(app).post('/v1/auth/passkeys/registration/options').set('Authorization', authorization);
  assert.equal(registration.status, 200);
  assert.equal(registration.body.publicKey.challenge, 'registration-challenge');
  assert.equal(registrationOptions.rpID, 'biz.example');
  assert.equal(registrationOptions.userName, user.email);
  assert.deepEqual(registrationOptions.authenticatorSelection, { residentKey: 'required', userVerification: 'required' });

  const registered = await anonymous(app).post('/v1/auth/passkeys/registration/verify')
    .set('Authorization', authorization)
    .send({
      challenge_id: registration.body.challenge_id,
      name: 'MacBook',
      credential: { id: 'passkey-credential', challenge: 'registration-challenge', response: { transports: ['internal'] } }
    });
  assert.equal(registered.status, 201);
  assert.equal(registered.body.name, 'MacBook');

  const settings = await anonymous(app).get('/v1/auth/security').set('Authorization', authorization);
  assert.equal(settings.body.passkeys.length, 1);
  assert.equal(settings.body.passkeys[0].name, 'MacBook');
  const nextRegistration = await anonymous(app).post('/v1/auth/passkeys/registration/options').set('Authorization', authorization);
  assert.deepEqual(registrationOptions.excludeCredentials, [{ id: 'passkey-credential', transports: ['internal'] }]);
  assert.equal(nextRegistration.status, 200);

  const authentication = await anonymous(app).post('/v1/auth/passkeys/authentication/options');
  assert.equal(authentication.status, 200);
  const passkeyLogin = await anonymous(app).post('/v1/auth/passkeys/authentication/verify').send({
    challenge_id: authentication.body.challenge_id,
    credential: { id: 'passkey-credential', challenge: 'authentication-challenge' }
  });
  assert.equal(passkeyLogin.status, 200);
  assert.equal(passkeyLogin.body.user.id, user.id);
  const replay = await anonymous(app).post('/v1/auth/passkeys/authentication/verify').send({
    challenge_id: authentication.body.challenge_id,
    credential: { id: 'passkey-credential', challenge: 'authentication-challenge' }
  });
  assert.equal(replay.status, 401);

  const passkeyId = settings.body.passkeys[0].id;
  assert.equal((await anonymous(app).delete(`/v1/auth/passkeys/${passkeyId}`).set('Authorization', authorization)).status, 204);
  assert.deepEqual((await anonymous(app).get('/v1/auth/security').set('Authorization', authorization)).body.passkeys, []);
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

  const unknown = await anonymous(app).post('/v1/auth/password-reset').send({ email: 'unknown@example.test' });
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const requested = await anonymous(app).post('/v1/auth/password-reset').send({ email: user.email });
  assert.equal(unknown.status, 202);
  assert.deepEqual(requested.body, unknown.body);
  assert.equal(resetEmail.email, user.email);
  assert.equal(resetEmail.token.length, 43);
  assert.notEqual(user.reset_password_token, resetEmail.token);

  const reset = await anonymous(app).post('/v1/auth/password-reset/confirm').send({
    token: resetEmail.token,
    password: 'new-password'
  });
  assert.equal(reset.status, 200);
  assert.equal(await bcrypt.compare('new-password', user.encrypted_password), true);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${login.body.access_token}`)).status, 401);
  assert.equal(user.reset_password_token, null);
  assert.equal((await anonymous(app).post('/v1/auth/password-reset/confirm').send({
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
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const otherLogin = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const authorization = `Bearer ${login.body.access_token}`;

  assert.equal((await anonymous(app).post('/v1/auth/password').send({ current_password: 'old-password', new_password: 'new-password' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/password').set('Authorization', authorization)
    .send({ current_password: 'wrong-password', new_password: 'new-password' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/password').set('Authorization', authorization)
    .send({ current_password: 'old-password', new_password: 'new-password' })).status, 200);
  assert.equal(await bcrypt.compare('new-password', user.encrypted_password), true);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', authorization)).status, 200);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${otherLogin.body.access_token}`)).status, 401);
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
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${login.body.access_token}`;

  const profile = await anonymous(app).get('/v1/auth/profile').set('Authorization', authorization);
  assert.equal(profile.status, 200);
  assert.equal(profile.body.user.first_name, '');
  assert.equal(profile.body.user.last_name, '');

  const updated = await anonymous(app).patch('/v1/auth/profile').set('Authorization', authorization).send({
    first_name: '  Rob  ',
    last_name: ' Sefer '
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.user.first_name, 'Rob');
  assert.equal(updated.body.user.last_name, 'Sefer');

  const session = await anonymous(app).get('/v1/auth/session').set('Authorization', authorization);
  assert.equal(session.status, 200);
  assert.equal(session.body.user.first_name, 'Rob');
  assert.equal(session.body.user.last_name, 'Sefer');

  const blanked = await anonymous(app).patch('/v1/auth/profile').set('Authorization', authorization).send({
    first_name: null,
    last_name: ''
  });
  assert.equal(blanked.status, 200);
  assert.equal(blanked.body.user.first_name, '');
  assert.equal(blanked.body.user.last_name, '');
});

test('API keys carry a scope: read-only keys can read but not change anything, and new keys default to full access', async () => {
  const store = createMemoryStore();
  const user = { id: 72, email: 'scoped-keys@example.test', encrypted_password: await bcrypt.hash('example123', 4), otp_required_for_login: false };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const session = { Authorization: `Bearer ${login.body.access_token}` };
  const long = (key) => key.padEnd(32, '0');
  const createKey = (body) => anonymous(app).post('/v1/auth/api-keys').set(session).send({ label: 'Key', ...body, key: long(body.key) });
  const withKey = (key) => ({ Authorization: `Bearer ${long(key)}` });

  assert.equal((await createKey({ key: 'default-key' })).body.scope, 'read write');
  assert.equal((await createKey({ key: 'read-key', scope: 'read' })).body.scope, 'read');
  assert.equal((await createKey({ key: 'write-only-key', scope: 'write' })).body.scope, 'read write');
  const invalid = await createKey({ key: 'bad-key', scope: 'admin' });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /scope/);

  assert.equal((await anonymous(app).get('/v1/clients').set(withKey('read-key'))).status, 200);
  const blocked = await anonymous(app).post('/v1/clients').set(withKey('read-key')).send({ name: 'Nope Inc.' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'insufficient_scope');
  assert.equal((await anonymous(app).post('/v1/clients').set(withKey('default-key')).send({ name: 'Yes Inc.' })).status, 201);

  // Changing a key's scope takes effect straight away, in both directions.
  const [readKey] = (await anonymous(app).get('/v1/auth/api-keys').set(session)).body.filter((entry) => entry.scope === 'read');
  assert.equal(readKey.scope, 'read');
  const widened = await anonymous(app).patch(`/v1/auth/api-keys/${readKey.id}`).set(session).send({ scope: 'read write' });
  assert.equal(widened.body.scope, 'read write');
  assert.equal((await anonymous(app).post('/v1/clients').set(withKey('read-key')).send({ name: 'Now allowed' })).status, 201);
  const narrowed = await anonymous(app).patch(`/v1/auth/api-keys/${readKey.id}`).set(session).send({ scope: 'read' });
  assert.equal(narrowed.body.scope, 'read');
  assert.equal((await anonymous(app).post('/v1/clients').set(withKey('read-key')).send({ name: 'Blocked again' })).status, 403);
  assert.equal((await anonymous(app).patch(`/v1/auth/api-keys/${readKey.id}`).set(session).send({ scope: 'nope' })).status, 400);

  // Like any API key, a read-only one still cannot reach the account routes.
  assert.equal((await anonymous(app).get('/v1/auth/api-keys').set(withKey('default-key'))).status, 401);
});

test('a password reset signs the owner out everywhere: sessions, API keys and connected apps', async () => {
  const store = createMemoryStore();
  const user = { id: 73, email: 'reset-keys@example.test', encrypted_password: await bcrypt.hash('example123', 4), otp_required_for_login: false };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  await store.createApiKey(user.id, { label: 'CLI', key: 'cli-key-before-reset' });
  const grant = await store.createOAuthGrant({ user_id: user.id, client_id: 'client-1', scope: 'read' });
  assert.equal((await anonymous(app).get('/v1/invoices').set('Authorization', 'Bearer cli-key-before-reset')).status, 200);

  const token = 'r'.repeat(40);
  await store.createPasswordReset(user.id, createHash('sha256').update(token).digest('hex'));
  const reset = await anonymous(app).post('/v1/auth/password-reset/confirm').send({ token, password: 'a-new-password' });
  assert.equal(reset.status, 200);

  assert.equal((await anonymous(app).get('/v1/invoices').set('Authorization', 'Bearer cli-key-before-reset')).status, 401);
  assert.deepEqual(await store.getApiKeysByUser(user.id), []);
  assert.equal((await store.getOAuthGrantsByUser(user.id)).some((item) => item.id === grant.id), false);
});

test('repeated failed sign-ins lock one account for a while', async () => {
  const store = createMemoryStore();
  const user = { id: 74, email: 'locked@example.test', encrypted_password: await bcrypt.hash('example123', 4), otp_required_for_login: false };
  const other = { id: 75, email: 'other@example.test', encrypted_password: await bcrypt.hash('example123', 4), otp_required_for_login: false };
  store.users.push(user, other);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN, rateLimits: { auth: { limit: 1000 } } });
  const signIn = (email, password) => anonymous(app).post('/v1/auth/login').send({ email, password });

  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await signIn(user.email, 'wrong-password')).status, 401);
  }
  const locked = await signIn(user.email, 'example123');
  assert.equal(locked.status, 429);
  assert.match(locked.body.error, /Too many failed sign-in attempts/);
  assert.equal((await signIn(other.email, 'example123')).status, 200);
  assert.equal((await signIn('nobody@example.test', 'whatever')).status, 401);
});
