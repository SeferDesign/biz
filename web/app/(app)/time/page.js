import Link from 'next/link';
import { ResourcePage, StatusBadge } from '../../../components/ResourcePage.js';
import { Button, SegmentedControl } from '@seferdesign/ui';
import { emptyValue, formatHours, formatTableDate, formatTime, parsePage } from '../../../lib/api.js';
import { getApiData } from '../../../lib/api-server.js';

export const metadata = { title: 'Time' };

// Open time is not yet archived on an invoice; billing is whether the time counts toward an hourly invoice.
const statusFilters = { open: 'archived=false', archived: 'archived=true' };
const billingFilters = { billable: 'billable=true', unbillable: 'billable=false' };

export default async function TimePage({ searchParams }) {
  const params = await searchParams;
  const page = parsePage(params?.page);
  const status = Object.hasOwn(statusFilters, params?.status) ? params.status : '';
  const billing = Object.hasOwn(billingFilters, params?.billing) ? params.billing : '';
  const clientId = Number(params?.client_id) > 0 ? Number(params.client_id) : null;
  const filters = new URLSearchParams();
  if (status) filters.set('status', status);
  if (billing) filters.set('billing', billing);
  if (clientId) filters.set('client_id', String(clientId));
  const apiQuery = [`page=${page}`, status && statusFilters[status], billing && billingFilters[billing], clientId && `client_id=${clientId}`].filter(Boolean).join('&');
  const result = await getApiData(`/time-entries?${apiQuery}`);
  const clientName = clientId ? (await getApiData(`/clients/${clientId}`)).data?.name : null;
  const withFilter = (key, value) => {
    const next = new URLSearchParams(filters);
    if (value) next.set(key, value); else next.delete(key);
    next.delete('page');
    return next.size ? `/time?${next}` : '/time';
  };
  const choices = (key, current, options) => options.map(([value, label]) => ({ label, href: withFilter(key, value), current: current === value }));
  const totalMinutes = result.data?.total_minutes;
  const scope = [status, billing].filter(Boolean).join(' ');

  const filterBar = (
    <nav className="filter-row" aria-label="Time filters">
      <SegmentedControl Link={Link} label="Status filter" options={choices('status', status, [['', 'All'], ['open', 'Open'], ['archived', 'Archived']])} />
      <SegmentedControl Link={Link} label="Billing filter" options={choices('billing', billing, [['', 'Any billing'], ['billable', 'Billable'], ['unbillable', 'Unbillable']])} />
      {clientId && <Button asChild size="sm" variant="link"><Link href={withFilter('client_id', '')}>Showing {clientName || `client ${clientId}`} only. Show everyone</Link></Button>}
    </nav>
  );

  return (
    <>
      <ResourcePage
        title="Time"
        filters={filterBar}
        description={totalMinutes === undefined ? undefined : `${formatHours(totalMinutes)} hours${scope ? `, ${scope}` : ' logged'}`}
        data={result.data?.items}
        total={result.data?.total}
        error={result.error}
        countLabel="time entries"
        actionHref={clientId ? `/time/new?client_id=${clientId}` : '/time/new'}
        actionLabel="Log time"
        pageHref={filters.size ? `/time?${filters}` : '/time'}
        page={page}
        columns={[
          { key: 'date', label: 'Date', className: 'date-cell', render: (entry) => <Link className="table-link" href={`/time/${entry.id}`}>{formatTableDate(entry.date)}</Link> },
          { key: 'time', label: 'Time', className: 'date-cell', render: (entry) => formatTime(entry.time) },
          { key: 'client', label: 'Client', render: (entry) => entry.client_name
            ? <Link className="table-link" href={`/clients/${entry.client_id}`}>{entry.client_name}</Link>
            : emptyValue },
          { key: 'description', label: 'Description' },
          { key: 'billing', label: 'Billing', render: (entry) => entry.billable ? 'Billable' : <StatusBadge status="unbillable" /> },
          { key: 'status', label: 'Status', render: (entry) => entry.invoice_id
            ? <Link className="table-link" href={`/invoices/${entry.invoice_id}`}>Archived</Link>
            : 'Open' },
          { key: 'minutes', label: 'Hours', className: 'numeric-cell', render: (entry) => formatHours(entry.minutes) }
        ]}
      />
    </>
  );
}
