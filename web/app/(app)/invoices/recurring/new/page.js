import RecordForm from '../../../../../components/RecordForm.js';
import Notice from '../../../../../components/Notice.js';
import { browserApiBaseUrl, todayInBusinessZone } from '../../../../../lib/api.js';
import { getApiData } from '../../../../../lib/api-server.js';
import { recurringInvoiceFields } from '../../../../../lib/record-fields.js';
import { settingOn } from '../../../../../lib/time-settings.js';

export const metadata = { title: 'New Recurring Invoice' };

export default async function NewRecurringInvoicePage() {
  const [result, templateResult] = await Promise.all([getApiData('/clients'), getApiData('/invoice-templates')]);
  if (result.error) return <Notice title="Recurring invoices unavailable">{result.error}</Notice>;
  const clients = result.data || [];
  return (
    <RecordForm
      title="New recurring invoice"
      description="Create an invoice for a client on the same day every month, either as a draft or emailed right away. A line item with hours but no rate uses the client's hourly rate when the invoice is created."
      fields={recurringInvoiceFields(clients, { followClientDefault: true })}
      initialValues={{
        client_id: clients[0]?.id ?? '',
        archive_time: settingOn(clients[0]?.archive_time_on_invoice),
        day_of_month: '1',
        run_time: '09:00',
        delivery: 'draft',
        currency: 'USD',
        start_date: todayInBusinessZone()
      }}
      endpoint={`${browserApiBaseUrl}/recurring-invoices`}
      lineItemsEnabled
      ruleLines
      invoiceTemplates={templateResult.data || []}
      expandTemplates={false}
      returnTo="/invoices/recurring"
      submitLabel="Create recurring invoice"
    />
  );
}
