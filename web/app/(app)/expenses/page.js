import Link from 'next/link';
import { ResourcePage, StatusBadge } from '../../../components/ResourcePage.js';
import { emptyValue, formatMoney, formatTableDate, parsePage } from '../../../lib/api.js';
import { getApiData } from '../../../lib/api-server.js';
import { Button } from '../../../components/ui/button.js';
import { ButtonGroup } from '../../../components/ui/button-group.js';

export const metadata = { title: 'Expenses' };

export default async function ExpensesPage({ searchParams }) {
  const params = await searchParams;
  const filter = ['inactive', 'future'].find((key) => params?.[key] === 'true');
  const page = parsePage(params?.page);
  const query = new URLSearchParams({ page: String(page) });
  if (filter) query.set(filter, 'true');
  const expenseResult = await getApiData(`/expenses?${query}`);

  return (
    <>
      <nav className="filter-row" aria-label="Expense date filter">
        <ButtonGroup aria-label="Expense filters">
          <Button asChild size="sm" variant={!filter ? 'default' : 'outline'}><Link href="/expenses" aria-current={!filter ? 'page' : undefined}>Recent</Link></Button>
          <Button asChild size="sm" variant={filter === 'inactive' ? 'default' : 'outline'}><Link href="/expenses?inactive=true" aria-current={filter === 'inactive' ? 'page' : undefined}>Past</Link></Button>
          <Button asChild size="sm" variant={filter === 'future' ? 'default' : 'outline'}><Link href="/expenses?future=true" aria-current={filter === 'future' ? 'page' : undefined}>Upcoming</Link></Button>
          <Button asChild size="sm" variant="outline"><Link href="/expenses/recurring">Recurring</Link></Button>
          <Button asChild size="sm" variant="outline"><Link href="/expenses/bulk">Spreadsheet</Link></Button>
        </ButtonGroup>
      </nav>
      <ResourcePage
        title="Expenses"
        data={expenseResult.data?.items}
        total={expenseResult.data?.total}
        error={expenseResult.error}
        countLabel="expenses"
        actionHref="/expenses/new"
        actionLabel="New expense"
        pageHref={filter ? `/expenses?${filter}=true` : '/expenses'}
        page={page}
        columns={[
          { key: 'date', label: 'Date', className: 'date-cell', render: (expense) => <Link className="table-link" href={`/expenses/${expense.id}`}>{formatTableDate(expense.date)}</Link> },
          { key: 'name', label: 'Expense' },
          { key: 'vendor', label: 'Vendor', render: (expense) => {
            return expense.vendor_name
              ? <Link className="table-link" href={`/vendors/${expense.vendor_id}`}>{expense.vendor_name}</Link>
              : emptyValue;
          } },
          { key: 'account', label: 'Account' },
          // Recent and Past only list actual expenses, so Status is only meaningful for Upcoming.
          ...(filter === 'future'
            ? [{ key: 'status', label: 'Status', render: (expense) => expense.is_planned ? <StatusBadge status="planned" /> : emptyValue }]
            : []),
          { key: 'cost', label: 'Cost', className: 'numeric-cell', render: (expense) => formatMoney(expense.cost) }
        ]}
      />
    </>
  );
}
