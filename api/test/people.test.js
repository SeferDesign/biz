import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceRecipients, legacyEmailColumns, peopleFromLegacy, peopleWithLegacyEmails } from '../src/people.js';

test('the old contact and accounting emails become people: email 1 is the contact, all with an address are on invoices', () => {
  assert.deepEqual(peopleFromLegacy({
    contact: ' Jamie Bright ', email_accounting: 'billing@bright.example', email_accounting_2: 'ap@bright.example', email_accounting_3: 'Owner@bright.example'
  }), [
    { name: 'Jamie Bright', email: 'billing@bright.example', include_on_invoices: true },
    { name: 'ap', email: 'ap@bright.example', include_on_invoices: true },
    { name: 'Owner', email: 'Owner@bright.example', include_on_invoices: true }
  ]);
});

test('migrating handles a missing contact, a missing first email, repeats, and nothing at all', () => {
  assert.deepEqual(peopleFromLegacy({ email_accounting: 'billing@x.example' }), [{ name: 'billing', email: 'billing@x.example', include_on_invoices: true }]);
  // A contact with no first email is a person without an address, not named onto the second one.
  assert.deepEqual(peopleFromLegacy({ contact: 'Jamie', email_accounting: ' ', email_accounting_2: 'ap@x.example' }), [
    { name: 'Jamie', email: null, include_on_invoices: false },
    { name: 'ap', email: 'ap@x.example', include_on_invoices: true }
  ]);
  assert.deepEqual(peopleFromLegacy({ contact: 'Jamie' }), [{ name: 'Jamie', email: null, include_on_invoices: false }]);
  assert.deepEqual(peopleFromLegacy({ contact: 'Jamie', email_accounting: 'a@x.example', email_accounting_2: 'A@x.example' }), [
    { name: 'Jamie', email: 'a@x.example', include_on_invoices: true }
  ]);
  assert.deepEqual(peopleFromLegacy({ contact: '', email_accounting: null }), []);
  assert.equal(peopleFromLegacy({ email_accounting: '@x.example' })[0].name, '@x.example');
});

test('a placeholder contact such as N/A is not a name', () => {
  assert.deepEqual(peopleFromLegacy({ contact: 'N/A' }), []);
  assert.deepEqual(peopleFromLegacy({ contact: ' n/a ', email_accounting: 'billing@x.example' }), [{ name: 'billing', email: 'billing@x.example', include_on_invoices: true }]);
  for (const contact of ['NA', 'None', 'TBD', '-', '--', '?', 'No contact']) assert.deepEqual(peopleFromLegacy({ contact }), [], contact);
  assert.equal(peopleFromLegacy({ contact: 'Nate' }).length, 1);
});

test('the legacy columns mirror the first three included addresses', () => {
  assert.deepEqual(legacyEmailColumns([
    { name: 'A', email: 'a@x.example', include_on_invoices: false },
    { name: 'B', email: 'b@x.example', include_on_invoices: true },
    { name: 'C', email: null, include_on_invoices: true },
    { name: 'D', email: 'd@x.example', include_on_invoices: true }
  ]), { email_accounting: 'b@x.example', email_accounting_2: 'd@x.example', email_accounting_3: null });
  assert.deepEqual(legacyEmailColumns([]), { email_accounting: null, email_accounting_2: null, email_accounting_3: null });
});

test('an old client saving the accounting emails updates who is included, keeping names', () => {
  const people = [
    { name: 'Dana', email: 'dana@x.example', include_on_invoices: true },
    { name: 'Sam', email: 'sam@x.example', include_on_invoices: true },
    { name: 'Lee', email: null, include_on_invoices: false }
  ];
  assert.deepEqual(peopleWithLegacyEmails(people, ['sam@X.example', '', 'new@x.example']), [
    { name: 'Sam', email: 'sam@X.example', include_on_invoices: true },
    { name: 'new', email: 'new@x.example', include_on_invoices: true },
    { name: 'Dana', email: 'dana@x.example', include_on_invoices: false },
    { name: 'Lee', email: null, include_on_invoices: false }
  ]);
  assert.deepEqual(peopleWithLegacyEmails([], ['a@x.example']), [{ name: 'a', email: 'a@x.example', include_on_invoices: true }]);
});

test('invoice recipients: first included person is To, the rest are copied; legacy columns are the fallback', () => {
  assert.deepEqual(invoiceRecipients({ people: [
    { name: 'A', email: 'a@x.example', include_on_invoices: false },
    { name: 'B', email: 'b@x.example', include_on_invoices: true },
    { name: 'C', email: 'c@x.example', include_on_invoices: true }
  ] }), { to: 'b@x.example', cc: ['c@x.example'] });
  assert.deepEqual(invoiceRecipients({ email: 'a@x.example', email_accounting_2: 'B@x.example', email_accounting_3: 'b@x.example' }), { to: 'a@x.example', cc: ['B@x.example'] });
  assert.deepEqual(invoiceRecipients({}), { to: null, cc: [] });
});
