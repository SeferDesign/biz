import test from 'node:test';
import assert from 'node:assert/strict';
import { blankKeyPerson, keyPeopleError, keyPeoplePayload, keyPeopleRows, keyPersonProblem } from '../lib/key-people.js';

test('stored key people become form rows, and a missing list is empty', () => {
  assert.deepEqual(keyPeopleRows(undefined), []);
  assert.deepEqual(keyPeopleRows(null), []);
  assert.deepEqual(keyPeopleRows([{ name: 'Dana', email: null, include_on_invoices: true }]), [{ name: 'Dana', email: '', include_on_invoices: true }]);
});

test('a row needs a name, a well-formed email if it has one, and an email to be on invoices', () => {
  assert.equal(keyPersonProblem({ name: 'Dana', email: '', include_on_invoices: false }), null);
  assert.equal(keyPersonProblem({ name: 'Dana', email: 'dana@x.com', include_on_invoices: true }), null);
  assert.match(keyPersonProblem({ name: ' ', email: 'dana@x.com', include_on_invoices: false }), /name/);
  assert.match(keyPersonProblem({ name: 'Dana', email: 'nope', include_on_invoices: false }), /not a valid email/);
  assert.match(keyPersonProblem({ name: 'Dana', email: '', include_on_invoices: true }), /email/);
});

test('a blank row is ignored; the first problem names the person by place', () => {
  assert.equal(keyPeopleError([blankKeyPerson()]), null);
  assert.equal(keyPeopleError([{ name: 'Dana', email: '', include_on_invoices: false }, blankKeyPerson()]), null);
  assert.match(keyPeopleError([blankKeyPerson(), { name: '', email: 'a@x.com', include_on_invoices: false }]), /^Key person 1: Add a name/);
  assert.match(keyPeopleError([{ name: 'A', email: '', include_on_invoices: false }, { name: 'B', email: 'bad', include_on_invoices: false }]), /^Key person 2:/);
});

test('the payload drops blank rows, trims, and sends a blank email as null', () => {
  assert.deepEqual(keyPeoplePayload([
    { name: ' Dana ', email: ' dana@x.com ', include_on_invoices: true },
    blankKeyPerson(),
    { name: 'Sam', email: ' ', include_on_invoices: false }
  ]), [
    { name: 'Dana', email: 'dana@x.com', include_on_invoices: true },
    { name: 'Sam', email: null, include_on_invoices: false }
  ]);
  assert.deepEqual(keyPeoplePayload([]), []);
});
