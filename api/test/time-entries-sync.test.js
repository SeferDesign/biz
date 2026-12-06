// How time entry sync settles conflicts between devices, beyond the basics in time-entries.test.js. The rule is simple:
// per entry (by uuid) the later updated_at wins, a tie keeps what the server has, and the order of a request never matters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, request } from '../test-support/helpers.js';

const uuid = '0b7f6c52-3f4e-4f1b-9a52-1f0e5d3c7a11';
const entry = { uuid, client_id: 1, date: '2025-05-01', minutes: 60, description: 'Original', billable: true, updated_at: '2025-05-01T10:00:00.000Z' };
const sync = (app, body) => request(app).post('/v1/time-entries/sync').send(body);
const stored = async (app) => (await request(app).get('/v1/time-entries')).body;

test('two versions with the same updated_at keep what the server already has', async () => {
  const app = createTestApp();
  assert.equal((await sync(app, { entries: [entry] })).body.applied, 1);
  const tie = await sync(app, { entries: [{ ...entry, minutes: 90, description: 'Other device' }] });
  assert.equal(tie.body.applied, 0);
  const [current] = await stored(app);
  assert.equal(current.minutes, 60);
  assert.equal(current.description, 'Original');
});

test('a web edit made after an offline edit wins, and a later offline edit wins over the web edit', async () => {
  const app = createTestApp();
  const created = await request(app).post('/v1/time-entries').send({ client_id: 1, date: '2025-05-01', minutes: 60 });
  const { uuid: serverUuid } = created.body;
  assert.equal((await request(app).patch(`/v1/time-entries/${created.body.id}`).send({ minutes: 75 })).status, 200);

  // The device edited the entry an hour before the web edit, but only synced now.
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const offline = await sync(app, { entries: [{ uuid: serverUuid, client_id: 1, date: '2025-05-01', minutes: 15, updated_at: hourAgo }] });
  assert.equal(offline.body.applied, 0);
  assert.equal((await stored(app))[0].minutes, 75);

  // A device whose edit really is newer (its clock is a few minutes ahead, within the allowed skew) wins.
  const soon = new Date(Date.now() + 5 * 60_000).toISOString();
  const newer = await sync(app, { entries: [{ uuid: serverUuid, client_id: 1, date: '2025-05-01', minutes: 20, updated_at: soon }] });
  assert.equal(newer.body.applied, 1);
  assert.equal((await stored(app))[0].minutes, 20);
});

test('two versions of one entry in the same request settle the same way in either order', async () => {
  const older = { ...entry, minutes: 30, updated_at: '2025-05-01T10:00:00.000Z' };
  const newer = { ...entry, minutes: 45, updated_at: '2025-05-01T11:00:00.000Z' };
  const forwards = createTestApp();
  const backwards = createTestApp();
  assert.equal((await sync(forwards, { entries: [older, newer] })).body.applied, 2);
  assert.equal((await sync(backwards, { entries: [newer, older] })).body.applied, 1);
  assert.equal((await stored(forwards)).length, 1);
  assert.equal((await stored(backwards)).length, 1);
  assert.equal((await stored(forwards))[0].minutes, 45);
  assert.equal((await stored(backwards))[0].minutes, 45);
});

test('a delete is overruled by a newer edit and ignored when it is older than the last edit', async () => {
  const app = createTestApp();
  await sync(app, { entries: [entry] });

  const tombstone = (at) => ({ uuid, updated_at: at, deleted_at: at });
  assert.equal((await sync(app, { entries: [tombstone('2025-05-01T12:00:00.000Z')] })).body.applied, 1);
  assert.deepEqual(await stored(app), []);

  // Another device edited the entry after the delete: it comes back, exactly as that device sent it.
  const revived = await sync(app, { entries: [{ ...entry, minutes: 80, description: 'Edited elsewhere', updated_at: '2025-05-01T13:00:00.000Z' }] });
  assert.equal(revived.body.applied, 1);
  const [back] = await stored(app);
  assert.equal(back.minutes, 80);
  assert.equal(back.description, 'Edited elsewhere');
  assert.equal(back.deleted_at, null);

  // A delete that predates that edit does not remove it.
  assert.equal((await sync(app, { entries: [tombstone('2025-05-01T12:30:00.000Z')] })).body.applied, 0);
  assert.equal((await stored(app)).length, 1);
});

test('the same entry written with an upper-case uuid is the same entry', async () => {
  const app = createTestApp();
  await sync(app, { entries: [entry] });
  const shouted = await sync(app, { entries: [{ ...entry, uuid: uuid.toUpperCase(), minutes: 25, updated_at: '2025-05-01T11:00:00.000Z' }] });
  assert.equal(shouted.body.applied, 1);
  const items = await stored(app);
  assert.equal(items.length, 1);
  assert.equal(items[0].uuid, uuid);
  assert.equal(items[0].minutes, 25);
});

test('editing an archived entry from a device keeps it on its invoice, whatever invoice_id the device sends', async () => {
  const app = createTestApp();
  await sync(app, { entries: [entry] });
  const invoice = await request(app).post('/v1/invoices').send({ client_id: 1, date: '2025-06-02', cost: 100, status: 'draft', archive_time: true });
  assert.equal(invoice.status, 201);
  assert.equal((await stored(app))[0].invoice_id, invoice.body.id);

  // Archiving stamps the entry, so a device edit has to be newer than that to win (a minute ahead is within the clock skew).
  const minutesAhead = (count) => new Date(Date.now() + count * 60_000).toISOString();
  const edited = await sync(app, { entries: [{ ...entry, minutes: 90, invoice_id: null, updated_at: minutesAhead(1) }] });
  assert.equal(edited.body.applied, 1);
  const [after] = await stored(app);
  assert.equal(after.minutes, 90);
  assert.equal(after.invoice_id, invoice.body.id);
  assert.equal((await sync(app, { entries: [{ ...entry, invoice_id: 12345, updated_at: minutesAhead(2) }] })).body.applied, 1);
  assert.equal((await stored(app))[0].invoice_id, invoice.body.id);
});

test('a device that syncs from a saved cursor sees every change made since, exactly once per change', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-01T12:00:00.000Z') });
  const app = createTestApp();
  const first = await sync(app, { entries: [{ ...entry, updated_at: '2026-06-01T11:00:00.000Z' }] });
  const cursor = first.body.server_time;

  t.mock.timers.setTime(new Date('2026-06-01T12:05:00.000Z').getTime());
  const web = await request(app).post('/v1/time-entries').send({ client_id: 2, date: '2026-06-01', minutes: 10 });
  t.mock.timers.setTime(new Date('2026-06-01T12:10:00.000Z').getTime());
  await request(app).delete(`/v1/time-entries/${web.body.id}`);

  t.mock.timers.setTime(new Date('2026-06-01T12:20:00.000Z').getTime());
  const pulled = await sync(app, { since: cursor });
  const byUuid = Object.fromEntries(pulled.body.entries.map((item) => [item.uuid, item]));
  assert.equal(byUuid[web.body.uuid].deleted_at !== null, true, 'the delete reaches the device as a tombstone');
  assert.equal(pulled.body.entries.filter((item) => item.uuid === web.body.uuid).length, 1);
  // Nothing changed since the new cursor, so nothing comes back.
  const next = await sync(app, { since: pulled.body.server_time });
  assert.deepEqual(next.body.entries, []);
});
