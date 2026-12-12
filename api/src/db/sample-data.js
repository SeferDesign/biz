// Placeholder data used by the database seed. Every name, address, and email is
// fictional (example domains), and amounts come from a fixed-seed generator so
// the numbers vary from invoice to invoice but are identical on every run.

import { createHash } from 'node:crypto';
import { businessDate, businessTime } from '../date.js';
import { recurringDate } from '../recurring/schedule.js';
import { isRunDue, nextInvoiceRunDate } from '../recurring/invoice-schedule.js';
import { expandInvoiceTemplate } from '../recurring/invoice-template.js';

const HISTORY_MONTHS = 36;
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
  { id: 1, name: 'Lambda Cloud Hosting', category: 'Web Service' },
  { id: 2, name: 'Mu Software Suite', category: 'Software' },
  { id: 3, name: 'Nu Coworking', category: 'Office' },
  { id: 4, name: 'Xi Internet Provider', category: 'Business Service' },
  { id: 5, name: 'Omicron Professional Association', category: 'Education' },
  { id: 6, name: 'Pi Hardware Store', category: 'Equipment' },
  { id: 7, name: 'Rho Travel Co.', category: 'Travel' },
  { id: 8, name: 'Sigma Bookkeeping Services', category: 'Professional Services' },
  { id: 9, name: 'Tau Legal Partners', category: 'Professional Services' },
  { id: 10, name: 'Upsilon Insurance Group', category: 'Insurance' },
  { id: 11, name: 'Phi Ad Network', category: 'Marketing' },
  { id: 12, name: 'Chi Print Shop', category: 'Printing' },
  { id: 13, name: 'Psi Catering Co.', category: 'Meals' },
  { id: 14, name: 'Omega Mobile Carrier', category: 'Business Service' },
  { id: 15, name: 'Digamma Freelance Collective', category: 'Contractors' }
];

const client = (id, parent_id, name, contact, slug, city, state, zipcode, payment, rate, terms, extra = {}) => ({
  id, parent_id, name, people: [{ name: contact, email: `billing@${slug}.example`, include_on_invoices: true }], site_url: `https://${slug}.example`, address1: extra.address1 ?? `${100 + id * 37} Sample Avenue`,
  address2: extra.address2 ?? null, city, state, zipcode,
  preferred_paymenttype: payment, currentrate: rate * AMOUNT_SCALE, payment_terms: terms
});

export const sampleClients = [
  {
    id: 1, parent_id: null, name: 'Alpha Holdings',
    site_url: 'https://alpha-holdings.example', address1: '100 Placeholder Plaza', address2: 'Suite 200',
    city: 'Springfield', state: 'IL', zipcode: '62701', people: [{ name: 'Jordan Example', email: 'accounting@alpha-holdings.example', include_on_invoices: true }],
    preferred_paymenttype: 'ACH', currentrate: 120 * AMOUNT_SCALE, payment_terms: 'Net 30',
    // On a monthly retainer, so time logged for them is unbillable.
    time_billable: false
  },
  {
    id: 2, parent_id: 1, name: 'Beta Labs',
    site_url: 'https://labs.alpha-holdings.example', address1: '100 Placeholder Plaza', address2: 'Suite 410',
    city: 'Springfield', state: 'IL', zipcode: '62701', people: [{ name: 'Casey Sample', email: 'labs-billing@alpha-holdings.example', include_on_invoices: true }],
    preferred_paymenttype: 'ACH', currentrate: 120 * AMOUNT_SCALE, payment_terms: 'Net 30'
  },
  {
    id: 3, parent_id: null, name: 'Gamma Partners',
    site_url: 'https://gamma-partners.example', address1: '250 Sample Street', address2: null,
    city: 'Portland', state: 'OR', zipcode: '97201', people: [{ name: 'Riley Demo', email: 'ap@gamma-partners.example', include_on_invoices: true }],
    preferred_paymenttype: 'Zelle', currentrate: 95 * AMOUNT_SCALE, payment_terms: 'Net 15'
  },
  {
    id: 4, parent_id: null, name: 'Delta Studio Co.',
    site_url: 'https://delta-studio.example', address1: '42 Demo Lane', address2: null,
    city: 'Austin', state: 'TX', zipcode: '78701', people: [{ name: 'Taylor Test', email: 'billing@delta-studio.example', include_on_invoices: true }],
    preferred_paymenttype: 'Credit Card', currentrate: 85 * AMOUNT_SCALE, payment_terms: 'Net 15'
  },
  {
    id: 5, parent_id: null, name: 'Epsilon Industries',
    site_url: 'https://epsilon-industries.example', address1: '900 Example Boulevard', address2: null,
    city: 'Denver', state: 'CO', zipcode: '80202', people: [{ name: 'Morgan Doe', email: 'payables@epsilon-industries.example', include_on_invoices: true }],
    preferred_paymenttype: 'Check', currentrate: 140 * AMOUNT_SCALE, payment_terms: 'Net 30'
  },
  client(6, null, 'Zeta Logistics', 'Avery Sample', 'zeta-logistics', 'Chicago', 'IL', '60601', 'ACH', 110, 'Net 30'),
  client(7, null, 'Eta Software', 'Quinn Demo', 'eta-software', 'Seattle', 'WA', '98101', 'ACH', 130, 'Net 30', { address2: 'Floor 8' }),
  client(8, null, 'Theta Health', 'Jamie Placeholder', 'theta-health', 'Boston', 'MA', '02108', 'Check', 125, 'Net 45'),
  client(9, null, 'Iota Foods', 'Reese Example', 'iota-foods', 'Minneapolis', 'MN', '55401', 'Credit Card', 90, 'Net 15'),
  client(10, null, 'Kappa Media', 'Skyler Test', 'kappa-media', 'Los Angeles', 'CA', '90012', 'Zelle', 75, 'Net 15')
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
const kappaJobs = ['Social media graphics pack', 'Campaign landing page tweaks', 'Newsletter template', 'Video thumbnails', 'Ad creative refresh'];

// Each profile decides, per month, whether to bill and what the lines are. Clients that are billed
// by a recurring rule (see recurringInvoiceDefinitions) only have profiles for their extra project work.
// startMonthsAgo/endMonthsAgo bound when the client was active; `perMonth` bills several times a month.
const billingProfiles = {
  2: { // Beta Labs: occasional project milestones
    day: 12, payDays: 31, payJitter: 12,
    describe: (lines) => lines[0].description,
    lines: (monthsAgo, rand, index) => {
      if (rand() > 0.6) return null;
      const lines = [fixedLine(labsMilestones[index % labsMilestones.length], roundTo(1500 + rand() * 2700, 25))];
      if (rand() > 0.6) lines.push(hourlyLine('Revisions', roundTo(5 + rand() * 9, 0.5), 120));
      return lines;
    }
  },
  3: { // Gamma Partners: a landing page or similar project every few months, on top of the maintenance rule
    day: 20, payDays: 13, payJitter: 9,
    describe: (lines) => lines[0].description,
    lines: (monthsAgo, rand) => {
      if (monthsAgo % 4 !== 0) return null;
      const lines = [fixedLine(rand() > 0.5 ? 'Landing page project' : 'Checkout flow improvements', roundTo(2500 + rand() * 3500, 50))];
      if (rand() > 0.65) lines.push(fixedLine('Domain and SSL renewal', rand() > 0.5 ? 180 : 240));
      return lines;
    }
  },
  4: { // Delta Studio Co.: irregular small jobs
    day: 18, payDays: 4, payJitter: 6, forceMonthsAgo: [2], stayUnpaidMonthsAgo: [2],
    describe: () => 'Illustration and layout work',
    lines: (monthsAgo, rand, index, forced) => {
      if (!forced && rand() > 0.6) return null;
      return rand() > 0.55
        ? [hourlyLine('Illustration and layout', roundTo(8 + rand() * 22, 0.5), 85)]
        : [fixedLine('Logo refresh package', roundTo(1200 + rand() * 1200, 25))];
    }
  },
  5: { // Epsilon Industries: large project phases every few months
    day: 9, payDays: 33, payJitter: 14,
    describe: (lines) => lines[0].description,
    lines: (monthsAgo, rand, index) => {
      if (monthsAgo % 3 !== 1) return null;
      const lines = [fixedLine(industryPhases[index % industryPhases.length], roundTo(4800 + rand() * 4200, 50))];
      if (rand() > 0.5) lines.push(hourlyLine('Strategy consultation', roundTo(6 + rand() * 10, 0.5), 140));
      return lines;
    }
  },
  6: { // Zeta Logistics: an add-on project every five months, beyond the support rule
    day: 14, payDays: 28, payJitter: 12, startMonthsAgo: 30,
    describe: (lines) => lines[0].description,
    lines: (monthsAgo, rand) => {
      if (monthsAgo % 5 !== 2) return null;
      return [fixedLine('Fleet dashboard integration', roundTo(3000 + rand() * 6000, 50))];
    }
  },
  7: { // Eta Software: custom reporting work twice a year
    day: 22, payDays: 24, payJitter: 10, startMonthsAgo: 26,
    describe: () => 'Custom reporting buildout',
    lines: (monthsAgo, rand) => {
      if (monthsAgo % 6 !== 3) return null;
      return [hourlyLine('Custom reporting buildout', roundTo(10 + rand() * 20, 0.5), 130)];
    }
  },
  9: { // Iota Foods: occasional hourly work
    day: 7, payDays: 12, payJitter: 8, startMonthsAgo: 14,
    describe: () => 'Packaging and web updates',
    lines: (monthsAgo, rand) => {
      if (rand() > 0.5) return null;
      return [hourlyLine('Packaging and web updates', roundTo(3 + rand() * 12, 0.25), 90)];
    }
  },
  10: { // Kappa Media: many small jobs every month
    day: 6, payDays: 9, payJitter: 7, startMonthsAgo: 24, stayUnpaidMonthsAgo: [3],
    perMonth: (rand) => 1 + Math.floor(rand() * 3),
    describe: (lines) => lines[0].description,
    lines: (monthsAgo, rand, index) => rand() > 0.5
      ? [hourlyLine('Design support', roundTo(2 + rand() * 7, 0.5), 75)]
      : [fixedLine(kappaJobs[index % kappaJobs.length], roundTo(150 + rand() * 550, 5))]
  }
};

// Recurring invoice rules as they would exist today. Past runs became real invoices; the rule
// state (next date, last run) is derived from the current date. `earlier` lists the line items
// used before `until` (a past rate change).
const recurringInvoiceDefinitions = [
  { key: 'alpha-retainer', name: 'Alpha Holdings retainer', client_id: 1, day_of_month: 26, delivery: 'send', startMonthsAgo: 35,
    payDays: 27, payJitter: 14, description: 'Monthly retainer for {current_month} {current_year}',
    line_items: [{ description: 'Monthly design retainer: {current_month}', total: 3750 * AMOUNT_SCALE }],
    earlier: { monthsAgo: 12, line_items: [{ description: 'Monthly design retainer: {current_month}', total: 3500 * AMOUNT_SCALE }] } },
  { key: 'gamma-maintenance', name: 'Gamma site maintenance', client_id: 3, day_of_month: 1, delivery: 'send', startMonthsAgo: 34,
    payDays: 13, payJitter: 9, description: 'Website maintenance for {last_month}',
    line_items: [{ description: 'Website maintenance and updates: {last_month}', hours: 24 }] },
  { key: 'zeta-support', name: 'Zeta support plan', client_id: 6, last_day: true, delivery: 'send', startMonthsAgo: 30,
    payDays: 28, payJitter: 12, description: 'Support plan for {current_month}',
    line_items: [{ description: 'Priority support plan: {current_month}', total: 1200 * AMOUNT_SCALE }] },
  { key: 'eta-analytics', name: 'Eta analytics subscription', client_id: 7, day_of_month: 15, delivery: 'send', startMonthsAgo: 26,
    payDays: 22, payJitter: 10, description: 'Analytics hosting for {current_month} {current_year}',
    line_items: [{ description: 'Analytics dashboard hosting: {current_month}', total: 450 * AMOUNT_SCALE },
      { description: 'Data refresh hours', hours: 3, rate: 120 }] },
  { key: 'theta-pilot', name: 'Theta pilot support (ended)', client_id: 8, day_of_month: 10, delivery: 'send', startMonthsAgo: 22,
    endMonthsAgo: 2, payDays: 41, payJitter: 14, description: 'Pilot program support for {current_month}',
    line_items: [{ description: 'Pilot program support: {current_month}', total: 2200 * AMOUNT_SCALE }] },
  { key: 'iota-site', name: 'Iota storefront care', client_id: 9, runsInDays: 4, delivery: 'draft', startMonthsAgo: 13,
    payDays: 12, payJitter: 8, description: 'Storefront care for {current_month}',
    line_items: [{ description: 'Storefront care and updates: {current_month}', total: 350 * AMOUNT_SCALE }] }
];

function buildRecurringInvoices(now, today, nowTime, cutoff, rand, clientsById) {
  const rules = [];
  const specs = [];
  for (const [index, def] of recurringInvoiceDefinitions.entries()) {
    const startDate = dateInMonth(now, def.startMonthsAgo, 1);
    const runDay = def.runsInDays != null ? new Date(`${addDays(today, def.runsInDays)}T00:00:00Z`).getUTCDate() : def.day_of_month;
    const rule = {
      id: index + 1, name: def.name, client_id: def.client_id, day_of_month: def.last_day ? null : runDay,
      last_day: Boolean(def.last_day), run_time: '09:00', delivery: def.delivery, currency: 'USD',
      description: def.description, line_items: JSON.stringify(def.line_items), start_date: startDate,
      end_date: def.endMonthsAgo != null ? dateInMonth(now, def.endMonthsAgo, 1) : null,
      next_date: null, active: true, last_run_date: null, last_invoice_id: null, last_error: null
    };
    const runs = [];
    let date = nextInvoiceRunDate(rule, rule.start_date, { inclusive: true });
    while (date && isRunDue(date, rule.run_time, today, nowTime)) {
      runs.push(date);
      date = nextInvoiceRunDate(rule, date);
    }
    rule.next_date = date;
    rule.active = Boolean(date);
    rule.last_run_date = runs.at(-1) ?? null;
    const owner = clientsById.get(def.client_id);
    for (const [runIndex, runDate] of runs.entries()) {
      const earlier = def.earlier && runDate < dateInMonth(now, def.earlier.monthsAgo, 1);
      const lines = (earlier ? def.earlier.line_items : def.line_items).map((item) => {
        const rate = item.rate != null ? item.rate * AMOUNT_SCALE : owner.currentrate;
        const hours = item.hours ?? null;
        return {
          description: expandInvoiceTemplate(item.description, runDate), hourly: hours !== null, hours,
          rate: hours !== null ? rate : null, total: hours !== null ? money(hours * rate) : money(item.total)
        };
      });
      const isLast = runIndex === runs.length - 1;
      // Draft-delivery rules leave their newest invoice for review until it has been around a while.
      const unsent = isLast && def.delivery === 'draft' && runDate >= addDays(today, -12);
      const delay = Math.max(2, Math.round(def.payDays + (rand() - 0.4) * def.payJitter));
      const paiddate = addDays(runDate, delay);
      const paid = !unsent && paiddate <= cutoff;
      specs.push({
        rule_key: def.key, client_id: def.client_id, date: runDate, paid, paiddate: paid ? paiddate : null,
        paymenttype: paid ? owner.preferred_paymenttype : null, status: paid ? 'paid' : unsent ? 'draft' : 'sent',
        description: expandInvoiceTemplate(def.description, runDate), lines
      });
    }
    rules.push({ rule, key: def.key });
  }
  return { rules, specs };
}

function buildInvoices(now, today, cutoff, rand, recurringSpecs) {
  const specs = [...recurringSpecs];
  const counters = {};
  for (let monthsAgo = HISTORY_MONTHS - 1; monthsAgo >= 0; monthsAgo -= 1) {
    for (const client of sampleClients) {
      const profile = billingProfiles[client.id];
      if (!profile) continue;
      if (profile.startMonthsAgo != null && monthsAgo > profile.startMonthsAgo) continue;
      if (profile.endMonthsAgo != null && monthsAgo < profile.endMonthsAgo) continue;
      const forced = profile.forceMonthsAgo?.includes(monthsAgo) ?? false;
      const count = profile.perMonth ? profile.perMonth(rand) : 1;
      for (let copy = 0; copy < count; copy += 1) {
        counters[client.id] = (counters[client.id] ?? 0);
        const lines = profile.lines(monthsAgo, rand, counters[client.id], forced);
        const day = profile.day + Math.round(rand() * 5) - 2 + copy * 9;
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
  }
  specs.push({
    client_id: 3, date: cutoff, paid: false, paiddate: null, paymenttype: null, status: 'draft',
    description: 'Website maintenance and updates', lines: [hourlyLine('Hourly work', 10, 95)]
  });
  // One-off invoices scheduled to be emailed later, on dates ranging from days to months ahead.
  const scheduled = [
    [2, 4, '09:00', 'Logo refresh package', [fixedLine('Logo refresh package', 2400)]],
    [9, 5, '08:30', 'Brand platform: launch phase', [fixedLine('Brand platform: launch phase', 5750), hourlyLine('Launch support', 12, 140)]],
    [30, 10, '10:00', 'Quarterly campaign assets', [fixedLine('Quarterly campaign assets', 925)]],
    [75, 2, '09:00', 'Research and discovery sprint', [fixedLine('Research and discovery sprint', 2100), hourlyLine('Stakeholder interviews', 8, 120)]],
    [160, 7, '13:00', 'Annual platform review', [hourlyLine('Annual platform review', 18, 130)]]
  ];
  for (const [daysAhead, clientId, time, description, lines] of scheduled) {
    const date = addDays(today, daysAhead);
    specs.push({
      client_id: clientId, date, paid: false, paiddate: null, paymenttype: null, status: 'draft',
      scheduled_date: date, scheduled_time: time, description, lines
    });
  }
  specs.sort((left, right) => left.date.localeCompare(right.date) || left.client_id - right.client_id);
  return specs;
}

// Rules as they exist today: past occurrences are real expenses, the next one is planned.
const recurringExpenseDefinitions = [
  { name: 'Cloud Hosting Usage', vendor_id: 1, cost: 250, interval_unit: 'month', interval_count: 1, startMonthsAgo: 35, day: 1 },
  { name: 'Design Software Subscription', vendor_id: 2, cost: 109.98, interval_unit: 'month', interval_count: 1, startMonthsAgo: 35, day: 7 },
  { name: 'Coworking Membership', vendor_id: 3, cost: 325, interval_unit: 'month', interval_count: 1, startMonthsAgo: 35, day: 1 },
  { name: 'Office Internet', vendor_id: 4, cost: 179.98, interval_unit: 'month', interval_count: 1, startMonthsAgo: 35, daysAhead: 7 },
  { name: 'Mobile Phone Plan', vendor_id: 14, cost: 95, interval_unit: 'month', interval_count: 1, startMonthsAgo: 34, day: 12 },
  { name: 'Quarterly Bookkeeping', vendor_id: 8, cost: 450, interval_unit: 'month', interval_count: 3, startMonthsAgo: 35, day: 20 },
  { name: 'Professional Membership', vendor_id: 5, cost: 480, interval_unit: 'year', interval_count: 1, startMonthsAgo: 33, day: 1 },
  { name: 'Business Insurance', vendor_id: 10, cost: 1850, interval_unit: 'year', interval_count: 1, startMonthsAgo: 30, day: 5 },
  { name: 'Contractor Retainer', vendor_id: 15, cost: 1200, interval_unit: 'week', interval_count: 2, startMonthsAgo: 14, day: 5 },
  { name: 'Legacy Project Tracker', vendor_id: 2, cost: 49, interval_unit: 'month', interval_count: 1, startMonthsAgo: 30, day: 18, endMonthsAgo: 8 }
];

function buildRecurringExpenses(now, today) {
  const rules = [];
  const expenses = [];
  for (const [index, def] of recurringExpenseDefinitions.entries()) {
    const day = def.daysAhead != null ? Math.min(new Date(`${addDays(today, def.daysAhead)}T00:00:00Z`).getUTCDate(), 28) : def.day;
    const startDate = dateInMonth(now, def.startMonthsAgo, day);
    const endDate = def.endMonthsAgo != null ? dateInMonth(now, def.endMonthsAgo, 28) : null;
    const rule = {
      id: index + 1, name: def.name, vendor_id: def.vendor_id, date: startDate, cost: def.cost,
      notes: 'Sample recurring expense.', account: 'Business', interval_unit: def.interval_unit,
      interval_count: def.interval_count, start_date: startDate, end_date: endDate, next_date: null, next_index: 0, active: true
    };
    for (let occurrence = 0; occurrence < 1000; occurrence += 1) {
      const date = recurringDate(startDate, def.interval_unit, def.interval_count, occurrence);
      if (endDate && date > endDate) {
        rule.active = false;
        rule.next_index = occurrence;
        break;
      }
      const expense = {
        name: def.name, vendor_id: def.vendor_id, date, cost: def.cost, notes: rule.notes, account: 'Business',
        is_planned: date > today, recurring_rule_id: rule.id
      };
      expenses.push(expense);
      if (date > today) {
        rule.next_date = date;
        rule.next_index = occurrence;
        break;
      }
    }
    rules.push(rule);
  }
  return { rules, expenses };
}

function buildExpenses(now, cutoff, rand) {
  const expenses = [];
  const add = (monthsAgo, day, vendor_id, name, cost) => {
    const date = dateInMonth(now, monthsAgo, day);
    if (date <= cutoff) {
      expenses.push({ name, vendor_id, date, cost: money(cost * AMOUNT_SCALE), notes: null, account: 'Business', is_planned: false, recurring_rule_id: null });
    }
  };
  const equipment = ['External monitor', 'Ergonomic keyboard', 'Laptop stand and dock', 'Tablet for design review', 'Desk chair'];
  const courses = ['Design conference ticket', 'Online accessibility course', 'Workshop registration'];
  const adCampaigns = ['Search ad campaign', 'Social ad campaign', 'Newsletter sponsorship'];
  const legal = ['Contract review', 'Trademark filing', 'Client agreement template'];
  let equipmentIndex = 0;
  let courseIndex = 0;
  for (let monthsAgo = HISTORY_MONTHS - 1; monthsAgo >= 0; monthsAgo -= 1) {
    if (rand() < 0.14) { add(monthsAgo, 9 + Math.floor(rand() * 14), 6, equipment[equipmentIndex % equipment.length], 180 + rand() * 1250); equipmentIndex += 1; }
    if (rand() < 0.28) add(monthsAgo, 10 + Math.floor(rand() * 15), 7, 'Client site visit travel', 120 + rand() * 660);
    if (rand() < 0.16) { add(monthsAgo, 8 + Math.floor(rand() * 16), 5, courses[courseIndex % courses.length], 149 + rand() * 750); courseIndex += 1; }
    if (rand() < 0.35) add(monthsAgo, 4 + Math.floor(rand() * 20), 11, adCampaigns[Math.floor(rand() * adCampaigns.length)], 150 + rand() * 1650);
    if (rand() < 0.08) add(monthsAgo, 6 + Math.floor(rand() * 18), 9, legal[Math.floor(rand() * legal.length)], 400 + rand() * 3100);
    if (rand() < 0.12) add(monthsAgo, 3 + Math.floor(rand() * 22), 12, 'Printed collateral', 40 + rand() * 360);
    if (rand() < 0.3) add(monthsAgo, 5 + Math.floor(rand() * 20), 2, 'One-off app purchase', 9 + rand() * 71);
    for (let meal = 0; meal < 3; meal += 1) {
      if (rand() < 0.4) add(monthsAgo, 2 + Math.floor(rand() * 26), 13, 'Client lunch', 25 + rand() * 155);
    }
    if (monthsAgo % 12 === 2) add(monthsAgo, 14, 8, 'Annual tax preparation', 1200 + rand() * 800);
  }
  add(30, 16, 6, 'Laptop', 1500);
  add(8, 21, 6, 'Laptop', 1650);
  return expenses;
}

function buildYears(now) {
  const year = now.getUTCFullYear();
  const goalsByOffset = {
    '-3': Array(12).fill(8500),
    '-2': Array(12).fill(10000),
    '-1': Array(12).fill(12000),
    0: [13000, 13000, 14000, 14000, 15000, 15000, 15000, 15000, 16000, 16000, 16000, 17000],
    1: Array(12).fill(16500)
  };
  return [-3, -2, -1, 0, 1].map((offset, index) => ({
    id: index + 1,
    year: year + offset,
    taxrate: 0.28,
    goal_year: goalsByOffset[offset].reduce((total, value) => total + value, 0) * AMOUNT_SCALE,
    goals_months: JSON.stringify(goalsByOffset[offset].map((value) => value * AMOUNT_SCALE))
  }));
}

const timeDescriptions = [
  'Design review', 'Homepage wireframes', 'Client call', 'Bug fixes', 'Content updates', 'Planning and estimates',
  'Code review', 'Deployment and QA', 'Email and project management', 'Responsive layout fixes',
  'Accessibility audit', 'Analytics setup', 'Newsletter template', 'Hosting and DNS changes'
];

// A stable, UUID-shaped id so reseeding yields the same entries (and the sync cursor never sees duplicates).
function sampleUuid(index) {
  const hex = createHash('sha1').update(`sample-time-entry-${index}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// About three months of weekday work across the given clients, busiest clients first. Entries for clients in
// unbillableClientIds (retainer clients) are unbillable; everyone else's are mostly billable. Entries older than a month
// are archived on that client's first invoice dated on or after the entry, when there is one. It has its own generator,
// so adding it did not change any other sample data.
export function buildTimeEntries(clock, clientIds, invoices = [], unbillableClientIds = [], seed = 435) {
  const today = businessDate(clock);
  const stored = clock.toISOString().slice(0, 23).replace('T', ' ');
  const rand = mulberry32(seed);
  const weights = clientIds.map((_, index) => 1 / (index + 1));
  const totalWeight = weights.reduce((total, weight) => total + weight, 0);
  const pickClient = () => {
    let target = rand() * totalWeight;
    return clientIds[weights.findIndex((weight) => (target -= weight) < 0)] ?? clientIds[0];
  };
  const archivedOn = (clientId, date) => invoices
    .filter((invoice) => invoice.client_id === clientId && String(invoice.date).slice(0, 10) >= date)
    .toSorted((left, right) => String(left.date).localeCompare(String(right.date)) || left.id - right.id)[0]?.id ?? null;
  const entries = [];
  for (let daysAgo = 90; daysAgo >= 0; daysAgo -= 1) {
    const date = addDays(today, -daysAgo);
    const weekend = [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
    if (rand() < (weekend ? 0.92 : 0.1)) continue;
    const count = 1 + Math.floor(rand() * 3);
    // Working hours, in quarter hours, earliest first so each day reads in order.
    const times = Array.from({ length: count }, () => 8 * 60 + 15 * Math.floor(rand() * 40)).sort((left, right) => left - right)
      .map((minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
    for (const time of times) {
      const clientId = pickClient();
      const minutes = Math.min(360, Math.max(15, roundTo(15 + rand() * 270, 15)));
      const description = timeDescriptions[Math.floor(rand() * timeDescriptions.length)];
      const billable = !unbillableClientIds.includes(clientId) && rand() < 0.85;
      entries.push({
        uuid: sampleUuid(entries.length), client_id: clientId, date, time, minutes, description, billable,
        invoice_id: daysAgo > 30 ? archivedOn(clientId, date) : null,
        updated_at: `${date} 17:00:00.000`, changed_at: stored
      });
    }
  }
  return entries;
}

export function buildSampleData(clock = new Date(), seed = 434) {
  // Work from the business-timezone calendar date, matching what the app treats as "today".
  const today = businessDate(clock);
  const nowTime = businessTime(clock);
  const now = new Date(`${today}T00:00:00Z`);
  const rand = mulberry32(seed);
  const cutoff = addDays(today, -1);
  const clientsById = new Map(sampleClients.map((item) => [item.id, item]));
  const recurringInvoices = buildRecurringInvoices(now, today, nowTime, cutoff, rand, clientsById);
  const invoiceSpecs = buildInvoices(now, today, cutoff, rand, recurringInvoices.specs);
  const invoices = [];
  const lines = [];
  const lastInvoiceByRule = {};
  for (const [index, spec] of invoiceSpecs.entries()) {
    const id = index + 1;
    const { lines: invoiceLines, rule_key: ruleKey, ...invoice } = spec;
    invoices.push({ id, ...invoice, cost: money(invoiceLines.reduce((total, line) => total + line.total, 0)) });
    if (ruleKey) lastInvoiceByRule[ruleKey] = id;
    for (const line of invoiceLines) {
      lines.push({ id: lines.length + 1, invoice_id: id, discount: false, ...line });
    }
  }
  const recurringInvoiceRules = recurringInvoices.rules.map(({ rule, key }) => {
    return { ...rule, last_invoice_id: lastInvoiceByRule[key] ?? null };
  });
  const recurringExpenses = buildRecurringExpenses(now, today);
  const expenses = [...buildExpenses(now, cutoff, rand), ...recurringExpenses.expenses]
    .sort((left, right) => left.date.localeCompare(right.date) || left.name.localeCompare(right.name))
    .map((expense, index) => ({ id: index + 1, ...expense }));
  return {
    years: buildYears(now), clients: sampleClients, vendors: sampleVendors, invoices, lines, expenses,
    recurringInvoiceRules, recurringExpenseRules: recurringExpenses.rules,
    timeEntries: buildTimeEntries(clock, sampleClients.map((item) => item.id), invoices,
      sampleClients.filter((item) => item.time_billable === false).map((item) => item.id))
  };
}
