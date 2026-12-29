import { businessDate } from '../../date.js';
import { snapshotTables, snapshotColumns, normalizeYear, normalizeClient } from './shared.js';

export const listingsMethods = {
  async getSnapshot(selection = snapshotTables) {
    const query = (table, sql) => selection[table] ? this.database.query(sql) : [[]];
    const [clients, invoices, lines, expenses, vendors, years] = await Promise.all([
      query('clients', `SELECT ${snapshotColumns('clients', selection.clients)}
        FROM clients c
        LEFT JOIN (
          SELECT client_id, MAX(created_at) AS last_invoice_created_at
          FROM invoices
          WHERE client_id IS NOT NULL
          GROUP BY client_id
        ) invoice_activity ON invoice_activity.client_id = c.id
        ORDER BY GREATEST(
          COALESCE(c.created_at, '1970-01-01 00:00:00'),
          COALESCE(invoice_activity.last_invoice_created_at, '1970-01-01 00:00:00')
        ) DESC,
        c.id DESC`),
      query('invoices', `SELECT ${snapshotColumns('invoices', selection.invoices)}
        FROM invoices ORDER BY id`),
      query('lines', `SELECT ${snapshotColumns('lines', selection.lines)} FROM \`lines\` ORDER BY id`),
      query('expenses', `SELECT ${snapshotColumns('expenses', selection.expenses)} FROM expenses ORDER BY date, name`),
      query('vendors', `SELECT ${snapshotColumns('vendors', selection.vendors)} FROM vendors ORDER BY name`),
      query('years', `SELECT ${snapshotColumns('years', selection.years)} FROM years ORDER BY year DESC`)
    ]);
    return {
      clients: clients[0].map(normalizeClient),
      invoices: invoices[0],
      lines: lines[0],
      expenses: expenses[0],
      vendors: vendors[0],
      years: years[0].map(normalizeYear)
    };
  },

  async listClients({ pageSize, offset }) {
    const [[countRows], [rows]] = await Promise.all([
      this.database.query('SELECT COUNT(*) AS total FROM clients'),
      this.database.execute(`SELECT c.*, pc.name AS parent_name
        FROM clients c
        LEFT JOIN clients pc ON pc.id = c.parent_id
        LEFT JOIN (
          SELECT client_id, MAX(created_at) AS last_invoice_created_at
          FROM invoices
          WHERE client_id IS NOT NULL
          GROUP BY client_id
        ) invoice_activity ON invoice_activity.client_id = c.id
        ORDER BY GREATEST(
          COALESCE(c.created_at, '1970-01-01 00:00:00'),
          COALESCE(invoice_activity.last_invoice_created_at, '1970-01-01 00:00:00')
        ) DESC, c.id DESC LIMIT ? OFFSET ?`, [pageSize, offset])
    ]);
    return { items: rows.map(normalizeClient), total: Number(countRows[0].total) };
  },

  // status narrows to one of draft, sent or paid (paid is the paid flag or the paid status), on top of the date filter.
  async listInvoices({ pageSize, offset, filter, status }) {
    const today = businessDate();
    const cutoff = new Date(`${today}T00:00:00Z`);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
    const paidSql = "(invoices.paid OR invoices.status = 'paid')";
    const unpaidSql = `NOT ${paidSql}`;
    const [dateWhere, dateValues] = filter === 'future' ? ['invoices.date > ?', [today]]
      : filter === 'inactive' ? ['invoices.date <= ?', [today]]
        : filter === 'recent'
          ? [`invoices.date <= ? AND (invoices.date >= ? OR ${unpaidSql})`, [today, cutoff.toISOString().slice(0, 10)]]
          : ['', []];
    const statusWhere = { paid: paidSql, sent: `${unpaidSql} AND invoices.status = 'sent'`, draft: `${unpaidSql} AND invoices.status = 'draft'` }[status] || '';
    const conditions = [dateWhere, statusWhere].filter(Boolean);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const values = dateWhere ? dateValues : [];
    // Drafts and sent invoices come first, newest invoice date first; paid invoices follow, most recently paid first.
    const order = filter === 'future'
      ? 'invoices.date ASC, invoices.id ASC'
      : `CASE WHEN ${paidSql} THEN 1 ELSE 0 END,
          CASE WHEN ${paidSql} THEN COALESCE(invoices.paiddate, invoices.date) ELSE invoices.date END DESC, invoices.id DESC`;
    const [[countRows], [rows]] = await Promise.all([
      this.database.execute(`SELECT COUNT(*) AS total FROM invoices ${where}`, values),
      this.database.execute(`SELECT invoices.*, invoices.cost AS total,
        CASE WHEN invoices.paid THEN 'paid' ELSE invoices.status END AS status,
        (SELECT p.status FROM invoice_payments p WHERE p.invoice_id = invoices.id ORDER BY p.submitted_at DESC, p.id DESC LIMIT 1) AS payment_status,
        clients.name AS client_name
        FROM invoices LEFT JOIN clients ON clients.id = invoices.client_id
        ${where} ORDER BY ${order} LIMIT ? OFFSET ?`, [...values, pageSize, offset])
    ]);
    return { items: rows.map(normalizeClient), total: Number(countRows[0].total) };
  },

  async listExpenses({ pageSize, offset, filter, vendorId }) {
    const today = businessDate();
    let where = '';
    let values = [];
    if (filter === 'future') {
      where = 'WHERE expenses.date > ?';
      values = [today];
    } else if (filter === 'inactive') {
      where = 'WHERE expenses.date <= ? AND expenses.is_planned = FALSE';
      values = [today];
    } else if (filter !== 'all') {
      const cutoff = new Date(`${today}T00:00:00Z`);
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
      where = 'WHERE expenses.date >= ? AND expenses.date <= ? AND expenses.is_planned = FALSE';
      values = [cutoff.toISOString().slice(0, 10), today];
    }
    if (vendorId) {
      where = where ? `${where} AND expenses.vendor_id = ?` : 'WHERE expenses.vendor_id = ?';
      values = [...values, vendorId];
    }
    const order = filter === 'future' ? 'ASC' : 'DESC';
    const [[countRows], [rows]] = await Promise.all([
      this.database.execute(`SELECT COUNT(*) AS total FROM expenses ${where}`, values),
      this.database.execute(`SELECT expenses.*, vendors.name AS vendor_name
        FROM expenses LEFT JOIN vendors ON vendors.id = expenses.vendor_id
        ${where} ORDER BY expenses.date ${order}, expenses.id ${order} LIMIT ? OFFSET ?`, [...values, pageSize, offset])
    ]);
    return { items: rows.map(normalizeClient), total: Number(countRows[0].total) };
  },

  async listVendors({ pageSize, offset }) {
    const today = businessDate();
    const [[countRows], [rows]] = await Promise.all([
      this.database.query('SELECT COUNT(*) AS total FROM vendors'),
      this.database.execute(`SELECT vendors.*, COUNT(expenses.id) AS expense_count,
        COALESCE(SUM(expenses.cost), 0) AS expense_total
        FROM vendors LEFT JOIN expenses ON expenses.vendor_id = vendors.id
          AND expenses.date <= ? AND expenses.is_planned = FALSE
        GROUP BY vendors.id
        ORDER BY LOWER(REGEXP_REPLACE(vendors.name, '^(the|a|an)[[:space:]]+', '')), vendors.id
        LIMIT ? OFFSET ?`, [today, pageSize, offset])
    ]);
    return { items: rows.map(normalizeClient), total: Number(countRows[0].total) };
  },
};
