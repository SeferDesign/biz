import Link from 'next/link';
import { DetailGrid, ResourcePage } from '../../../components/ResourcePage.js';
import Notice from '../../../components/Notice.js';
import TaxYearTabs from '../../../components/TaxYearTabs.js';
import { PageHeading } from '@seferdesign/ui';
import { browserApiBaseUrl, businessTimeZone, formatMoney } from '../../../lib/api.js';
import { getApiData } from '../../../lib/api-server.js';
import { defaultTaxYear } from '../../../lib/tax-year.js';

export const metadata = { title: 'Taxes' };

const recordPaths = { vendor: '/vendors', expense: '/expenses', invoice: '/invoices' };

export default async function TaxesPage({ searchParams }) {
  const query = await searchParams;
  const yearsResult = await getApiData('/years');
  if (yearsResult.error) return <Notice title="Taxes unavailable">{yearsResult.error}</Notice>;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: businessTimeZone }).format(new Date());
  // A year that has not started has nothing to file.
  const years = yearsResult.data.map((record) => record.year).filter((value) => value <= Number(today.slice(0, 4)));
  const year = years.includes(Number(query?.year)) ? Number(query.year) : defaultTaxYear(years, today);
  if (!year) {
    return (
      <>
        <PageHeading title="Taxes" />
        <p className="section-note">No years yet. <Link className="inline-link" href="/years/new">Add one</Link></p>
      </>
    );
  }

  const result = await getApiData(`/years/${year}/schedule-c`);
  const report = result.data;
  const lines = report ? [
    { id: '1', label: 'Gross receipts', amount: report.gross_receipts },
    ...(report.returns ? [{ id: '2', label: 'Returns and allowances', amount: report.returns }] : []),
    ...report.lines.map((row) => ({
      id: row.line,
      label: row.line === '24b' ? `${row.label} (50%)` : row.label,
      // TurboTax asks for each "Other expense" separately.
      categories: row.line === '27b' ? row.categories : [],
      amount: row.amount
    })),
    { id: '28', label: 'Total expenses', amount: report.total_expenses },
    { id: '29', label: 'Tentative profit or loss', amount: report.net_profit }
  ] : [];

  return (
    <>
      <PageHeading title="Taxes" />
      <TaxYearTabs years={years} year={year}>
        {result.error ? <Notice>{result.error}</Notice> : (
          <>
            {report.stripe.status === 'unavailable' && <Notice title="Stripe unavailable">These figures leave Stripe out. Reload to try again.</Notice>}
            <section className="detail-section">
              <div className="section-heading">
                <h2>Schedule C</h2>
                <span className="section-note">
                  To date
                  {report.excluded.map((entry) => ` · ${formatMoney(entry.amount)} ${entry.reason} left out`)}
                  {' · '}<a className="inline-link" href={`${browserApiBaseUrl}/years/${year}/schedule-c/csv`} download>Download CSV</a>
                </span>
              </div>
              <ResourcePage
                hideHeading
                data={lines}
                columns={[
                  { key: 'id', label: 'Line' },
                  {
                    key: 'label', label: 'Description', render: (row) => (
                      <>
                        {row.label}
                        {row.categories?.map((category) => (
                          <div className="text-muted-foreground" key={category.category}>{category.category}: {formatMoney(category.amount)}</div>
                        ))}
                      </>
                    )
                  },
                  { key: 'amount', label: 'Amount', className: 'numeric-cell', render: (row) => formatMoney(row.amount) }
                ]}
              />
            </section>
            {report.stripe.status === 'ok' && (
              <section className="detail-section">
                <div className="section-heading"><h2>Stripe</h2></div>
                <DetailGrid hideHeading items={[
                  ['Charges (compare with 1099-K)', formatMoney(report.stripe.charges)],
                  ['Processing fees from clients', formatMoney(report.processing_fees)],
                  ['Stripe fees', formatMoney(report.stripe.fees)],
                  ['Refunds', formatMoney(report.stripe.refunds)]
                ]} />
              </section>
            )}
            <section className="detail-section">
              <div className="section-heading"><h2>Checklist</h2></div>
              {report.checklist.length === 0 && <p className="section-note">Nothing to check.</p>}
              {report.checklist.map((group) => (
                <div className="detail-section" key={group.key}>
                  <div className="section-heading"><h3>{group.title}</h3></div>
                  <ResourcePage
                    hideHeading
                    data={group.items.map((item, index) => ({ ...item, id: index }))}
                    columns={[
                      {
                        key: 'label', label: 'Record', render: (item) => (item.record
                          ? <Link className="table-link" href={`${recordPaths[item.record.type]}/${item.record.id}`}>{item.label}</Link>
                          : item.label)
                      },
                      { key: 'detail', label: 'Detail' },
                      { key: 'amount', label: 'Amount', className: 'numeric-cell', render: (item) => formatMoney(item.amount) }
                    ]}
                  />
                </div>
              ))}
            </section>
          </>
        )}
      </TaxYearTabs>
    </>
  );
}
