import { Router } from 'express';
import { isDate, parseId, parsePagination } from '../shared/validation.js';
import { historyFields, writeHistory } from '../shared/history.js';
import { sendCsv } from '../shared/csv.js';
import { businessDate, businessTime } from '../../date.js';

// A client's "time is billable" setting (on unless they opted out) is what a new entry starts as when it doesn't say.
async function defaultBillable(store, clientId) {
  const setting = (await store.getClient(Number(clientId)))?.time_billable;
  return !(setting === false || setting === 0);
}

const maxMinutesPerEntry = 24 * 60;
const maxSyncEntries = 500;
const clockSkewMilliseconds = 10 * 60 * 1000;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function isTimestamp(value) {
  return typeof value === 'string' && isoPattern.test(value) && !Number.isNaN(Date.parse(value));
}

// Returns an error message for one entry in a sync request, or null. A tombstone only needs its uuid and timestamps.
async function validateSyncEntry(store, entry, knownClients) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'must be an object';
  if (!uuidPattern.test(entry.uuid)) return 'uuid must be a UUID';
  if (!isTimestamp(entry.updated_at)) return 'updated_at must be an ISO 8601 timestamp';
  if (Date.parse(entry.updated_at) > Date.now() + clockSkewMilliseconds) return 'updated_at is in the future';
  if (entry.deleted_at != null) return isTimestamp(entry.deleted_at) ? null : 'deleted_at must be an ISO 8601 timestamp or null';
  if (!isDate(entry.date)) return 'date must use YYYY-MM-DD';
  return validateTimeEntry(store, entry, { partial: false, knownClients });
}

// Returns an error message, or null when the fields present in `input` are valid. `partial` allows omitted fields.
async function validateTimeEntry(store, input, { partial, knownClients = new Set() }) {
  if (!partial || input.client_id !== undefined) {
    if (!parseId(input.client_id)) return 'Client is required';
    if (!knownClients.has(Number(input.client_id))) {
      if (!await store.hasClient(Number(input.client_id))) return 'Client not found';
      knownClients.add(Number(input.client_id));
    }
  }
  if (!partial || input.minutes !== undefined) {
    const wholeNumber = ['number', 'string'].includes(typeof input.minutes) && input.minutes !== '' && Number.isInteger(Number(input.minutes));
    if (!wholeNumber || Number(input.minutes) < 1 || Number(input.minutes) > maxMinutesPerEntry) {
      return `Minutes must be a whole number from 1 to ${maxMinutesPerEntry}`;
    }
  }
  if (input.date !== undefined && !isDate(input.date)) return 'Date must use YYYY-MM-DD';
  if (input.time != null && input.time !== '' && !timePattern.test(input.time)) return 'Time must use 24-hour HH:MM';
  if (input.description !== undefined && input.description !== null && typeof input.description !== 'string') {
    return 'Description must be text';
  }
  if (input.billable !== undefined && typeof input.billable !== 'boolean') return 'Billable must be true or false';
  return null;
}

function normalize(input) {
  const entry = { ...input };
  if (entry.client_id !== undefined) entry.client_id = Number(entry.client_id);
  if (entry.minutes !== undefined) entry.minutes = Number(entry.minutes);
  if (entry.time === '') entry.time = null;
  return entry;
}

function parseFilters(query) {
  const clientId = query.client_id === undefined ? undefined : parseId(query.client_id);
  if (query.client_id !== undefined && !clientId) return { error: 'Client id must be a positive integer' };
  for (const key of ['from', 'to']) {
    if (query[key] !== undefined && !isDate(query[key])) return { error: `${key} must use YYYY-MM-DD` };
  }
  for (const key of ['billable', 'archived']) {
    if (query[key] !== undefined && !['true', 'false'].includes(query[key])) return { error: `${key} must be true or false` };
  }
  return {
    clientId, from: query.from, to: query.to,
    billable: query.billable === undefined ? undefined : query.billable === 'true',
    archived: query.archived === undefined ? undefined : query.archived === 'true'
  };
}

export default function timeEntriesRouter(store) {
  const router = Router();

  router.get('/time-entries', async (req, res) => {
    const pagination = parsePagination(req.query);
    if (pagination === false) return res.status(400).json({ error: 'Invalid pagination parameters' });
    const { error, ...filters } = parseFilters(req.query);
    if (error) return res.status(400).json({ error });
    if (pagination) {
      const result = await store.listTimeEntries({ ...filters, pageSize: pagination.pageSize, offset: pagination.offset });
      return res.json({ ...result, page: pagination.page, pageSize: pagination.pageSize });
    }
    return res.json((await store.listTimeEntries(filters)).items);
  });

  // Spreadsheet-friendly export, oldest first: one readable row per entry. The last column is the id sync uses.
  router.get('/time-entries/csv', async (req, res) => {
    const { error, ...filters } = parseFilters(req.query);
    if (error) return res.status(400).json({ error });
    const { items } = await store.listTimeEntries(filters);
    const rows = items.toReversed().map((entry) => [
      entry.date, entry.time, entry.client_id, entry.client_name, entry.minutes, entry.billable ? 'yes' : 'no', entry.invoice_id,
      entry.description, entry.uuid
    ]);
    return sendCsv(res, 'time-entries.csv', ['date', 'time', 'client id', 'client', 'minutes', 'billable', 'invoice', 'description', 'id'], rows);
  });

  // Per client: open and archived minutes, each split into billable and unbillable. Filter with ?client_id=.
  router.get('/time-entries/summary', async (req, res) => {
    const clientId = req.query.client_id === undefined ? undefined : parseId(req.query.client_id);
    if (req.query.client_id !== undefined && !clientId) return res.status(400).json({ error: 'Client id must be a positive integer' });
    return res.json(await store.getTimeSummary({ clientId }));
  });

  // Offline clients push what they changed and pull what everyone else changed, in one idempotent round trip: the
  // latest updated_at wins per entry, so a retry or a replay changes nothing. Send the previous server_time as `since`.
  router.post('/time-entries/sync', async (req, res) => {
    const { since, entries = [] } = req.body || {};
    if (since !== undefined && !isTimestamp(since)) return res.status(400).json({ error: 'since must be an ISO 8601 timestamp' });
    if (!Array.isArray(entries) || entries.length > maxSyncEntries) {
      return res.status(400).json({ error: `entries must be an array of at most ${maxSyncEntries}` });
    }
    const knownClients = new Set();
    for (const [index, entry] of entries.entries()) {
      const error = await validateSyncEntry(store, entry, knownClients);
      if (error) return res.status(400).json({ error: `entries[${index}]: ${error}` });
    }
    const serverTime = new Date().toISOString();
    let applied = 0;
    for (const entry of entries) {
      const uuid = entry.uuid.toLowerCase();
      // A tombstone only says when the entry was deleted; the stored fields stay as they were.
      const incoming = entry.deleted_at == null
        ? { ...normalize(entry), uuid, deleted_at: null }
        : { uuid, updated_at: entry.updated_at, deleted_at: entry.deleted_at };
      const existing = await store.getTimeEntryByUuid(uuid);
      if (!existing && incoming.deleted_at == null && incoming.billable === undefined) incoming.billable = await defaultBillable(store, incoming.client_id);
      if (existing ? Date.parse(incoming.updated_at) <= Date.parse(existing.updated_at) : incoming.deleted_at) continue;
      const before = existing && !existing.deleted_at ? structuredClone(existing) : null;
      const saved = await store.saveSyncedTimeEntry(incoming);
      applied += 1;
      if (saved.deleted_at && !before) continue;
      await writeHistory(store, req, {
        entityType: 'time_entry', entityId: saved.id, action: saved.deleted_at ? 'deleted' : before ? 'updated' : 'created',
        before, after: saved.deleted_at ? undefined : saved, fields: historyFields.timeEntry
      });
    }
    return res.json({ server_time: serverTime, applied, entries: await store.listTimeEntryChanges(since) });
  });

  router.get('/time-entries/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Time entry id must be a positive integer' });
    const entry = await store.getTimeEntry(id);
    if (!entry) return res.status(404).json({ error: 'Time entry not found' });
    return res.json(entry);
  });

  router.post('/time-entries', async (req, res) => {
    // Logged without a date or time means "now", in the business time zone.
    const input = { date: businessDate(), time: businessTime(), ...req.body };
    const error = await validateTimeEntry(store, input, { partial: false });
    if (error) return res.status(400).json({ error });
    if (input.billable === undefined) input.billable = await defaultBillable(store, input.client_id);
    const entry = await store.createTimeEntry(normalize(input));
    await writeHistory(store, req, { entityType: 'time_entry', entityId: entry.id, action: 'created', after: entry, fields: historyFields.timeEntry });
    return res.status(201).json(entry);
  });

  router.patch('/time-entries/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Time entry id must be a positive integer' });
    const input = req.body || {};
    if (!Object.keys(input).length) return res.status(400).json({ error: 'At least one time entry field is required' });
    const error = await validateTimeEntry(store, input, { partial: true });
    if (error) return res.status(400).json({ error });
    const before = await store.getTimeEntry(id);
    if (!before) return res.status(404).json({ error: 'Time entry not found' });
    const entry = await store.updateTimeEntry(id, normalize(input));
    await writeHistory(store, req, { entityType: 'time_entry', entityId: id, action: 'updated', before: structuredClone(before), after: entry, fields: historyFields.timeEntry });
    return res.json(entry);
  });

  router.put('/time-entries/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Time entry id must be a positive integer' });
    const input = req.body || {};
    if (!isDate(input.date)) return res.status(400).json({ error: 'Date must use YYYY-MM-DD' });
    const error = await validateTimeEntry(store, input, { partial: false });
    if (error) return res.status(400).json({ error });
    const before = await store.getTimeEntry(id);
    if (!before) return res.status(404).json({ error: 'Time entry not found' });
    const entry = await store.updateTimeEntry(id, normalize(input));
    await writeHistory(store, req, { entityType: 'time_entry', entityId: id, action: 'updated', before: structuredClone(before), after: entry, fields: historyFields.timeEntry });
    return res.json(entry);
  });

  router.delete('/time-entries/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Time entry id must be a positive integer' });
    const before = await store.getTimeEntry(id);
    if (!before || !await store.deleteTimeEntry(id)) return res.status(404).json({ error: 'Time entry not found' });
    await writeHistory(store, req, { entityType: 'time_entry', entityId: id, action: 'deleted', before, fields: historyFields.timeEntry });
    return res.sendStatus(204);
  });

  return router;
}
