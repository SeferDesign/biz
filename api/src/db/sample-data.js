// Placeholder data used by the database seed. Every name, address, and email is
// fictional (example domains), and amounts come from a fixed-seed generator so
// the numbers vary from invoice to invoice but are identical on every run.

import { businessDate } from '../date.js';

const HISTORY_MONTHS = 24;
// Multiplies every dollar amount (rates, fees, expenses, goals) without changing their shape.
const AMOUNT_SCALE = 2;

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const roundTo = (value, step) => Math.round(value / step) * step;
const money = (value) => Number(value.toFixed(2));

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDate(date);
}

function dateInMonth(now, monthsAgo, day) {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(Math.max(day, 1), lastDay));
  return isoDate(first);
}

export const sampleVendors = [
  { id: 1, name: 'Example Cloud Hosting', category: 'Web Service' },
  { id: 2, name: 'Sample Software Suite', category: 'Software' },
  { id: 3, name: 'Placeholder Coworking', category: 'Office' },
  { id: 4, name: 'Demo Internet Provider', category: 'Business Service' },
  { id: 5, name: 'Example Professional Association', category: 'Education' },
  { id: 6, name: 'Sample Hardware Store', category: 'Equipment' },
  { id: 7, name: 'Demo Travel Co.', category: 'Travel' },
  { id: 8, name: 'Sample Bookkeeping Services', category: 'Professional Services' }
];

export const sampleClients = [
  {
    id: 1, parent_id: null, name: 'Acme Holdings', contact: 'Jordan Example',
    site_url: 'https://acme-holdings.example', address1: '100 Placeholder Plaza', address2: 'Suite 200',
    city: 'Springfield', state: 'IL', zipcode: '62701', email_accounting: 'accounting@acme-holdings.example',
    preferred_paymenttype: 'ACH', currentrate: 120 * AMOUNT_SCALE, payment_terms: 'Net 30'
  },
  {
    id: 2, parent_id: 1, name: 'Acme Labs', contact: 'Casey Sample',
    site_url: 'https://labs.acme-holdings.example', address1: '100 Placeholder Plaza', address2: 'Suite 410',
    city: 'Springfield', state: 'IL', zipcode: '62701', email_accounting: 'labs-billing@acme-holdings.example',
    preferred_paymenttype: 'ACH', currentrate: 120 * AMOUNT_SCALE, payment_terms: 'Net 30'
  },
  {
    id: 3, parent_id: null, name: 'Globex Partners', contact: 'Riley Demo',
    site_url: 'https://globex-partners.example', address1: '250 Sample Street', address2: null,
    city: 'Portland', state: 'OR', zipcode: '97201', email_accounting: 'ap@globex-partners.example',
    preferred_paymenttype: 'Zelle', currentrate: 95 * AMOUNT_SCALE, payment_terms: 'Net 15'
  },
  {
    id: 4, parent_id: null, name: 'Sample Studio Co.', contact: 'Taylor Test',
    site_url: 'https://sample-studio.example', address1: '42 Demo Lane', address2: null,
    city: 'Austin', state: 'TX', zipcode: '78701', email_accounting: 'billing@sample-studio.example',
    preferred_paymenttype: 'Credit Card', currentrate: 85 * AMOUNT_SCALE, payment_terms: 'Net 15'
  },
  {
    id: 5, parent_id: null, name: 'Placeholder Industries', contact: 'Morgan Doe',
    site_url: 'https://placeholder-industries.example', address1: '900 Example Boulevard', address2: null,
    city: 'Denver', state: 'CO', zipcode: '80202', email_accounting: 'payables@placeholder-industries.example',
    preferred_paymenttype: 'Check', currentrate: 140 * AMOUNT_SCALE, payment_terms: 'Net 30'
  }
];

const hourlyLine = (description, hours, baseRate) => {
  const rate = baseRate * AMOUNT_SCALE;
  return { description, hourly: true, hours, rate, total: money(hours * rate) };
};
const fixedLine = (description, total) => ({
  description, hourly: false, hours: null, rate: null, total: money(total * AMOUNT_SCALE)
});

const labsMilestones = [
  'Prototype design milestone', 'Research and discovery sprint', 'Dashboard UI milestone',
  'Usability testing round', 'Design system buildout'
];
const industryPhases = [
  'Brand platform: strategy phase', 'Brand platform: identity phase',
  'Website redesign: design phase', 'Website redesign: build phase'
];

// Each profile decides, per month, whether to bill and what the lines are.
const billingProfiles = {
  1: { // Acme Holdings: monthly retainer plus a varying amount of extra hours
    day: 26, payDays: 27, payJitter: 14,
    describe: () => 'Monthly retainer and development support',
    lines: (monthsAgo, rand) => {
      const lines = [fixedLine('Monthly design retainer', monthsAgo < 12 ? 3750 : 3500)];
      if (rand() > 0.3) lines.push(hourlyLine('Additional development hours', roundTo(4 + rand() * 28, 0.5), 120));
      return lines;
    }
  },
  2: { // Acme Labs: occasional project milestones
    day: 12, payDays: 31, payJitter: 12,
    describe: (lines) => lines[0].description,
    lines: (monthsAgo, rand, index) => {
      if (rand() > 0.6) return null;
      const lines = [fixedLine(labsMilestones[index % labsMilestones.length], roundTo(1500 + rand() * 2700, 25))];
      if (rand() > 0.6) lines.push(hourlyLine('Revisions', roundTo(5 + rand() * 9, 0.5), 120));
      return lines;
    }
  },
  3: { // Globex Partners: hourly maintenance most months
    day: 5, payDays: 13, payJitter: 9,
    describe: () => 'Website maintenance and updates',
    lines: (monthsAgo, rand) => {
      if (rand() > 0.9) return null;
      const lines = [hourlyLine('Website maintenance and updates', roundTo(20 + rand() * 40, 0.25), 95)];
      if (rand() > 0.65) lines.push(fixedLine('Domain and SSL renewal', rand() > 0.5 ? 180 : 240));
      return lines;
    }
  },
  4: { // Sample Studio Co.: irregular small jobs
    day: 18, payDays: 4, payJitter: 6, forceMonthsAgo: [2], stayUnpaidMonthsAgo: [2],
    describe: () => 'Illustration and layout work',
    lines: (monthsAgo, rand, index, forced) => {
      if (!forced && rand() > 0.6) return null;
      return rand() > 0.55
        ? [hourlyLine('Illustration and layout', roundTo(8 + rand() * 22, 0.5), 85)]
        : [fixedLine('Logo refresh package', roundTo(1200 + rand() * 1200, 25))];
    }
  },
  5: { // Placeholder Industries: large project phases every few months
    day: 9, payDays: 33, payJitter: 14,
    describe: (lines) => lines[0].description,
    lines: (monthsAgo, rand, index) => {
      if (monthsAgo % 3 !== 1) return null;
      const lines = [fixedLine(industryPhases[index % industryPhases.length], roundTo(4800 + rand() * 4200, 50))];
      if (rand() > 0.5) lines.push(hourlyLine('Strategy consultation', roundTo(6 + rand() * 10, 0.5), 140));
      return lines;
    }
  }
};

function buildInvoices(now, cutoff, rand) {
  const specs = [];
  const counters = {};
  for (let monthsAgo = HISTORY_MONTHS - 1; monthsAgo >= 0; monthsAgo -= 1) {
    for (const client of sampleClients) {
      const profile = billingProfiles[client.id];
      const forced = profile.forceMonthsAgo?.includes(monthsAgo) ?? false;
      counters[client.id] = (counters[client.id] ?? 0);
      const lines = profile.lines(monthsAgo, rand, counters[client.id], forced);
      const day = profile.day + Math.round(rand() * 5) - 2;
      const delay = Math.max(2, Math.round(profile.payDays + (rand() - 0.4) * profile.payJitter));
      if (!lines) continue;
      counters[client.id] += 1;
      const date = dateInMonth(now, monthsAgo, day);
      if (date > cutoff) continue;
      const paiddate = addDays(date, delay);
      const paid = paiddate <= cutoff && !profile.stayUnpaidMonthsAgo?.includes(monthsAgo);
      specs.push({
        client_id: client.id, date, paid, paiddate: paid ? paiddate : null,
        paymenttype: paid ? client.preferred_paymenttype : null,
        status: paid ? 'paid' : 'sent', description: profile.describe(lines), lines
      });
    }
  }
  specs.push({
    client_id: 3, date: cutoff, paid: false, paiddate: null, paymenttype: null, status: 'draft',
    description: 'Website maintenance and updates', lines: [hourlyLine('Hourly work', 10, 95)]
  });
  specs.sort((left, right) => left.date.localeCompare(right.date) || left.client_id - right.client_id);
  return specs;
}

function buildExpenses(now, cutoff, rand) {
  const expenses = [];
  const add = (monthsAgo, day, vendor_id, name, cost) => {
    const date = dateInMonth(now, monthsAgo, day);
    if (date <= cutoff) expenses.push({ name, vendor_id, date, cost: money(cost * AMOUNT_SCALE), notes: null, account: 'Business' });
  };
  const equipment = ['External monitor', 'Ergonomic keyboard', 'Laptop stand and dock', 'Tablet for design review', 'Desk chair'];
  const courses = ['Design conference ticket', 'Online accessibility course', 'Workshop registration'];
  let equipmentIndex = 0;
  let courseIndex = 0;
  for (let monthsAgo = HISTORY_MONTHS - 1; monthsAgo >= 0; monthsAgo -= 1) {
    add(monthsAgo, 3, 1, 'Cloud hosting usage', 95 + rand() * 150 + (HISTORY_MONTHS - monthsAgo) * 1.8);
    add(monthsAgo, 7, 2, 'Design software subscription', 54.99);
    add(monthsAgo, 1, 3, 'Coworking membership', 325);
    add(monthsAgo, 15, 4, 'Office internet', 89.99);
    if (monthsAgo % 3 === 1) add(monthsAgo, 20, 8, 'Quarterly bookkeeping', 380 + rand() * 140);
    if (monthsAgo % 12 === 9) add(monthsAgo, 11, 5, 'Professional membership', 240);
    if (rand() < 0.14) { add(monthsAgo, 9 + Math.floor(rand() * 14), 6, equipment[equipmentIndex % equipment.length], 180 + rand() * 1250); equipmentIndex += 1; }
    if (rand() < 0.28) add(monthsAgo, 10 + Math.floor(rand() * 15), 7, 'Client site visit travel', 120 + rand() * 660);
    if (rand() < 0.16) { add(monthsAgo, 8 + Math.floor(rand() * 16), 5, courses[courseIndex % courses.length], 149 + rand() * 750); courseIndex += 1; }
  }
  expenses.sort((left, right) => left.date.localeCompare(right.date));
  return expenses;
}

function buildYears(now) {
  const year = now.getUTCFullYear();
  const currentGoals = [13000, 13000, 14000, 14000, 15000, 15000, 15000, 15000, 16000, 16000, 16000, 17000];
  const goalsByYear = [
    Array(12).fill(12000),
    currentGoals,
    Array(12).fill(16500)
  ];
  return [-1, 0, 1].map((offset, index) => ({
    id: offset + 2,
    year: year + offset,
    taxrate: 0.28,
    goal_year: goalsByYear[index].reduce((total, value) => total + value, 0) * AMOUNT_SCALE,
    goals_months: JSON.stringify(goalsByYear[index].map((value) => value * AMOUNT_SCALE))
  }));
}

export function buildSampleData(clock = new Date(), seed = 434) {
  // Work from the business-timezone calendar date, matching what the app treats as "today".
  const today = businessDate(clock);
  const now = new Date(`${today}T00:00:00Z`);
  const rand = mulberry32(seed);
  const cutoff = addDays(today, -1);
  const invoiceSpecs = buildInvoices(now, cutoff, rand);
  const invoices = [];
  const lines = [];
  for (const [index, spec] of invoiceSpecs.entries()) {
    const id = index + 1;
    const { lines: invoiceLines, ...invoice } = spec;
    invoices.push({ id, ...invoice, cost: money(invoiceLines.reduce((total, line) => total + line.total, 0)) });
    for (const line of invoiceLines) {
      lines.push({ id: lines.length + 1, invoice_id: id, discount: false, ...line });
    }
  }
  const expenses = buildExpenses(now, cutoff, rand).map((expense, index) => ({ id: index + 1, ...expense }));
  return { years: buildYears(now), clients: sampleClients, vendors: sampleVendors, invoices, lines, expenses };
}
