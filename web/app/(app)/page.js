import Link from 'next/link';
import { ResourcePage, StatusBadge } from '../../components/ResourcePage.js';
import InvoiceActions from '../../components/InvoiceActions.js';
import Notice from '../../components/Notice.js';
import TriageCard from '../../components/TriageCard.js';
import ColumnChart from '../../components/charts/ColumnChart.js';
import { financeBars, goalOutlines } from '../../components/charts/theme.js';
import { emptyValue, formatMoney, formatTableDate, invoiceDisplayStatus } from '../../lib/api.js';
import { getApiData } from '../../lib/api-server.js';
import { annualRunRate, monthlyGoal, trailingMonths } from '../../lib/chart-data.js';
import { Card, MetaText, Properties, Property } from '@seferdesign/ui';

export default async function Home() {
  const summaryResult = await getApiData('/dashboard');
  const summary = summaryResult.data || {};
  const yearRecords = summary.yearRecords || [];
  const recentInvoices = summary.recentInvoices || [];
  const monthlyRevenue = summary.monthlyRevenue || {};
  const monthlyExpenses = summary.monthlyExpenses || {};
  // The API says what day it is in the business time zone (asOf, YYYY-MM-DD); the server's own clock is UTC, which is already
  // the next month for the last evening of each month in the Americas. Read the UTC parts of that date, not of the clock.
  const now = summary.asOf ? new Date(`${summary.asOf}T00:00:00Z`) : new Date();
  const currentYear = Number(summary.year) || now.getUTCFullYear();
  const monthIndex = now.getUTCMonth();
  const monthNumber = monthIndex + 1;
  const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' })
    .format(new Date(Date.UTC(currentYear, monthIndex, 1)));
  const yearRecord = yearRecords.find((year) => Number(year.year) === currentYear);
  const monthGoal = Number(yearRecord?.goals_months?.[monthIndex]);
  const monthKey = `${currentYear}-${String(monthNumber).padStart(2, '0')}`;
  const yearRevenue = Number(summary.yearRevenue || 0);
  const trailingFinances = trailingMonths(5, now).map(({ key, year, month, label }) => {
    const revenue = Number(monthlyRevenue[key] || 0);
    const expenses = Number(monthlyExpenses[key] || 0);
    return {
      label,
      revenue,
      expenses,
      revenueOverExpenses: Math.max(revenue - expenses, 0),
      goal: monthlyGoal(yearRecords, year, month)
    };
  });

  const financialRows = [
		{
			label: monthLabel,
			goal: monthGoal > 0 ? monthGoal : Number(yearRecord?.goal_year || 0) / 12,
			revenue: Number(monthlyRevenue[monthKey] || 0),
			expenses: Number(monthlyExpenses[monthKey] || 0),
		},
    {
      label: String(currentYear),
      href: yearRecord ? `/years/${yearRecord.year}` : '/years',
      goal: Number(yearRecord?.goal_year || 0),
      revenue: yearRevenue,
      expenses: Number(summary.yearExpenses || 0),
      runRate: summaryResult.error ? null : annualRunRate(summary.yearRevenueToDate, currentYear, new Date(summary.asOf)),
    }
  ].map((row) => ({
    ...row,
    net: row.revenue - row.expenses,
    goalProgress: row.goal > 0 ? Math.round((row.revenue / row.goal) * 100) : null
  }));

  return (
    <>

      {summaryResult.error && <Notice title="Some data is unavailable">{summaryResult.error}</Notice>}

      <TriageCard triage={summary.triage} />

      <section className="overview-finance" aria-label="Receivables and current period finances">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Card data-panel className="min-w-0 p-4">
            <p className="text-[13px] font-semibold">Receivable</p>
            <p className="text-2xl font-semibold tabular-nums">{formatMoney(summary.openInvoices?.total)}</p>
            <MetaText>{summary.openInvoices?.count || 0} open {Number(summary.openInvoices?.count) === 1 ? 'invoice' : 'invoices'}</MetaText>
          </Card>
          {financialRows.map((row) => (
            <Card data-panel key={row.label} className="min-w-0 p-4">
              <p className="flex items-baseline gap-2 text-[13px] font-semibold">
                {row.href ? <Link className="inline-link" href={row.href}>{row.label}</Link> : row.label}
                <MetaText>{row.goalProgress === null ? 'No goal' : `${row.goalProgress}% of goal`}</MetaText>
              </p>
              <p className="text-2xl font-semibold tabular-nums">{formatMoney(row.revenue)}</p>
              <Properties className="max-w-56">
                {row.runRate != null && <Property label="Projected"><span className="block text-end tabular-nums">{formatMoney(row.runRate)}</span></Property>}
                <Property label="Expenses"><span className="block text-end tabular-nums">{formatMoney(row.expenses)}</span></Property>
                <Property label="Net"><span className={`block text-end tabular-nums ${row.net < 0 ? 'amount-negative' : 'amount-positive'}`}>{formatMoney(row.net)}</span></Property>
              </Properties>
            </Card>
          ))}
        </div>
      </section>

      <section className="chart-section">
        <div className="section-heading">
          <h2>Trailing 5 months</h2>
        </div>
        <ColumnChart
          label="Revenue, expenses, and goals for the trailing 5 months"
          data={trailingFinances}
          stacked
          format="currency"
          bars={financeBars}
          outlines={goalOutlines}
        />
      </section>

      <section>
        <div className="section-heading">
          <h2>Recent invoices</h2>
          <Link className="inline-link section-note" href="/invoices">All invoices</Link>
        </div>
        <ResourcePage
          hideHeading
          data={recentInvoices}
          error={summaryResult.error}
          count={recentInvoices.length}
          columns={[
            { key: 'id', label: 'Invoice', render: (invoice) => <Link className="table-link" href={`/invoices/${invoice.id}`}>{invoice.display_id || invoice.display_id_number || invoice.id}</Link> },
            { key: 'client', label: 'Client', render: (invoice) => invoice.client_name || `Client ${invoice.client_id || emptyValue}` },
            { key: 'date', label: 'Date', className: 'date-cell', render: (invoice) => formatTableDate(invoice.date) },
            { key: 'status', label: 'Status', render: (invoice) => <StatusBadge status={invoiceDisplayStatus(invoice)} /> },
            { key: 'cost', label: 'Amount', className: 'numeric-cell', render: (invoice) => formatMoney(invoice.cost ?? invoice.total, invoice.currency) },
            { key: 'actions', label: 'Actions', render: (invoice) => <InvoiceActions invoice={invoice} compact /> }
          ]}
        />
      </section>
    </>
  );
}
