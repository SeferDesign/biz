import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import supertest from 'supertest';
import { appVersion } from '../src/version.js';
import { createTestApp } from '../test-support/helpers.js';

test('the API reports its version on /v1/health and in the OpenAPI document', async () => {
  const app = createTestApp();
  assert.equal((await supertest(app).get('/v1/health')).body.version, appVersion);
  assert.equal((await supertest(app).get('/v1/openapi.json')).body.info.version, appVersion);
});

test('APP_VERSION sets the version and it is "dev" without one', () => {
  const read = (env) => execFileSync(process.execPath, ['--input-type=module', '-e', "import { appVersion } from './src/version.js'; console.log(appVersion)"], {
    cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, ...env }, encoding: 'utf8'
  }).trim();
  assert.equal(read({ APP_VERSION: '2026.12.001' }), '2026.12.001');
  assert.equal(read({}), 'dev');
});
