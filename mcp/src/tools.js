// The curated tools: one per thing a person actually asks for, each with typed inputs, a description written for a model, and
// annotations that tell the client whether it only reads or changes things. They are thin wrappers over the REST API, which
// stays the source of truth: it validates the values, enforces the token's scopes, and records the change history.
//
// `access` is the scope a tool needs: 'read' tools only make GET requests; 'write' tools change data. A connection whose token
// has no write scope is not even shown the write tools.
import { z } from 'zod';

const id = (what) => z.number().int().positive().describe(`The ${what} id`);
const date = (what) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').describe(`${what}, as YYYY-MM-DD`);
const page = {
  page: z.number().int().min(1).default(1).describe('Page number, starting at 1'),
  page_size: z.number().int().min(1).max(100).default(25).describe('Results per page, up to 100')
};
const amount = (what) => z.number().describe(`${what}, in dollars (a plain number, such as 1250.5)`);
const optional = (shape) => Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, schema.optional()]));
// To clear a field on an update, send null.
const clearable = (shape) => Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, schema.nullable().optional()]));

const paymentMethods = ['Check', 'Credit Card', 'Zelle', 'PayPal', 'Stripe', 'ACH', 'Cryptocurrency', 'Cash', 'Venmo', 'Other'];
const person = z.object({
  name: z.string().min(1).describe('The person\'s name'),
  email: z.string().nullable().optional().describe('Their email address'),
  include_on_invoices: z.boolean().optional().describe('Copy (CC) this person on the client\'s invoice emails; needs an email. Defaults to false')
});
const clientFields = {
  site_url: z.string().describe('Website address'),
  address1: z.string(),
  address2: z.string(),
  city: z.string(),
  state: z.string(),
  zipcode: z.string(),
  international: z.boolean().describe('True for a client outside the United States'),
  intinfo: z.string().describe('Address details for an international client'),
  people: z.array(person).max(25).describe('The client\'s people (contacts). Replaces the whole list, so send everyone to keep; an empty list clears it. The first person with include_on_invoices is who invoice emails go to; the others with it are copied'),
  preferred_paymenttype: z.enum(paymentMethods).describe('How this client usually pays'),
  currentrate: z.number().describe('Hourly rate in dollars'),
  federalein: z.string().describe('Federal employer identification number'),
  payment_terms: z.enum(['Net 15', 'Net 30', 'Net 60', 'Net 90']).describe('Default is Net 15'),
  time_billable: z.boolean().describe('Whether new time for this client is billable; retainer clients use false'),
  archive_time_on_invoice: z.boolean().describe('Whether creating an invoice archives the client\'s open time'),
  parent_id: id('parent client').describe('The parent client, for a client that belongs to another')
};
const timeFields = {
  date: date('The day the time was worked'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').describe('Time of day, as 24-hour HH:MM'),
  minutes: z.number().int().min(1).max(1440).describe('Duration in whole minutes (90 for an hour and a half)'),
  description: z.string().describe('What was done'),
  billable: z.boolean().describe('Whether the time is billable. Defaults to the client\'s own setting')
};
const expenseFields = {
  name: z.string().describe('What was bought'),
  vendor_id: id('vendor'),
  date: date('The expense date'),
  cost: amount('The cost'),
  notes: z.string(),
  account: z.enum(['Business', 'Personal']).describe('Defaults to Business')
};
const invoiceFields = {
  client_id: id('client'),
  date: date('The invoice date'),
  cost: amount('The invoice total'),
  description: z.string().describe('The invoice description'),
  currency: z.string().length(3).describe('Three-letter currency code, such as USD'),
  scheduled_date: date('The day a draft invoice should be sent automatically'),
  scheduled_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM').describe('The send time, as HH:MM; needed with scheduled_date')
};
const invoiceLine = z.object({
  description: z.string().nullable().optional(),
  hours: z.number().nullable().optional().describe('Hours worked, for an hourly line'),
  rate: z.number().nullable().optional().describe('Hourly rate, for an hourly line'),
  total: z.number().nullable().optional().describe('The line amount; for an hourly line it is hours times rate'),
  hourly: z.boolean().nullable().optional().describe('True for a line billed by the hour'),
  discount: z.boolean().optional().describe('True for a discount line, which reduces the total')
});

const read = { readOnlyHint: true, openWorldHint: false };
const additive = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const edit = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const tools = [
  // ---- Read ----
  {
    name: 'list_clients', access: 'read', annotations: read, title: 'List clients',
    description: 'List clients, 25 per page by default. Each has its people (contacts and who is on invoice emails), hourly rate (currentrate), payment terms and time settings.',
    input: { ...page },
    request: (args) => ({ path: '/clients', query: args })
  },
  {
    name: 'get_client', access: 'read', annotations: read, title: 'Get a client',
    description: 'Get one client with all of its details: people (contacts, and who is on invoice emails), addresses, rate, payment terms and time settings.',
    input: { id: id('client') },
    request: ({ id: clientId }) => ({ path: `/clients/${clientId}` })
  },
  {
    name: 'list_client_invoices', access: 'read', annotations: read, title: 'List a client\'s invoices',
    description: 'List every invoice for one client, newest first.',
    input: { client_id: id('client') },
    request: ({ client_id: clientId }) => ({ path: `/clients/${clientId}/invoices` })
  },
  {
    name: 'list_invoices', access: 'read', annotations: read, title: 'List invoices',
    description: 'List invoices across all clients, 25 per page by default. Each has its client, date, total, status (draft, sent or paid) and display number. Filter by date: "recent" (the default), "future" (scheduled), "inactive" (older, finished invoices) or "all". Optionally also filter by status (draft, sent or paid). Draft and sent invoices come first by invoice date, newest first, then paid invoices by paid date, newest first.',
    input: {
      ...page,
      filter: z.enum(['recent', 'future', 'inactive', 'all']).default('recent'),
      status: z.enum(['draft', 'sent', 'paid']).optional().describe('Only list invoices with this status')
    },
    request: ({ filter, ...rest }) => ({ path: '/invoices', query: { ...rest, ...(filter === 'all' ? {} : { [filter]: true }) } })
  },
  {
    name: 'get_invoice', access: 'read', annotations: read, title: 'Get an invoice',
    description: 'Get one invoice: client, date, total, status, paid date and payment method, and any scheduled send. Use get_invoice_lines for its line items.',
    input: { id: id('invoice') },
    request: ({ id: invoiceId }) => ({ path: `/invoices/${invoiceId}` })
  },
  {
    name: 'get_invoice_lines', access: 'read', annotations: read, title: 'Get an invoice\'s line items',
    description: 'List the line items of an invoice: description, hours, rate and total, and whether each is hourly or a discount.',
    input: { invoice_id: id('invoice') },
    request: ({ invoice_id: invoiceId }) => ({ path: `/invoices/${invoiceId}/lines` })
  },
  {
    name: 'list_time_entries', access: 'read', annotations: read, title: 'List time entries',
    description: 'List logged time, newest first, with each entry\'s client, date, minutes, billable flag and the invoice it was billed on (if any). Filter by client, by date range, by billable, or by archived (true once the time has been put on an invoice).',
    input: {
      client_id: id('client').optional(),
      from: date('Earliest day').optional(),
      to: date('Latest day').optional(),
      billable: z.boolean().optional(),
      archived: z.boolean().optional().describe('True for time already on an invoice, false for open time'),
      ...page
    },
    request: (args) => ({ path: '/time-entries', query: args })
  },
  {
    name: 'get_time_summary', access: 'read', annotations: read, title: 'Summarize time',
    description: 'Totals per client: open and archived minutes, each split into billable and unbillable. Good for "how much time is waiting to be invoiced?".',
    input: { client_id: id('client').optional().describe('Limit to one client') },
    request: (args) => ({ path: '/time-entries/summary', query: args })
  },
  {
    name: 'list_expenses', access: 'read', annotations: read, title: 'List expenses',
    description: 'List expenses, 25 per page by default, each with its vendor, date, cost and account. Filter: "recent" (the default, the last year), "future" (planned), "inactive" (older) or "all". Optionally only one vendor\'s.',
    input: { ...page, filter: z.enum(['recent', 'future', 'inactive', 'all']).default('recent'), vendor_id: id('vendor').optional() },
    request: ({ filter, ...rest }) => ({ path: '/expenses', query: { ...rest, ...(filter === 'recent' ? {} : { [filter]: true }) } })
  },
  {
    name: 'get_expense', access: 'read', annotations: read, title: 'Get an expense',
    description: 'Get one expense with its vendor, date, cost, account and notes.',
    input: { id: id('expense') },
    request: ({ id: expenseId }) => ({ path: `/expenses/${expenseId}` })
  },
  {
    name: 'list_vendors', access: 'read', annotations: read, title: 'List vendors',
    description: 'List vendors, 25 per page by default. You need a vendor id to create an expense.',
    input: { ...page },
    request: (args) => ({ path: '/vendors', query: args })
  },
  {
    name: 'get_vendor', access: 'read', annotations: read, title: 'Get a vendor',
    description: 'Get one vendor with its category and notes.',
    input: { id: id('vendor') },
    request: ({ id: vendorId }) => ({ path: `/vendors/${vendorId}` })
  },
  {
    name: 'list_years', access: 'read', annotations: read, title: 'List business years',
    description: 'List the business years with their tax rate and income goals.',
    input: {},
    request: () => ({ path: '/years' })
  },
  {
    name: 'get_dashboard', access: 'read', annotations: read, title: 'Get the dashboard',
    description: 'The overview: what needs attention (drafts to send, overdue unpaid invoices), upcoming invoices, and income and expense figures.',
    input: {},
    request: () => ({ path: '/dashboard' })
  },
  {
    name: 'get_year', access: 'read', annotations: read, title: 'Get a business year',
    description: 'Get one business year with its tax rate, income goals, income and expense totals, and estimated tax payments. Use list_years to find the year id, or pass the year itself (2026).',
    input: { year: z.number().int().positive().describe('The year id, or the year such as 2026') },
    request: ({ year }) => ({ path: `/years/${year}` })
  },
  {
    name: 'get_schedule_c', access: 'read', annotations: read, title: 'Get a year\'s tax figures',
    description: 'Get the figures for IRS Schedule C for a year, to copy into TurboTax: gross receipts, expenses by line, and tentative profit (before business use of the home). Cash basis, to date; expenses from the Business and Personal accounts both count; Charity is left out. Also gives the year\'s Stripe charges and fees (to compare with a 1099-K) and a checklist of records to fix before filing.',
    input: { year: z.number().int().positive().describe('The year id, or the year such as 2026') },
    request: ({ year }) => ({ path: `/years/${year}/schedule-c` })
  },
  {
    name: 'get_invoice_payments', access: 'read', annotations: read, title: 'Get an invoice\'s online payments',
    description: 'List the online (Stripe) payments made toward an invoice: method, amount, and whether each is processing, succeeded or failed. Good for "did Acme pay?" when a payment was started but the invoice is not marked paid yet.',
    input: { invoice_id: id('invoice') },
    request: ({ invoice_id: invoiceId }) => ({ path: `/invoices/${invoiceId}/payments` })
  },
  {
    name: 'list_recurring_invoices', access: 'read', annotations: read, title: 'List recurring invoices',
    description: 'List the rules that create invoices automatically: client, schedule, next run, whether each is active, how it is delivered (draft or sent), and the result of its last run, including any error.',
    input: {},
    request: () => ({ path: '/recurring-invoices' })
  },
  {
    name: 'list_recurring_expenses', access: 'read', annotations: read, title: 'List recurring expenses',
    description: 'List the rules that create expenses automatically: vendor, cost, schedule, next date and whether each is active.',
    input: {},
    request: () => ({ path: '/recurring-expenses' })
  },
  {
    name: 'list_history', access: 'read', annotations: read, title: 'List the change history',
    description: 'The log of what changed, newest first: who or what changed which record, when, and the before and after values (including payments received, emails sent and scheduled sends that failed). Filter by entity_type, and by entity_id for one record.',
    input: {
      entity_type: z.enum(['client', 'invoice', 'expense', 'recurring_expense', 'recurring_invoice', 'time_entry', 'vendor', 'year']).optional(),
      entity_id: id('record').optional().describe('The id of one record; use with entity_type'),
      ...page
    },
    request: (args) => ({ path: '/history', query: args })
  },
  {
    name: 'search', access: 'read', annotations: read, title: 'Search',
    description: 'Search clients, vendors, invoices, expenses and time entries by words in their names, details or descriptions. Returns the best matches with their type and id. Needs at least 2 characters.',
    input: { query: z.string().min(2).max(100).describe('The words to look for') },
    request: ({ query }) => ({ path: '/search', query: { q: query } })
  },

  // ---- Write: time ----
  {
    name: 'log_time', access: 'write', annotations: additive, title: 'Log time',
    description: 'Log time worked for a client. The date and time of day default to now, and billable defaults to the client\'s own setting (retainer clients are unbillable). Duration is in whole minutes.',
    input: { client_id: id('client'), minutes: timeFields.minutes, ...optional({ description: timeFields.description, date: timeFields.date, time: timeFields.time, billable: timeFields.billable }) },
    request: (args) => ({ method: 'POST', path: '/time-entries', body: args })
  },
  {
    name: 'update_time_entry', access: 'write', annotations: edit, title: 'Update a time entry',
    description: 'Change a time entry. Send only the fields to change; the rest stay as they are.',
    input: { id: id('time entry'), client_id: id('client').optional(), ...optional(timeFields) },
    request: ({ id: entryId, ...body }) => ({ method: 'PATCH', path: `/time-entries/${entryId}`, body })
  },

  // ---- Write: clients and vendors ----
  {
    name: 'create_client', access: 'write', annotations: additive, title: 'Create a client',
    description: 'Create a client. Only the name is required.',
    input: { name: z.string().min(1).describe('The client\'s name'), ...optional(clientFields) },
    request: (args) => ({ method: 'POST', path: '/clients', body: args })
  },
  {
    name: 'update_client', access: 'write', annotations: edit, title: 'Update a client',
    description: 'Change a client\'s details, such as its rate, payment terms or people. Send only the fields to change; send null to clear one.',
    input: { id: id('client'), name: z.string().min(1).optional(), ...clearable(clientFields) },
    request: ({ id: clientId, ...body }) => ({ method: 'PATCH', path: `/clients/${clientId}`, body })
  },
  {
    name: 'create_vendor', access: 'write', annotations: additive, title: 'Create a vendor',
    description: 'Create a vendor, which expenses are filed under.',
    input: { name: z.string().min(1), category: z.string().optional(), notes: z.string().optional() },
    request: (args) => ({ method: 'POST', path: '/vendors', body: args })
  },
  {
    name: 'update_vendor', access: 'write', annotations: edit, title: 'Update a vendor',
    description: 'Change a vendor\'s name, category or notes. Send only the fields to change.',
    input: { id: id('vendor'), name: z.string().min(1).optional(), category: z.string().nullable().optional(), notes: z.string().nullable().optional() },
    request: ({ id: vendorId, ...body }) => ({ method: 'PATCH', path: `/vendors/${vendorId}`, body })
  },

  // ---- Write: expenses ----
  {
    name: 'create_expense', access: 'write', annotations: additive, title: 'Create an expense',
    description: 'Record an expense. It needs a name, a vendor (use list_vendors or create_vendor first), a date and a cost.',
    input: { name: expenseFields.name, vendor_id: expenseFields.vendor_id, date: expenseFields.date, cost: expenseFields.cost, notes: expenseFields.notes.optional(), account: expenseFields.account.optional() },
    request: (args) => ({ method: 'POST', path: '/expenses', body: args })
  },
  {
    name: 'update_expense', access: 'write', annotations: edit, title: 'Update an expense',
    description: 'Change an expense. Send only the fields to change.',
    input: { id: id('expense'), ...optional(expenseFields) },
    request: ({ id: expenseId, ...body }) => ({ method: 'PATCH', path: `/expenses/${expenseId}`, body })
  },

  // ---- Write: invoices ----
  {
    name: 'create_invoice', access: 'write', annotations: additive, title: 'Create an invoice',
    description: 'Create an invoice for a client. It starts as a draft unless you give a status. Give line_items to create its lines in the same call (or add them later with replace_invoice_lines), and send it with email_invoice. Set archive_time to true to put all of the client\'s open time on this invoice.',
    input: {
      client_id: invoiceFields.client_id, date: invoiceFields.date, cost: invoiceFields.cost,
      ...optional({ description: invoiceFields.description, currency: invoiceFields.currency, scheduled_date: invoiceFields.scheduled_date, scheduled_time: invoiceFields.scheduled_time }),
      status: z.enum(['draft', 'sent', 'paid']).optional(),
      line_items: z.array(invoiceLine).optional().describe('The invoice\'s lines, in order'),
      archive_time: z.boolean().optional().describe('Archive all of the client\'s open time on this invoice')
    },
    request: (args) => ({ method: 'POST', path: '/invoices', body: args })
  },
  {
    name: 'update_invoice', access: 'write', annotations: edit, title: 'Update an invoice',
    description: 'Change an invoice: its date, total, description, status, payment details, or when a draft is scheduled to send. Send only the fields to change; send empty scheduled_date and scheduled_time to cancel a scheduled send. To mark an invoice paid, prefer mark_invoice_paid.',
    input: {
      id: id('invoice'),
      ...optional(invoiceFields),
      // Empty strings cancel a scheduled send.
      scheduled_date: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Use YYYY-MM-DD, or empty to cancel').optional().describe('The day a draft should be sent automatically, as YYYY-MM-DD; empty to cancel'),
      scheduled_time: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d)?$/, 'Use HH:MM, or empty to cancel').optional().describe('The send time as HH:MM; empty to cancel'),
      status: z.enum(['draft', 'sent', 'paid']).optional(),
      paiddate: date('The day it was paid').optional(),
      paymenttype: z.enum(paymentMethods).optional().describe('How it was paid')
    },
    request: ({ id: invoiceId, ...body }) => ({ method: 'PATCH', path: `/invoices/${invoiceId}`, body })
  },
  {
    name: 'replace_invoice_lines', access: 'write', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }, title: 'Replace an invoice\'s line items',
    description: 'Replace ALL of an invoice\'s line items with the ones given, in order. To change one line, read the current lines with get_invoice_lines first and send them all back with the change. This does not change the invoice total; set that with update_invoice.',
    input: { invoice_id: id('invoice'), lines: z.array(invoiceLine).describe('The complete list of lines') },
    request: ({ invoice_id: invoiceId, lines }) => ({ method: 'PUT', path: `/invoices/${invoiceId}/lines`, body: lines })
  },
  {
    name: 'mark_invoice_paid', access: 'write', annotations: edit, title: 'Mark an invoice paid',
    description: 'Mark an invoice as paid, with the day it was paid (today, if you leave it out) and how.',
    input: { id: id('invoice'), paiddate: date('The day it was paid').optional(), paymenttype: z.enum(paymentMethods).optional().describe('How it was paid') },
    request: ({ id: invoiceId, ...rest }) => ({ method: 'PATCH', path: `/invoices/${invoiceId}`, body: { status: 'paid', ...rest } })
  },
  {
    name: 'set_recurring_invoice_active', access: 'write', annotations: edit, title: 'Pause or resume a recurring invoice',
    description: 'Pause (active false) or resume (active true) a rule that creates invoices automatically. Resuming schedules its next run; a paused rule creates nothing.',
    input: { id: id('recurring invoice'), active: z.boolean().describe('False to pause, true to resume') },
    request: ({ id: ruleId, active }) => ({ method: 'PATCH', path: `/recurring-invoices/${ruleId}`, body: { active } })
  },
  {
    name: 'set_recurring_expense_active', access: 'write', annotations: edit, title: 'Pause or resume a recurring expense',
    description: 'Pause (active false) or resume (active true) a rule that creates expenses automatically. Resuming skips any dates missed while it was paused.',
    input: { id: id('recurring expense'), active: z.boolean().describe('False to pause, true to resume') },
    request: ({ id: ruleId, active }) => ({ method: 'PATCH', path: `/recurring-expenses/${ruleId}`, body: { active } })
  },
  {
    name: 'email_invoice', access: 'write', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, title: 'Email an invoice to the client',
    description: 'Send the invoice by email to the client\'s people who are included on invoice emails: the first is the To address, the others are copied. This sends a REAL email that cannot be recalled, so confirm with the person first. A draft becomes "sent".',
    input: { id: id('invoice') },
    request: ({ id: invoiceId }) => ({ method: 'POST', path: `/invoices/${invoiceId}/email` })
  }
];

/** The tools a connection with these scopes may use. `scopes` undefined means unknown (the stdio server), so all of them. */
export function toolsFor(scopes) {
  const canWrite = !scopes || scopes.includes('write');
  return tools.filter((tool) => tool.access === 'read' || canWrite);
}

/** What a tool call returns: the API's JSON as text, or the API's error message with the status, flagged as an error. */
export function formatResult(result) {
  if (result.ok) return { content: [{ type: 'text', text: typeof result.data === 'string' ? result.data : JSON.stringify(result.data) }] };
  const message = typeof result.data === 'object' && result.data?.error ? result.data.error : JSON.stringify(result.data);
  const hint = result.data?.code === 'insufficient_scope' ? ' This connection can only read. Disconnect it and reconnect with write access to make changes.' : '';
  return { isError: true, content: [{ type: 'text', text: `Biz API error (HTTP ${result.status}): ${message}.${hint}` }] };
}
