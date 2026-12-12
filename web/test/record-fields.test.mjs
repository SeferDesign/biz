import test from 'node:test';
import assert from 'node:assert/strict';
import { accountingEmailColumns } from '../lib/emails.js';
import { clientFields, recurringInvoiceFields, timeEntryFields } from '../lib/record-fields.js';
import { settingOn } from '../lib/time-settings.js';

const clients = [
  { id: 1, name: 'Retainer Co', time_billable: 0, archive_time_on_invoice: 0 },
  { id: 2, name: 'Hourly Co', time_billable: 1, archive_time_on_invoice: 1 },
  { id: 3, name: 'Newer Co' }
];

test('client settings are on unless explicitly off', () => {
  for (const value of [true, 1, '1', undefined, null]) assert.equal(settingOn(value), true, String(value));
  for (const value of [false, 0, '0']) assert.equal(settingOn(value), false, String(value));
});

test('the client form is grouped into main info, key people, payment terms, time options, and address, in that order', () => {
  const fields = clientFields(clients);
  assert.ok(fields.every((field) => field.section), 'every field belongs to a section');
  const order = [...new Set(fields.map((field) => field.section))];
  assert.deepEqual(order, ['Main info', 'Key people', 'Payment terms', 'Time options', 'Address']);
  // Sections are contiguous, so the form shows each heading once.
  assert.deepEqual(fields.map((field) => field.section).filter((section, index, all) => section !== all[index - 1]), order);
  const names = (section) => fields.filter((field) => field.section === section).map((field) => field.name);
  assert.deepEqual(names('Time options'), ['time_billable', 'archive_time_on_invoice']);
  assert.deepEqual(names('Payment terms'), ['currentrate', 'payment_terms', 'preferred_paymenttype']);
  assert.ok(names('Main info').includes('name') && names('Address').includes('zipcode'));
  for (const name of ['time_billable', 'archive_time_on_invoice']) {
    const field = fields.find((candidate) => candidate.name === name);
    assert.equal(field.type, 'checkbox');
    assert.equal(field.defaultValue, true);
  }
});

test('key people are one list field in their own section', () => {
  const field = clientFields(clients).find((candidate) => candidate.name === 'key_people');
  assert.equal(field.type, 'people');
  assert.equal(field.section, 'Key people');
  assert.deepEqual(field.defaultValue, []);
});

test('the three accounting email columns are one field: the first is the billing email', () => {
  const fields = clientFields(clients);
  const emails = fields.filter((field) => field.type === 'emails');
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].targets, ['email_accounting', 'email_accounting_2', 'email_accounting_3']);
  assert.deepEqual(emails[0].targets, accountingEmailColumns);
  assert.equal(emails[0].section, 'Main info');
  for (const column of accountingEmailColumns) assert.equal(fields.some((field) => field.name === column), false, column);
});

test('a client cannot be its own parent in the form', () => {
  const parent = clientFields(clients, 2).find((field) => field.name === 'parent_id');
  assert.deepEqual(parent.options.map((option) => option.value), [1, 3]);
});

test('a new time entry starts billable or not from the chosen client, and an existing one does not follow it', () => {
  const fresh = timeEntryFields(clients, { followClientDefault: true }).find((field) => field.name === 'billable');
  assert.equal(fresh.dependsOn, 'client_id');
  assert.deepEqual(fresh.defaultsByValue, { 1: false, 2: true, 3: true });
  assert.match(fresh.helpTextByValue['1'], /Retainer Co is usually unbillable/);
  assert.equal(fresh.helpTextByValue['2'], 'Billable to the client');
  const existing = timeEntryFields(clients).find((field) => field.name === 'billable');
  assert.equal(existing.dependsOn, undefined);
  assert.equal(existing.defaultsByValue, undefined);
  const names = timeEntryFields(clients).map((field) => field.name);
  assert.deepEqual(names, ['client_id', 'date', 'time', 'minutes', 'description', 'billable']);
  assert.equal(timeEntryFields(clients).find((field) => field.name === 'minutes').type, 'duration');
});

test('a new recurring invoice rule starts archiving time from the chosen client; an existing rule does not follow it', () => {
  const fresh = recurringInvoiceFields(clients, { followClientDefault: true }).find((field) => field.name === 'archive_time');
  assert.equal(fresh.type, 'checkbox');
  assert.equal(fresh.dependsOn, 'client_id');
  assert.deepEqual(fresh.defaultsByValue, { 1: false, 2: true, 3: true });
  const existing = recurringInvoiceFields(clients).find((field) => field.name === 'archive_time');
  assert.equal(existing.dependsOn, undefined);
  assert.equal(existing.defaultValue, true);
});
