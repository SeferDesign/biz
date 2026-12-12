import { Router } from 'express';
import { hasText, parseId, parsePagination } from '../shared/validation.js';
import { publicClient } from '../shared/public-views.js';
import { withInvoiceDisplayIds } from '@seferbiz/company';
import { invoiceClientFields, publicInvoice } from '../shared/public-views.js';
import { historyFields, writeHistory } from '../shared/history.js';
import { legacyEmailColumnNames, legacyEmailColumns, normalizePeople, peopleWithLegacyEmails } from '../../people.js';

const paymentTerms = new Set(['Net 15', 'Net 30', 'Net 60', 'Net 90']);
const preferredPaymentMethods = new Set(['Check', 'Credit Card', 'Zelle', 'PayPal', 'Stripe', 'ACH', 'Cryptocurrency', 'Cash', 'Venmo', 'Other']);

function invalidPaymentTerms(body) {
  return body?.payment_terms !== undefined && !paymentTerms.has(body.payment_terms);
}

function invalidPreferredPaymentMethod(body) {
  const method = body?.preferred_paymenttype;
  return method !== undefined && method !== null && method !== '' && !preferredPaymentMethods.has(method);
}

// Per-client time defaults: whether new time is billable, and whether creating an invoice archives the client's open time.
function invalidTimeDefaults(body) {
  return ['time_billable', 'archive_time_on_invoice'].some((field) => body?.[field] !== undefined && typeof body[field] !== 'boolean');
}

// The client's people come from `people` (null clears it). Callers that predate people send the accounting emails instead:
// those become the included people, in order. Either way the legacy email columns are rewritten to mirror the result.
// Returns { input } with people and those columns filled in, or { error }.
function withPeople(input, body, current) {
  let people;
  if (Object.hasOwn(body, 'people')) {
    people = body.people === null ? [] : body.people;
  } else if (legacyEmailColumnNames.some((key) => Object.hasOwn(body, key))) {
    const emails = legacyEmailColumnNames.map((key) => (Object.hasOwn(body, key) ? body[key] : current?.[key]));
    people = peopleWithLegacyEmails(current?.people ?? [], emails);
  } else {
    return { input };
  }
  const result = normalizePeople(people);
  if (result.error) return { error: result.error };
  return { input: { ...input, people: result.people, ...legacyEmailColumns(result.people) } };
}

function normalizeClientInput(body) {
  let input = body.preferred_paymenttype === '' ? { ...body, preferred_paymenttype: null } : body;
  if (Object.hasOwn(input, 'parent_id')) {
    const value = input.parent_id;
    const validInteger = (typeof value === 'number' && Number.isInteger(value))
      || (typeof value === 'string' && /^\d+$/.test(value.trim()));
    input = {
      ...input,
      parent_id: value === '' || value == null
        ? null
        : validInteger ? Number(value) : NaN
    };
  }
  return input;
}

async function invalidParent(store, id, parentId) {
  if (parentId == null) return null;
  if (!Number.isInteger(parentId) || parentId <= 0) return 'Parent client id must be a positive integer';
  if (id != null && parentId === id) return 'A client cannot be its own parent';
  let currentId = parentId;
  const visited = new Set();
  while (currentId != null) {
    if (visited.has(currentId)) return 'Parent client relationship would create a cycle';
    visited.add(currentId);
    if (id != null && currentId === id) return 'Parent client relationship would create a cycle';
    const parent = await store.getClient(currentId);
    if (!parent) return 'Parent client not found';
    currentId = parent.parent_id == null ? null : Number(parent.parent_id);
  }
  return null;
}

export default function clientsRouter(store) {
  const router = Router();

  router.get('/clients', async (req, res) => {
    const pagination = parsePagination(req.query);
    if (pagination === false) return res.status(400).json({ error: 'Invalid pagination parameters' });
    if (!pagination) return res.json((await store.getSnapshot({ clients: true })).clients);
    const result = await store.listClients(pagination);
    return res.json({ ...result, page: pagination.page, pageSize: pagination.pageSize });
  });

  router.get('/clients/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Client id must be a positive integer' });
    const client = await store.getClient(id);
    if (!client) return res.status(404).json({ error: 'Client not found' });
    return res.json(req.recordAccess ? publicClient(client) : client);
  });

  router.post('/clients/:id/access-token', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Client id must be a positive integer' });
    const accessToken = await store.ensureClientAccessToken(id);
    if (!accessToken) return res.status(404).json({ error: 'Client not found' });
    return res.json({ access_token: accessToken });
  });

  router.get('/clients/:id/invoices', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Client id must be a positive integer' });
    const client = await (req.recordAccess ? store.getClient(id, invoiceClientFields) : store.getClientName(id));
    if (!client) return res.status(404).json({ error: 'Client not found' });
    const invoices = (await store.getClientInvoices(id))
      .map((invoice) => {
        const invoiceWithDisplayIds = withInvoiceDisplayIds(invoice, client.name);
        return req.recordAccess ? publicInvoice(invoiceWithDisplayIds, client) : invoiceWithDisplayIds;
      });
    return res.json(invoices);
  });

  router.post('/clients', async (req, res) => {
    if (!hasText(req.body?.name)) return res.status(400).json({ error: 'Client name is required' });
    if (invalidPaymentTerms(req.body)) return res.status(400).json({ error: 'Payment terms must be Net 15, Net 30, Net 60, or Net 90' });
    if (invalidPreferredPaymentMethod(req.body)) return res.status(400).json({ error: 'Preferred payment method is not supported' });
    if (invalidTimeDefaults(req.body)) return res.status(400).json({ error: 'Time defaults must be true or false' });
    const parentError = await invalidParent(store, null, normalizeClientInput(req.body).parent_id);
    if (parentError) return res.status(400).json({ error: parentError });
    const resolved = withPeople(normalizeClientInput(req.body), req.body, null);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const client = await store.createClient(resolved.input);
    await writeHistory(store, req, { entityType: 'client', entityId: client.id, action: 'created', after: client, fields: historyFields.client });
    return res.status(201).json(client);
  });

  router.patch('/clients/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Client id must be a positive integer' });
    if (req.body?.name !== undefined && !hasText(req.body.name)) {
      return res.status(400).json({ error: 'Client name cannot be empty' });
    }
    if (invalidPaymentTerms(req.body)) return res.status(400).json({ error: 'Payment terms must be Net 15, Net 30, Net 60, or Net 90' });
    if (invalidPreferredPaymentMethod(req.body)) return res.status(400).json({ error: 'Preferred payment method is not supported' });
    if (invalidTimeDefaults(req.body)) return res.status(400).json({ error: 'Time defaults must be true or false' });
    if (Object.hasOwn(req.body || {}, 'parent_id')) {
      const parentError = await invalidParent(store, id, normalizeClientInput(req.body).parent_id);
      if (parentError) return res.status(400).json({ error: parentError });
    }
    if (!Object.keys(req.body || {}).length) {
      return res.status(400).json({ error: 'At least one client field is required' });
    }
    const current = await store.getClient(id);
    const before = current ? structuredClone(current) : null;
    const resolved = withPeople(normalizeClientInput(req.body), req.body, current);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const client = await store.updateClient(id, resolved.input);
    if (!client) return res.status(404).json({ error: 'Client not found' });
    await writeHistory(store, req, { entityType: 'client', entityId: id, action: 'updated', before, after: client, fields: historyFields.client });
    return res.json(client);
  });

  router.put('/clients/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Client id must be a positive integer' });
    if (!hasText(req.body?.name)) return res.status(400).json({ error: 'Client name is required' });
    if (invalidPaymentTerms(req.body)) return res.status(400).json({ error: 'Payment terms must be Net 15, Net 30, Net 60, or Net 90' });
    if (invalidPreferredPaymentMethod(req.body)) return res.status(400).json({ error: 'Preferred payment method is not supported' });
    if (invalidTimeDefaults(req.body)) return res.status(400).json({ error: 'Time defaults must be true or false' });
    if (Object.hasOwn(req.body || {}, 'parent_id')) {
      const parentError = await invalidParent(store, id, normalizeClientInput(req.body).parent_id);
      if (parentError) return res.status(400).json({ error: parentError });
    }
    const current = await store.getClient(id);
    const before = current ? structuredClone(current) : null;
    const resolved = withPeople(normalizeClientInput(req.body), req.body, current);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const client = await store.updateClient(id, resolved.input);
    if (!client) return res.status(404).json({ error: 'Client not found' });
    await writeHistory(store, req, { entityType: 'client', entityId: id, action: 'updated', before, after: client, fields: historyFields.client });
    return res.json(client);
  });

  router.delete('/clients/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Client id must be a positive integer' });
    const before = await store.getClient(id);
    if (!before || !await store.deleteClient(id)) return res.status(404).json({ error: 'Client not found' });
    await writeHistory(store, req, { entityType: 'client', entityId: id, action: 'deleted', before, fields: historyFields.client });
    return res.sendStatus(204);
  });

  return router;
}
