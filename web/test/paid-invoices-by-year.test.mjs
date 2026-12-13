import test from 'node:test';
import assert from 'node:assert/strict';
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';
const { paidInvoicesByYear } = await import('../lib/api.js');

test('paid invoices are grouped by paid year, newest first, with a grand total', () => {
  const { rows, total } = paidInvoicesByYear([
    { id: 1, status: 'paid', date: '2024-12-20', paiddate: '2025-01-03', cost: 100.1 },
    { id: 2, status: 'paid', date: '2025-02-01', paiddate: '2025-02-10', cost: 200.2 },
    { id: 3, status: 'paid', date: '2023-05-01', cost: 50 },
    { id: 4, status: 'sent', date: '2025-03-01', cost: 999 },
    { id: 5, status: 'draft', date: '2025-04-01', cost: 999 }
  ]);
  assert.deepEqual(rows, [
    { year: '2025', count: 2, amounts: [['USD', 300.3]] },
    { year: '2023', count: 1, amounts: [['USD', 50]] }
  ]);
  assert.deepEqual(total, { count: 3, amounts: [['USD', 350.3]] });
});

test('amounts in different currencies stay separate', () => {
  const { rows, total } = paidInvoicesByYear([
    { status: 'paid', paiddate: '2025-01-01', cost: 10, currency: 'USD' },
    { status: 'paid', paiddate: '2025-06-01', cost: 20, currency: 'EUR' }
  ]);
  assert.deepEqual(rows[0].amounts, [['EUR', 20], ['USD', 10]]);
  assert.deepEqual(total.amounts, [['EUR', 20], ['USD', 10]]);
});

test('no paid invoices gives no rows', () => {
  assert.deepEqual(paidInvoicesByYear([{ status: 'sent', date: '2025-01-01', cost: 5 }]).rows, []);
});
