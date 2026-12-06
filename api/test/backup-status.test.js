import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import supertest from 'supertest';
import { request, createTestApp } from '../test-support/helpers.js';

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
