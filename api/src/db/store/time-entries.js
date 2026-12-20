import { randomUUID } from 'node:crypto';
import { timeEntryFields, insertRecord, updateRecord } from './shared.js';

// Every write stamps these columns itself, in UTC, so they never depend on the MySQL session time zone.
const writableFields = [...timeEntryFields, 'uuid', 'deleted_at', 'updated_at', 'changed_at'];

const selectEntries = `SELECT time_entries.*, clients.name AS client_name
  FROM time_entries LEFT JOIN clients ON clients.id = time_entries.client_id`;

const now = () => toSql(new Date().toISOString());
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

function filterSql({ clientId, from, to, billable, archived }) {
  const conditions = ['time_entries.deleted_at IS NULL'];
  const values = [];
  if (clientId) { conditions.push('time_entries.client_id = ?'); values.push(clientId); }
  if (from) { conditions.push('time_entries.date >= ?'); values.push(from); }
  if (to) { conditions.push('time_entries.date <= ?'); values.push(to); }
  if (billable !== undefined) { conditions.push('time_entries.billable = ?'); values.push(billable); }
  if (archived !== undefined) conditions.push(`time_entries.invoice_id IS ${archived ? 'NOT ' : ''}NULL`);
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
    const stamp = now();
    const id = await insertRecord(this.database, 'time_entries', writableFields,
      { ...pickEntry(input), uuid: randomUUID(), updated_at: stamp, changed_at: stamp });
    return this.getTimeEntry(id);
  },

  async updateTimeEntry(id, input) {
    const stamp = now();
    await updateRecord(this.database, 'time_entries', writableFields, id, { ...pickEntry(input), updated_at: stamp, changed_at: stamp });
    return this.getTimeEntry(id);
  },

  async deleteTimeEntry(id) {
    const stamp = now();
    const [result] = await this.database.execute(
      'UPDATE time_entries SET deleted_at = ?, updated_at = ?, changed_at = ? WHERE id = ? AND deleted_at IS NULL', [stamp, stamp, stamp, id]
    );
    return result.affectedRows > 0;
  },

  // Inserts or replaces the entry with this uuid exactly as a sync client sent it (entry.deleted_at makes it a tombstone).
  // invoice_id is never taken from a client; only archiveTimeEntries and releaseTimeEntries change it.
  async saveSyncedTimeEntry(entry) {
    const stored = {
      ...pickEntry(entry), uuid: entry.uuid, deleted_at: toSql(entry.deleted_at),
      updated_at: toSql(entry.updated_at), changed_at: now()
    };
    const existing = await this.getTimeEntryByUuid(entry.uuid);
    if (existing) await updateRecord(this.database, 'time_entries', writableFields, existing.id, stored);
    else await insertRecord(this.database, 'time_entries', writableFields, stored);
    return this.getTimeEntryByUuid(entry.uuid);
  },

  // Whether the client has any logged time. Deleting a client removes its time entries outright (tombstones included), so
  // devices that sync would keep entries for a client that no longer exists; the route refuses until the time is deleted.
  async hasClientTimeEntries(clientId) {
    const [rows] = await this.database.execute(
      'SELECT EXISTS(SELECT 1 FROM time_entries WHERE client_id = ? AND deleted_at IS NULL) AS has_entries', [clientId]
    );
    return Boolean(Number(rows[0].has_entries));
  },

  // Archives all of a client's open time, billable or not, on this invoice. With `through` (YYYY-MM-DD) only entries dated
  // on or before it are archived, so a late catch-up run cannot swallow time logged after its invoice date. Returns how
  // many entries changed.
  async archiveTimeEntries(clientId, invoiceId, { through } = {}) {
    const stamp = now();
    const [result] = await this.database.execute(
      `UPDATE time_entries SET invoice_id = ?, updated_at = ?, changed_at = ?
       WHERE client_id = ? AND invoice_id IS NULL AND deleted_at IS NULL${through ? ' AND date <= ?' : ''}`,
      [invoiceId, stamp, stamp, clientId, ...(through ? [through] : [])]
    );
    return result.affectedRows;
  },

  // Makes an invoice's archived time open again (the invoice is being deleted).
  async releaseTimeEntries(invoiceId) {
    const stamp = now();
    const [result] = await this.database.execute(
      'UPDATE time_entries SET invoice_id = NULL, updated_at = ?, changed_at = ? WHERE invoice_id = ?', [stamp, stamp, invoiceId]
    );
    return result.affectedRows;
  },

  // Per client, in whole minutes: open time (not yet archived on an invoice) and archived time, each split into billable
  // and unbillable.
  async getTimeSummary({ clientId } = {}) {
    const [rows] = await this.database.execute(
      `SELECT time_entries.client_id, clients.name AS client_name,
        COALESCE(SUM(CASE WHEN billable AND invoice_id IS NULL THEN minutes ELSE 0 END), 0) AS open_billable_minutes,
        COALESCE(SUM(CASE WHEN billable AND invoice_id IS NULL THEN 1 ELSE 0 END), 0) AS open_billable_entries,
        COALESCE(SUM(CASE WHEN NOT billable AND invoice_id IS NULL THEN minutes ELSE 0 END), 0) AS open_unbillable_minutes,
        COALESCE(SUM(CASE WHEN NOT billable AND invoice_id IS NULL THEN 1 ELSE 0 END), 0) AS open_unbillable_entries,
        COALESCE(SUM(CASE WHEN billable AND invoice_id IS NOT NULL THEN minutes ELSE 0 END), 0) AS archived_billable_minutes,
        COALESCE(SUM(CASE WHEN NOT billable AND invoice_id IS NOT NULL THEN minutes ELSE 0 END), 0) AS archived_unbillable_minutes
       FROM time_entries JOIN clients ON clients.id = time_entries.client_id
       WHERE time_entries.deleted_at IS NULL ${clientId ? 'AND time_entries.client_id = ?' : ''}
       GROUP BY time_entries.client_id, clients.name ORDER BY clients.name`,
      clientId ? [clientId] : []
    );
    return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, key.endsWith('_minutes') || key.endsWith('_entries') ? Number(value) : value])));
  },

  // Everything stored at or after the cursor, deleted entries included, oldest first. The cursor is inclusive on purpose: it
  // is the server's clock in milliseconds, so a write in the same millisecond as a sync would otherwise be missed for good.
  // Sending it again is harmless, because syncing is idempotent.
  async listTimeEntryChanges(since) {
    const [rows] = await this.database.execute(
      `${selectEntries} ${since ? 'WHERE time_entries.changed_at >= ?' : ''} ORDER BY time_entries.changed_at, time_entries.id`,
      since ? [toSql(since)] : []
    );
    return rows.map(present);
  },

  // Newest first. Without pageSize every matching entry is returned. total_minutes covers all matches, not just the page.
  async listTimeEntries({ pageSize, offset = 0, ...filters } = {}) {
    const { where, values } = filterSql(filters);
    const paged = pageSize !== undefined;
    const [[totals], [items]] = await Promise.all([
      this.database.execute(
        `SELECT COUNT(*) AS total, COALESCE(SUM(minutes), 0) AS total_minutes FROM time_entries ${where}`, values
      ),
      this.database.execute(
        `${selectEntries} ${where} ORDER BY time_entries.date DESC, time_entries.time DESC, time_entries.id DESC${paged ? ' LIMIT ? OFFSET ?' : ''}`,
        paged ? [...values, pageSize, offset] : values
      )
    ]);
    return { items: items.map(present), total: Number(totals[0].total), total_minutes: Number(totals[0].total_minutes) };
  },
};
