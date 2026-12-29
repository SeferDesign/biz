// Runs the same store assertions against the in-memory store the API tests use and, when TEST_DATABASE_URL is set,
// against a real MySQL. That keeps the in-memory store honest: if it drifts from the SQL in src/db/store, a test here fails.
//
//   TEST_DATABASE_URL=mysql://root:password@127.0.0.1:3306 npm test --workspace @seferbiz/api
//
// The URL needs a user that can create and drop databases. Each run uses its own throwaway database, so the database
// named in the URL (if any) is never touched.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { businessDate } from '../src/date.js';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';
import { createMemoryStore } from '../test-support/memory-store.js';

const adminUrl = process.env.TEST_DATABASE_URL;

const backends = [{ name: 'memory store', open: async () => ({ store: createMemoryStore(), close: async () => {} }) }];
if (adminUrl) {
  backends.push({
    name: 'MySQL store',
    async open() {
      const databaseName = `biz_test_${randomBytes(6).toString('hex')}`;
      const admin = createPool(adminUrl);
      await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      const url = new URL(adminUrl);
      url.pathname = `/${databaseName}`;
      const pool = createPool(url.toString());
      await initializeSchema(pool);
      return {
        store: new MySqlStore(pool),
        async close() {
          await pool.end();
          await admin.query(`DROP DATABASE \`${databaseName}\``);
          await admin.end();
        }
      };
    }
  });
} else {
  test('MySQL store contract tests are skipped without TEST_DATABASE_URL', { skip: 'set TEST_DATABASE_URL to run them' }, () => {});
}

// One database per backend, shared by its tests, so every test makes its own clients and looks only at them.
for (const backend of backends) {
  describe(backend.name, () => {
    let store;
    let close;
    before(async () => { ({ store, close } = await backend.open()); });
    after(async () => { await close(); });

    const newClient = (input = {}) => store.createClient({ name: `Client ${randomUUID().slice(0, 8)}`, ...input });
    const log = (clientId, input = {}) => store.createTimeEntry({ client_id: clientId, date: '2026-03-10', minutes: 60, ...input });
    const sync = (input) => store.saveSyncedTimeEntry({ uuid: randomUUID(), date: '2026-03-10', minutes: 30, billable: true, ...input });
    const ids = (entries) => entries.map((entry) => entry.id);

    test('OAuth codes are single use and tokens belong to a grant that can be revoked', async () => {
      const email = `oauth-${randomUUID()}@example.test`;
      if (store.users) store.users.push({ id: Math.max(0, ...store.users.map((item) => item.id)) + 1, email });
      else await store.database.execute("INSERT INTO users (email, encrypted_password) VALUES (?, 'unused')", [email]);
      const user = await store.getUserByEmail(email);
      const clientId = `sbc_${randomUUID().replaceAll('-', '')}`;
      const created = await store.createOAuthClient({ client_id: clientId, client_name: 'Contract client', redirect_uris: ['https://client.example.test/cb'] });
      assert.deepEqual(created.redirect_uris, ['https://client.example.test/cb']);
      assert.equal((await store.getOAuthClient('sbc_missing')), undefined);

      await store.createOAuthAuthorizationCode({
        code_hash: 'a'.repeat(64), client_id: clientId, user_id: user.id, redirect_uri: 'https://client.example.test/cb',
        code_challenge: 'c'.repeat(43), scope: 'read write', ttlSeconds: 300
      });
      const code = await store.consumeOAuthAuthorizationCode('a'.repeat(64));
      assert.equal(code.scope, 'read write');
      assert.equal(code.resource ?? null, null);
      assert.equal(await store.consumeOAuthAuthorizationCode('a'.repeat(64)), undefined);
      await store.createOAuthAuthorizationCode({
        code_hash: 'b'.repeat(64), client_id: clientId, user_id: user.id, redirect_uri: 'https://client.example.test/cb',
        code_challenge: 'c'.repeat(43), scope: 'read', ttlSeconds: -1
      });
      assert.equal(await store.consumeOAuthAuthorizationCode('b'.repeat(64)), undefined);

      const grantId = await store.createOAuthGrant({ user_id: user.id, client_id: clientId, scope: 'read write' });
      await store.createOAuthToken({ token_hash: '1'.repeat(64), grant_id: grantId, kind: 'access', ttlSeconds: 3600 });
      await store.createOAuthToken({ token_hash: '2'.repeat(64), grant_id: grantId, kind: 'refresh', ttlSeconds: 3600 });
      await store.createOAuthToken({ token_hash: '3'.repeat(64), grant_id: grantId, kind: 'access', ttlSeconds: -1 });
      assert.equal((await store.getOAuthAccessToken('1'.repeat(64))).scope, 'read write');
      assert.equal(await store.getOAuthAccessToken('2'.repeat(64)), undefined);
      assert.equal(await store.getOAuthAccessToken('3'.repeat(64)), undefined);

      const refresh = await store.getOAuthRefreshToken('2'.repeat(64));
      assert.equal(refresh.grant_id, grantId);
      assert.equal(refresh.used_at ?? null, null);
      assert.equal(await store.useOAuthRefreshToken('2'.repeat(64)), true);
      assert.equal(await store.useOAuthRefreshToken('2'.repeat(64)), false);
      assert.ok((await store.getOAuthRefreshToken('2'.repeat(64))).used_at);
      assert.ok((await store.getOAuthRefreshToken('2'.repeat(64))).used_seconds_ago < 5);

      const grants = await store.getOAuthGrantsByUser(user.id);
      assert.equal(grants.find((grant) => grant.id === grantId).client_name, 'Contract client');
      assert.equal(await store.revokeOAuthGrant(user.id + 1000, grantId), false);
      assert.equal(await store.revokeOAuthGrantByToken('2'.repeat(64)), true);
      assert.equal(await store.revokeOAuthGrantById(grantId), false);
      assert.equal(await store.getOAuthAccessToken('1'.repeat(64)), undefined);
      assert.equal((await store.getOAuthRefreshToken('2'.repeat(64))).revoked_at !== null, true);
      assert.equal((await store.getOAuthGrantsByUser(user.id)).some((grant) => grant.id === grantId), false);
    });

    test('device codes are polled, answered once, and consumed', async () => {
      const email = `device-${randomUUID()}@example.test`;
      if (store.users) store.users.push({ id: Math.max(0, ...store.users.map((item) => item.id)) + 1, email });
      else await store.database.execute("INSERT INTO users (email, encrypted_password) VALUES (?, 'unused')", [email]);
      const user = await store.getUserByEmail(email);
      const clientId = `sbc_${randomUUID().replaceAll('-', '')}`;
      await store.createOAuthClient({ client_id: clientId, client_name: 'Device client', redirect_uris: ['https://client.example.test/cb'] });
      const hash = randomUUID().replaceAll('-', '').padEnd(64, 'd');
      const userCode = 'BCDF-GHJK';
      await store.createOAuthDeviceCode({ device_code_hash: hash, user_code: userCode, client_id: clientId, scope: 'read write', ttlSeconds: 600 });
      await assert.rejects(store.createOAuthDeviceCode({ device_code_hash: 'e'.repeat(64), user_code: userCode, client_id: clientId, scope: 'read', ttlSeconds: 600 }), (error) => error.code === 'ER_DUP_ENTRY');

      assert.equal((await store.getOAuthDeviceCodeByUserCode(userCode)).status, 'pending');
      const first = await store.pollOAuthDeviceCode(hash);
      assert.equal(first.status, 'pending');
      assert.equal(first.seconds_since_poll ?? null, null);
      assert.ok((await store.pollOAuthDeviceCode(hash)).seconds_since_poll < 3);
      assert.equal(await store.consumeOAuthDeviceCode(hash), false);

      assert.equal(await store.decideOAuthDeviceCode(userCode, { user_id: user.id, approved: true, granted_scope: 'read' }), true);
      assert.equal(await store.decideOAuthDeviceCode(userCode, { user_id: user.id, approved: false }), false);
      const approved = await store.pollOAuthDeviceCode(hash);
      assert.deepEqual([approved.status, approved.user_id, approved.granted_scope], ['approved', user.id, 'read']);
      assert.equal(await store.consumeOAuthDeviceCode(hash), true);
      assert.equal(await store.consumeOAuthDeviceCode(hash), false);
      assert.equal(await store.pollOAuthDeviceCode(hash), undefined);

      await store.createOAuthDeviceCode({ device_code_hash: 'f'.repeat(64), user_code: 'WXZB-CDFG', client_id: clientId, scope: 'read', ttlSeconds: -1 });
      assert.equal(await store.getOAuthDeviceCodeByUserCode('WXZB-CDFG'), undefined);
      assert.equal(await store.pollOAuthDeviceCode('f'.repeat(64)), undefined);
    });

    test('API keys store a scope, default to full access, and report it when used', async () => {
      const email = `keys-${randomUUID()}@example.test`;
      if (store.users) store.users.push({ id: Math.max(0, ...store.users.map((item) => item.id)) + 1, email });
      else await store.database.execute("INSERT INTO users (email, encrypted_password) VALUES (?, 'unused')", [email]);
      const user = await store.getUserByEmail(email);
      const full = await store.createApiKey(user.id, { label: 'Full', key: `key-${randomUUID()}` });
      const limited = await store.createApiKey(user.id, { label: 'Limited', key: `key-${randomUUID()}`, scope: 'read' });
      assert.equal(full.scope, 'read write');
      assert.equal(limited.scope, 'read');
      assert.deepEqual(await store.touchApiKeyLastUsed(limited.key), { scope: 'read' });
      assert.equal(await store.touchApiKeyLastUsed('missing-key'), undefined);
      // A second use within 5 minutes does not write again.
      const lastUsed = async () => (await store.getApiKeysByUser(user.id)).find((entry) => entry.id === limited.id).last_used_at;
      const first = await lastUsed();
      assert.ok(first);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await store.touchApiKeyLastUsed(limited.key);
      assert.deepEqual(await lastUsed(), first);
      const vendor = await store.createVendor({ name: `Vendor ${randomUUID()}` });
      await store.createExpense({ name: 'Filtered', vendor_id: vendor.id, date: '2026-01-02', cost: 3 });
      for (const filter of ['all', 'recent', 'inactive']) {
        const { items } = await store.listExpenses({ pageSize: 10, offset: 0, filter, vendorId: Number(vendor.id) });
        assert.ok(items.every((expense) => Number(expense.vendor_id) === Number(vendor.id)), filter);
      }
      assert.equal((await store.updateApiKey(user.id, limited.id, { scope: 'read write' })).scope, 'read write');
      assert.deepEqual(await store.touchApiKeyLastUsed(limited.key), { scope: 'read write' });
      assert.deepEqual((await store.getApiKeysByUser(user.id)).map((entry) => entry.scope), ['read write', 'read write']);
    });

    test('a client counts as billed once it has an invoice, recurring rule or template; record links see draft status', async () => {
      const [invoiced, recurring, templated, unused] = await Promise.all([newClient(), newClient(), newClient(), newClient()]);
      const invoice = await store.createInvoice({ client_id: invoiced.id, date: '2026-03-31', cost: 1 });
      await store.createRecurringInvoiceRule({
        name: `Billing ${randomUUID().slice(0, 8)}`, client_id: recurring.id, day_of_month: 5, last_day: false, run_time: '09:00',
        delivery: 'draft', archive_time: false, currency: 'USD', description: 'Work', line_items: [],
        start_date: '2090-01-01', end_date: null, next_date: '2090-01-05', active: true
      });
      await store.createInvoiceTemplate({ client_id: templated.id, name: 'Retainer', description: 'Work' });
      for (const client of [invoiced, recurring, templated]) assert.equal(await store.hasClientBilling(client.id), true);
      assert.equal(await store.hasClientBilling(unused.id), false);
      const access = await store.getInvoiceAccess(invoice.id);
      assert.equal(access.status, 'draft');
      assert.equal(Boolean(access.paid), false);
    });

    test('a two-factor step is consumed once, and nothing older after it', async () => {
      const email = `otp-${randomUUID()}@example.test`;
      if (store.users) store.users.push({ id: Math.max(0, ...store.users.map((item) => item.id)) + 1, email });
      else await store.database.execute("INSERT INTO users (email, encrypted_password) VALUES (?, 'unused')", [email]);
      const { id } = await store.getUserByEmail(email);
      assert.equal(await store.consumeUserOtp(id, 100), true);
      assert.equal(await store.consumeUserOtp(id, 100), false);
      assert.equal(await store.consumeUserOtp(id, 99), false);
      assert.equal(await store.consumeUserOtp(id, 101), true);
    });

    test('clients can be created, updated, and deleted', async () => {
      const created = await newClient({ name: 'Acme', payment_terms: 'Net 30' });
      assert.equal(created.name, 'Acme');
      assert.equal(created.payment_terms, 'Net 30');
      const updated = await store.updateClient(created.id, { name: 'Acme Inc.' });
      assert.equal(updated.name, 'Acme Inc.');
      assert.equal(updated.payment_terms, 'Net 30');
      assert.equal(await store.hasClient(created.id), true);
      assert.equal(await store.deleteClient(created.id), true);
      assert.equal(await store.hasClient(created.id), false);
      assert.equal(await store.deleteClient(created.id), false);
    });

    test('time entries are created with defaults, show their client, and can be edited', async () => {
      const client = await newClient({ name: 'Billable Co' });
      const entry = await log(client.id, { description: 'Wireframes' });
      assert.equal(entry.client_name, 'Billable Co');
      assert.equal(entry.minutes, 60);
      assert.equal(entry.date, '2026-03-10');
      assert.equal(entry.description, 'Wireframes');
      assert.equal(Boolean(entry.billable), true);
      assert.equal(entry.invoice_id ?? null, null);
      assert.equal(entry.deleted_at ?? null, null);
      assert.match(entry.uuid, /^[0-9a-f-]{36}$/);
      assert.ok(Number.isFinite(Date.parse(entry.updated_at)));
      assert.equal('changed_at' in entry, false);

      const edited = await store.updateTimeEntry(entry.id, { minutes: 90, billable: false });
      assert.equal(edited.minutes, 90);
      assert.equal(edited.billable, false);
      assert.equal(edited.description, 'Wireframes');
      assert.equal(edited.uuid, entry.uuid);
    });

    test('deleting a time entry hides it from reads but leaves a tombstone for sync', async () => {
      const client = await newClient();
      const entry = await log(client.id);
      assert.equal(await store.deleteTimeEntry(entry.id), true);
      assert.equal(await store.deleteTimeEntry(entry.id), false);
      assert.equal(await store.getTimeEntry(entry.id), undefined);
      assert.deepEqual((await store.listTimeEntries({ clientId: client.id })).items, []);
      const tombstone = await store.getTimeEntryByUuid(entry.uuid);
      assert.ok(Number.isFinite(Date.parse(tombstone.deleted_at)));
      assert.ok(ids((await store.listTimeEntryChanges()).filter((item) => item.client_id === client.id)).includes(entry.id));
    });

    test('time entry lists filter, order newest first, page, and total all matches', async () => {
      const client = await newClient();
      const other = await newClient();
      const early = await log(client.id, { date: '2026-01-05', minutes: 15 });
      const middle = await log(client.id, { date: '2026-02-05', minutes: 30, billable: false });
      const late = await log(client.id, { date: '2026-03-05', minutes: 45 });
      await log(other.id, { date: '2026-02-06', minutes: 600 });

      const all = await store.listTimeEntries({ clientId: client.id });
      assert.deepEqual(ids(all.items), [late.id, middle.id, early.id]);
      assert.equal(all.total, 3);
      assert.equal(all.total_minutes, 90);

      const range = await store.listTimeEntries({ clientId: client.id, from: '2026-02-01', to: '2026-02-28' });
      assert.deepEqual(ids(range.items), [middle.id]);
      const unbillable = await store.listTimeEntries({ clientId: client.id, billable: false });
      assert.deepEqual(ids(unbillable.items), [middle.id]);
      const billable = await store.listTimeEntries({ clientId: client.id, billable: true });
      assert.deepEqual(ids(billable.items), [late.id, early.id]);

      const page = await store.listTimeEntries({ clientId: client.id, pageSize: 2, offset: 1 });
      assert.deepEqual(ids(page.items), [middle.id, early.id]);
      assert.equal(page.total, 3);
      assert.equal(page.total_minutes, 90);
    });

    test('archiving time on an invoice, releasing it, and the per-client summary agree', async () => {
      const client = await newClient();
      const invoice = await store.createInvoice({ client_id: client.id, date: '2026-03-31', cost: 100 });
      const march = await log(client.id, { date: '2026-03-10', minutes: 60 });
      const retainer = await log(client.id, { date: '2026-03-20', minutes: 30, billable: false });
      const april = await log(client.id, { date: '2026-04-02', minutes: 120 });
      const deleted = await log(client.id, { date: '2026-03-11', minutes: 500 });
      await store.deleteTimeEntry(deleted.id);

      const summary = async () => (await store.getTimeSummary({ clientId: client.id }))[0];
      assert.deepEqual({ ...(await summary()), client_id: undefined, client_name: undefined }, {
        client_id: undefined, client_name: undefined,
        open_billable_minutes: 180, open_billable_entries: 2, open_unbillable_minutes: 30, open_unbillable_entries: 1,
        archived_billable_minutes: 0, archived_unbillable_minutes: 0
      });

      // `through` keeps time logged after the invoice date open, and deleted entries are never archived.
      assert.equal(await store.archiveTimeEntries(client.id, invoice.id, { through: '2026-03-31' }), 2);
      assert.equal((await store.getTimeEntry(march.id)).invoice_id, invoice.id);
      assert.equal((await store.getTimeEntry(april.id)).invoice_id ?? null, null);
      const archived = await summary();
      assert.equal(archived.open_billable_minutes, 120);
      assert.equal(archived.archived_billable_minutes, 60);
      assert.equal(archived.archived_unbillable_minutes, 30);
      assert.deepEqual(ids((await store.listTimeEntries({ clientId: client.id, archived: true })).items).toSorted(), [march.id, retainer.id].toSorted());

      assert.equal(await store.archiveTimeEntries(client.id, invoice.id), 1);
      assert.equal(await store.releaseTimeEntries(invoice.id), 3);
      const released = await summary();
      assert.equal(released.open_billable_minutes, 180);
      assert.equal(released.archived_billable_minutes, 0);
    });

    test('synced entries are stored as sent, can be deleted and revived, and never take invoice_id from the client', async () => {
      const client = await newClient();
      const uuid = randomUUID();
      const first = await sync({ uuid, client_id: client.id, minutes: 30, updated_at: '2026-03-10T12:00:00.000Z', description: 'Draft' });
      assert.equal(first.uuid, uuid);
      assert.equal(first.minutes, 30);
      assert.equal(first.updated_at, '2026-03-10T12:00:00.000Z');
      assert.equal(first.client_name, client.name);

      const invoice = await store.createInvoice({ client_id: client.id, date: '2026-03-31', cost: 1 });
      await store.archiveTimeEntries(client.id, invoice.id);
      const edited = await sync({ uuid, client_id: client.id, minutes: 45, updated_at: '2026-03-10T13:00:00.000Z', invoice_id: 999999 });
      assert.equal(edited.minutes, 45);
      assert.equal(edited.id, first.id);
      assert.equal(edited.invoice_id, invoice.id);

      const deleted = await store.saveSyncedTimeEntry({ uuid, deleted_at: '2026-03-10T14:00:00.000Z', updated_at: '2026-03-10T14:00:00.000Z' });
      assert.equal(deleted.deleted_at, '2026-03-10T14:00:00.000Z');
      assert.equal(deleted.minutes, 45);
      assert.equal(await store.getTimeEntry(first.id), undefined);

      const revived = await sync({ uuid, client_id: client.id, minutes: 50, updated_at: '2026-03-10T15:00:00.000Z', deleted_at: null });
      assert.equal(revived.deleted_at ?? null, null);
      assert.equal((await store.getTimeEntry(first.id)).minutes, 50);
    });

    test('the sync cursor is inclusive, includes tombstones, and lists the oldest change first', async () => {
      const client = await newClient();
      const before = await log(client.id, { minutes: 5 });
      await new Promise((resolve) => { setTimeout(resolve, 15); });
      const cursor = new Date().toISOString();
      await new Promise((resolve) => { setTimeout(resolve, 15); });
      const after = await log(client.id, { minutes: 6 });
      const removed = await log(client.id, { minutes: 7 });
      await store.deleteTimeEntry(removed.id);

      const changes = (await store.listTimeEntryChanges(cursor)).filter((entry) => entry.client_id === client.id);
      assert.deepEqual(ids(changes), [after.id, removed.id]);
      assert.ok(Number.isFinite(Date.parse(changes[1].deleted_at)));
      const everything = (await store.listTimeEntryChanges()).filter((entry) => entry.client_id === client.id);
      assert.deepEqual(ids(everything), [before.id, after.id, removed.id]);
      // Asking again from the same cursor returns the same thing: syncing twice is harmless.
      const again = (await store.listTimeEntryChanges(cursor)).filter((entry) => entry.client_id === client.id);
      assert.deepEqual(ids(again), ids(changes));
    });

    test('a client\'s people round-trip as a list, and a client without any has an empty list', async () => {
      const plain = await newClient();
      assert.deepEqual((await store.getClient(plain.id)).people ?? [], []);
      const people = [
        { name: 'Dana', email: 'dana@example.test', include_on_invoices: true },
        { name: 'Sam', email: null, include_on_invoices: false }
      ];
      const client = await newClient({ people: people });
      assert.deepEqual((await store.getClient(client.id)).people, people);
      const updated = await store.updateClient(client.id, { people: [people[1]] });
      assert.deepEqual(updated.people, [people[1]]);
      assert.deepEqual((await store.getClient(client.id, ['id', 'people'])).people, [people[1]]);
      assert.deepEqual((await store.listClients({ pageSize: 500, offset: 0 })).items.find((item) => item.id === client.id).people, [people[1]]);
      assert.deepEqual((await store.getSnapshot({ clients: true })).clients.find((item) => item.id === client.id).people, [people[1]]);
    });

    test('an invoice and its lines are saved together, and a bad line leaves no invoice behind', async () => {
      const client = await newClient();
      const { invoice, lines } = await store.createInvoiceWithLines(
        { client_id: client.id, date: '2026-03-31', cost: 150 },
        [{ description: 'First', hours: 2, rate: 50, total: 100 }, { description: 'Second', total: 50 }]
      );
      assert.deepEqual(lines.map((line) => line.description), ['First', 'Second']);
      assert.deepEqual((await store.getInvoiceLines(invoice.id)).map((line) => Number(line.total)), [100, 50]);

      // Only MySQL rejects a value that is not a number; the in-memory store keeps whatever it is given.
      if (store.database) {
        const other = await newClient();
        await assert.rejects(store.createInvoiceWithLines(
          { client_id: other.id, date: '2026-03-31', cost: 10 },
          [{ description: 'Fine', total: 5 }, { description: 'Bad', hours: 'not a number' }]
        ));
        const { invoices } = await store.getSnapshot({ invoices: ['id', 'client_id'] });
        assert.equal(invoices.filter((item) => item.client_id === other.id).length, 0);
      }
    });

    test('a payment moves from processing to succeeded once, and a late event cannot revert it', async () => {
      const client = await newClient();
      const invoice = await store.createInvoice({ client_id: client.id, date: '2026-03-31', cost: 100 });
      const payment = (status) => ({
        invoice_id: invoice.id, stripe_checkout_session_id: `cs_contract_${invoice.id}`, stripe_payment_intent_id: 'pi_contract',
        method: 'us_bank_account', amount: 100, currency: 'USD', status, failure_message: null
      });
      assert.equal(await store.recordInvoicePayment(payment('processing')), true);
      assert.equal(await store.recordInvoicePayment(payment('processing')), false);
      assert.equal(await store.recordInvoicePayment(payment('succeeded')), true);
      assert.equal(await store.recordInvoicePayment(payment('processing')), false);
      assert.equal(await store.recordInvoicePayment(payment('failed')), false);
      const payments = await store.getInvoicePayments(invoice.id);
      assert.deepEqual(payments.map((item) => item.status), ['succeeded']);
      assert.equal((await store.getInvoice(invoice.id)).payment_status, 'succeeded');
    });

    test('due scheduled invoices and recurring runs are each claimed once', async () => {
      const client = await newClient();
      const scheduled = await store.createInvoice({
        client_id: client.id, date: '2026-03-31', cost: 20, status: 'draft', scheduled_date: '2026-03-01', scheduled_time: '09:00'
      });
      const now = new Date('2026-03-10T18:00:00Z');
      assert.ok((await store.claimDueScheduledInvoices(now)).includes(scheduled.id));
      assert.equal((await store.claimDueScheduledInvoices(now)).includes(scheduled.id), false);
      assert.equal((await store.getInvoice(scheduled.id)).scheduled_date ?? null, null);

      const rule = await store.createRecurringInvoiceRule({
        name: `Contract ${randomUUID().slice(0, 8)}`, client_id: client.id, day_of_month: 5, last_day: false, run_time: '09:00',
        delivery: 'draft', archive_time: false, currency: 'USD', description: 'Work', line_items: [{ description: 'Hosting', total: 25 }],
        start_date: '2026-01-01', end_date: null, next_date: '2026-03-05', active: true
      });
      const mine = (claims) => claims.filter((claim) => claim.rule.id === rule.id);
      assert.deepEqual(mine(await store.claimDueRecurringInvoiceRuns(now)).map((claim) => claim.run_date), ['2026-03-05']);
      assert.deepEqual(mine(await store.claimDueRecurringInvoiceRuns(now)), []);
    });

    test('the dashboard counts paid invoices by the month they were paid and expenses by their date', async () => {
      const client = await newClient();
      const today = businessDate();
      const month = today.slice(0, 7);
      const before = await store.getDashboardSummary();
      await store.createInvoice({ client_id: client.id, date: '2020-01-02', cost: 300, status: 'paid', paid: true, paiddate: today });
      await store.createInvoice({ client_id: client.id, date: today, cost: 111, status: 'sent' });
      await store.createExpense({ name: 'Contract expense', date: today, cost: 40, is_planned: false });
      await store.createExpense({ name: 'Planned expense', date: today, cost: 999, is_planned: true });
      const after = await store.getDashboardSummary();
      assert.equal((after.monthlyRevenue[month] ?? 0) - (before.monthlyRevenue[month] ?? 0), 300);
      assert.equal((after.monthlyExpenses[month] ?? 0) - (before.monthlyExpenses[month] ?? 0), 40);
      assert.equal(after.yearRevenue - before.yearRevenue, 300);
      assert.equal(after.openInvoices.total - before.openInvoices.total, 111);
    });

    test('invoice triage counts sent invoices as overdue once past the client payment terms', async () => {
      const before = (await store.getInvoiceTriage({ today: '2026-05-01' })).overdue;
      const net15 = await newClient({ payment_terms: 'Net 15' });
      const net60 = await newClient({ payment_terms: 'Net 60' });
      const send = (client, date) => store.createInvoice({ client_id: client.id, date, cost: 100, status: 'sent' });
      const late = await send(net15, '2026-04-15'); // due 2026-04-30
      await send(net15, '2026-04-16'); // due today
      await send(net60, '2026-04-15'); // due 2026-06-14
      const after = (await store.getInvoiceTriage({ today: '2026-05-01', limit: 100 })).overdue;
      assert.equal(after.count - before.count, 1);
      assert.equal(after.total - before.total, 100);
      assert.ok(after.items.some((invoice) => invoice.id === late.id));
      const dismissed = (await store.getInvoiceTriage({ today: '2026-05-01', dismissed: { overdue: [late.id] } })).overdue;
      assert.equal(dismissed.hidden, 1);
      assert.equal(dismissed.count, before.count);
    });

    test('invoices keep their lines, report paid status, and can be paid only once', async () => {
      const client = await newClient();
      const invoice = await store.createInvoice({ client_id: client.id, date: '2026-03-31', cost: 250 });
      assert.equal(invoice.status, 'draft');
      assert.equal(Boolean(invoice.paid), false);
      assert.equal(invoice.currency, 'USD');
      assert.equal(Number(invoice.cost), 250);

      const [line] = await store.replaceInvoiceLines(invoice.id, [{ description: 'Design', amount: 250 }]);
      assert.equal(Number(line.amount), 250);
      assert.deepEqual((await store.getInvoiceLines(invoice.id)).map((item) => item.description), ['Design']);

      assert.equal(await store.markInvoicePaid(invoice.id, { paiddate: '2026-04-05', paymenttype: 'check' }), true);
      assert.equal(await store.markInvoicePaid(invoice.id, { paiddate: '2026-04-06', paymenttype: 'card' }), false);
      const paid = await store.getInvoice(invoice.id);
      assert.equal(paid.status, 'paid');
      assert.equal(Boolean(paid.paid), true);
      assert.equal(paid.paiddate, '2026-04-05');
      assert.equal(paid.paymenttype, 'check');
    });
  });
}
