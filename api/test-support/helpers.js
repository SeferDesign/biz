// Helpers shared by the API test files: an app wired to the in-memory store, and a supertest client that is already
// authenticated with the static API access token.
import supertest from 'supertest';
import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { createApp } from '../src/routing/app.js';
import { createMemoryStore } from './memory-store.js';

export const TEST_API_ACCESS_TOKEN = 'test-api-token';

export function encryptOtpSecret(secret, encryptionKey) {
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

export function request(app) {
  const agent = supertest(app);
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const original = agent[method].bind(agent);
    agent[method] = (...args) => original(...args).set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`);
  }
  return agent;
}

export function createTestApp(options = {}) {
  return createApp({ store: createMemoryStore(), apiAccessToken: TEST_API_ACCESS_TOKEN, buildEnv: 'local', ...options });
}

