import OpenTimeSummary from '../../../../components/OpenTimeSummary.js';
import RecordForm from '../../../../components/RecordForm.js';
import { browserApiBaseUrl, nowInBusinessZone } from '../../../../lib/api.js';
import { getApiData } from '../../../../lib/api-server.js';
import { timeEntryFields } from '../../../../lib/record-fields.js';
import { settingOn } from '../../../../lib/time-settings.js';

export const metadata = { title: 'Log Time' };

export default async function NewTimeEntryPage({ searchParams }) {
  const params = await searchParams;
  const [result, summaryResult] = await Promise.all([getApiData('/clients'), getApiData('/time-entries/summary')]);
  const clients = result.data || [];
  const requestedClientId = Number(params?.client_id);
  const initialClientId = clients.some((client) => Number(client.id) === requestedClientId) ? requestedClientId : '';
  const now = nowInBusinessZone();
  return (
    <>
      <RecordForm title="New time entry" description="Log time worked for a client." fields={timeEntryFields(clients, { followClientDefault: true })} initialValues={{ client_id: initialClientId, date: now.date, time: now.time, minutes: '', billable: settingOn(clients.find((client) => Number(client.id) === Number(initialClientId))?.time_billable) }} endpoint={`${browserApiBaseUrl}/time-entries`} returnTo="/time" createdRecordHref="/time/:id" submitLabel="Log time" />
      {!summaryResult.error && <OpenTimeSummary summary={summaryResult.data} />}
    </>
  );
}
