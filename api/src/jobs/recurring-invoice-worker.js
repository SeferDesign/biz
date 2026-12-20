import { sendInvoiceEmail as deliverInvoiceEmail } from '../email/invoice-mailer.js';
import { invoiceRecipients } from '../people.js';
import { expandInvoiceTemplate } from '../recurring/invoice-template.js';
import { historyFields, writeHistory } from '../routing/shared/history.js';
import { roundMoney } from '../routing/shared/finance.js';

const schedulerRequest = { authSource: 'scheduler' };
const deliveryInvoiceFields = ['id', 'client_id', 'date', 'cost', 'paid', 'status', 'currency', 'description', 'access_token'];
const deliveryClientFields = [
  'id', 'name', 'email', 'people',
  'address1', 'address2', 'city', 'state', 'zipcode', 'payment_terms', 'access_token'
];
const money = roundMoney;

function buildLines(rule, client) {
  return (rule.line_items || []).map((line) => {
    const hours = line.hours ?? null;
    const rate = line.rate ?? (hours !== null && client.currentrate != null ? Number(client.currentrate) : null);
    const total = line.total ?? (hours !== null && rate !== null ? money(hours * rate) : 0);
    return {
      description: expandInvoiceTemplate(line.description, rule.run_date) || null,
      hours, rate, total, hourly: hours !== null
    };
  });
}

async function emailInvoice(store, invoiceId, sendInvoiceEmail) {
  const invoice = await store.getInvoice(invoiceId, deliveryInvoiceFields);
  const [client, lines] = await Promise.all([
    store.getClient(invoice.client_id, deliveryClientFields),
    store.getInvoiceLines(invoiceId)
  ]);
  const [invoiceToken, clientToken] = await Promise.all([
    invoice.access_token || store.ensureInvoiceAccessToken(invoiceId),
    client.access_token || store.ensureClientAccessToken(client.id)
  ]);
  if (!invoice.access_token) invoice.access_token = invoiceToken;
  if (!client.access_token) client.access_token = clientToken;
  const result = await sendInvoiceEmail({ invoice, client, lines });
  await store.recordInvoiceEmailSend(invoiceId, result?.recipient || invoiceRecipients(client).to);
  const updated = await store.updateInvoice(invoiceId, { status: 'sent' }, ['status']);
  await writeHistory(store, schedulerRequest, {
    entityType: 'invoice', entityId: invoiceId, action: 'email_sent', changeMode: 'updated',
    before: { status: 'draft' }, after: { status: updated.status }, fields: ['status']
  });
}

async function createInvoiceForRun(store, { rule, run_date: runDate }, sendInvoiceEmail) {
  const client = await store.getClient(rule.client_id);
  if (!client) throw new Error('Client not found');
  const lines = buildLines({ ...rule, run_date: runDate }, client);
  const { invoice } = await store.createInvoiceWithLines({
    client_id: rule.client_id,
    date: runDate,
    cost: money(lines.reduce((sum, line) => sum + Number(line.total), 0)),
    status: 'draft',
    paid: false,
    currency: rule.currency || 'USD',
    description: expandInvoiceTemplate(rule.description, runDate) || null
  }, lines);
  await writeHistory(store, schedulerRequest, {
    entityType: 'invoice', entityId: invoice.id, action: 'created', after: invoice, fields: historyFields.invoice
  });
  let error = null;
  if (rule.archive_time) {
    // Archive the client's open time up to the invoice date, so time logged after it (a late catch-up run) stays open.
    try {
      await store.archiveTimeEntries(rule.client_id, invoice.id, { through: runDate });
    } catch (cause) {
      error = `Invoice #${invoice.id} was created but its time could not be archived: ${cause.message}`;
    }
  }
  if (rule.delivery === 'send') {
    try {
      await emailInvoice(store, invoice.id, sendInvoiceEmail);
    } catch (cause) {
      const notSent = `Invoice #${invoice.id} was created but not sent: ${cause.message}`;
      console.error(`Could not send recurring invoice #${invoice.id}: ${cause.message}`);
      error = error ? `${error}; ${notSent}` : notSent;
    }
  }
  return { invoice_id: invoice.id, error };
}

export async function processDueRecurringInvoices(store, { sendInvoiceEmail = deliverInvoiceEmail, now = new Date() } = {}) {
  const claims = await store.claimDueRecurringInvoiceRuns(now);
  let created = 0;
  for (const claim of claims) {
    let result;
    try {
      result = await createInvoiceForRun(store, claim, sendInvoiceEmail);
      created += 1;
    } catch (cause) {
      result = { invoice_id: null, error: cause.message };
      console.error(`Could not create recurring invoice "${claim.rule.name}" for ${claim.run_date}: ${cause.message}`);
    }
    await store.recordRecurringInvoiceRun(claim.rule.id, { run_date: claim.run_date, ...result });
  }
  return created;
}

// Emails drafts whose scheduled send time has arrived. A failed send leaves the
// invoice as an unscheduled draft and is recorded in the change history.
export async function processDueScheduledInvoices(store, { sendInvoiceEmail = deliverInvoiceEmail, now = new Date() } = {}) {
  const ids = await store.claimDueScheduledInvoices(now);
  let sent = 0;
  for (const id of ids) {
    try {
      await emailInvoice(store, id, sendInvoiceEmail);
      sent += 1;
    } catch (cause) {
      console.error(`Could not send scheduled invoice #${id}: ${cause.message}`);
      await store.recordHistory({
        entity_type: 'invoice', entity_id: id, action: 'scheduled_send_failed', actor_user_id: null, actor_email: null,
        source: 'scheduler', changes: { error: { from: null, to: String(cause.message).slice(0, 500) } }
      });
    }
  }
  return sent;
}

export function startRecurringInvoiceWorker(store, options = {}, intervalMs = 60_000) {
  let running = null;
  const run = async () => {
    try {
      const created = await processDueRecurringInvoices(store, options);
      if (created) console.info(`Created ${created} recurring invoice${created === 1 ? '' : 's'}`);
      const sent = await processDueScheduledInvoices(store, options);
      if (sent) console.info(`Sent ${sent} scheduled invoice${sent === 1 ? '' : 's'}`);
    } catch (error) {
      console.error(`Could not process recurring invoices: ${error.message}`);
    }
  };
  const processDue = () => {
    if (running) return running;
    running = run().finally(() => { running = null; });
    return running;
  };
  void processDue();
  const timer = setInterval(processDue, intervalMs);
  timer.unref();
  // Stopping returns the run in flight (if any), so a shutdown can wait for it instead of dropping a claimed invoice.
  return () => {
    clearInterval(timer);
    return running ?? Promise.resolve();
  };
}
