import { notFound, redirect } from 'next/navigation';
import RecordForm from '../../../../../components/RecordForm.js';
import Notice from '../../../../../components/Notice.js';
import { browserApiBaseUrl } from '../../../../../lib/api.js';
import { getApiData } from '../../../../../lib/api-server.js';
import { yearFields } from '../../../../../lib/record-fields.js';

export const metadata = { title: 'Edit Year' };

export default async function EditYearPage({ params }) {
  const { id } = await params;
  const result = await getApiData(`/years/${encodeURIComponent(id)}/edit`);
  if (result.status === 404) notFound();
  if (result.error) return <Notice title="Year unavailable">{result.error}</Notice>;
  if (String(id) !== String(result.data.year.year)) redirect(`/years/${result.data.year.year}/edit`);
  return <RecordForm title={`Edit ${result.data.year.year}`} description="Update the year’s tax rate and income goals." fields={yearFields} initialValues={result.data.year} endpoint={`${browserApiBaseUrl}/years/${result.data.year.id}`} method="PATCH" returnTo={`/years/${result.data.year.id}`} submitLabel="Save Changes" />;
}
