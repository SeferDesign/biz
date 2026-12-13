import Link from 'next/link';
import { formatMoney } from '../../../lib/api.js';
import { getApiData } from '../../../lib/api-server.js';
import Notice from '../../../components/Notice.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../components/ui/table.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../../components/ui/empty.js';

export const metadata = { title: 'Best Performances' };

const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function PerformanceTable({ title, columns, rows, emptyMessage }) {
  return (
    <section className="detail-section">
      <div className="section-heading"><h2>{title}</h2></div>
      {rows.length ? (
        <div className="table-wrap">
          <Table className="data-table">
            <TableHeader><TableRow>{columns.map((column) => <TableHead className={column.numeric ? 'numeric-cell' : ''} key={column.label}>{column.label}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  {row.cells.map((cell, index) => (
                    <TableCell className={columns[index].numeric ? 'numeric-cell' : index === 0 ? 'primary-cell' : ''} key={columns[index].label}>{cell}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No performance data</EmptyTitle>
            <EmptyDescription>{emptyMessage}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </section>
  );
}

export default async function BestPage() {
  // The API ranks the periods; this page only marks the current one with a star.
  const result = await getApiData('/years/best');
  if (result.error) {
    return <Notice title="Performance data unavailable">{result.error}</Notice>;
  }

  const { months, quarters, years } = result.data;
  const currentDate = new Date();
  const currentYear = currentDate.getFullYear();
  const currentMonth = currentDate.getMonth() + 1;
  const currentQuarter = Math.ceil(currentMonth / 3);
  const yearLink = (year) => <Link className="table-link" href={`/years/${year}`}>{year}</Link>;

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Best Performances</h1>
          <p className="page-description">The strongest paid-income periods across the ledger.</p>
        </div>
      </div>

      {!years.length && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No year records yet</EmptyTitle>
            <EmptyDescription>Performance rankings appear once years are added to the ledger.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {Boolean(years.length) && <>
        <PerformanceTable
          title="Months"
          columns={[{ label: 'Month' }, { label: 'Total income', numeric: true }]}
          rows={months.map(({ year, month, income }) => ({
            key: `${year}-${month}`,
            cells: [
              <>{yearLink(year)} - {monthNames[month - 1]}{currentYear === year && currentMonth === month ? ' *' : ''}</>,
              formatMoney(income)
            ]
          }))}
          emptyMessage="No monthly income to rank."
        />
        <PerformanceTable
          title="Quarters"
          columns={[{ label: 'Quarter' }, { label: 'Per-month average', numeric: true }, { label: 'Total income', numeric: true }]}
          rows={quarters.map(({ year, quarter, income }) => ({
            key: `${year}-Q${quarter}`,
            cells: [
              <>{yearLink(year)} - Q{quarter}{currentYear === year && currentQuarter === quarter ? ' *' : ''}</>,
              formatMoney(income / 3),
              formatMoney(income)
            ]
          }))}
          emptyMessage="No quarterly income to rank."
        />
        <PerformanceTable
          title="Years"
          columns={[{ label: 'Year' }, { label: 'Per-month average', numeric: true }, { label: 'Total income', numeric: true }]}
          rows={years.map(({ year, income }) => ({
            key: String(year),
            cells: [
              <>{yearLink(year)}{currentYear === year ? ' *' : ''}</>,
              formatMoney(income / 12),
              formatMoney(income)
            ]
          }))}
          emptyMessage="No annual income to rank."
        />
      </>}
    </>
  );
}
