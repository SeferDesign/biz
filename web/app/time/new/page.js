import RecordForm from '../../../components/RecordForm.js';
import { browserApiBaseUrl, todayInBusinessZone } from '../../../lib/api.js';
import { getApiData } from '../../../lib/api-server.js';
import { timeEntryFields } from '../../../lib/record-fields.js';

export const metadata = { title: 'Log Time' };

export default async function NewTimeEntryPage({ searchParams }) {
  const params = await searchParams;
  const result = await getApiData('/clients');
  const clients = result.data || [];
  const requestedClientId = Number(params?.client_id);
  const initialClientId = clients.some((client) => Number(client.id) === requestedClientId) ? requestedClientId : '';
  return <RecordForm title="New time entry" description="Log time worked for a client." fields={timeEntryFields(clients)} initialValues={{ client_id: initialClientId, date: todayInBusinessZone(), hours: '' }} endpoint={`${browserApiBaseUrl}/time-entries`} returnTo="/time" createdRecordHref="/time/:id" submitLabel="Log time" />;
}
