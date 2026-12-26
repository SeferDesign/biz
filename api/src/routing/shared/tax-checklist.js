import { paymentBreakdown, invoiceAmountCents } from '../../payments/stripe.js';
import { isPaid, sum, yearExpenses } from './finance.js';

const vagueCategories = new Set(['', 'Other', 'Business Service']);
// Costs of $2,500 or more in these are services or rent, not equipment to depreciate.
const serviceCategories = new Set([
  'Advertising', 'Marketing', 'Contractor', 'Contractors', 'Insurance', 'Legal and Professional', 'Professional Services',
  'Taxes and Licenses', 'Travel', 'Charity'
]);
const equipmentThreshold = 2500;
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const money = (cents) => cents / 100;

// How each successful Stripe charge lines up with Biz: what clients paid above their invoices (the processing fee), and
// the charges that need a look.
export function matchStripePayments(payments, invoices) {
  const invoiceById = new Map(invoices.map((invoice) => [Number(invoice.id), invoice]));
  const unmatched = [];
  const mismatched = [];
  const paidByInvoice = new Map();
  for (const payment of payments) {
    const invoice = invoiceById.get(payment.invoiceId);
    if (!invoice || !isPaid(invoice)) {
      unmatched.push(payment);
      continue;
    }
    paidByInvoice.set(invoice, (paidByInvoice.get(invoice) || 0) + payment.cents);
    if (['card', 'us_bank_account'].includes(payment.method) && paymentBreakdown(invoice, payment.method).total_cents !== payment.cents) {
      mismatched.push(payment);
    }
  }
  let processingFeeCents = 0;
  for (const [invoice, cents] of paidByInvoice) processingFeeCents += Math.max(0, cents - invoiceAmountCents(invoice));
  return { processingFeeCents, unmatched, mismatched };
}

// What to look over before copying the year's figures. Each group holds only what was found, and each item names the
// record to open.
export function taxChecklist(year, { expenses, vendors }, asOf, stripe) {
  const vendorById = new Map(vendors.map((vendor) => [Number(vendor.id), vendor]));
  const spent = yearExpenses(year, expenses)
    .filter((expense) => expense.date <= asOf && expense.account !== 'Personal')
    .sort((left, right) => left.date.localeCompare(right.date) || left.id - right.id);
  const byVendor = Map.groupBy(spent.filter((expense) => vendorById.has(Number(expense.vendor_id))), (expense) => Number(expense.vendor_id));
  const vendorItem = (id, detail, costs) => ({
    label: vendorById.get(id).name, detail, amount: sum(costs), record: { type: 'vendor', id }
  });
  const expenseItem = (expense, detail) => ({
    label: expense.name, detail, amount: Number(expense.cost || 0), record: { type: 'expense', id: expense.id }
  });

  const vague = [];
  const gaps = [];
  // Months that are over: all twelve once the year is.
  const monthsDone = asOf.startsWith(`${year}-`) ? Number(asOf.slice(5, 7)) - 1 : 12;
  for (const [id, rows] of byVendor) {
    const category = vendorById.get(id).category || '';
    if (vagueCategories.has(category)) vague.push(vendorItem(id, category || 'No category', rows.map((row) => row.cost)));
    // A vendor billed in at least six months and missing only one or two looks like a subscription with a hole in it.
    const months = new Set(rows.map((row) => Number(row.date.slice(5, 7))));
    const first = Math.min(...months);
    const missing = monthNames.map((_, index) => index + 1).filter((month) => month > first && month <= monthsDone && !months.has(month));
    if (months.size >= 6 && missing.length && missing.length <= 2) {
      gaps.push(vendorItem(id, `Nothing in ${missing.map((month) => monthNames[month - 1]).join(', ')}`, rows.map((row) => row.cost)));
    }
  }

  const duplicates = Array.from(Map.groupBy(spent, (expense) => `${expense.vendor_id}|${expense.date}|${Number(expense.cost)}`).values())
    .filter((rows) => rows.length > 1)
    .map((rows) => expenseItem(rows.at(-1), `${rows.length} on ${rows[0].date}`));
  const charge = (payment) => ({
    label: payment.invoiceId ? `Invoice ${payment.invoiceId}` : payment.id, detail: payment.date, amount: money(payment.cents),
    record: payment.invoiceId ? { type: 'invoice', id: payment.invoiceId } : null
  });
  const stripeExpenses = stripe?.feeCents
    ? spent.filter((expense) => /\bstripe\b/i.test(`${expense.name} ${vendorById.get(Number(expense.vendor_id))?.name ?? ''}`))
    : [];

  return [
    { key: 'categories', title: 'Vendors to categorize', items: vague },
    { key: 'vendors', title: 'Expenses without a vendor', items: spent.filter((expense) => !vendorById.has(Number(expense.vendor_id))).map((expense) => expenseItem(expense, expense.date)) },
    { key: 'duplicates', title: 'Possible duplicates', items: duplicates },
    { key: 'gaps', title: 'Missing months', items: gaps },
    {
      key: 'equipment', title: 'Large purchases that may need depreciation',
      items: spent.filter((expense) => Number(expense.cost) >= equipmentThreshold
        && !serviceCategories.has(vendorById.get(Number(expense.vendor_id))?.category)).map((expense) => expenseItem(expense, expense.date))
    },
    { key: 'stripe_expenses', title: 'Stripe fees entered as expenses (counted twice)', items: stripeExpenses.map((expense) => expenseItem(expense, expense.date)) },
    { key: 'stripe_unmatched', title: 'Stripe charges without a paid invoice (not in gross receipts)', items: (stripe?.unmatched || []).map(charge) },
    { key: 'stripe_mismatched', title: 'Stripe charges that differ from their invoice', items: (stripe?.mismatched || []).map(charge) }
  ].filter((group) => group.items.length);
}
