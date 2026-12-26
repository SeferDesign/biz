import Link from 'next/link';
import TaxPage from '../../../../../components/TaxPage.js';
import { ResourcePage } from '../../../../../components/ResourcePage.js';
import { formatMoney } from '../../../../../lib/api.js';

export const metadata = { title: 'Checklist' };

const recordPaths = { vendor: '/vendors', expense: '/expenses', invoice: '/invoices' };

export default function ChecklistPage({ params }) {
  return (
    <TaxPage params={params} path="checklist">
      {(report) => (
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
      )}
    </TaxPage>
  );
}
