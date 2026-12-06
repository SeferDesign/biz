import test from 'node:test';
import assert from 'node:assert/strict';
import { findYear, invoiceAmount, invoiceDate, isPaid, sum, yearExpenses, yearIncome } from '../src/routing/shared/finance.js';

test('sum adds money to the cent without floating point drift', () => {
  assert.equal(sum([0.1, 0.2]), 0.3);
  assert.equal(sum([19.99, 19.99, 19.99]), 59.97);
  assert.equal(sum([1.005]), 1.01);
  assert.equal(sum(['12.50', '7.25', null, undefined, '']), 19.75);
  assert.equal(sum([]), 0);
  assert.equal(sum([-10.1, 10.1]), 0);
  assert.equal(sum([1234567.89, 0.01]), 1234567.9);
});

test('an invoice counts on its paid date, falling back to its date', () => {
  assert.equal(invoiceDate({ date: '2025-12-28', paiddate: '2026-01-03' }), '2026-01-03');
  assert.equal(invoiceDate({ date: '2025-12-28', paiddate: null }), '2025-12-28');
  assert.equal(invoiceAmount({ cost: '250.5' }), 250.5);
  assert.equal(invoiceAmount({ total: 80 }), 80);
  assert.equal(invoiceAmount({ cost: 0, total: 80 }), 0);
  assert.equal(invoiceAmount({}), 0);
});

test('paid means the paid flag or the paid status', () => {
  assert.equal(isPaid({ paid: true }), true);
  assert.equal(isPaid({ status: 'paid' }), true);
  assert.equal(isPaid({ paid: false, status: 'sent' }), false);
  assert.equal(isPaid({ status: 'draft' }), false);
  assert.equal(isPaid({}), false);
});

test('year income is paid invoices by the year they were paid, with year boundaries exact', () => {
  const invoices = [
    { id: 1, date: '2025-12-31', paiddate: '2025-12-31', status: 'paid', cost: 100 },
    { id: 2, date: '2025-12-31', paiddate: '2026-01-01', status: 'paid', cost: 200 },
    { id: 3, date: '2026-01-01', paiddate: null, paid: true, cost: 300 },
    { id: 4, date: '2026-06-01', paiddate: '2026-06-02', status: 'sent', cost: 400 },
    { id: 5, date: '2026-12-31', paiddate: '2026-12-31', status: 'paid', cost: 500 },
    { id: 6, date: '2026-02-01', paiddate: null, status: 'paid', cost: 600 },
    { id: 7, date: null, paiddate: null, status: 'paid', cost: 700 }
  ];
  const ids = (year) => yearIncome(year, invoices).map((invoice) => invoice.id);
  assert.deepEqual(ids(2025), [1]);
  assert.deepEqual(ids(2026), [2, 3, 5, 6]);
  assert.deepEqual(ids(2027), []);
});

test('year expenses leave out planned expenses however the database reports the flag', () => {
  const expenses = [
    { id: 1, date: '2025-12-31', cost: 10, is_planned: false },
    { id: 2, date: '2026-01-01', cost: 20, is_planned: 0 },
    { id: 3, date: '2026-03-01', cost: 30, is_planned: true },
    { id: 4, date: '2026-03-02', cost: 40, is_planned: 1 },
    { id: 5, date: '2026-12-31', cost: 50 },
    { id: 6, date: '2027-01-01', cost: 60, is_planned: false }
  ];
  const ids = (year) => yearExpenses(year, expenses).map((expense) => expense.id);
  assert.deepEqual(ids(2025), [1]);
  assert.deepEqual(ids(2026), [2, 5]);
  assert.deepEqual(ids(2027), [6]);
  assert.equal(sum(yearExpenses(2026, expenses).map((expense) => expense.cost)), 70);
});

test('years are found by id or by calendar year', () => {
  const years = [{ id: 7, year: 2025 }, { id: 8, year: 2024 }];
  assert.equal(findYear('7', years).year, 2025);
  assert.equal(findYear(8, years).year, 2024);
  assert.equal(findYear('2024', years).id, 8);
  assert.equal(findYear(2025, years).id, 7);
  assert.equal(findYear('1999', years), undefined);
});
