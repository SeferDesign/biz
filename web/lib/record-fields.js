import { accountingEmailColumns } from './emails.js';
import { settingOn } from './time-settings.js';

export function clientFields(clients = [], currentClientId = null) {
  const main = 'Main info';
  const people = 'Key people';
  const payment = 'Payment terms';
  const time = 'Time options';
  const address = 'Address';
  return [
  { section: main, name: 'parent_id', label: 'Parent client', type: 'relation', options: clients
    .filter((client) => client.id !== currentClientId)
    .map((client) => ({ value: client.id, label: client.name })) },
  { section: main, name: 'name', label: 'Company name', required: true },
  { section: main, name: 'contact', label: 'Contact' },
  // One field for the three accounting email columns: the first is the billing email, then two additional ones.
  { section: main, name: 'accounting_emails', label: 'Accounting emails', type: 'emails', targets: accountingEmailColumns, wide: true, placeholder: 'billing@example.com, accounting@example.com',
    helpText: 'Up to three, separated by commas. The first is the billing email; the second and third are additional accounting emails.' },
  { section: main, name: 'site_url', label: 'Website', type: 'url' },
  { section: main, name: 'federalein', label: 'Federal EIN' },
  { section: people, name: 'key_people', label: 'Key people', type: 'people', wide: true, defaultValue: [],
    helpText: 'People at the client. Those included on invoice emails are copied (CC) on every invoice sent to this client.' },
  { section: payment, name: 'currentrate', label: 'Hourly rate', type: 'number', min: 0, step: '0.01' },
  { section: payment, name: 'payment_terms', label: 'Payment Terms', type: 'select', defaultValue: 'Net 15', options: ['Net 15', 'Net 30', 'Net 60', 'Net 90'].map((terms) => ({ value: terms, label: terms })) },
  { section: payment, name: 'preferred_paymenttype', label: 'Preferred payment method', type: 'select', options: ['Check', 'Credit Card', 'Zelle', 'PayPal', 'Stripe', 'ACH', 'Cryptocurrency', 'Cash', 'Venmo', 'Other'].map((method) => ({ value: method, label: method })) },
  { section: time, name: 'time_billable', label: 'Time is billable', type: 'checkbox', defaultValue: true, helpText: 'Time logged for this client is billable. Turn off for retainer clients.' },
  { section: time, name: 'archive_time_on_invoice', label: 'Archive time on invoices', type: 'checkbox', defaultValue: true, helpText: 'Archive this client\u2019s open time when an invoice is created' },
  { section: address, name: 'address1', label: 'Address line 1' },
  { section: address, name: 'address2', label: 'Address line 2' },
  { section: address, name: 'city', label: 'City' },
  { section: address, name: 'state', label: 'State / region' },
  { section: address, name: 'zipcode', label: 'Postal code' },
  { section: address, name: 'international', label: 'International client', type: 'checkbox' },
  { section: address, name: 'intinfo', label: 'International billing information', wide: true }
  ];
}

export const vendorFields = [
  { name: 'name', label: 'Vendor name', required: true },
  { name: 'category', label: 'Category', type: 'select', options: [
    'Software', 'Transporation', 'Web Service', 'Supplies', 'Business Service',
    'Travel', 'Contractor', 'Meals and Entertainment', 'Education', 'Charity', 'Other'
  ].map((category) => ({ value: category, label: category })) },
  { name: 'notes', label: 'Notes', type: 'textarea', wide: true }
];

export function invoiceFields(clients, { scheduling = false } = {}) {
  return [
    { name: 'client_id', label: 'Client', type: 'relation', required: true, wide: true, options: clients.map((client) => ({ value: client.id, label: client.name, rate: client.currentrate })) },
    // Line items are rendered right after the description.
    { name: 'description', label: 'Description', type: 'textarea', wide: true },
    { name: 'date', label: 'Issue date', type: 'date', required: true },
    ...(scheduling ? [{ name: 'scheduled_time', label: 'Send time (optional)', type: 'time', helpText: 'Required for a future date. A future date and time schedules the invoice to be emailed then.' }] : []),
    { name: 'cost', label: 'Amount', type: 'number', min: 0, step: '0.01', required: true },
    { name: 'currency', label: 'Currency', defaultValue: 'USD' },
    { name: 'status', label: 'Status', type: 'select', defaultValue: 'draft', options: [
      { value: 'draft', label: 'Draft' },
      { value: 'sent', label: 'Sent' },
      { value: 'paid', label: 'Paid' }
    ] },
    { name: 'paiddate', label: 'Paid date', type: 'date' },
    { name: 'paymenttype', label: 'Payment method' }
  ];
}

// followClientDefault (new entries): Billable starts as the chosen client's "Time is billable" setting and follows it
// when the client changes.
export function timeEntryFields(clients, { followClientDefault = false } = {}) {
  return [
    { name: 'client_id', label: 'Client', type: 'relation', required: true, wide: true, options: clients.map((client) => ({ value: client.id, label: client.name })) },
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'time', label: 'Time of day', type: 'time', helpText: 'Optional. When the work happened.' },
    { name: 'minutes', label: 'Time spent', type: 'duration', required: true, placeholder: '1h30m', helpText: 'Minutes (90), hours (1.5h), or both (1h30m). Up to 24 hours.' },
    { name: 'description', label: 'Description', type: 'textarea', wide: true },
    {
      name: 'billable', label: 'Billable', type: 'checkbox', defaultValue: true, helpText: 'Billable to the client',
      ...(followClientDefault ? {
        dependsOn: 'client_id',
        defaultsByValue: Object.fromEntries(clients.map((client) => [String(client.id), settingOn(client.time_billable)])),
        helpTextByValue: Object.fromEntries(clients.map((client) => [String(client.id), settingOn(client.time_billable)
          ? 'Billable to the client'
          : `Billable to the client (${client.name} is usually unbillable)`]))
      } : {})
    }
  ];
}

export const yearFields = [
  { name: 'year', label: 'Calendar Year', type: 'number', min: 1900, max: 9999, step: 1, required: true },
  { name: 'taxrate', label: 'Tax Rate', type: 'number', min: 0, max: 100, step: '0.1', multiplier: 100, helpText: 'Enter a percentage.' },
  { name: 'goal_year', label: 'Annual Goal', type: 'number', min: 0, step: '0.01' },
  { name: 'goals_months', label: 'Monthly Goals', type: 'months', wide: true }
];

export const expenseAccountOptions = ['Business', 'Personal'].map((account) => ({ value: account, label: account }));

export function expenseFields(vendors) {
  return [
    { name: 'name', label: 'Expense name', required: true },
    { name: 'vendor_id', label: 'Vendor', type: 'relation', required: true, options: vendors.map((vendor) => ({ value: vendor.id, label: vendor.name })) },
    { name: 'date', label: 'Date', type: 'date', required: true },
    { name: 'cost', label: 'Cost', type: 'number', min: 0, step: '0.01', required: true },
    { name: 'account', label: 'Account', type: 'select', required: true, defaultValue: 'Business', options: expenseAccountOptions },
    { name: 'notes', label: 'Notes', type: 'textarea', wide: true }
  ];
}

export function recurringExpenseFields(vendors) {
  return [
    { name: 'name', label: 'Expense name', required: true },
    { name: 'vendor_id', label: 'Vendor', type: 'relation', required: true, options: vendors.map((vendor) => ({ value: vendor.id, label: vendor.name })) },
    { name: 'cost', label: 'Cost', type: 'number', min: 0, step: '0.01', required: true },
		{ name: 'account', label: 'Account', type: 'select', required: true, defaultValue: 'Business', options: expenseAccountOptions },
    { name: 'interval_count', label: 'Repeat every', type: 'number', min: 1, max: 52, step: 1, required: true, defaultValue: 1 },
    { name: 'interval_unit', label: 'Interval', type: 'select', required: true, defaultValue: 'month', options: [
			{ value: 'week', label: 'Weeks' },
      { value: 'month', label: 'Months' },
      { value: 'year', label: 'Years' }
    ] },
		{ name: 'start_date', label: 'First occurrence', type: 'date', required: true },
    { name: 'end_date', label: 'Last occurrence (optional)', type: 'date' },
    { name: 'notes', label: 'Notes', type: 'textarea', wide: true }
  ];
}

const ordinal = (day) => `${day}${['th', 'st', 'nd', 'rd'][(day % 100 >= 11 && day % 100 <= 13) || day % 10 > 3 ? 0 : day % 10]}`;

// followClientDefault (a new rule): "Archive time" starts as the chosen client's "Archive time on invoices" setting and follows
// it when the client changes.
export function recurringInvoiceFields(clients, { followClientDefault = false } = {}) {
  return [
    { name: 'name', label: 'Name', required: true, helpText: 'For your own reference, e.g. "Monthly retainer".' },
    { name: 'client_id', label: 'Client', type: 'relation', required: true, options: clients.map((client) => ({ value: client.id, label: client.name, rate: client.currentrate })) },
    { name: 'day_of_month', label: 'Day of the month', type: 'select', required: true, defaultValue: '1', options: [
      ...Array.from({ length: 31 }, (_, index) => ({ value: String(index + 1), label: ordinal(index + 1) })),
      { value: 'last', label: 'Last day of the month' }
    ], helpText: 'Months that are too short use their last day instead.' },
    { name: 'run_time', label: 'Time of day', type: 'time', required: true, defaultValue: '09:00', helpText: 'In the business time zone.' },
    { name: 'delivery', label: 'When it runs', type: 'select', required: true, defaultValue: 'draft', options: [
      { value: 'draft', label: 'Create as a draft' },
      { value: 'send', label: 'Create and email to the client' }
    ] },
    {
      name: 'archive_time', label: 'Logged time', type: 'checkbox', defaultValue: true, wide: true,
      helpText: 'Archive the client\u2019s open time on each invoice this creates (time dated up to the invoice date)',
      ...(followClientDefault ? {
        dependsOn: 'client_id',
        defaultsByValue: Object.fromEntries(clients.map((client) => [String(client.id), settingOn(client.archive_time_on_invoice)]))
      } : {})
    },
    { name: 'currency', label: 'Currency', defaultValue: 'USD' },
    { name: 'start_date', label: 'First eligible date', type: 'date', required: true },
    { name: 'end_date', label: 'Last eligible date (optional)', type: 'date' },
    { name: 'description', label: 'Description', type: 'textarea', wide: true, helpText: 'Placeholders: {today}, {yesterday}, {current_month}, {last_month}, {current_year}. They are filled in when the invoice is created, and also apply to line item descriptions.' }
  ];
}

export function invoiceTemplateFields(clients) {
  return [
    { name: 'name', label: 'Template name', required: true },
    {
      name: 'client_id',
      label: 'Use for',
      type: 'relation',
      options: clients.map((client) => ({ value: client.id, label: client.name }))
    },
    {
      name: 'description',
      label: 'Description',
      type: 'textarea',
      rows: 6,
      wide: true,
      required: true,
      helpText: 'Use {today} or {yesterday} for a local date (YYYY-MM-DD), {current_month} or {last_month} for a month name, and {current_year} for the year.'
    }
  ];
}
