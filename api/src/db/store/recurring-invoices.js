import { businessDate, businessTime } from '../../date.js';
import { collectDueInvoiceRuns } from '../../recurring/invoice-schedule.js';
import { recurringInvoiceFields, presentRecurringInvoiceRule } from './shared.js';

export const recurringInvoicesMethods = {
  async listRecurringInvoiceRules() {
    const [rows] = await this.database.execute(
      'SELECT * FROM recurring_invoice_rules ORDER BY active DESC, next_date, id'
    );
    return rows.map(presentRecurringInvoiceRule);
  },

  async getRecurringInvoiceRule(id) {
    const [rows] = await this.database.execute('SELECT * FROM recurring_invoice_rules WHERE id = ?', [id]);
    return presentRecurringInvoiceRule(rows[0]);
  },

  async createRecurringInvoiceRule(input) {
    const [result] = await this.database.execute(
      `INSERT INTO recurring_invoice_rules (${recurringInvoiceFields.join(', ')})
       VALUES (${recurringInvoiceFields.map(() => '?').join(', ')})`,
      recurringInvoiceFields.map((field) => field === 'line_items'
        ? JSON.stringify(input.line_items ?? [])
        : input[field] ?? null)
    );
    return this.getRecurringInvoiceRule(result.insertId);
  },

  async updateRecurringInvoiceRule(id, updates) {
    const changed = recurringInvoiceFields.filter((field) => updates[field] !== undefined);
    if (changed.length) {
      await this.database.execute(
        `UPDATE recurring_invoice_rules SET ${changed.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`,
        [...changed.map((field) => field === 'line_items' ? JSON.stringify(updates[field]) : updates[field]), id]
      );
    }
    return this.getRecurringInvoiceRule(id);
  },

  async deleteRecurringInvoiceRule(id) {
    const rule = await this.getRecurringInvoiceRule(id);
    if (!rule) return null;
    await this.database.execute('DELETE FROM recurring_invoice_rules WHERE id = ?', [id]);
    return rule;
  },

  // Claims every due occurrence by advancing each rule before any invoice is
  // created, so an occurrence is never generated twice.
  async claimDueRecurringInvoiceRuns(now = new Date()) {
    const today = businessDate(now);
    const nowTime = businessTime(now);
    const connection = await this.database.getConnection();
    let transactionStarted = false;
    const claims = [];
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      const [rows] = await connection.execute(
        `SELECT * FROM recurring_invoice_rules
         WHERE active = TRUE AND next_date IS NOT NULL AND next_date <= ?
         ORDER BY next_date, id FOR UPDATE`, [today]
      );
      for (const row of rows) {
        const rule = presentRecurringInvoiceRule(row);
        const due = collectDueInvoiceRuns(rule, today, nowTime);
        if (!due.runs.length) continue;
        await connection.execute(
          'UPDATE recurring_invoice_rules SET next_date = ?, active = ? WHERE id = ?',
          [due.next_date, due.active, rule.id]
        );
        for (const runDate of due.runs) claims.push({ rule, run_date: runDate });
      }
      await connection.commit();
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return claims;
  },

  async recordRecurringInvoiceRun(id, { run_date, invoice_id = null, error = null }) {
    await this.database.execute(
      `UPDATE recurring_invoice_rules
       SET last_run_date = ?, last_invoice_id = COALESCE(?, last_invoice_id), last_error = ? WHERE id = ?`,
      [run_date, invoice_id, error ? String(error).slice(0, 500) : null, id]
    );
  },
};
