import { notFound, redirect } from 'next/navigation';
import { PageHeading } from '@seferdesign/ui';
import Notice from './Notice.js';
import YearTabs from './YearTabs.js';
import { getApiData } from '../lib/api-server.js';

// The frame of a year's tax pages: one report from the API, and each page shows its part of it.
export default async function TaxPage({ params, path, children }) {
  const { id } = await params;
  const result = await getApiData(`/years/${encodeURIComponent(id)}/schedule-c`);
  if (result.status === 404) notFound();
  if (result.error) return <Notice title="Year unavailable">{result.error}</Notice>;
  const report = result.data;
  if (String(id) !== String(report.year)) redirect(`/years/${report.year}/${path}`);
  return (
    <>
      <PageHeading title={report.year} />
      <YearTabs year={report.year}>
        {report.stripe.status === 'unavailable' && <Notice title="Stripe unavailable">These figures leave Stripe out. Reload to try again.</Notice>}
        {children(report)}
      </YearTabs>
    </>
  );
}
