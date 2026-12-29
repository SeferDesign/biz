import { Router } from 'express';
import { sendCsv } from '../shared/csv.js';
import { withoutLinkToken } from '../shared/public-views.js';
import { findYear, invoiceAmount, invoiceDate, sum, yearExpenses, yearIncome } from '../shared/finance.js';
import { scheduleC, scheduleCRows } from '../shared/schedule-c.js';
import { matchStripePayments, taxChecklist } from '../shared/tax-checklist.js';
import { stripeYear } from '../../payments/stripe-year.js';
import { isFiniteNumber, parseId } from '../shared/validation.js';
import { withInvoiceDisplayIds } from '@seferbiz/company';
import { historyFields, writeHistory } from '../shared/history.js';
import { businessDate } from '../../date.js';

function validateYearInput(input, { partial = false } = {}) {
  if (!partial || input.year !== undefined) {
    if (!Number.isInteger(Number(input.year)) || Number(input.year) < 1900 || Number(input.year) > 9999) {
      return 'Year must be a four-digit calendar year';
    }
  }
  if (input.taxrate !== undefined && (!isFiniteNumber(input.taxrate) || Number(input.taxrate) < 0 || Number(input.taxrate) > 1)) {
    return 'Tax rate must be between 0 and 1';
  }
  if (input.goal_year !== undefined && (!isFiniteNumber(input.goal_year) || Number(input.goal_year) < 0)) {
    return 'Annual goal must be a non-negative number';
  }
  if (input.goals_months !== undefined
    && (!Array.isArray(input.goals_months)
      || input.goals_months.length !== 12
      || input.goals_months.some((goal) => !isFiniteNumber(goal) || Number(goal) < 0))) {
    return 'Monthly goals must contain 12 non-negative numbers';
  }
  return null;
}

export default function yearsRouter(store, { stripe = null } = {}) {
  const router = Router();

  router.get('/years', async (req, res) => {
    const snapshot = await store.getSnapshot({
      years: true, invoices: ['date', 'paiddate', 'paid', 'status', 'cost'],
      expenses: ['date', 'cost', 'is_planned']
    });
    return res.json(snapshot.years
      .map((year) => ({
        ...year,
        expenses_total: sum(yearExpenses(year.year, snapshot.expenses).map((expense) => expense.cost)),
        income_total: sum(yearIncome(year.year, snapshot.invoices).map(invoiceAmount))
      }))
      .sort((left, right) => right.year - left.year));
  });

  // The strongest paid-income periods across all years: the top months, quarters and years by income received
  // (invoices are counted in the month they were paid).
  router.get('/years/best', async (req, res) => {
    const snapshot = await store.getSnapshot({ years: ['id', 'year'], invoices: ['paiddate', 'paid', 'status', 'cost'] });
    const incomeByPeriod = new Map();
    for (const invoice of snapshot.invoices) {
      if (!(invoice.paid === true || invoice.status === 'paid') || !invoice.paiddate) continue;
      const [year, month] = String(invoice.paiddate).slice(0, 10).split('-').map(Number);
      if (!year || !month) continue;
      const amount = invoiceAmount(invoice);
      for (const key of [`month:${year}:${month}`, `quarter:${year}:${Math.ceil(month / 3)}`, `year:${year}`]) {
        incomeByPeriod.set(key, (incomeByPeriod.get(key) || 0) + amount);
      }
    }
    const income = (key) => Math.round((incomeByPeriod.get(key) || 0) * 100) / 100;
    const top = (rows, count) => rows.sort((left, right) => right.income - left.income).slice(0, count);
    const years = snapshot.years;
    return res.json({
      months: top(years.flatMap(({ year }) => Array.from({ length: 12 }, (_, index) => (
        { year, month: index + 1, income: income(`month:${year}:${index + 1}`) }))), 8),
      quarters: top(years.flatMap(({ year }) => [1, 2, 3, 4].map((quarter) => (
        { year, quarter, income: income(`quarter:${year}:${quarter}`) }))), 8),
      years: top(years.map(({ year }) => ({ year, income: income(`year:${year}`) })), 4)
    });
  });

  router.get('/years/new', (req, res) => {
    res.json({ year: { year: new Date().getUTCFullYear(), taxrate: 0, goal_year: 0, goals_months: Array(12).fill(0) } });
  });

  router.post('/years', async (req, res) => {
    const input = {
      ...req.body,
      taxrate: req.body?.taxrate ?? 0,
      goal_year: req.body?.goal_year ?? 0,
      goals_months: req.body?.goals_months ?? Array(12).fill(0)
    };
    const error = validateYearInput(input);
    if (error) return res.status(400).json({ error });
    try {
      const year = await store.createYear(input);
      await writeHistory(store, req, { entityType: 'year', entityId: year.id, action: 'created', after: year, fields: historyFields.year });
      return res.status(201).json(year);
    } catch (cause) {
      if (cause.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That year already exists' });
      throw cause;
    }
  });

  router.get('/years/:id/income', async (req, res) => {
    const snapshot = await store.getSnapshot({ years: ['id', 'year'], clients: ['id', 'name'], invoices: true });
    const year = findYear(req.params.id, snapshot.years);
    if (!year) return res.status(404).json({ error: 'Year not found' });
    const clientsById = new Map(snapshot.clients.map((client) => [Number(client.id), client]));
    const records = yearIncome(year.year, snapshot.invoices)
      .map((invoice) => withoutLinkToken(withInvoiceDisplayIds(invoice, clientsById.get(Number(invoice.client_id))?.name)));
    const amountsByClient = new Map();
    for (const invoice of records) {
      const client = clientsById.get(Number(invoice.client_id));
      if (!client) continue;
      if (!amountsByClient.has(client)) amountsByClient.set(client, []);
      amountsByClient.get(client).push(invoiceAmount(invoice));
    }
    const clients = Array.from(amountsByClient, ([client, amounts]) => ({
      ...client,
      invoice_count: amounts.length,
      total: sum(amounts)
    })).sort((left, right) => right.total - left.total || left.name.localeCompare(right.name) || left.id - right.id);
    return res.json({ year: year.year, invoices: records, total: sum(records.map(invoiceAmount)), clients });
  });

  router.get('/years/:id/expenses', async (req, res) => {
    const snapshot = await store.getSnapshot({ years: ['id', 'year'], expenses: true });
    const year = findYear(req.params.id, snapshot.years);
    if (!year) return res.status(404).json({ error: 'Year not found' });
    const records = yearExpenses(year.year, snapshot.expenses);
    return res.json({ year: year.year, expenses: records, total: sum(records.map((expense) => expense.cost)) });
  });

  router.get('/years/:id/income/csv', async (req, res) => {
    const snapshot = await store.getSnapshot({
      years: ['id', 'year'], clients: ['id', 'name'],
      invoices: ['id', 'client_id', 'date', 'paiddate', 'paid', 'status', 'cost', 'paymenttype', 'description']
    });
    const year = findYear(req.params.id, snapshot.years);
    if (!year) return res.status(404).json({ error: 'Year not found' });
    const clients = new Map(snapshot.clients.map((client) => [client.id, client]));
    const rows = yearIncome(year.year, snapshot.invoices)
      .sort((left, right) => String(invoiceDate(left)).localeCompare(String(invoiceDate(right))) || left.id - right.id)
      .map((invoice) => [
        invoiceDate(invoice),
        clients.get(invoice.client_id)?.name,
        invoiceAmount(invoice),
        invoice.paymenttype,
        invoice.description
      ]);
    return sendCsv(res, `${year.year}paidinvoices.csv`, ['Paid Date', 'Client', 'Amount', 'Payment Type', 'Description'], rows);
  });

  router.get('/years/:id/expenses/csv', async (req, res) => {
    const snapshot = await store.getSnapshot({
      years: ['id', 'year'], vendors: ['id', 'name', 'category'],
      expenses: ['id', 'vendor_id', 'date', 'name', 'account', 'cost', 'notes', 'is_planned']
    });
    const year = findYear(req.params.id, snapshot.years);
    if (!year) return res.status(404).json({ error: 'Year not found' });
    const vendors = new Map(snapshot.vendors.map((vendor) => [vendor.id, vendor]));
    const today = businessDate();
    const rows = yearExpenses(year.year, snapshot.expenses)
      .filter((expense) => expense.date <= today)
      .sort((left, right) => left.date.localeCompare(right.date) || left.id - right.id)
      .map((expense) => {
        const vendor = vendors.get(expense.vendor_id);
        return [expense.date, expense.name, vendor?.name, vendor?.category, expense.account, Number(expense.cost || 0), expense.notes || null];
      });
    return sendCsv(res, `${year.year}expenses.csv`, ['Date', 'Item', 'Vendor', 'Category', 'Account', 'Cost', 'Description'], rows);
  });

  // Stripe's side of the year. `status` says whether the figures include it: a failed read must not pass for no fees.
  const stripeFigures = async (year, invoices) => {
    if (!stripe) return { status: 'off' };
    try {
      const totals = await stripeYear(stripe, year);
      return { status: 'ok', ...totals, ...matchStripePayments(totals.payments, invoices) };
    } catch (error) {
      console.error(`Stripe figures for ${year} could not be read:`, error.message);
      return { status: 'unavailable' };
    }
  };

  const scheduleCReport = async (id) => {
    const snapshot = await store.getSnapshot({
      years: ['id', 'year'], vendors: ['id', 'name', 'category'],
      invoices: ['id', 'date', 'paiddate', 'paid', 'status', 'cost', 'currency'],
      expenses: ['id', 'name', 'vendor_id', 'date', 'account', 'cost', 'is_planned']
    });
    const year = findYear(id, snapshot.years);
    if (!year) return null;
    const asOf = businessDate();
    const figures = await stripeFigures(year.year, snapshot.invoices);
    const ok = figures.status === 'ok';
    return {
      ...scheduleC(year.year, snapshot, asOf, ok ? figures : null),
      // `charges` is the gross figure to hold against a 1099-K.
      stripe: ok
        ? { status: 'ok', charges: figures.chargeCents / 100, fees: figures.feeCents / 100, refunds: figures.refundCents / 100 }
        : { status: figures.status },
      checklist: taxChecklist(year.year, snapshot, asOf, ok ? figures : null)
    };
  };

  router.get('/years/:id/schedule-c', async (req, res) => {
    const report = await scheduleCReport(req.params.id);
    if (!report) return res.status(404).json({ error: 'Year not found' });
    return res.json(report);
  });

  router.get('/years/:id/schedule-c/csv', async (req, res) => {
    const report = await scheduleCReport(req.params.id);
    if (!report) return res.status(404).json({ error: 'Year not found' });
    return sendCsv(res, `${report.year}schedulec.csv`, ['Line', 'Description', 'Category', 'Amount'], scheduleCRows(report));
  });

  router.get('/years/:id/edit', async (req, res) => {
    const years = (await store.getSnapshot({ years: true })).years;
    const year = findYear(req.params.id, years);
    if (!year) return res.status(404).json({ error: 'Year not found' });
    return res.json({ year });
  });

  router.patch('/years/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Year id must be a positive integer' });
    if (!Object.keys(req.body || {}).length) return res.status(400).json({ error: 'At least one year field is required' });
    const error = validateYearInput(req.body, { partial: true });
    if (error) return res.status(400).json({ error });
    try {
      const current = await store.getYear(id);
      const before = current ? structuredClone(current) : null;
      const year = await store.updateYear(id, req.body);
      if (!year) return res.status(404).json({ error: 'Year not found' });
      await writeHistory(store, req, { entityType: 'year', entityId: id, action: 'updated', before, after: year, fields: historyFields.year });
      return res.json(year);
    } catch (cause) {
      if (cause.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That year already exists' });
      throw cause;
    }
  });

  router.put('/years/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Year id must be a positive integer' });
    const input = {
      ...req.body,
      taxrate: req.body?.taxrate ?? 0,
      goal_year: req.body?.goal_year ?? 0,
      goals_months: req.body?.goals_months ?? Array(12).fill(0)
    };
    const error = validateYearInput(input);
    if (error) return res.status(400).json({ error });
    try {
      const current = await store.getYear(id);
      const before = current ? structuredClone(current) : null;
      const year = await store.updateYear(id, input);
      if (!year) return res.status(404).json({ error: 'Year not found' });
      await writeHistory(store, req, { entityType: 'year', entityId: id, action: 'updated', before, after: year, fields: historyFields.year });
      return res.json(year);
    } catch (cause) {
      if (cause.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That year already exists' });
      throw cause;
    }
  });

  router.delete('/years/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Year id must be a positive integer' });
    const before = await store.getYear(id);
    if (!before || !await store.deleteYear(id)) return res.status(404).json({ error: 'Year not found' });
    await writeHistory(store, req, { entityType: 'year', entityId: id, action: 'deleted', before, fields: historyFields.year });
    return res.sendStatus(204);
  });

  router.get('/years/:id', async (req, res) => {
    const snapshot = await store.getSnapshot({
      years: true, invoices: ['date', 'paiddate', 'paid', 'status', 'cost'],
      expenses: ['date', 'cost', 'is_planned']
    });
    const year = findYear(req.params.id, snapshot.years);
    if (!year) return res.status(404).json({ error: 'Year not found' });
    const asOf = businessDate();
    const paidInvoices = yearIncome(year.year, snapshot.invoices);
    const income = sum(paidInvoices.map(invoiceAmount));
    const expenseTotal = sum(yearExpenses(year.year, snapshot.expenses).map((expense) => expense.cost));
    return res.json({
      ...year,
      asOf,
      income_total: income,
      income_to_date: sum(paidInvoices.filter((invoice) => invoiceDate(invoice) <= asOf).map(invoiceAmount)),
      expenses_total: expenseTotal,
      net_income: income - expenseTotal,
      tax_owed: income * year.taxrate
    });
  });

  return router;
}
