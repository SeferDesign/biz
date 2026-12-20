import { businessDate, businessTime } from '../../date.js';
import { createAccessToken, invoiceStatusSql, paymentStatusSql, snapshotColumns } from './shared.js';

async function insertInvoice(executor, input) {
  const paid = input.paid ?? input.status === 'paid';
  const [result] = await executor.execute(
    `INSERT INTO invoices
      (client_id, date, cost, paid, paiddate, paymenttype, description, status, currency, stripe_session_id, access_token,
       scheduled_date, scheduled_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.client_id ?? null,
      input.date ?? null,
      input.cost ?? input.total ?? null,
      paid,
      input.paiddate ?? null,
      input.paymenttype ?? null,
      input.description ?? null,
      input.status ?? (paid ? 'paid' : 'draft'),
      input.currency ?? 'USD',
      input.stripe_session_id ?? null,
      createAccessToken(),
      input.scheduled_date ?? null,
      input.scheduled_time ?? null
    ]
  );
  return result.insertId;
}

async function insertLines(connection, invoiceId, inputs) {
  const lines = [];
  for (const input of inputs) {
    const [result] = await connection.execute(
      `INSERT INTO \`lines\` (description, hourly, hours, rate, total, invoice_id, discount)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [input.description ?? null, input.hourly ?? null, input.hours ?? null, input.rate ?? null,
        input.total ?? input.amount ?? null, invoiceId, input.discount ?? false]
    );
    const [rows] = await connection.query('SELECT *, total AS amount FROM `lines` WHERE id = ?', [result.insertId]);
    lines.push(rows[0]);
  }
  return lines;
}

export const invoicesMethods = {
  async hasInvoice(id) {
    const [rows] = await this.database.execute('SELECT id FROM invoices WHERE id = ?', [id]);
    return rows.length > 0;
  },

  // Claims drafts whose scheduled send time has arrived by clearing the schedule,
  // so each one is sent at most once.
  async claimDueScheduledInvoices(now = new Date()) {
    const today = businessDate(now);
    const nowTime = businessTime(now);
    const connection = await this.database.getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      const [rows] = await connection.execute(
        `SELECT id, scheduled_date, scheduled_time FROM invoices
         WHERE status = 'draft' AND paid = FALSE AND scheduled_date IS NOT NULL
           AND (scheduled_date < ? OR (scheduled_date = ? AND scheduled_time <= ?))
         ORDER BY scheduled_date, scheduled_time, id FOR UPDATE`, [today, today, nowTime]
      );
      for (const row of rows) {
        await connection.execute('UPDATE invoices SET scheduled_date = NULL, scheduled_time = NULL WHERE id = ?', [row.id]);
      }
      await connection.commit();
      transactionStarted = false;
      return rows.map((row) => Number(row.id));
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  // Unpaid drafts waiting on a scheduled send, any date, soonest first.
  async listScheduledInvoices() {
    const [rows] = await this.database.execute(`SELECT invoices.id, invoices.client_id, invoices.cost, invoices.currency,
        invoices.scheduled_date, invoices.scheduled_time, clients.name AS client_name
      FROM invoices LEFT JOIN clients ON clients.id = invoices.client_id
      WHERE invoices.paid = FALSE AND invoices.status = 'draft' AND invoices.scheduled_date IS NOT NULL
      ORDER BY invoices.scheduled_date, invoices.scheduled_time, invoices.id`);
    return rows;
  },

  async createInvoice(input) {
    const id = await insertInvoice(this.database, input);
    return this.getInvoice(id);
  },

  // Creates an invoice and its lines in one transaction, so a failure never leaves an invoice without its lines.
  async createInvoiceWithLines(input, lineInputs) {
    const connection = await this.database.getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      const id = await insertInvoice(connection, input);
      const lines = await insertLines(connection, id, lineInputs);
      await connection.commit();
      transactionStarted = false;
      return { invoice: await this.getInvoice(id), lines };
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async getInvoice(id, fields = true) {
    const [rows] = await this.database.query(
      `SELECT ${snapshotColumns('invoices', fields)} FROM invoices WHERE id = ?`,
      [id]
    );
    return rows[0];
  },

  async getInvoiceLines(invoiceId) {
    const [rows] = await this.database.execute(
      'SELECT *, total AS amount FROM `lines` WHERE invoice_id = ? ORDER BY id', [invoiceId]
    );
    return rows;
  },

  async getInvoiceLine(invoiceId, id) {
    const [rows] = await this.database.execute(
      'SELECT *, total AS amount FROM `lines` WHERE invoice_id = ? AND id = ?', [invoiceId, id]
    );
    return rows[0];
  },

  // Drafts are left out unless includeDrafts is set: they are not yet the client's to see.
  async getClientInvoices(clientId, { includeDrafts = false } = {}) {
    const [rows] = await this.database.execute(
      `SELECT invoices.*, cost AS total, ${invoiceStatusSql}, ${paymentStatusSql}
       FROM invoices WHERE client_id = ? ${includeDrafts ? '' : "AND (paid OR status <> 'draft')"}
       ORDER BY date DESC, id DESC`, [clientId]
    );
    return rows;
  },

  async getInvoiceAccess(id) {
    const [rows] = await this.database.execute('SELECT id, client_id, access_token FROM invoices WHERE id = ?', [id]);
    return rows[0];
  },

  async getInvoicePayments(invoiceId) {
    const [rows] = await this.database.query(
      'SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY submitted_at DESC, id DESC',
      [invoiceId]
    );
    return rows;
  },

  async recordInvoicePayment(payment) {
    const [existing] = await this.database.query(
      'SELECT status FROM invoice_payments WHERE stripe_checkout_session_id = ?',
      [payment.stripe_checkout_session_id]
    );
    const previousStatus = existing[0]?.status;
    // Succeeded and failed are final, so late or out-of-order events cannot revert them.
    await this.database.execute(
      `INSERT INTO invoice_payments
        (invoice_id, stripe_checkout_session_id, stripe_payment_intent_id, method, amount, currency, status, failure_message, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, IF(? = 'processing', NULL, CURRENT_TIMESTAMP)) AS incoming
       ON DUPLICATE KEY UPDATE
        stripe_payment_intent_id = COALESCE(incoming.stripe_payment_intent_id, invoice_payments.stripe_payment_intent_id),
        failure_message = IF(invoice_payments.status IN ('succeeded', 'failed'), invoice_payments.failure_message, incoming.failure_message),
        completed_at = IF(invoice_payments.status IN ('succeeded', 'failed'), invoice_payments.completed_at, incoming.completed_at),
        status = IF(invoice_payments.status IN ('succeeded', 'failed'), invoice_payments.status, incoming.status)`,
      [payment.invoice_id, payment.stripe_checkout_session_id, payment.stripe_payment_intent_id ?? null, payment.method ?? null,
        payment.amount ?? null, payment.currency ?? 'USD', payment.status, payment.failure_message ?? null, payment.status]
    );
    return previousStatus === undefined
      || (!['succeeded', 'failed'].includes(previousStatus) && previousStatus !== payment.status);
  },

  async getInvoiceEmailSends(invoiceId) {
    const [rows] = await this.database.query(
      'SELECT id, invoice_id, recipient, sent_at FROM invoice_email_sends WHERE invoice_id = ? ORDER BY sent_at DESC, id DESC',
      [invoiceId]
    );
    return rows;
  },

  async recordInvoiceEmailSend(invoiceId, recipient) {
    const [result] = await this.database.execute(
      'INSERT INTO invoice_email_sends (invoice_id, recipient) VALUES (?, ?)',
      [invoiceId, recipient]
    );
    const [rows] = await this.database.query(
      'SELECT id, invoice_id, recipient, sent_at FROM invoice_email_sends WHERE id = ?',
      [result.insertId]
    );
    return rows[0];
  },

  async createInvoiceLine(invoiceId, input) {
    const [result] = await this.database.execute(
      `INSERT INTO \`lines\` (description, hourly, hours, rate, total, invoice_id, discount)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        input.description ?? null,
        input.hourly ?? null,
        input.hours ?? null,
        input.rate ?? null,
        input.total ?? input.amount ?? null,
        invoiceId,
        input.discount ?? false
      ]
    );
    const [rows] = await this.database.query(
      'SELECT *, total AS amount FROM `lines` WHERE id = ?',
      [result.insertId]
    );
    return rows[0];
  },

  async replaceInvoiceLines(invoiceId, inputs) {
    const connection = await this.database.getConnection();
    let transactionStarted = false;
    const lines = [];
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      const [invoiceRows] = await connection.execute('SELECT id FROM invoices WHERE id = ? FOR UPDATE', [invoiceId]);
      if (!invoiceRows.length) {
        await connection.rollback();
        transactionStarted = false;
        return null;
      }
      await connection.execute('DELETE FROM `lines` WHERE invoice_id = ?', [invoiceId]);
      lines.push(...await insertLines(connection, invoiceId, inputs));
      await connection.commit();
      transactionStarted = false;
      return lines;
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async updateInvoice(id, updates, fields = true) {
    const allowed = [
      'client_id', 'date', 'cost', 'paid', 'paiddate', 'paymenttype', 'description',
      'status', 'currency', 'stripe_session_id', 'scheduled_date', 'scheduled_time'
    ];
    // Only drafts can be scheduled; any other status cancels the scheduled send.
    const effective = updates.status !== undefined && updates.status !== 'draft'
      ? { ...updates, scheduled_date: null, scheduled_time: null }
      : updates;
    const changedFields = allowed.filter((field) => effective[field] !== undefined);
    if (changedFields.length) {
      await this.database.execute(
        `UPDATE invoices SET ${changedFields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`,
        [...changedFields.map((field) => effective[field]), id]
      );
    }
    return this.getInvoice(id, fields);
  },

  async deleteInvoice(id) {
    const [result] = await this.database.execute('DELETE FROM invoices WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  async ensureInvoiceAccessToken(id) {
    await this.database.execute(
      "UPDATE invoices SET access_token = ? WHERE id = ? AND (access_token IS NULL OR access_token = '')",
      [createAccessToken(), id]
    );
    return (await this.getInvoiceAccess(id))?.access_token;
  },

  async setInvoiceStripeSession(id, sessionId) {
    await this.database.execute('UPDATE invoices SET stripe_session_id = ? WHERE id = ?', [sessionId, id]);
  },

  async markInvoicePaid(id, { paiddate, paymenttype }) {
    const connection = await this.database.getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      const [rows] = await connection.execute(
        'SELECT id, paid, status, paiddate, paymenttype FROM invoices WHERE id = ? FOR UPDATE', [id]
      );
      const before = rows[0];
      if (!before || before.paid) {
        await connection.rollback();
        transactionStarted = false;
        return false;
      }
      const [result] = await connection.execute(
        "UPDATE invoices SET paid = TRUE, status = 'paid', paiddate = ?, paymenttype = ? WHERE id = ? AND paid = FALSE",
        [paiddate, paymenttype, id]
      );
      if (!result.affectedRows) {
        await connection.rollback();
        transactionStarted = false;
        return false;
      }
      const changes = {
        paid: { from: Boolean(before.paid), to: true },
        status: { from: before.paid ? 'paid' : before.status, to: 'paid' },
        paiddate: { from: before.paiddate, to: paiddate },
        paymenttype: { from: before.paymenttype, to: paymenttype }
      };
      await connection.execute(
        `INSERT INTO change_history (entity_type, entity_id, action, actor_user_id, actor_email, source, changes)
         VALUES ('invoice', ?, 'payment_received', NULL, NULL, 'stripe', ?)`,
        [id, JSON.stringify(changes)]
      );
      await connection.commit();
      transactionStarted = false;
      return true;
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
};
