import { invoiceAmount, invoiceDate, roundMoney, sum, yearExpenses, yearIncome } from './finance.js';

// The lines of IRS Schedule C (Form 1040), 2026, that a vendor's category files an expense under. A category that is not
// listed (Software, Web Service, Business Service, Education, Other, blank) is an "Other expense" on line 27b, which
// TurboTax takes as a description and an amount each.
const stripeCategory = 'Stripe fees';
const expenseLines = [
  { line: '8', label: 'Advertising', categories: ['Advertising', 'Marketing'] },
  // "Transporation" is how the category is stored.
  { line: '9', label: 'Car and truck expenses', categories: ['Transporation', 'Transportation'] },
  { line: '10', label: 'Commissions and fees', categories: [stripeCategory] },
  { line: '11', label: 'Contract labor', categories: ['Contractor', 'Contractors'] },
  { line: '15', label: 'Insurance', categories: ['Insurance'] },
  { line: '17', label: 'Legal and professional services', categories: ['Legal and Professional', 'Professional Services'] },
  { line: '18', label: 'Office expense', categories: ['Office'] },
  { line: '22', label: 'Supplies', categories: ['Supplies'] },
  { line: '23', label: 'Taxes and licenses', categories: ['Taxes and Licenses'] },
  { line: '24a', label: 'Travel', categories: ['Travel'] },
  { line: '24b', label: 'Deductible meals', categories: ['Meals and Entertainment', 'Meals'], deductible: 0.5 },
  { line: '25', label: 'Utilities', categories: ['Utilities'] }
];
// Last on the form, so last here.
const otherLine = { line: '27b', label: 'Other expenses' };
const lineByCategory = new Map(expenseLines.flatMap((entry) => entry.categories.map((category) => [category, entry])));

// A year's cash-basis Schedule C figures through `asOf`: invoices by the day they were paid, and business expenses that
// are not planned. Personal-account expenses are left out, and so is Charity, which is not a business expense there.
// `stripe` adds what clients paid toward processing to the receipts, Stripe's fees to the expenses, and refunds on line 2.
export function scheduleC(year, { invoices, expenses, vendors }, asOf, stripe = null) {
  const invoiced = sum(yearIncome(year, invoices).filter((invoice) => invoiceDate(invoice) <= asOf).map(invoiceAmount));
  const processingFees = (stripe?.processingFeeCents || 0) / 100;
  const grossReceipts = sum([invoiced, processingFees]);
  const returns = (stripe?.refundCents || 0) / 100;
  const categoryByVendor = new Map(vendors.map((vendor) => [Number(vendor.id), vendor.category]));
  const costs = new Map();
  const excluded = { Personal: [], Charity: [] };
  for (const expense of yearExpenses(year, expenses)) {
    if (expense.date > asOf) continue;
    const category = categoryByVendor.get(Number(expense.vendor_id)) || 'Uncategorized';
    const cost = Number(expense.cost || 0);
    if (expense.account === 'Personal') excluded.Personal.push(cost);
    else if (category === 'Charity') excluded.Charity.push(cost);
    else {
      if (!costs.has(category)) costs.set(category, []);
      costs.get(category).push(cost);
    }
  }
  if (stripe?.feeCents) costs.set(stripeCategory, [stripe.feeCents / 100]);
  const categories = Array.from(costs.keys()).sort((left, right) => left.localeCompare(right));
  const lines = [...expenseLines, otherLine].map((entry) => {
    const rows = categories.filter((category) => (lineByCategory.get(category) || otherLine) === entry).map((category) => {
      const spent = sum(costs.get(category));
      return { category, spent, amount: roundMoney(spent * (entry.deductible ?? 1)) };
    });
    return {
      line: entry.line, label: entry.label,
      spent: sum(rows.map((row) => row.spent)), amount: sum(rows.map((row) => row.amount)), categories: rows
    };
  }).filter((row) => row.categories.length);
  const totalExpenses = sum(lines.map((row) => row.amount));
  return {
    year,
    asOf,
    gross_receipts: grossReceipts,
    processing_fees: processingFees,
    returns,
    lines,
    total_expenses: totalExpenses,
    net_profit: roundMoney(grossReceipts - returns - totalExpenses),
    excluded: Object.entries(excluded).filter(([, amounts]) => amounts.length)
      .map(([reason, amounts]) => ({ reason, amount: sum(amounts) }))
  };
}

export function scheduleCRows(report) {
  return [
    ['1', 'Gross receipts', null, report.gross_receipts],
    ...(report.returns ? [['2', 'Returns and allowances', null, report.returns]] : []),
    ...report.lines.flatMap((row) => row.categories.map((category) => [row.line, row.label, category.category, category.amount])),
    ['28', 'Total expenses', null, report.total_expenses],
    ['29', 'Tentative profit or loss', null, report.net_profit]
  ];
}
