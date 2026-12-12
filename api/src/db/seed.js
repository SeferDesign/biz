import { closePool, getPool } from './pool.js';
import { initializeSchema } from './schema.js';
import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { companyInfo } from '@seferbiz/company';
import { peopleFromLegacy } from '../people.js';
import { buildSampleData, buildTimeEntries, sampleClients } from './sample-data.js';

function dateDaysAgo(days, now = new Date()) {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function dateDaysAhead(days, now = new Date()) {
  return dateDaysAgo(-days, now);
}

function dateMonthsFromNow(months, now = new Date()) {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1));
  return date.toISOString().slice(0, 10);
}

async function insertRows(database, table, columns, rows) {
  const names = columns.join(', ');
  const placeholders = columns.map(() => '?').join(', ');
  const updates = columns
    .filter((column) => column !== 'id')
    .map((column) => `${column} = VALUES(${column})`)
    .join(', ');
  const query = `INSERT INTO \`${table}\` (${names}) VALUES (${placeholders}) ON DUPLICATE KEY UPDATE ${updates}`;

  for (const row of rows) {
    await database.execute(query, columns.map((column) => row[column] ?? null));
  }
}

export async function seedUser(database, password = process.env.SEED_USER_PASSWORD ?? (process.env.NODE_ENV === 'production' ? null : 'example123')) {
  if (typeof password !== 'string' || password.length === 0) return false;
  const encryptedPassword = await bcrypt.hash(password, 10);
  await database.execute(
    `INSERT INTO users (email, encrypted_password, first_name, last_name, otp_required_for_login)
     VALUES (?, ?, ?, ?, FALSE) ON DUPLICATE KEY UPDATE id = id`,
    [companyInfo.personMain.email, encryptedPassword, companyInfo.personMain.first_name, companyInfo.personMain.last_name]
  );
  return true;
}

const timeEntryColumns = ['uuid', 'client_id', 'date', 'time', 'minutes', 'description', 'billable', 'invoice_id', 'updated_at', 'changed_at'];

// Adds the sample time entries to a database that already has the sample clients. The seed_runs marker makes it a no-op
// the second time, and the entries' fixed uuids keep it from ever duplicating them (a new marker version refreshes them).
async function insertTimeEntrySamples(connection, now) {
  const seedName = 'time-entries-v4';
  const sampleIds = sampleClients.map((client) => client.id);
  const [existing] = await connection.query('SELECT id, time_billable FROM clients WHERE id IN (?) ORDER BY id', [sampleIds]);
  if (!existing.length) return 0;
  const [marker] = await connection.execute('INSERT IGNORE INTO seed_runs (seed_name) VALUES (?)', [seedName]);
  if (!marker.affectedRows) return 0;
  const clientIds = existing.map((client) => Number(client.id));
  const [invoices] = await connection.query('SELECT id, client_id, date FROM invoices WHERE client_id IN (?)', [clientIds]);
  const unbillableIds = existing.filter((client) => !client.time_billable).map((client) => Number(client.id));
  const entries = buildTimeEntries(now, clientIds, invoices.map((invoice) => ({ ...invoice, client_id: Number(invoice.client_id) })), unbillableIds);
  await insertRows(connection, 'time_entries', timeEntryColumns, entries);
  return entries.length;
}

export async function seedTimeEntries(database = getPool(), now = new Date()) {
  await initializeSchema(database);
  const connection = await database.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const inserted = await insertTimeEntrySamples(connection, now);
    await connection.commit();
    transactionStarted = false;
    return inserted;
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function insertRecurringExpenseSamples(connection, now) {
  const seedName = 'recurring-expenses-v2';
  const [marker] = await connection.execute('INSERT IGNORE INTO seed_runs (seed_name) VALUES (?)', [seedName]);
  if (!marker.affectedRows) return 0;
  async function ensureVendor(name, category) {
    const [existing] = await connection.execute('SELECT id FROM vendors WHERE name = ? ORDER BY id LIMIT 1', [name]);
    if (existing[0]) return Number(existing[0].id);
    const [created] = await connection.execute(
      'INSERT INTO vendors (name, category) VALUES (?, ?)', [name, category]
    );
    return Number(created.insertId);
  }
  const awsVendorId = await ensureVendor('Lambda Cloud Hosting', 'Web Service');
  const internetVendorId = await ensureVendor('Xi Internet Provider', 'Business Service');
  const membershipVendorId = await ensureVendor('Omicron Professional Association', 'Education');
  const firstDayNextMonth = dateMonthsFromNow(1, now);
  const samples = [
    {
      name: 'Cloud Hosting Usage', vendor_id: awsVendorId, cost: 250,
      start_date: firstDayNextMonth, interval_unit: 'month', interval_count: 1,
      account: 'Business', notes: 'Seed sample recurring expense.'
    },
    {
      name: 'Office Internet', vendor_id: internetVendorId, cost: 179.98,
      start_date: dateDaysAhead(7, now), interval_unit: 'month', interval_count: 1,
      account: 'Business', notes: 'Seed sample recurring expense.'
    },
    {
      name: 'Professional Membership', vendor_id: membershipVendorId, cost: 480,
      start_date: dateMonthsFromNow(3, now), interval_unit: 'year', interval_count: 1,
      account: 'Business', notes: 'Seed sample recurring expense.'
    }
  ];
  for (const sample of samples) {
    const [existingRules] = await connection.execute(
      'SELECT id FROM recurring_expense_rules WHERE name = ? AND notes = ? ORDER BY id LIMIT 1',
      [sample.name, sample.notes]
    );
    if (existingRules[0]) {
      const ruleId = Number(existingRules[0].id);
      await connection.execute('UPDATE recurring_expense_rules SET vendor_id = ? WHERE id = ?', [sample.vendor_id, ruleId]);
      await connection.execute(
        'UPDATE expenses SET vendor_id = ? WHERE recurring_rule_id = ? AND is_planned = TRUE', [sample.vendor_id, ruleId]
      );
      continue;
    }
    const [result] = await connection.execute(
      `INSERT INTO recurring_expense_rules
        (name, vendor_id, date, cost, notes, account, interval_unit, interval_count,
         start_date, end_date, next_date, next_index, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, TRUE)`,
      [sample.name, sample.vendor_id, sample.start_date, sample.cost, sample.notes, sample.account,
        sample.interval_unit, sample.interval_count, sample.start_date, sample.start_date]
    );
    await connection.execute(
      `INSERT INTO expenses (name, vendor_id, date, cost, notes, account, is_planned, recurring_rule_id)
       VALUES (?, ?, ?, ?, ?, ?, TRUE, ?)`,
      [sample.name, sample.vendor_id, sample.start_date, sample.cost, sample.notes, sample.account, result.insertId]
    );
  }
  return samples.length;
}

export async function seedRecurringExpenses(database = getPool(), now = new Date()) {
  await initializeSchema(database);
  const connection = await database.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const inserted = await insertRecurringExpenseSamples(connection, now);
    await connection.commit();
    transactionStarted = false;
    return inserted;
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function seedDatabase(database = getPool(), now = new Date()) {
  await initializeSchema(database);
  await seedUser(database);

  const connection = await database.getConnection();
  await connection.beginTransaction();
  try {
    const seedName = 'legacy-sample-v1';
    const [seedRuns] = await connection.query('SELECT seed_name FROM seed_runs WHERE seed_name = ? FOR UPDATE', [seedName]);
    if (!seedRuns.length) {
      const tables = ['clients', 'years', 'vendors', 'invoices', 'lines', 'expenses'];
      for (const table of tables) {
        const [rows] = await connection.query(`SELECT COUNT(*) AS count FROM \`${table}\``);
        if (Number(rows[0].count) > 0) {
          throw new Error(`Refusing to seed non-empty table ${table}; seed only a fresh database`);
        }
      }
    }

  const sample = buildSampleData(now);
  await insertRows(connection, 'years', ['id', 'year', 'taxrate', 'goal_year', 'goals_months'], sample.years);
  await insertRows(connection, 'clients', [
    'id', 'parent_id', 'name', 'contact', 'site_url', 'address1', 'address2', 'zipcode', 'city', 'state',
    'email_accounting', 'people', 'preferred_paymenttype', 'currentrate', 'payment_terms', 'time_billable'
  ], sample.clients.map((client) => ({ time_billable: true, ...client, people: JSON.stringify(peopleFromLegacy(client)) })));
  await insertRows(connection, 'vendors', ['id', 'name', 'category', 'notes'], sample.vendors);
  await insertRows(connection, 'invoices', [
    'id', 'client_id', 'date', 'cost', 'paid', 'paiddate', 'paymenttype', 'description', 'status',
    'scheduled_date', 'scheduled_time'
  ], sample.invoices);
  await insertRows(connection, 'recurring_invoice_rules', [
    'id', 'name', 'client_id', 'day_of_month', 'last_day', 'run_time', 'delivery', 'currency', 'description',
    'line_items', 'start_date', 'end_date', 'next_date', 'active', 'last_run_date', 'last_invoice_id', 'last_error'
  ], sample.recurringInvoiceRules);
  await insertRows(connection, 'recurring_expense_rules', [
    'id', 'name', 'vendor_id', 'date', 'cost', 'notes', 'account', 'interval_unit', 'interval_count',
    'start_date', 'end_date', 'next_date', 'next_index', 'active'
  ], sample.recurringExpenseRules);
  await insertRows(connection, 'lines', [
    'id', 'description', 'hourly', 'hours', 'rate', 'total', 'invoice_id', 'discount'
  ], sample.lines);
  await insertRows(connection, 'expenses', [
    'id', 'name', 'vendor_id', 'date', 'cost', 'notes', 'account', 'is_planned', 'recurring_rule_id'
  ], sample.expenses);
  await insertRows(connection, 'time_entries', timeEntryColumns, sample.timeEntries);
  await connection.execute('INSERT IGNORE INTO seed_runs (seed_name) VALUES (?)', ['time-entries-v4']);
  // The recurring rules above supersede the forward-only recurring expense samples.
  await connection.execute('INSERT IGNORE INTO seed_runs (seed_name) VALUES (?)', ['recurring-expenses-v2']);
    await connection.execute('INSERT IGNORE INTO seed_runs (seed_name) VALUES (?)', [seedName]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PRODUCTION_SEED !== 'true') {
      throw new Error('Refusing to seed production. Set ALLOW_PRODUCTION_SEED=true to override.');
    }
    if (process.argv.includes('--user-only')) {
      const database = getPool();
      await initializeSchema(database);
      if (!await seedUser(database)) throw new Error('SEED_USER_PASSWORD must be configured to seed a production user.');
      console.log('Seed user is ready.');
    } else if (process.argv.includes('--time-only')) {
      const inserted = await seedTimeEntries();
      console.log(inserted ? `Added ${inserted} sample time entries.` : 'Time entry samples already exist, or there are no sample clients to attach them to.');
    } else if (process.argv.includes('--recurring-only')) {
      const inserted = await seedRecurringExpenses();
      console.log(inserted ? `Processed ${inserted} recurring expense samples.` : 'Recurring expense samples already exist.');
    } else {
      await seedDatabase();
      console.log('MySQL seed data is ready.');
    }
  } finally {
    await closePool();
  }
}
