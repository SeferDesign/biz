import { createAccessToken, snapshotColumns, clientFields, insertRecord, updateRecord, normalizeClient } from './shared.js';

export const clientsMethods = {
  async getClient(id, fields = true) {
    const [rows] = await this.database.query(`SELECT ${snapshotColumns('clients', fields)} FROM clients c WHERE c.id = ?`, [id]);
    return normalizeClient(rows[0]);
  },

  async getClientAccess(id) {
    const [rows] = await this.database.execute('SELECT id, access_token FROM clients WHERE id = ?', [id]);
    return rows[0];
  },

  async getClientName(id) {
    const [rows] = await this.database.execute('SELECT name FROM clients WHERE id = ?', [id]);
    return rows[0];
  },

  async hasClient(id) {
    const [rows] = await this.database.execute('SELECT id FROM clients WHERE id = ?', [id]);
    return rows.length > 0;
  },

  async createClient(input) {
    const id = await insertRecord(this.database, 'clients', clientFields, { payment_terms: 'Net 15', ...input });
    return this.getClient(id);
  },

  async updateClient(id, input) {
    await updateRecord(this.database, 'clients', clientFields, id, input);
    return this.getClient(id);
  },

  // Invoices, recurring invoices or templates that deleting the client would orphan or delete with it.
  async hasClientBilling(id) {
    const [rows] = await this.database.execute(
      `SELECT EXISTS(SELECT 1 FROM invoices WHERE client_id = ?)
         OR EXISTS(SELECT 1 FROM recurring_invoice_rules WHERE client_id = ?)
         OR EXISTS(SELECT 1 FROM invoice_templates WHERE client_id = ?) AS used`, [id, id, id]
    );
    return Boolean(Number(rows[0].used));
  },

  async deleteClient(id) {
    const [result] = await this.database.execute('DELETE FROM clients WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  async ensureClientAccessToken(id) {
    await this.database.execute(
      "UPDATE clients SET access_token = ? WHERE id = ? AND (access_token IS NULL OR access_token = '')",
      [createAccessToken(), id]
    );
    return (await this.getClientAccess(id))?.access_token;
  },

  async setClientStripeCustomerId(id, customerId) {
    await this.database.execute('UPDATE clients SET stripe_customer_id = ? WHERE id = ?', [customerId, id]);
  },
};
