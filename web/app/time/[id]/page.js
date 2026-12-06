import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DetailGrid } from '../../../components/ResourcePage.js';
import ResourceActions from '../../../components/ResourceActions.js';
import Notice from '../../../components/Notice.js';
import BreadcrumbLabel from '../../../components/BreadcrumbLabel.js';
import { browserApiBaseUrl, formatDate, formatHours } from '../../../lib/api.js';
import { getApiData } from '../../../lib/api-server.js';

export const metadata = { title: 'Time Entry Details' };

export default async function TimeEntryDetailPage({ params }) {
  const { id } = await params;
  const result = await getApiData(`/time-entries/${encodeURIComponent(id)}`);
  if (result.status === 404) notFound();
  if (result.error) return <Notice title="Time entry unavailable">{result.error}</Notice>;

  const entry = result.data;
  const label = entry.client_name ? `${entry.client_name} · ${entry.date}` : `Time entry #${entry.id}`;
  return (
    <>
      <BreadcrumbLabel label={label} />
      <div className="page-heading">
        <div><h1>{label}</h1><p className="page-description">{formatHours(entry.hours)} hours · {formatDate(entry.date)}</p></div>
        <ResourceActions editHref={`/time/${entry.id}/edit`} deleteEndpoint={`${browserApiBaseUrl}/time-entries/${entry.id}`} returnTo="/time" label="time entry" />
      </div>
      <DetailGrid items={[
        ['Client', entry.client_name ? <Link className="table-link" href={`/clients/${entry.client_id}`}>{entry.client_name}</Link> : null],
        ['Date', formatDate(entry.date)],
        ['Hours', formatHours(entry.hours)],
        ['Billable', entry.billable ? 'Yes' : 'No'],
        ['Description', entry.description]
      ]} />
    </>
  );
}
