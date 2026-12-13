import { notFound } from 'next/navigation';
import RecordForm from '../../../../../components/RecordForm.js';
import Notice from '../../../../../components/Notice.js';
import BreadcrumbLabel from '../../../../../components/BreadcrumbLabel.js';
import { browserApiBaseUrl } from '../../../../../lib/api.js';
import { getApiData } from '../../../../../lib/api-server.js';
import { timeEntryFields } from '../../../../../lib/record-fields.js';

export const metadata = { title: 'Edit Time Entry' };

export default async function EditTimeEntryPage({ params }) {
  const { id } = await params;
  const [entryResult, clientResult] = await Promise.all([
    getApiData(`/time-entries/${encodeURIComponent(id)}`),
    getApiData('/clients')
  ]);
  if (entryResult.status === 404) notFound();
  if (entryResult.error) return <Notice title="Time entry unavailable">{entryResult.error}</Notice>;
  const entry = entryResult.data;
  const label = entry.client_name ? `${entry.client_name} · ${entry.date}` : `Time entry #${entry.id}`;
  return <><BreadcrumbLabel label={label} /><RecordForm title="Edit time entry" description="Update the client, date, time spent, or description." fields={timeEntryFields(clientResult.data || [])} initialValues={entry} endpoint={`${browserApiBaseUrl}/time-entries/${entry.id}`} method="PATCH" returnTo={`/time/${entry.id}`} submitLabel="Save Changes" /></>;
}
