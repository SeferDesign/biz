import TaxPage from '../../../../../components/TaxPage.js';
import { ResourcePage } from '../../../../../components/ResourcePage.js';
import { browserApiBaseUrl, formatMoney } from '../../../../../lib/api.js';

export const metadata = { title: 'Schedule C' };

export default function ScheduleCPage({ params }) {
  return (
    <TaxPage params={params} path="schedule-c">
      {(report) => {
        const lines = [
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
        ];
        return (
          <section className="detail-section">
            <div className="section-heading">
              <h2>Schedule C</h2>
              <span className="section-note">
                To date
                {report.excluded.map((entry) => ` · ${formatMoney(entry.amount)} ${entry.reason} left out`)}
                {' · '}<a className="inline-link" href={`${browserApiBaseUrl}/years/${report.year}/schedule-c/csv`} download>Download CSV</a>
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
        );
      }}
    </TaxPage>
  );
}
