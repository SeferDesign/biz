import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeSchema, migrations } from '../src/db/schema.js';

// A stand-in for a MySQL connection that records what ran and remembers which migrations are applied.
function fakeDatabase({ applied = [], lockAcquired = 1, pooled = false } = {}) {
  const log = [];
  const recorded = new Set(applied);
  const connection = {
    async query(sql, params = []) {
      if (sql.includes('GET_LOCK')) { log.push('lock'); return [[{ acquired: lockAcquired }]]; }
      if (sql.includes('RELEASE_LOCK')) { log.push('unlock'); return [[{}]]; }
      if (sql.startsWith('CREATE TABLE IF NOT EXISTS schema_migrations')) { log.push('create-table'); return [[]]; }
      if (sql.startsWith('SELECT id FROM schema_migrations')) return [[...recorded].map((id) => ({ id }))];
      if (sql.startsWith('INSERT INTO schema_migrations')) { recorded.add(params[0]); log.push(`record:${params[0]}`); return [{}]; }
      throw new Error(`unexpected query: ${sql}`);
    }
  };
  if (!pooled) return { database: connection, log, recorded };
  let released = 0;
  const pool = { getConnection: async () => ({ ...connection, release: () => { released += 1; log.push('release'); } }) };
  return { database: pool, log, recorded, released: () => released };
}

const migration = (id, log) => ({ id, up: async () => { log.push(`up:${id}`); } });

test('the baseline migration is first and every migration has a unique, ordered id', () => {
  assert.equal(migrations[0].id, '0001_baseline');
  const ids = migrations.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, [...ids].sort());
  for (const entry of migrations) assert.equal(typeof entry.up, 'function');
});

test('pending migrations run once, in order, inside the lock, and are recorded', async () => {
  const { database, log, recorded } = fakeDatabase({ applied: ['0001'] });
  const list = [migration('0001', log), migration('0002', log), migration('0003', log)];
  const ran = await initializeSchema(database, list);
  assert.deepEqual(ran, ['0002', '0003']);
  assert.deepEqual(log, ['lock', 'create-table', 'up:0002', 'record:0002', 'up:0003', 'record:0003', 'unlock']);
  assert.deepEqual([...recorded].sort(), ['0001', '0002', '0003']);
  assert.deepEqual(await initializeSchema(database, list), []);
});

test('a failed migration is not recorded, stops later ones, and still releases the lock', async () => {
  const { database, log, recorded } = fakeDatabase();
  const list = [migration('0001', log), { id: '0002', up: async () => { throw new Error('boom'); } }, migration('0003', log)];
  await assert.rejects(initializeSchema(database, list), /boom/);
  assert.deepEqual([...recorded], ['0001']);
  assert.equal(log.at(-1), 'unlock');
  assert.ok(!log.includes('up:0003'));
});

test('times out instead of migrating when another process holds the lock', async () => {
  const { database, log } = fakeDatabase({ lockAcquired: 0 });
  await assert.rejects(initializeSchema(database, [migration('0001', log)]), /Timed out/);
  assert.deepEqual(log, ['lock']);
});

test('a pool is used through one dedicated connection that is always released', async () => {
  const { database, log, released } = fakeDatabase({ pooled: true });
  await initializeSchema(database, [migration('0001', log)]);
  assert.equal(released(), 1);
  assert.equal(log.at(-1), 'release');
  await assert.rejects(initializeSchema(database, [{ id: '0002', up: async () => { throw new Error('nope'); } }]), /nope/);
  assert.equal(released(), 2);
});
