import { invoiceRecipients } from '../people.js';
import { writeHistory } from '../routing/shared/history.js';

export const deliveryInvoiceFields = ['id', 'client_id', 'date', 'cost', 'paid', 'status', 'currency', 'description', 'access_token'];
export const deliveryClientFields = [
  'id', 'name', 'email', 'people',
  'address1', 'address2', 'city', 'state', 'zipcode', 'payment_terms', 'access_token'
];

// Emails an invoice, records the send and marks a draft sent. Every send goes through here: the send button, scheduled
// sends and recurring invoices.
export async function deliverInvoice(store, req, { invoice, client, lines }, sendInvoiceEmail) {
  const [invoiceToken, clientToken] = await Promise.all([
    invoice.access_token || store.ensureInvoiceAccessToken(invoice.id),
    client.access_token || store.ensureClientAccessToken(client.id)
  ]);
  invoice.access_token ||= invoiceToken;
  client.access_token ||= clientToken;
  const result = await sendInvoiceEmail({ invoice, client, lines });
  const recipient = result?.recipient || invoiceRecipients(client).to;
  const emailSend = await store.recordInvoiceEmailSend(invoice.id, recipient);
  if (invoice.status === 'draft') {
    const updated = await store.updateInvoice(invoice.id, { status: 'sent' }, ['status']);
    await writeHistory(store, req, {
      entityType: 'invoice', entityId: invoice.id, action: 'email_sent', changeMode: 'updated',
      before: { status: 'draft' }, after: { status: updated.status }, fields: ['status']
    });
  }
  return { recipient, emailSend };
}
