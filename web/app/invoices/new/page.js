import RecordForm from '../../../components/RecordForm.js';
import { browserApiBaseUrl, todayInBusinessZone } from '../../../lib/api.js';
import { getApiData } from '../../../lib/api-server.js';
import { invoiceFields } from '../../../lib/record-fields.js';

export const metadata = { title: 'New Invoice' };

export default async function NewInvoicePage({ searchParams }) {
  const params = await searchParams;
  const result = await getApiData('/clients');
  const clients = result.data || [];
  const requestedClientId = Number(params?.client_id);
  const initialClientId = clients.some((client) => Number(client.id) === requestedClientId)
    ? requestedClientId
    : (clients[0]?.id ?? '');
  const hours = Number(params?.hours);
  const rate = Number(clients.find((client) => Number(client.id) === Number(initialClientId))?.currentrate);
  const initialLines = params?.hours && Number.isFinite(hours) && hours > 0
    ? [{ description: 'Hourly Work', hours, rate: Number.isFinite(rate) ? rate : '', total: Number.isFinite(rate) ? Math.round(hours * rate * 100) / 100 : '' }]
    : [{ description: '', hours: '', rate: '', total: '' }];
  return <RecordForm title="New Invoice" description="Create a client invoice with billing details and line items." fields={invoiceFields(clients, { scheduling: true }).filter((field) => !['status', 'currency', 'paiddate', 'paymenttype'].includes(field.name))} scheduling initialValues={{ client_id: initialClientId, date: todayInBusinessZone(), currency: 'USD', status: 'draft' }} endpoint={`${browserApiBaseUrl}/invoices`} lineItemsEndpoint={`${browserApiBaseUrl}/invoices/:id/lines`} emailEndpoint={`${browserApiBaseUrl}/invoices/:id/email`} lineItemsEnabled initialLines={initialLines} returnTo="/invoices" createdRecordHref="/invoices/:id" submitOptions={[{ label: 'Create and send', scheduledLabel: 'Create and schedule', icon: 'send', values: { status: 'sent' } }, { label: 'Create as draft', hideWhenScheduled: true, values: { status: 'draft' } }]} />;
}
