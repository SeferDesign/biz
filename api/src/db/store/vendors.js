import { vendorFields, insertRecord, updateRecord } from './shared.js';

export const vendorsMethods = {
  async hasVendor(id) {
    const [rows] = await this.database.execute('SELECT id FROM vendors WHERE id = ?', [id]);
    return rows.length > 0;
  },

  async getVendor(id) {
    const [rows] = await this.database.query('SELECT * FROM vendors WHERE id = ?', [id]);
    return rows[0];
  },

  async hasVendorUsage(id) {
    const [rows] = await this.database.execute(
      `SELECT EXISTS(SELECT 1 FROM expenses WHERE vendor_id = ?) OR
        EXISTS(SELECT 1 FROM recurring_expense_rules WHERE vendor_id = ?) AS in_use`, [id, id]
    );
    return Boolean(rows[0].in_use);
  },

  async createVendor(input) {
    const id = await insertRecord(this.database, 'vendors', vendorFields, input);
    return this.getVendor(id);
  },

  async updateVendor(id, input) {
    await updateRecord(this.database, 'vendors', vendorFields, id, input);
    return this.getVendor(id);
  },

  async deleteVendor(id) {
    const [result] = await this.database.execute('DELETE FROM vendors WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },
};
