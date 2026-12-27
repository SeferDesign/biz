import { businessDate } from '../../date.js';
import { whitespacePattern, likeEscapePattern, normalizeYear } from './shared.js';

export const dashboardMethods = {
  async listTriageDismissals() {
    const [rows] = await this.database.execute('SELECT item_key FROM triage_dismissals');
    return rows.map((row) => row.item_key);
  },

  async dismissTriageItem(itemKey) {
    await this.database.execute('INSERT IGNORE INTO triage_dismissals (item_key) VALUES (?)', [itemKey]);
  },

  async restoreTriageDismissals() {
    const [result] = await this.database.execute('DELETE FROM triage_dismissals');
    return result.affectedRows;
  },

  // Invoices that need a decision: unsent drafts, and sent invoices still unpaid
  // past their due date (the invoice date plus the client's payment terms, Net 15
  // if none) as of `today` (YYYY-MM-DD). Ids in `dismissed` are left out of the
  // results and counted as hidden.
  async getInvoiceTriage({ today, limit = 5, dismissed = {} }) {
    const from = 'invoices LEFT JOIN clients ON clients.id = invoices.client_id';
    const termDays = "CASE clients.payment_terms WHEN 'Net 30' THEN 30 WHEN 'Net 60' THEN 60 WHEN 'Net 90' THEN 90 ELSE 15 END";
    const section = async (where, values, hiddenIds = []) => {
      const placeholders = hiddenIds.map(() => '?').join(', ');
      const visible = hiddenIds.length ? `${where} AND invoices.id NOT IN (${placeholders})` : where;
      const visibleValues = [...values, ...hiddenIds];
      const [[totals], [items], [hidden]] = await Promise.all([
        this.database.execute(`SELECT COUNT(*) AS count, COALESCE(SUM(cost), 0) AS total FROM ${from} WHERE ${visible}`, visibleValues),
        this.database.execute(`SELECT invoices.id, invoices.client_id, invoices.date, invoices.cost, invoices.cost AS total,
            invoices.paid, invoices.currency, invoices.status, clients.name AS client_name
          FROM ${from}
          WHERE ${visible}
          ORDER BY invoices.date, invoices.id LIMIT ${Number(limit)}`, visibleValues),
        hiddenIds.length
          ? this.database.execute(`SELECT COUNT(*) AS count FROM ${from} WHERE ${where} AND invoices.id IN (${placeholders})`, visibleValues)
          : Promise.resolve([[{ count: 0 }]])
      ]);
      return { count: Number(totals[0].count), total: Number(totals[0].total), items, hidden: Number(hidden[0].count) };
    };
    const [drafts, overdue] = await Promise.all([
      section("invoices.paid = FALSE AND invoices.status = 'draft' AND invoices.scheduled_date IS NULL", [], dismissed.drafts),
      section(`invoices.paid = FALSE AND invoices.status = 'sent' AND DATE_ADD(invoices.date, INTERVAL ${termDays} DAY) < ?`, [today], dismissed.overdue)
    ]);
    return { drafts, overdue };
  },

  async getDashboardSummary() {
    const asOf = businessDate();
    const [year, month] = asOf.split('-').map(Number);
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;
    const trailingStart = new Date(Date.UTC(year, month - 5, 1));
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const dataStart = trailingStart < yearStart ? trailingStart : yearStart;
    const rangeStart = dataStart.toISOString().slice(0, 10);
    const rangeEnd = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
    const firstTrailingYear = trailingStart.getUTCFullYear();
    const [[openRows], [revenueRows], [expenseRows], [yearRows], [recentInvoices]] = await Promise.all([
      this.database.query(`SELECT COUNT(*) AS count, COALESCE(SUM(cost), 0) AS total
        FROM invoices WHERE paid = FALSE AND status <> 'paid'`),
      this.database.execute(`SELECT DATE_FORMAT(COALESCE(paiddate, date), '%Y-%m') AS month,
          COALESCE(SUM(cost), 0) AS total,
          COALESCE(SUM(CASE WHEN COALESCE(paiddate, date) <= ? THEN cost END), 0) AS total_to_date
        FROM invoices
        WHERE (paid = TRUE OR status = 'paid') AND COALESCE(paiddate, date) >= ? AND COALESCE(paiddate, date) < ?
        GROUP BY DATE_FORMAT(COALESCE(paiddate, date), '%Y-%m')`, [asOf, rangeStart, rangeEnd]),
      this.database.execute(`SELECT DATE_FORMAT(date, '%Y-%m') AS month, COALESCE(SUM(cost), 0) AS total
        FROM expenses WHERE is_planned = FALSE AND date >= ? AND date < ?
        GROUP BY DATE_FORMAT(date, '%Y-%m')`, [rangeStart, rangeEnd]),
      this.database.execute('SELECT year, goal_year, goals_months FROM years WHERE year BETWEEN ? AND ? ORDER BY year', [firstTrailingYear, year]),
      this.database.execute(`SELECT invoices.id, invoices.client_id, invoices.date, invoices.cost, invoices.cost AS total,
          invoices.paid, invoices.currency, invoices.paymenttype, invoices.description, invoices.scheduled_date,
          CASE WHEN invoices.paid THEN 'paid' ELSE invoices.status END AS status,
          (SELECT p.status FROM invoice_payments p WHERE p.invoice_id = invoices.id ORDER BY p.submitted_at DESC, p.id DESC LIMIT 1) AS payment_status,
          clients.name AS client_name
        FROM invoices LEFT JOIN clients ON clients.id = invoices.client_id
        ORDER BY invoices.date DESC,
          CASE WHEN invoices.paid OR invoices.status = 'paid' THEN 2 WHEN invoices.status = 'sent' THEN 1 ELSE 0 END,
          invoices.id DESC LIMIT 6`)
    ]);
    const monthlyRevenue = Object.fromEntries(revenueRows.map((row) => [row.month, Number(row.total)]));
    const monthlyExpenses = Object.fromEntries(expenseRows.map((row) => [row.month, Number(row.total)]));
    const sumCurrentYear = (monthly) => Object.entries(monthly)
      .filter(([key]) => key.startsWith(`${year}-`))
      .reduce((total, [, value]) => total + value, 0);
    return {
      year,
      asOf,
      month: monthKey,
      openInvoices: { count: Number(openRows[0].count), total: Number(openRows[0].total) },
      monthlyRevenue,
      monthlyExpenses,
      yearRevenue: sumCurrentYear(monthlyRevenue),
      yearRevenueToDate: sumCurrentYear(Object.fromEntries(revenueRows.map((row) => [row.month, Number(row.total_to_date)]))),
      yearExpenses: sumCurrentYear(monthlyExpenses),
      yearRecords: yearRows.map(normalizeYear),
      recentInvoices
    };
  },

  async searchRecords(query) {
    const terms = query.toLowerCase().split(whitespacePattern).filter(Boolean);
    const patterns = terms.map((term) => `%${term.replace(likeEscapePattern, '\\$&')}%`);
    const condition = (columns) => terms.map(() =>
      `LOWER(CONCAT_WS(' ', ${columns.map((column) => `COALESCE(${column}, '')`).join(', ')})) COLLATE utf8mb4_unicode_ci LIKE ?`
    ).join(' AND ');
    const search = async (sql, primaryColumns, searchableColumns, { extraWhere, order = 'title' } = {}) => {
      const primaryCondition = condition(primaryColumns);
      const searchableCondition = condition(searchableColumns);
      const [rows] = await this.database.execute(
        `${sql.replace('/* rank */', `CASE WHEN ${primaryCondition} THEN 2 ELSE 1 END AS search_rank,`)}
         WHERE ${searchableCondition}${extraWhere ? ` AND ${extraWhere}` : ''}
         ORDER BY search_rank DESC, ${order} LIMIT 12`,
        [...patterns, ...patterns]
      );
      return rows;
    };
    const [clients, vendors, expenses, invoices, lines, years, timeEntries] = await Promise.all([
      search(`SELECT c.id, c.name, c.name AS title, c.people, c.city, c.state,
          CONCAT_WS(' ', c.city, c.state) AS detail, /* rank */
          CONCAT('/clients/', c.id) AS href FROM clients c`,
      ['c.name'], ['c.name', "CAST(JSON_EXTRACT(c.people, '$[*].name') AS CHAR)", "CAST(JSON_EXTRACT(c.people, '$[*].email') AS CHAR)", 'c.city']),
      search(`SELECT v.id, v.name, v.name AS title, v.category, v.notes, v.category AS detail, /* rank */
          CONCAT('/vendors/', v.id) AS href FROM vendors v`,
      ['v.name'], ['v.name', 'v.category', 'v.notes']),
      search(`SELECT e.id, e.name, e.name AS title, e.account, e.notes, e.date, v.name AS vendor_name,
          CONCAT_WS(' · ', v.name, e.date, e.account) AS detail, /* rank */
          CONCAT('/expenses/', e.id) AS href FROM expenses e LEFT JOIN vendors v ON v.id = e.vendor_id`,
      ['e.name'], ['e.name', 'v.name', 'e.account', 'e.notes', 'e.date']),
      search(`SELECT i.id, i.description, i.client_id, i.status, i.date, i.paymenttype, c.name AS client_name,
          CAST(i.id AS CHAR) AS invoice_id_text, i.description AS title,
          CONCAT_WS(' · ', CAST(i.id AS CHAR), c.name, i.status, i.date) AS detail,
          CONCAT('/invoices/', i.id) AS href, /* rank */
          CASE WHEN i.paid THEN 'paid' ELSE i.status END AS normalized_status
        FROM invoices i LEFT JOIN clients c ON c.id = i.client_id`,
      ['i.description', 'CAST(i.id + 100000 AS CHAR)',
        `CONCAT(LOWER(LEFT(REGEXP_REPLACE(COALESCE(c.name, ''), '[^0-9A-Za-z]', ''), 21)), '-', LPAD(i.id + 100000, 6, '0'))`],
      ['i.description', 'CAST(i.id AS CHAR)', 'CAST(i.id + 100000 AS CHAR)', 'c.name', 'i.status', 'i.date', 'i.paymenttype',
        `CONCAT(LOWER(LEFT(REGEXP_REPLACE(COALESCE(c.name, ''), '[^0-9A-Za-z]', ''), 21)), '-', LPAD(i.id + 100000, 6, '0'))`]),
      search(`SELECT l.id, l.description AS title, l.invoice_id, c.name AS client_name,
          CONCAT('Invoice ', l.invoice_id) AS detail, CONCAT('/invoices/', l.invoice_id) AS href, /* rank */
          l.description AS searchable_description
        FROM \`lines\` l JOIN invoices i ON i.id = l.invoice_id LEFT JOIN clients c ON c.id = i.client_id`,
      ['l.description'], ['l.description']),
        search(`SELECT y.year AS id, y.year, CAST(y.year AS CHAR) AS title, 'Financial year' AS detail,
          CONCAT('/years/', y.year) AS href, /* rank */ CAST(y.year AS CHAR) AS year_text FROM years y`,
      ['CAST(y.year AS CHAR)'], ['CAST(y.year AS CHAR)']),
      // Newest first; deleted entries never match.
      search(`SELECT t.id, t.client_id, t.date, t.time, t.minutes, t.billable, t.invoice_id, t.description,
          c.name AS client_name, t.description AS title, /* rank */ CONCAT('/time/', t.id) AS href
        FROM time_entries t LEFT JOIN clients c ON c.id = t.client_id`,
      ['t.description'], ['t.description', 'c.name', 't.date'], { extraWhere: 't.deleted_at IS NULL', order: 't.date DESC, t.id DESC' })
    ]);
    return { clients, vendors, expenses, invoices, lines, years, timeEntries };
  },
};
