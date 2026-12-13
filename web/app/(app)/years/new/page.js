import RecordForm from '../../../../components/RecordForm.js';
import { browserApiBaseUrl } from '../../../../lib/api.js';
import { getApiData } from '../../../../lib/api-server.js';
import { yearFields } from '../../../../lib/record-fields.js';

export const metadata = { title: 'New Year' };

export default async function NewYearPage() {
  const result = await getApiData('/years/new');
  return <RecordForm title="New Year" description="Set a tax rate and annual and monthly income goals." fields={yearFields} initialValues={result.data?.year || { goals_months: Array(12).fill(0) }} endpoint={`${browserApiBaseUrl}/years`} returnTo="/years" createdRecordHref="/years/:year" submitLabel="Create Year" />;
}
