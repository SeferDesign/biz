import { randomUUID } from 'node:crypto';
import { timeEntryFields, insertRecord, updateRecord } from './shared.js';

// Every write stamps these columns itself, in UTC, so they never depend on the MySQL session time zone.
const writableFields = [...timeEntryFields, 'uuid', 'deleted_at', 'updated_at', 'changed_at'];

const selectEntries = `SELECT time_entries.*, clients.name AS client_name
  FROM time_entries LEFT JOIN clients ON clients.id = time_entries.client_id`;

const toSql = (iso) => (iso ? new Date(iso).toISOString().slice(0, 23).replace('T', ' ') : null);
const fromSql = (value) => (value ? new Date(`${String(value).replace(' ', 'T')}Z`).toISOString() : null);

function present(row) {
  if (!row) return row;
  const entry = { ...row };
  delete entry.changed_at;
  return { ...entry, billable: Boolean(row.billable), updated_at: fromSql(row.updated_at), deleted_at: fromSql(row.deleted_at) };
}

function pickEntry(input) {
  return Object.fromEntries(timeEntryFields.filter((field) => Object.hasOwn(input, field)).map((field) => [field, input[field]]));
}

function filterSql({ clientId, from, to, billable }) {
  const conditions = ['time_entries.deleted_at IS NULL'];
  const values = [];
  if (clientId) { conditions.push('time_entries.client_id = ?'); values.push(clientId); }
  if (from) { conditions.push('time_entries.date >= ?'); values.push(from); }
  if (to) { conditions.push('time_entries.date <= ?'); values.push(to); }
  if (billable !== undefined) { conditions.push('time_entries.billable = ?'); values.push(billable); }
  return { where: `WHERE ${conditions.join(' AND ')}`, values };
}

export const timeEntriesMethods = {
  // Deleted entries are invisible here; sync clients reach them through getTimeEntryByUuid and listTimeEntryChanges.
  async getTimeEntry(id) {
    const [rows] = await this.database.execute(`${selectEntries} WHERE time_entries.id = ? AND time_entries.deleted_at IS NULL`, [id]);
    return present(rows[0]);
  },

  async getTimeEntryByUuid(uuid) {
    const [rows] = await this.database.execute(`${selectEntries} WHERE time_entries.uuid = ?`, [uuid]);
    return present(rows[0]);
  },

  async createTimeEntry(input) {
    const now = toSql(new Date().toISOString());
    const id = await insertRecord(this.database, 'time_entries', writableFields,
      { ...pickEntry(input), uuid: randomUUID(), updated_at: now, changed_at: now });
    return this.getTimeEntry(id);
  },

  async updateTimeEntry(id, input) {
    const now = toSql(new Date().toISOString());
    await updateRecord(this.database, 'time_entries', writableFields, id, { ...pickEntry(input), updated_at: now, changed_at: now });
    return this.getTimeEntry(id);
  },

  async deleteTimeEntry(id) {
    const now = toSql(new Date().toISOString());
    const [result] = await this.database.execute(
      'UPDATE time_entries SET deleted_at = ?, updated_at = ?, changed_at = ? WHERE id = ? AND deleted_at IS NULL', [now, now, now, id]
    );
    return result.affectedRows > 0;
  },

  // Inserts or replaces the entry with this uuid exactly as a sync client sent it (entry.deleted_at makes it a tombstone).
  async saveSyncedTimeEntry(entry) {
    const stored = {
      ...pickEntry(entry), uuid: entry.uuid, deleted_at: toSql(entry.deleted_at),
      updated_at: toSql(entry.updated_at), changed_at: toSql(new Date().toISOString())
    };
    const existing = await this.getTimeEntryByUuid(entry.uuid);
    if (existing) await updateRecord(this.database, 'time_entries', writableFields, existing.id, stored);
    else await insertRecord(this.database, 'time_entries', writableFields, stored);
    return this.getTimeEntryByUuid(entry.uuid);
  },

  // Everything stored since the cursor, deleted entries included, oldest first.
  async listTimeEntryChanges(since) {
    const [rows] = await this.database.execute(
      `${selectEntries} ${since ? 'WHERE time_entries.changed_at > ?' : ''} ORDER BY time_entries.changed_at, time_entries.id`,
      since ? [toSql(since)] : []
    );
    return rows.map(present);
  },

  // Newest first. Without pageSize every matching entry is returned. total_hours covers all matches, not just the page.
  async listTimeEntries({ pageSize, offset = 0, ...filters } = {}) {
    const { where, values } = filterSql(filters);
    const paged = pageSize !== undefined;
    const [[totals], [items]] = await Promise.all([
      this.database.execute(
        `SELECT COUNT(*) AS total, COALESCE(SUM(hours), 0) AS total_hours FROM time_entries ${where}`, values
      ),
      this.database.execute(
        `${selectEntries} ${where} ORDER BY time_entries.date DESC, time_entries.id DESC${paged ? ' LIMIT ? OFFSET ?' : ''}`,
        paged ? [...values, pageSize, offset] : values
      )
    ]);
    return { items: items.map(present), total: Number(totals[0].total), total_hours: Number(totals[0].total_hours) };
  },
};
