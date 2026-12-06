import Link from 'next/link';
import { ResourcePage, StatusBadge } from '../../components/ResourcePage.js';
import { emptyValue, formatHours, formatTableDate, parsePage } from '../../lib/api.js';
import { getApiData } from '../../lib/api-server.js';

export const metadata = { title: 'Time' };

export default async function TimePage({ searchParams }) {
  const params = await searchParams;
  const page = parsePage(params?.page);
  const result = await getApiData(`/time-entries?page=${page}`);
  const hours = result.data?.total_hours;

  return (
    <ResourcePage
      title="Time"
      description={hours === undefined ? undefined : `${formatHours(hours)} hours logged`}
      data={result.data?.items}
      total={result.data?.total}
      error={result.error}
      countLabel="time entries"
      actionHref="/time/new"
      actionLabel="Log time"
      pageHref="/time"
      page={page}
      columns={[
        { key: 'date', label: 'Date', className: 'date-cell', render: (entry) => <Link className="table-link" href={`/time/${entry.id}`}>{formatTableDate(entry.date)}</Link> },
        { key: 'client', label: 'Client', render: (entry) => entry.client_name
          ? <Link className="table-link" href={`/clients/${entry.client_id}`}>{entry.client_name}</Link>
          : emptyValue },
        { key: 'description', label: 'Description' },
        { key: 'billable', label: 'Billing', render: (entry) => entry.billable ? 'Billable' : <StatusBadge status="non-billable" /> },
        { key: 'hours', label: 'Hours', className: 'numeric-cell', render: (entry) => formatHours(entry.hours) }
      ]}
    />
  );
}
