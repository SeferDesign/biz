import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { DetailGrid, ResourcePage } from '../../../../components/ResourcePage.js';
import Notice from '../../../../components/Notice.js';
import ResourceActions from '../../../../components/ResourceActions.js';
import ColumnChart from '../../../../components/charts/ColumnChart.js';
import DonutChart from '../../../../components/charts/DonutChart.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeading, Hairline } from '@seferdesign/ui';
import { chartColors, financeBars, goalOutlines } from '../../../../components/charts/theme.js';
import { emptyValue, browserApiBaseUrl, formatMoney, formatTableDate, parsePage } from '../../../../lib/api.js';
import { getApiData } from '../../../../lib/api-server.js';
import {
  annualRunRate, calendarMonths, monthlyFinances, monthlyRunRate, onOrBefore, quarterlyTaxes, totalsByCategory
} from '../../../../lib/chart-data.js';

export const metadata = { title: 'Year Details' };

export default async function YearDetailPage({ params, searchParams }) {
  const { id } = await params;
  const query = await searchParams;
  const [yearResult, incomeResult, expenseResult, vendorResult, scheduleResult] = await Promise.all([
    getApiData(`/years/${encodeURIComponent(id)}`),
    getApiData(`/years/${encodeURIComponent(id)}/income`),
    getApiData(`/years/${encodeURIComponent(id)}/expenses`),
    getApiData('/vendors'),
    getApiData(`/years/${encodeURIComponent(id)}/schedule-c`)
  ]);
  if (yearResult.status === 404) notFound();
  if (yearResult.error) {
    return <Notice title="Year unavailable">{yearResult.error}</Notice>;
  }

  const year = yearResult.data;
  if (String(id) !== String(year.year)) {
    const canonicalQuery = new URLSearchParams(Object.entries(query || {}).flatMap(([key, value]) => (
      value == null ? [] : (Array.isArray(value) ? value : [value]).map((entry) => [key, String(entry)])
    )));
    redirect(`/years/${year.year}${canonicalQuery.size ? `?${canonicalQuery}` : ''}`);
  }
  const invoices = incomeResult.data?.invoices || [];
  const expenses = expenseResult.data?.expenses || [];
  const monthlyData = monthlyFinances(calendarMonths(Number(year.year)), { invoices, expenses, years: [year] });
  const monthlyGoal = Number(year.goal_year) > 0 ? Number(year.goal_year) / 12 : null;
  const now = new Date(year.asOf);
  const income = year.income_to_date;
  const runRate = monthlyRunRate(income, Number(year.year), now);
  const projectedIncome = Number(year.year) === now.getUTCFullYear()
    ? annualRunRate(income, Number(year.year), now)
    : null;
  const quarters = quarterlyTaxes(monthlyData, year.taxrate);
  const schedule = scheduleResult.data;
  const scheduleRows = schedule ? [
    { id: '1', label: 'Gross receipts', amount: schedule.gross_receipts },
    ...schedule.lines.map((row) => ({
      id: row.line,
      label: row.line === '24b' ? `${row.label} (50%)` : row.label,
      // TurboTax asks for each "Other expense" separately.
      categories: row.line === '27b' ? row.categories : [],
      amount: row.amount
    })),
    { id: '28', label: 'Total expenses', amount: schedule.total_expenses },
    { id: '29', label: 'Tentative profit or loss', amount: schedule.net_profit }
  ] : [];
  const expensesToDate = onOrBefore(expenses, (expense) => expense.date);
  const expenseCategories = totalsByCategory(expensesToDate, vendorResult.data || []);
  const expenseMonths = monthlyFinances(calendarMonths(Number(year.year)), { expenses: expensesToDate });
  const expenseRunRate = monthlyRunRate(expensesToDate.reduce((total, expense) => total + Number(expense.cost || 0), 0), Number(year.year));
  const incomePageQuery = new URLSearchParams();
  const expensePageQuery = new URLSearchParams();
  if (query?.expense_page) incomePageQuery.set('expense_page', String(query.expense_page));
  if (query?.income_page) expensePageQuery.set('income_page', String(query.income_page));
  const incomePageHref = `/years/${year.year}${incomePageQuery.size ? `?${incomePageQuery}` : ''}`;
  const expensePageHref = `/years/${year.year}${expensePageQuery.size ? `?${expensePageQuery}` : ''}`;
  return (
    <>
      <PageHeading title={year.year} description="Annual income, expenses, and tax estimate.">
        <ResourceActions editHref={`/years/${year.year}/edit`} deleteEndpoint={`${browserApiBaseUrl}/years/${year.id}`} returnTo="/years" label="year" />
      </PageHeading>
      <DetailGrid items={[
        ['Paid income', formatMoney(year.income_total)],
        ['Expenses', formatMoney(year.expenses_total)],
        ['Net income', formatMoney(year.net_income)],
        ...(projectedIncome == null ? [] : [['Projected run rate', formatMoney(projectedIncome)]]),
        ['Tax rate', `${(Number(year.taxrate || 0) * 100).toFixed(1)}%`],
        ['Estimated tax', formatMoney(year.tax_owed)],
        ['Annual goal', formatMoney(year.goal_year)]
      ]} />
      <section className="detail-section">
        <div className="section-heading">
          <h2>Monthly</h2>
          <span className="section-note">Average is the monthly revenue run rate from income collected to date</span>
        </div>
        <ColumnChart
          label={`Monthly revenue, expenses, and goals for ${year.year}`}
          data={monthlyData}
          stacked
          format="currency"
          maxBarSize={48}
          bars={financeBars}
          outlines={goalOutlines}
          lines={[
            { value: monthlyGoal, label: 'GOAL', color: chartColors.goal, dashed: true },
            { value: runRate, label: 'AVERAGE', color: chartColors.revenue }
          ]}
        />
      </section>
      <section className="detail-section">
        <div className="section-heading"><h2>Quarterly tax estimates</h2></div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {quarters.map((quarter) => (
            <Card className="h-full" key={quarter.quarter}>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Quarter {quarter.quarter}</CardTitle>
                <CardDescription>{quarter.firstMonth} - {quarter.lastMonth}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Hairline />
                <dl className="space-y-3 text-sm">
                  <div className="flex items-baseline justify-between gap-4">
                    <dt className="text-muted-foreground">Income</dt>
                    <dd className="m-0 font-medium tabular-nums">{formatMoney(quarter.income)}</dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-4">
                    <dt className="text-muted-foreground">Tax estimate</dt>
                    <dd className="m-0 font-medium tabular-nums">{formatMoney(quarter.taxEstimate)}</dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-4">
                    <dt className="text-muted-foreground">Payment estimate*</dt>
                    <dd className="m-0 font-semibold tabular-nums">{formatMoney(quarter.paymentEstimate)}</dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">* Based on IRS estimated-tax payment periods: January - March, April - May, June - August, September - December.</p>
      </section>
      <section className="detail-section">
        <div className="section-heading">
          <h2>Schedule C</h2>
          <span className="section-note">
            To date
            {schedule?.excluded.map((entry) => ` · ${formatMoney(entry.amount)} ${entry.reason} left out`)}
            {' · '}<a className="inline-link" href={`${browserApiBaseUrl}/years/${year.id}/schedule-c/csv`} download>Download CSV</a>
          </span>
        </div>
        {scheduleResult.error ? <Notice>{scheduleResult.error}</Notice> : (
          <ResourcePage
            hideHeading
            data={scheduleRows}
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
        )}
      </section>
      <div className="chart-columns detail-section">
        <section>
          <div className="section-heading"><h2>Expenses by category</h2><span className="section-note">To date</span></div>
          {expenseCategories.length ? (
            <DonutChart label={`Expenses by category for ${year.year}`} data={expenseCategories} format="currency" />
          ) : <p className="section-note">No expenses to date.</p>}
        </section>
        <section>
          <div className="section-heading"><h2>Expenses by month</h2><span className="section-note">To date; average is the monthly run rate</span></div>
          <ColumnChart
            label={`Expenses by month for ${year.year}`}
            data={expenseMonths}
            format="currency"
            maxBarSize={32}
            bars={[{ key: 'expenses', label: 'Expenses', color: chartColors.expenses }]}
            lines={[{ value: expenseRunRate, label: 'AVERAGE', color: chartColors.revenue }]}
          />
        </section>
      </div>
      {!incomeResult.error && (
        <section className="detail-section">
          <div className="section-heading"><h2>Paid invoices by client</h2></div>
          {incomeResult.data.clients.length ? (
            <ResourcePage
              hideHeading
              data={incomeResult.data.clients}
              columns={[
                { key: 'name', label: 'Client', render: (client) => <Link className="table-link" href={`/clients/${client.id}`}>{client.name}</Link> },
                { key: 'invoice_count', label: 'Invoices paid', className: 'numeric-cell' },
                { key: 'total', label: 'Total paid', className: 'numeric-cell', render: (client) => formatMoney(client.total) }
              ]}
            />
          ) : <p className="section-note">No client invoices were paid this year.</p>}
        </section>
      )}
      <section className="detail-section">
        <div className="section-heading">
          <h2>Paid invoices</h2>
          <span className="section-note">
            {incomeResult.data?.total != null ? formatMoney(incomeResult.data.total) : emptyValue}
            {' · '}<a className="inline-link" href={`${browserApiBaseUrl}/years/${year.id}/income/csv`} download>Download CSV</a>
          </span>
        </div>
        {incomeResult.error ? <Notice>{incomeResult.error}</Notice> : (
          <ResourcePage
            hideHeading
            data={invoices}
            pageHref={incomePageHref}
            pageParam="income_page"
            page={parsePage(query?.income_page)}
            columns={[
              { key: 'id', label: 'Invoice', render: (invoice) => <Link className="table-link" href={`/invoices/${invoice.id}`}>{invoice.display_id || invoice.display_id_number || invoice.id}</Link> },
              { key: 'date', label: 'Payment date', className: 'date-cell', render: (invoice) => formatTableDate(invoice.paiddate || invoice.date) },
              { key: 'description', label: 'Description' },
              { key: 'cost', label: 'Amount', className: 'numeric-cell', render: (invoice) => formatMoney(invoice.cost ?? invoice.total, invoice.currency) }
            ]}
          />
        )}
      </section>
      <section className="detail-section">
        <div className="section-heading">
          <h2>Expenses</h2>
          <span className="section-note">
            {expenseResult.data?.total != null ? formatMoney(expenseResult.data.total) : emptyValue}
            {' · '}<a className="inline-link" href={`${browserApiBaseUrl}/years/${year.id}/expenses/csv`} download>Download CSV</a>
          </span>
        </div>
        {expenseResult.error ? <Notice>{expenseResult.error}</Notice> : (
          <ResourcePage
            hideHeading
            data={expenses}
            pageHref={expensePageHref}
            pageParam="expense_page"
            page={parsePage(query?.expense_page)}
            columns={[
              { key: 'date', label: 'Date', className: 'date-cell', render: (expense) => formatTableDate(expense.date) },
              { key: 'name', label: 'Expense' },
              { key: 'account', label: 'Account' },
              { key: 'cost', label: 'Cost', className: 'numeric-cell', render: (expense) => formatMoney(expense.cost) }
            ]}
          />
        )}
      </section>
    </>
  );
}
