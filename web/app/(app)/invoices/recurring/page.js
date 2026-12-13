import Link from 'next/link';
import { ResourcePage } from '../../../../components/ResourcePage.js';
import RecurringRuleActions from '../../../../components/RecurringRuleActions.js';
import DeleteButton from '../../../../components/DeleteButton.js';
import { Badge } from '../../../../components/ui/badge.js';
import { emptyValue, browserApiBaseUrl, formatTableDate } from '../../../../lib/api.js';
import { getApiData } from '../../../../lib/api-server.js';

export const metadata = { title: 'Recurring Invoices' };

const ordinal = (day) => `${day}${['th', 'st', 'nd', 'rd'][(day % 100 >= 11 && day % 100 <= 13) || day % 10 > 3 ? 0 : day % 10]}`;

function scheduleLabel(rule) {
  const day = rule.last_day ? 'last day' : `${ordinal(Number(rule.day_of_month))}`;
  return `${day[0].toUpperCase()}${day.slice(1)} of each month at ${String(rule.run_time).slice(0, 5)}`;
}

export default async function RecurringInvoicesPage() {
  const [rulesResult, clientsResult] = await Promise.all([
    getApiData('/recurring-invoices'),
    getApiData('/clients')
  ]);
  const clientsById = new Map((clientsResult.data || []).map((client) => [Number(client.id), client]));

  return (
    <ResourcePage
      title="Recurring invoices"
      description="Invoices that are created, and optionally emailed, automatically each month."
      data={rulesResult.data}
      error={rulesResult.error || clientsResult.error}
      countLabel="recurring invoices"
      actionHref="/invoices/recurring/new"
      actionLabel="New recurring invoice"
      columns={[
        { key: 'name', label: 'Name', render: (rule) => <Link className="table-link" href={`/invoices/recurring/${rule.id}/edit`}>{rule.name}</Link> },
        { key: 'client', label: 'Client', render: (rule) => clientsById.get(Number(rule.client_id))?.name || emptyValue },
        { key: 'schedule', label: 'Schedule', render: scheduleLabel },
        { key: 'delivery', label: 'Delivery', render: (rule) => rule.delivery === 'send' ? 'Create and send' : 'Draft' },
        { key: 'archive_time', label: 'Logged time', render: (rule) => rule.archive_time ? 'Archived on each invoice' : 'Left open' },
        { key: 'next_date', label: 'Next run', className: 'date-cell', render: (rule) => rule.next_date ? formatTableDate(rule.next_date) : emptyValue },
        { key: 'status', label: 'Status', render: (rule) => (
          <div className="flex flex-col items-start gap-1">
            <Badge variant={rule.active ? 'success' : 'secondary'}>{rule.active ? 'Active' : rule.next_date ? 'Paused' : 'Ended'}</Badge>
            {rule.last_error && <span className="text-xs text-destructive" role="alert">{rule.last_error}</span>}
          </div>
        ) },
        { key: 'actions', label: 'Actions', className: 'action-cell', render: (rule) => (
          <div className="flex flex-wrap items-center gap-2">
            {rule.active || rule.next_date
              ? <RecurringRuleActions id={rule.id} active={Boolean(rule.active)} resource="recurring-invoices" noun="recurring invoice" />
              : <span className="text-muted-foreground">Ended</span>}
            <DeleteButton
              endpoint={`${browserApiBaseUrl}/recurring-invoices/${rule.id}`}
              returnTo="/invoices/recurring"
              label="Delete rule"
              description="This removes the rule so no more invoices are created. Invoices it already created are kept."
            />
          </div>
        ) }
      ]}
    />
  );
}
