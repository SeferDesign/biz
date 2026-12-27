import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';

const adminUrl = process.env.TEST_DATABASE_URL;

// The URL needs a user that can create users and flush privileges (see store-contract.test.js).
test('connects after MySQL has forgotten its cached passwords, as after a restart', {
  skip: adminUrl ? false : 'set TEST_DATABASE_URL to run it'
}, async () => {
  const user = `biz_test_${randomBytes(6).toString('hex')}`;
  const password = randomBytes(12).toString('hex');
  const admin = createPool(adminUrl);
  try {
    await admin.query(`CREATE USER '${user}'@'%' IDENTIFIED WITH caching_sha2_password BY '${password}'`);
    await admin.query('FLUSH PRIVILEGES');
    const url = new URL(adminUrl);
    Object.assign(url, { username: user, password, pathname: '/' });
    const pool = createPool(url.toString());
    try {
      const [rows] = await pool.query('SELECT 1 AS ok');
      assert.equal(rows[0].ok, 1);
    } finally {
      await pool.end();
    }
  } finally {
    await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
    await admin.end();
  }
});
