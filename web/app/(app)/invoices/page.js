import Link from 'next/link';
import { estimateRuleAmount } from '@seferbiz/company';
import { ResourcePage, StatusBadge } from '../../../components/ResourcePage.js';
import InvoiceActions from '../../../components/InvoiceActions.js';
import { MetaText, SegmentedControl } from '@seferdesign/ui';
import { emptyValue, formatMoney, formatTableDate, parsePage, invoiceDisplayStatus } from '../../../lib/api.js';
import { getApiData } from '../../../lib/api-server.js';

export const metadata = { title: 'Invoices' };

const filters = {
  recent: { label: 'Recent', query: 'recent=true' },
  inactive: { label: 'Past', query: 'inactive=true', param: 'inactive' },
  future: { label: 'Upcoming', query: 'future=true', param: 'future' }
};

const statuses = {
  all: { label: 'All statuses' },
  draft: { label: 'Draft' },
  sent: { label: 'Sent' },
  paid: { label: 'Paid' }
};

// The date filter and the status filter combine, so each link keeps the other one.
function invoicesHref(filterKey, statusKey) {
  const params = new URLSearchParams();
  if (filters[filterKey].param) params.set(filters[filterKey].param, 'true');
  if (statusKey !== 'all') params.set('status', statusKey);
  const query = params.toString();
  return query ? `/invoices?${query}` : '/invoices';
}

async function getScheduledRules() {
  const [rulesResult, clientsResult] = await Promise.all([getApiData('/recurring-invoices'), getApiData('/clients')]);
  const rules = (Array.isArray(rulesResult.data) ? rulesResult.data : [])
    .filter((rule) => rule.active && rule.next_date)
    .sort((left, right) => left.next_date.localeCompare(right.next_date) || left.id - right.id);
  return { rules, clients: clientsResult.data || [], error: rulesResult.error || clientsResult.error };
}

export default async function InvoicesPage({ searchParams }) {
  const params = await searchParams;
  const filterKey = ['inactive', 'future'].find((key) => params?.[key] === 'true') || 'recent';
  const statusKey = Object.keys(statuses).includes(params?.status) ? params.status : 'all';
  const filter = filters[filterKey];
  const page = parsePage(params?.page);
  const [invoiceResult, scheduled] = await Promise.all([
    getApiData(`/invoices?page=${page}&${filter.query}${statusKey === 'all' ? '' : `&status=${statusKey}`}`),
    // Rules are scheduled invoices of mixed status, so they only belong in the unfiltered view.
    filterKey === 'future' && statusKey === 'all' ? getScheduledRules() : null
  ]);
  const clientsById = new Map((scheduled?.clients || []).map((client) => [Number(client.id), client]));
  const showScheduled = Boolean(scheduled && (scheduled.error || scheduled.rules.length));

  const filterBar = (
    <nav className="filter-row" aria-label="Invoice filters">
      <SegmentedControl Link={Link} label="Invoice date filters" options={[
        ...Object.entries(filters).map(([key, item]) => ({ label: item.label, href: invoicesHref(key, statusKey), current: filterKey === key })),
        { label: 'Recurring', href: '/invoices/recurring' }
      ]} />
      <SegmentedControl Link={Link} label="Invoice status filters" options={Object.entries(statuses).map(([key, item]) => ({ label: item.label, href: invoicesHref(filterKey, key), current: statusKey === key }))} />
    </nav>
  );

  return (
    <>
      {showScheduled && (
        <ResourcePage
          title="Invoices"
          filters={filterBar}
          description="Invoices scheduled by recurring rules, followed by any invoices dated in the future."
          data={scheduled.rules}
          error={scheduled.error}
          countLabel="scheduled invoices"
          actionHref="/invoices/new"
          actionLabel="New Invoice"
          columns={[
            { key: 'date', label: 'Invoice Date', className: 'date-cell', render: (rule) => <Link className="table-link" href={`/invoices/recurring/${rule.id}/edit`}>{formatTableDate(rule.next_date)}</Link> },
            { key: 'name', label: 'Recurring invoice', render: (rule) => rule.name },
            { key: 'client', label: 'Client', render: (rule) => {
              const client = clientsById.get(Number(rule.client_id));
              return client ? <Link className="table-link" href={`/clients/${client.id}`}>{client.name}</Link> : emptyValue;
            } },
            { key: 'status', label: 'Status', render: (rule) => <MetaText>{rule.delivery === 'send' ? 'Scheduled to send' : 'Scheduled draft'}</MetaText> },
            { key: 'cost', label: 'Amount', className: 'numeric-cell', render: (rule) => formatMoney(estimateRuleAmount(rule, clientsById.get(Number(rule.client_id))), rule.currency) }
          ]}
        />
      )}
      {!(showScheduled && !invoiceResult.error && !invoiceResult.data?.items?.length) && <ResourcePage
        title="Invoices"
        hideHeading={showScheduled}
        filters={showScheduled ? undefined : filterBar}
        data={invoiceResult.data?.items}
        total={invoiceResult.data?.total}
        error={invoiceResult.error}
        countLabel="invoices"
        actionHref="/invoices/new"
        actionLabel="New Invoice"
        pageHref={invoicesHref(filterKey, statusKey)}
        page={page}
        columns={[
          { key: 'date', label: 'Invoice Date', className: 'date-cell', render: (invoice) => <Link className="table-link" href={`/invoices/${invoice.id}`}>{formatTableDate(invoice.date)}</Link> },
          { key: 'id', label: 'Invoice ID', render: (invoice) => String(invoice.id) },
          { key: 'client', label: 'Client', render: (invoice) => {
            return invoice.client_name
              ? <Link className="table-link" href={`/clients/${invoice.client_id}`}>{invoice.client_name}</Link>
              : `Client ${invoice.client_id || emptyValue}`;
          } },
          { key: 'status', label: 'Status', render: (invoice) => <StatusBadge status={invoiceDisplayStatus(invoice)} /> },
          { key: 'paiddate', label: 'Paid date', className: 'date-cell', render: (invoice) => formatTableDate(invoice.paiddate) },
          { key: 'cost', label: 'Amount', className: 'numeric-cell', render: (invoice) => formatMoney(invoice.cost ?? invoice.total, invoice.currency) },
          { key: 'actions', label: 'Actions', render: (invoice) => <InvoiceActions invoice={invoice} compact /> }
        ]}
      />}
    </>
  );
}
