import Link from 'next/link';
import { notFound } from 'next/navigation';
import RecordForm from '../../../../components/RecordForm.js';
import { browserApiBaseUrl } from '../../../../lib/api.js';
import { getApiData } from '../../../../lib/api-server.js';
import Notice from '../../../../components/Notice.js';
import { clientFields } from '../../../../lib/record-fields.js';
import BreadcrumbLabel from '../../../../components/BreadcrumbLabel.js';

export const metadata = { title: 'Edit Client' };

export default async function EditClientPage({ params }) {
  const { id } = await params;
  const [result, clientsResult] = await Promise.all([
    getApiData(`/clients/${encodeURIComponent(id)}`),
    getApiData('/clients')
  ]);
  if (result.status === 404) notFound();
  if (result.error) return <Notice title="Client unavailable">{result.error}</Notice>;
  const clients = Array.isArray(clientsResult.data) ? clientsResult.data : [];
  return <><BreadcrumbLabel label={result.data.name} /><RecordForm title="Edit Client" description="Update this client’s contact and billing details." fields={clientFields(clients, result.data.id)} initialValues={result.data} endpoint={`${browserApiBaseUrl}/clients/${result.data.id}`} method="PATCH" returnTo={`/clients/${result.data.id}`} submitLabel="Save Changes" /></>;
}
