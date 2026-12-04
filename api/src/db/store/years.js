import { yearFields, normalizeYear, insertRecord, updateRecord } from './shared.js';

export const yearsMethods = {
  async getYear(id) {
    const [rows] = await this.database.query('SELECT * FROM years WHERE id = ?', [id]);
    return rows[0] ? normalizeYear(rows[0]) : undefined;
  },

  async createYear(input) {
    const id = await insertRecord(this.database, 'years', yearFields, input);
    return this.getYear(id);
  },

  async updateYear(id, input) {
    await updateRecord(this.database, 'years', yearFields, id, input);
    return this.getYear(id);
  },

  async deleteYear(id) {
    const [result] = await this.database.execute('DELETE FROM years WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },
};
