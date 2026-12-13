import { notFound } from 'next/navigation';
import Notice from '../../../../../../components/Notice.js';
import RecordForm from '../../../../../../components/RecordForm.js';
import { browserApiBaseUrl } from '../../../../../../lib/api.js';
import { getApiData } from '../../../../../../lib/api-server.js';
import { recurringInvoiceFields } from '../../../../../../lib/record-fields.js';
import BreadcrumbLabel from '../../../../../../components/BreadcrumbLabel.js';

export const metadata = { title: 'Edit Recurring Invoice' };

export default async function EditRecurringInvoicePage({ params }) {
  const { id } = await params;
  const [ruleResult, clientResult, templateResult] = await Promise.all([
    getApiData(`/recurring-invoices/${encodeURIComponent(id)}`),
    getApiData('/clients'),
    getApiData('/invoice-templates')
  ]);
  if (ruleResult.status === 404) notFound();
  if (ruleResult.error) return <Notice title="Recurring invoice unavailable">{ruleResult.error}</Notice>;
  const rule = ruleResult.data;
  return (
    <>
    <BreadcrumbLabel label={rule.name} />
    <RecordForm
      title="Edit recurring invoice"
      description="Changes to the schedule take effect from the next run. Invoices already created are not changed."
      fields={recurringInvoiceFields(clientResult.data || [])}
      initialValues={{
        ...rule,
        day_of_month: rule.last_day ? 'last' : String(rule.day_of_month),
        run_time: String(rule.run_time).slice(0, 5)
      }}
      initialLines={rule.line_items || []}
      endpoint={`${browserApiBaseUrl}/recurring-invoices/${rule.id}`}
      method="PATCH"
      lineItemsEnabled
      ruleLines
      invoiceTemplates={templateResult.data || []}
      expandTemplates={false}
      returnTo="/invoices/recurring"
      submitLabel="Save recurring invoice"
    />
    </>
  );
}
