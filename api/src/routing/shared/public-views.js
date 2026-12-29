// Fields exposed to clients who open a record through its access-token link.
const clientFields = [
  'id', 'name', 'site_url', 'address1', 'address2', 'city', 'state', 'zipcode',
  'international', 'intinfo', 'payment_terms'
];
const invoiceFields = ['id', 'display_id_number', 'display_id', 'date', 'cost', 'total', 'currency', 'description', 'status', 'paid', 'paiddate', 'paymenttype', 'payment_status'];
const lineFields = ['id', 'invoice_id', 'description', 'hourly', 'hours', 'rate', 'total', 'amount', 'discount'];
export const invoiceClientFields = ['name', 'address1', 'address2', 'city', 'state', 'zipcode', 'intinfo', 'payment_terms'];

const pick = (record, fields) => Object.fromEntries(fields.filter((field) => record[field] !== undefined).map((field) => [field, record[field]]));

// Lists leave the public-link token out, so they can be cached (see caching.js). Single records keep it.
export const withoutLinkToken = ({ access_token: _token, ...record }) => record;

export function publicClient(client) {
  return { ...pick(client, clientFields), email: client.email || null };
}

export function publicInvoice(invoice, client) {
  const view = pick(invoice, invoiceFields);
  if (!view.paid && view.status !== 'paid') view.status = view.payment_status === 'processing' ? 'processing' : 'due';
  return {
    ...view,
    client: client ? pick(client, invoiceClientFields) : null
  };
}

export function publicLine(line) {
  return pick(line, lineFields);
}
