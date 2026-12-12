// Runs the people migrations against a real MySQL (TEST_DATABASE_URL, as for the store contract tests): clients saved
// before people existed get them from their contact and accounting emails, and clients that already have people keep them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema, migrations } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';

const adminUrl = process.env.TEST_DATABASE_URL;

test('the people migration fills people from contact and accounting emails', { skip: adminUrl ? false : 'set TEST_DATABASE_URL to run it' }, async () => {
  const databaseName = `biz_test_${randomBytes(6).toString('hex')}`;
  const admin = createPool(adminUrl);
  await admin.query(`CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  const pool = createPool(url.toString());
  try {
    await initializeSchema(pool, migrations.filter((migration) => migration.id < '0012'));
    await pool.query(`INSERT INTO clients (id, name, contact, email_accounting, email_accounting_2, email_accounting_3) VALUES
      (1, 'Full', 'Jamie Bright', 'billing@x.example', 'ap@x.example', 'BILLING@x.example'),
      (2, 'No contact', NULL, 'billing@y.example', NULL, NULL),
      (3, 'Contact only', 'Riley', NULL, NULL, NULL),
      (4, 'Second only', NULL, NULL, 'ap@z.example', NULL),
      (5, 'Nothing', NULL, NULL, NULL, NULL)`);
    await pool.query(`UPDATE clients SET people = '[{"name":"Keep","email":null,"include_on_invoices":false}]' WHERE id = 2`);
    await initializeSchema(pool);

    const store = new MySqlStore(pool);
    const people = async (id) => (await store.getClient(id)).people;
    assert.deepEqual(await people(1), [
      { name: 'Jamie Bright', email: 'billing@x.example', include_on_invoices: true },
      { name: 'ap', email: 'ap@x.example', include_on_invoices: true }
    ]);
    assert.deepEqual(await people(2), [{ name: 'Keep', email: null, include_on_invoices: false }]);
    assert.deepEqual(await people(3), [{ name: 'Riley', email: null, include_on_invoices: false }]);
    assert.deepEqual(await people(4), [{ name: 'ap', email: 'ap@z.example', include_on_invoices: true }]);
    assert.deepEqual(await people(5), []);

    // The legacy columns now mirror the people, so a client with only a second address has it as its first.
    const second = await store.getClient(4);
    assert.equal(second.email_accounting, 'ap@z.example');
    assert.equal(second.email_accounting_2, null);
    assert.equal((await store.getClient(1)).email_accounting_3, null);
    // The one that already had people keeps its old columns, and a second run changes nothing.
    assert.equal((await store.getClient(2)).email_accounting, 'billing@y.example');
    await initializeSchema(pool);
    assert.deepEqual(await people(1), [
      { name: 'Jamie Bright', email: 'billing@x.example', include_on_invoices: true },
      { name: 'ap', email: 'ap@x.example', include_on_invoices: true }
    ]);

    // Searching reaches people's names and emails.
    await store.updateClient(5, { people: [{ name: 'Wanda Zxqv', email: 'wanda@n.example', include_on_invoices: false }] });
    const found = await store.searchRecords('zxqv');
    assert.deepEqual(found.clients.map((client) => client.id), [5]);
    assert.deepEqual((await store.searchRecords('wanda@n')).clients.map((client) => client.id), [5]);
  } finally {
    await pool.end();
    await admin.query(`DROP DATABASE \`${databaseName}\``);
    await admin.end();
  }
});
