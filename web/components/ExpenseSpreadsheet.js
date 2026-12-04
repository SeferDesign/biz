'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Check, CircleDot, Plus, Save } from 'lucide-react';
import { Spinner } from './ui/spinner.js';
import { Button } from './ui/button.js';
import { emptyValue, formatMoney } from '../lib/api.js';
import { expenseAccountOptions } from '../lib/record-fields.js';
import { recordsPerPage } from '../lib/api.js';
import Notice from './Notice.js';
import { DatePicker } from './ui/date-picker.js';
import { Combobox } from './ui/combobox.js';
import { StatusBadge } from './ResourcePage.js';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from './ui/empty.js';
import { getPaginationItems, Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from './ui/pagination.js';

const blankExpense = () => ({ name: '', vendor_id: '', date: '', cost: '', account: 'Business', notes: '' });

function hasDraftInput(expense) {
  return ['name', 'vendor_id', 'date', 'cost', 'notes']
    .some((field) => String(expense[field] ?? '').trim() !== '');
}

function editableExpense(expense) {
  return {
    ...expense,
    vendor_id: expense.vendor_id == null ? '' : String(expense.vendor_id),
    date: String(expense.date || '').slice(0, 10),
    cost: expense.cost == null ? '' : String(expense.cost),
    account: expense.account || '',
    notes: expense.notes || ''
  };
}

function apiExpense(expense) {
  return {
    name: expense.name.trim(),
    vendor_id: expense.vendor_id ? Number(expense.vendor_id) : null,
    date: expense.date,
    cost: Number(expense.cost),
    account: expense.account.trim() || null,
    notes: expense.notes.trim() || null
  };
}

async function requestExpenses(url, method, expenses) {
  const response = await fetch(url, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expenses })
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
  return body.expenses;
}

function SheetCell({ label, type = 'text', value, onChange, vendors, step }) {
  if (type === 'status') return value == null ? emptyValue : <StatusBadge status={value ? 'planned' : 'actual'} />;
  if (type === 'date') {
    return <DatePicker aria-label={label} label={label} value={value} onChange={onChange} compact className="spreadsheet-date-picker" />;
  }
  if (type === 'vendor') {
    return (
      <Combobox
        aria-label={label}
        size="sm"
        value={value}
        onValueChange={onChange}
        placeholder="No vendor"
        searchPlaceholder="Search vendors..."
        options={[{ value: '', label: 'No vendor' }, ...vendors.map((vendor) => ({ value: vendor.id, label: vendor.name }))]}
      />
    );
  }
  if (type === 'account') {
    return (
      <Combobox
        aria-label={label}
        size="sm"
        value={value}
        onValueChange={onChange}
        placeholder="No account"
        options={[{ value: '', label: 'No account' }, ...expenseAccountOptions]}
      />
    );
  }
  return <input aria-label={label} type={type} step={step} min={type === 'number' ? '0' : undefined} value={value} onChange={(event) => onChange(event.target.value)} />;
}

function ExpenseRow({ expense, vendors, label, onChange, showId = false, rowClassName = '' }) {
  const fields = [
    ['date', 'Date', 'date'],
    ['name', 'Expense', 'text'],
    ['vendor_id', 'Vendor', 'vendor'],
    ['account', 'Account', 'account'],
    ['cost', 'Cost', 'number'],
    ['is_planned', 'Status', 'status'],
    ['notes', 'Notes', 'text']
  ];

  return (
    <tr className={rowClassName}>
      {showId && <td className="sheet-id">{expense.id}</td>}
      {fields.map(([field, title, type]) => (
        <td key={field} className={field === 'cost' ? 'numeric-cell' : field === 'is_planned' ? 'status-cell' : undefined}>
          <SheetCell
            label={`${label} ${title}`}
            type={type}
            step={type === 'number' ? '0.01' : undefined}
            value={expense[field]}
            vendors={vendors}
            onChange={(value) => onChange(field, value)}
          />
        </td>
      ))}
    </tr>
  );
}

function SpreadsheetTable({ children, includeId = false, variant = 'existing' }) {
  return (
    <div className={`table-wrap spreadsheet-wrap spreadsheet-wrap-${variant}`}>
      <table className={`data-table spreadsheet-table${includeId ? ' spreadsheet-table-with-id' : ''}`}>
        <thead>
          <tr>
            {includeId && <th>ID</th>}
            <th>Date</th><th>Expense</th><th>Vendor</th><th>Account</th><th className="numeric-cell">Cost</th><th>Status</th><th>Notes</th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export default function ExpenseSpreadsheet({ initialExpenses, vendors, apiBaseUrl }) {
  const router = useRouter();
  const [expenses, setExpenses] = useState(() => initialExpenses.map(editableExpense));
  const [drafts, setDrafts] = useState(() => Array.from({ length: 3 }, blankExpense));
  const [page, setPage] = useState(1);
  const [dirtyIds, setDirtyIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const changedCount = dirtyIds.size;
  const draftCount = drafts.filter(hasDraftInput).length;
  const pageCount = Math.max(1, Math.ceil(expenses.length / recordsPerPage));
  const currentPage = Math.min(page, pageCount);
  const visibleExpenses = expenses.slice((currentPage - 1) * recordsPerPage, currentPage * recordsPerPage);

  function updateExisting(id, field, value) {
    setExpenses((current) => current.map((expense) => expense.id === id ? { ...expense, [field]: value } : expense));
    setDirtyIds((current) => new Set(current).add(id));
    setMessage('');
  }

  function updateDraft(index, field, value) {
    setDrafts((current) => current.map((expense, row) => row === index ? { ...expense, [field]: value } : expense));
    setMessage('');
  }

  async function saveChanges() {
    if (!changedCount) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const rows = expenses.filter((expense) => dirtyIds.has(expense.id));
      const saved = await requestExpenses(`${apiBaseUrl}/expenses/bulk`, 'PATCH', rows.map((expense) => ({ id: expense.id, ...apiExpense(expense) })));
      const savedById = new Map(saved.map((expense) => [expense.id, editableExpense(expense)]));
      setExpenses((current) => current.map((expense) => savedById.get(expense.id) || expense));
      setDirtyIds(new Set());
      setMessage(`Saved ${saved.length} expense${saved.length === 1 ? '' : 's'}.`);
      router.refresh();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function addExpenses() {
    const entered = drafts.filter(hasDraftInput);
    if (!entered.length) {
      setError('Enter at least one new expense row.');
      return;
    }
    const invalid = entered.find((expense) => !expense.name.trim() || !expense.vendor_id || !expense.date || expense.cost === '' || !Number.isFinite(Number(expense.cost)) || !expense.account);
    if (invalid) {
      setError('Each new row needs a vendor, date, expense name, account, and numeric cost.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const added = await requestExpenses(`${apiBaseUrl}/expenses/bulk`, 'POST', entered.map(apiExpense));
      const nextExpenses = [...expenses, ...added.map(editableExpense)].sort((left, right) => left.date.localeCompare(right.date) || left.name.localeCompare(right.name));
      setExpenses(nextExpenses);
      setPage(Math.max(1, Math.ceil(nextExpenses.length / recordsPerPage)));
      setDrafts(Array.from({ length: 3 }, blankExpense));
      setMessage(`Added ${added.length} expense${added.length === 1 ? '' : 's'}.`);
      router.refresh();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-heading sheet-heading">
        <div>
          <h1>Expense spreadsheet</h1>
          <p className="page-description">Edit existing expenses and add new records in batches.</p>
        </div>
        <div className="heading-actions sheet-heading-actions">
          <span className="sheet-count">{expenses.length} records</span>
          <Button aria-busy={busy} type="button" disabled={busy || !changedCount} onClick={saveChanges}>
            {busy ? <Spinner /> : <Save className="size-4" aria-hidden="true" />}
            {busy ? 'Saving...' : `Save changes${changedCount ? ` (${changedCount})` : ''}`}
          </Button>
        </div>
      </div>

      <div className={`sheet-state${changedCount ? ' is-dirty' : ''}`} role="status" aria-live="polite">
        {changedCount ? <CircleDot className="size-4" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />}
        <span>{changedCount ? `${changedCount} unsaved change${changedCount === 1 ? '' : 's'}` : message || 'All changes saved'}</span>
      </div>
      {error && <Notice className="sheet-notice" title="Could not save batch">{error}</Notice>}

      <section className="sheet-section">
        <div className="section-heading sheet-section-heading">
          <div>
            <h2>Existing expenses</h2>
            <p className="section-note">Edit rows, then save your changes together.</p>
          </div>
          <span className="section-note">{visibleExpenses.length} shown · {expenses.length} total</span>
        </div>
        {expenses.length ? (
          <SpreadsheetTable includeId variant="existing">
            {visibleExpenses.map((expense) => (
              <ExpenseRow
                key={expense.id}
                expense={expense}
                vendors={vendors}
                label={`Expense ${expense.id}`}
                showId
                rowClassName={dirtyIds.has(expense.id) ? 'is-dirty' : ''}
                onChange={(field, value) => updateExisting(expense.id, field, value)}
              />
            ))}
          </SpreadsheetTable>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No expenses</EmptyTitle>
              <EmptyDescription>Add new rows below to get started.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {pageCount > 1 && (
          <Pagination aria-label="Spreadsheet pagination">
            <PaginationContent>
              <PaginationItem>
                <PaginationPrevious
                  href="#"
                  aria-disabled={currentPage === 1}
                  tabIndex={currentPage === 1 ? -1 : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    if (currentPage > 1) setPage(currentPage - 1);
                  }}
                />
              </PaginationItem>
              {getPaginationItems(currentPage, pageCount).map((pageItem, index) => (
                <PaginationItem key={`${pageItem}-${index}`}>
                  {pageItem === 'ellipsis' ? (
                    <PaginationEllipsis />
                  ) : (
                    <PaginationLink
                      href="#"
                      isActive={pageItem === currentPage}
                      onClick={(event) => {
                        event.preventDefault();
                        setPage(pageItem);
                      }}
                    >
                      {pageItem}
                    </PaginationLink>
                  )}
                </PaginationItem>
              ))}
              <PaginationItem>
                <PaginationNext
                  href="#"
                  aria-disabled={currentPage === pageCount}
                  tabIndex={currentPage === pageCount ? -1 : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    if (currentPage < pageCount) setPage(currentPage + 1);
                  }}
                />
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        )}
      </section>

      <section className="sheet-section">
        <div className="section-heading sheet-section-heading">
          <div>
            <h2>Add expenses</h2>
            <p className="section-note">Enter rows below and add them together.</p>
          </div>
          <Button variant="outline" type="button" disabled={busy} onClick={() => setDrafts((current) => [...current, ...Array.from({ length: 5 }, blankExpense)])}><Plus className="size-4" aria-hidden="true" />Add 5 rows</Button>
        </div>
        <SpreadsheetTable variant="draft">
          {drafts.map((expense, index) => (
            <ExpenseRow
              key={index}
              expense={expense}
              vendors={vendors}
              label={`New expense row ${index + 1}`}
              rowClassName={hasDraftInput(expense) ? 'is-filled' : ''}
              onChange={(field, value) => updateDraft(index, field, value)}
            />
          ))}
        </SpreadsheetTable>
        <div className="sheet-add-action">
          <span className="section-note">{draftCount} filled row{draftCount === 1 ? '' : 's'}</span>
          <Button aria-busy={busy} type="button" disabled={busy || !draftCount} onClick={addExpenses}>{busy ? <Spinner /> : <Plus className="size-4" aria-hidden="true" />}{busy ? 'Saving...' : `Add expenses${draftCount ? ` (${draftCount})` : ''}`}</Button>
        </div>
      </section>
    </>
  );
}
