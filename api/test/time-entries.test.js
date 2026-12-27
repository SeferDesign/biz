import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/routing/app.js';
import { businessDate } from '../src/date.js';
import { createMemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, anonymous, request, createTestApp } from '../test-support/helpers.js';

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
  Object.assign(await store.getInvoice(1), { access_token: 'invoice-link-token', status: 'sent' });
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
      const response = await anonymous(app)[method](url).send({ client_id: 1, minutes: 30, entries: [], name: 'x' });
      assert.equal(response.status, 401, `${method.toUpperCase()} ${url}`);
      assert.doesNotMatch(JSON.stringify(response.body), /SECRET|billable|archive/i, `${method.toUpperCase()} ${url}`);
    }
  }

  // 2. What a link does show carries no time field and no time text, including the client's time settings.
  const timeWords = /time_?billable|archive|billable|minutes|time_entr|SECRET/i;
  const views = {
    'client page': await anonymous(app).get('/v1/clients/1?access_token=client-link-token'),
    'client invoices': await anonymous(app).get('/v1/clients/1/invoices?access_token=client-link-token'),
    'invoice (client link)': await anonymous(app).get('/v1/invoices/1?access_token=client-link-token'),
    'invoice (invoice link)': await anonymous(app).get('/v1/invoices/1?access_token=invoice-link-token'),
    'invoice lines': await anonymous(app).get('/v1/invoices/1/lines?access_token=invoice-link-token')
  };
  const keysOf = (value) => (Array.isArray(value) ? value.flatMap(keysOf) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : []);
  for (const [name, response] of Object.entries(views)) {
    assert.equal(response.status, 200, name);
    assert.doesNotMatch(JSON.stringify(response.body), timeWords, `${name} mentions time`);
    assert.deepEqual(keysOf(response.body).filter((key) => /time|billable|archive|minute/i.test(key)), [], `${name} has a time field`);
  }
  // The client view is exactly the whitelisted fields, so a new column added to clients can never reach a client by accident.
  assert.deepEqual(Object.keys(views['client page'].body).filter((key) => !['id', 'name', 'site_url', 'address1', 'address2', 'city', 'state', 'zipcode', 'international', 'intinfo', 'payment_terms', 'email'].includes(key)), []);

  // 3. The same requests as the signed-in owner do see the time data, so the checks above are not passing for lack of any.
  const owner = await request(app).get('/v1/time-entries');
  assert.equal(owner.status, 200);
  assert.ok(owner.body.length >= 4 && owner.body.some((entry) => entry.description === 'SECRET internal note'));
  assert.equal((await request(app).get('/v1/clients/1')).body.time_billable, false);
});

test('a client with logged time cannot be deleted until its time entries are, so devices never keep orphaned entries', async () => {
  const app = createTestApp();
  const client = await request(app).post('/v1/clients').send({ name: 'Time Client' });
  const entry = await request(app).post('/v1/time-entries').send({ client_id: client.body.id, minutes: 30, date: '2025-04-01' });
  assert.equal(entry.status, 201);

  const blocked = await request(app).delete(`/v1/clients/${client.body.id}`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /time entries/);
  assert.equal((await request(app).get(`/v1/clients/${client.body.id}`)).status, 200);

  assert.equal((await request(app).delete(`/v1/time-entries/${entry.body.id}`)).status, 204);
  assert.equal((await request(app).delete(`/v1/clients/${client.body.id}`)).status, 204);
});
