import RecordForm from '../../../../components/RecordForm.js';
import { browserApiBaseUrl, formatHours, todayInBusinessZone } from '../../../../lib/api.js';
import { invoiceHours } from '../../../../lib/duration.js';
import { settingOn } from '../../../../lib/time-settings.js';
import { getApiData } from '../../../../lib/api-server.js';
import { invoiceFields } from '../../../../lib/record-fields.js';

export const metadata = { title: 'New Invoice' };

export default async function NewInvoicePage({ searchParams }) {
  const params = await searchParams;
  const [result, timeResult, templateResult] = await Promise.all([getApiData('/clients'), getApiData('/time-entries/summary'), getApiData('/invoice-templates')]);
  const clients = result.data || [];
  const openMinutes = (key) => Object.fromEntries((timeResult.data || []).map((row) => [String(row.client_id), row[key]]));
  const openBillable = openMinutes('open_billable_minutes');
  const openUnbillable = openMinutes('open_unbillable_minutes');
  const hoursOf = (minutes) => formatHours(minutes ?? 0);
  // Creating the invoice archives the client's open time, billable or not, so it is not invoiced twice. Each client sets
  // whether this starts checked.
  const archiveTimeField = {
    name: 'archive_time', label: 'Time', type: 'checkbox', defaultValue: true, wide: true, dependsOn: 'client_id',
    defaultsByValue: Object.fromEntries(clients.map((client) => [String(client.id), settingOn(client.archive_time_on_invoice)])),
    helpText: 'Archive this client\u2019s open time',
    helpTextByValue: Object.fromEntries(clients.map((client) => [String(client.id), openBillable[client.id] || openUnbillable[client.id]
      ? `Archive ${hoursOf(openBillable[client.id])} h billable and ${hoursOf(openUnbillable[client.id])} h unbillable time for ${client.name}`
      : `${client.name} has no open time`]))
  };
  const requestedClientId = Number(params?.client_id);
  const initialClientId = clients.some((client) => Number(client.id) === requestedClientId)
    ? requestedClientId
    : (clients[0]?.id ?? '');
  const initialClient = clients.find((client) => Number(client.id) === Number(initialClientId));
  const rate = Number(initialClient?.currentrate);
  // An explicit ?hours= wins. Otherwise the first line bills the client's open billable time, rounded up to the next half hour
  // (at least an hour).
  const hours = params?.hours ? Number(params.hours) : invoiceHours(openBillable[String(initialClientId)]);
  const initialLines = Number.isFinite(hours) && hours > 0
    ? [{ description: 'Hourly Work', hours, rate: Number.isFinite(rate) ? rate : '', total: Number.isFinite(rate) ? Math.round(hours * rate * 100) / 100 : '' }]
    : [{ description: '', hours: '', rate: '', total: '' }];
  return <RecordForm title="New Invoice" description="Create a client invoice with billing details and line items." fields={[...invoiceFields(clients, { scheduling: true }).filter((field) => !['status', 'currency', 'paiddate', 'paymenttype'].includes(field.name)), archiveTimeField]} scheduling initialValues={{ client_id: initialClientId, date: todayInBusinessZone(), currency: 'USD', status: 'draft', archive_time: archiveTimeField.defaultsByValue[String(initialClientId)] ?? true }} endpoint={`${browserApiBaseUrl}/invoices`} emailEndpoint={`${browserApiBaseUrl}/invoices/:id/email`} lineItemsEnabled initialLines={initialLines} invoiceTemplates={templateResult.data || []} returnTo="/invoices" createdRecordHref="/invoices/:id" submitOptions={[{ label: 'Create and send', scheduledLabel: 'Create and schedule', icon: 'send', values: { status: 'sent' } }, { label: 'Create as draft', hideWhenScheduled: true, values: { status: 'draft' } }]} />;
}
