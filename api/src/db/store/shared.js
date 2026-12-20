// Helpers and constants shared by the per-resource store modules.
import { createHash, randomBytes } from 'node:crypto';
import { escapeId } from 'mysql2';
import { parsePeople, billingEmail } from '../../people.js';

export const createAccessToken = () => randomBytes(24).toString('base64url');
// API keys are stored as a SHA-256 digest, so a database dump or backup holds nothing that can be used as a key. The
// preview (first and last four characters) is what lists show to tell keys apart.
export const hashApiKey = (key) => createHash('sha256').update(key).digest('hex');
export const apiKeyPreview = (key) => `${key.slice(0, 4)}...${key.slice(-4)}`;
export const whitespacePattern = /\s+/;
export const likeEscapePattern = /[\\%_]/g;
export const snapshotTables = { clients: true, invoices: true, lines: true, expenses: true, vendors: true, years: true };
export const invoiceStatusSql = "CASE WHEN paid THEN 'paid' ELSE status END AS status";
export const paymentStatusSql = '(SELECT p.status FROM invoice_payments p WHERE p.invoice_id = invoices.id ORDER BY p.submitted_at DESC, p.id DESC LIMIT 1) AS payment_status';
export const snapshotAliases = {
  invoices: { total: 'cost AS total', status: invoiceStatusSql, payment_status: paymentStatusSql },
  lines: { amount: 'total AS amount' }
};

export function snapshotColumns(table, fields) {
  const alias = table === 'clients' ? 'c' : table;
  const aliases = snapshotAliases[table] || {};
  if (fields === true || !fields) return [`${escapeId(alias)}.*`, ...Object.values(aliases)].join(', ');
  // A client's `email` is not a column: it is worked out from its people (see normalizeClient), so asking for it asks for them.
  const wanted = table === 'clients' && fields.includes('email')
    ? [...new Set([...fields.filter((field) => field !== 'email'), 'people'])]
    : fields;
  return wanted.map((field) => aliases[field] || escapeId(`${alias}.${field}`)).join(', ');
}

export const clientFields = [
  'parent_id', 'name', 'site_url', 'address1', 'address2', 'zipcode', 'city', 'state',
  'international', 'intinfo',
  'preferred_paymenttype', 'currentrate', 'federalein', 'payment_terms', 'time_billable', 'archive_time_on_invoice', 'people'
];
// people is a JSON column; MySQL hands it back parsed, MariaDB as text, and a client with none has NULL. `email`, the
// client's billing address, is not stored: it is the first person included on invoices.
export function normalizeClient(row) {
  if (!row || !Object.hasOwn(row, 'people')) return row;
  const people = parsePeople(row.people);
  return { ...row, people, email: billingEmail({ people }) };
}

const jsonFields = new Set(['goals_months', 'people']);
export const vendorFields = ['name', 'category', 'notes'];
export const timeEntryFields = ['client_id', 'date', 'time', 'minutes', 'description', 'billable'];
export const yearFields = ['year', 'taxrate', 'goal_year', 'goals_months'];
export const expenseFields = ['name', 'vendor_id', 'date', 'cost', 'notes', 'account', 'is_planned', 'recurring_rule_id'];
export const recurringExpenseFields = [
  'name', 'vendor_id', 'date', 'cost', 'notes', 'account', 'interval_unit', 'interval_count',
  'start_date', 'end_date', 'next_date', 'next_index', 'active'
];

export const recurringInvoiceFields = [
  'name', 'client_id', 'day_of_month', 'last_day', 'run_time', 'delivery', 'archive_time', 'currency', 'description',
  'line_items', 'start_date', 'end_date', 'next_date', 'active'
];

export function presentRecurringInvoiceRule(row) {
  if (!row) return row;
  const lineItems = typeof row.line_items === 'string' ? JSON.parse(row.line_items) : row.line_items;
  return { ...row, last_day: Boolean(row.last_day), archive_time: Boolean(row.archive_time), active: Boolean(row.active), line_items: lineItems ?? [] };
}

export const dateOnly = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

export async function insertPlannedExpense(connection, rule, date) {
  const [result] = await connection.execute(
    `INSERT INTO expenses (name, vendor_id, date, cost, notes, account, is_planned, recurring_rule_id)
     VALUES (?, ?, ?, ?, ?, ?, TRUE, ?)`,
    [rule.name, rule.vendor_id ?? null, date, rule.cost, rule.notes ?? null, rule.account || 'Business', rule.id]
  );
  return Number(result.insertId);
}

export function normalizeYear(year) {
  if (!Object.hasOwn(year, 'goals_months')) return year;
  return {
    ...year,
    goals_months: typeof year.goals_months === 'string' ? JSON.parse(year.goals_months) : year.goals_months
  };
}

export function presentFields(input, allowedFields) {
  return allowedFields.filter((field) => Object.hasOwn(input, field));
}

export async function insertRecord(database, table, fields, input) {
  const columns = presentFields(input, fields);
  const values = columns.map((field) => jsonFields.has(field) ? JSON.stringify(input[field]) : input[field]);
  const [result] = await database.execute(
    `INSERT INTO \`${table}\` (${columns.map((field) => `\`${field}\``).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    values
  );
  return result.insertId;
}

export async function updateRecord(database, table, fields, id, input) {
  const columns = presentFields(input, fields);
  if (!columns.length) return;
  const values = columns.map((field) => jsonFields.has(field) ? JSON.stringify(input[field]) : input[field]);
  await database.execute(
    `UPDATE \`${table}\` SET ${columns.map((field) => `\`${field}\` = ?`).join(', ')} WHERE id = ?`,
    [...values, id]
  );
}
