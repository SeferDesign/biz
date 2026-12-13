import Link from 'next/link';
import { ResourcePage, StatusBadge } from '../../../components/ResourcePage.js';
import { Button } from '../../../components/ui/button.js';
import { ButtonGroup } from '../../../components/ui/button-group.js';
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
  const choice = (key, current, value, label) => (
    <Button asChild size="sm" variant={current === value ? 'default' : 'outline'} key={label}>
      <Link href={withFilter(key, value)} aria-current={current === value ? 'page' : undefined}>{label}</Link>
    </Button>
  );
  const totalMinutes = result.data?.total_minutes;
  const scope = [status, billing].filter(Boolean).join(' ');

  return (
    <>
      <nav className="filter-row" aria-label="Time filters">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-sm text-muted-foreground">Status</span>
          <ButtonGroup aria-label="Status filter">
            {choice('status', status, '', 'All')}
            {choice('status', status, 'open', 'Open')}
            {choice('status', status, 'archived', 'Archived')}
          </ButtonGroup>
        </div>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="text-sm text-muted-foreground">Billing</span>
          <ButtonGroup aria-label="Billing filter">
            {choice('billing', billing, '', 'All')}
            {choice('billing', billing, 'billable', 'Billable')}
            {choice('billing', billing, 'unbillable', 'Unbillable')}
          </ButtonGroup>
        </div>
        {clientId && <Button asChild size="sm" variant="link"><Link href={withFilter('client_id', '')}>Showing {clientName || `client ${clientId}`} only. Show everyone</Link></Button>}
      </nav>
      <ResourcePage
        title="Time"
        description={totalMinutes === undefined ? undefined : `${formatHours(totalMinutes)} hours${scope ? ` · ${scope}` : ' logged'}`}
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
