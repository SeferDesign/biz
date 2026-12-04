import { expenseFields, insertRecord, updateRecord } from './shared.js';

export const expensesMethods = {
  async getExpensesByIds(ids) {
    if (!ids.length) return [];
    const [rows] = await this.database.execute(
      `SELECT * FROM expenses WHERE id IN (${ids.map(() => '?').join(', ')})`, ids
    );
    return rows;
  },

  async getExpense(id) {
    const [rows] = await this.database.query('SELECT * FROM expenses WHERE id = ?', [id]);
    return rows[0];
  },

  async createExpense(input) {
    const id = await insertRecord(this.database, 'expenses', expenseFields, input);
    return this.getExpense(id);
  },

  async createExpenses(inputs) {
    const connection = await this.database.getConnection();
    let transactionStarted = false;
    const ids = [];
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      for (const input of inputs) {
        ids.push(await insertRecord(connection, 'expenses', expenseFields, input));
      }
      await connection.commit();
      transactionStarted = false;
      return Promise.all(ids.map((id) => this.getExpense(id)));
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async updateExpense(id, input) {
    await updateRecord(this.database, 'expenses', expenseFields, id, input);
    return this.getExpense(id);
  },

  async updateExpenses(records) {
    const connection = await this.database.getConnection();
    let transactionStarted = false;
    const ids = [];
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      for (const record of records) {
        const [existing] = await connection.execute('SELECT id FROM expenses WHERE id = ? FOR UPDATE', [record.id]);
        if (!existing.length) {
          await connection.rollback();
          transactionStarted = false;
          return null;
        }
        await updateRecord(connection, 'expenses', expenseFields, record.id, record);
        ids.push(record.id);
      }
      await connection.commit();
      transactionStarted = false;
      return Promise.all(ids.map((id) => this.getExpense(id)));
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async deleteExpense(id) {
    const [result] = await this.database.execute('DELETE FROM expenses WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },
};
