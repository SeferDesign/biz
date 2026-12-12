import test from 'node:test';
import assert from 'node:assert/strict';
import { blankPerson, peopleListError, peoplePayload, peopleRows, personProblem } from '../lib/people.js';

test('stored people become form rows, and a missing list is empty', () => {
  assert.deepEqual(peopleRows(undefined), []);
  assert.deepEqual(peopleRows(null), []);
  assert.deepEqual(peopleRows([{ name: 'Dana', email: null, include_on_invoices: true }]), [{ name: 'Dana', email: '', include_on_invoices: true }]);
});

test('a row needs a name, a well-formed email if it has one, and an email to be on invoices', () => {
  assert.equal(personProblem({ name: 'Dana', email: '', include_on_invoices: false }), null);
  assert.equal(personProblem({ name: 'Dana', email: 'dana@x.com', include_on_invoices: true }), null);
  assert.match(personProblem({ name: ' ', email: 'dana@x.com', include_on_invoices: false }), /name/);
  assert.match(personProblem({ name: 'Dana', email: 'nope', include_on_invoices: false }), /not a valid email/);
  assert.match(personProblem({ name: 'Dana', email: '', include_on_invoices: true }), /email/);
});

test('a blank row is ignored; the first problem names the person by place', () => {
  assert.equal(peopleListError([blankPerson()]), null);
  assert.equal(peopleListError([{ name: 'Dana', email: '', include_on_invoices: false }, blankPerson()]), null);
  assert.match(peopleListError([blankPerson(), { name: '', email: 'a@x.com', include_on_invoices: false }]), /^Person 1: Add a name/);
  assert.match(peopleListError([{ name: 'A', email: '', include_on_invoices: false }, { name: 'B', email: 'bad', include_on_invoices: false }]), /^Person 2:/);
});

test('the payload drops blank rows, trims, and sends a blank email as null', () => {
  assert.deepEqual(peoplePayload([
    { name: ' Dana ', email: ' dana@x.com ', include_on_invoices: true },
    blankPerson(),
    { name: 'Sam', email: ' ', include_on_invoices: false }
  ]), [
    { name: 'Dana', email: 'dana@x.com', include_on_invoices: true },
    { name: 'Sam', email: null, include_on_invoices: false }
  ]);
  assert.deepEqual(peoplePayload([]), []);
});
