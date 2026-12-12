// A client's key people, as the form edits them: { name, email, include_on_invoices } rows. The API checks the same rules
// (api/src/key-people.js).

export const maxKeyPeople = 25;

const emailPattern = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export const blankKeyPerson = () => ({ name: '', email: '', include_on_invoices: false });

// The stored list as form rows: a missing email is an empty box.
export function keyPeopleRows(people) {
  return (Array.isArray(people) ? people : []).map((person) => ({
    name: person?.name ?? '',
    email: person?.email ?? '',
    include_on_invoices: Boolean(person?.include_on_invoices)
  }));
}

// A row left completely empty is ignored, not an error.
export const isBlankKeyPerson = (person) => !String(person.name ?? '').trim() && !String(person.email ?? '').trim() && !person.include_on_invoices;

// What stops this row from being saved, or null.
export function keyPersonProblem(person) {
  const email = String(person.email ?? '').trim();
  if (!String(person.name ?? '').trim()) return 'Add a name.';
  if (email && !emailPattern.test(email)) return `"${email}" is not a valid email address.`;
  if (!email && person.include_on_invoices) return 'Add an email to include this person on invoice emails.';
  return null;
}

// The first problem in the list, worded with the person's place in it, or null.
export function keyPeopleError(rows) {
  const filled = rows.filter((person) => !isBlankKeyPerson(person));
  for (const [index, person] of filled.entries()) {
    const problem = keyPersonProblem(person);
    if (problem) return `Key person ${index + 1}: ${problem}`;
  }
  return null;
}

// What the API takes: blank rows dropped, text trimmed, a blank email as null.
export function keyPeoplePayload(rows) {
  return rows.filter((person) => !isBlankKeyPerson(person)).map((person) => ({
    name: person.name.trim(),
    email: person.email.trim() || null,
    include_on_invoices: Boolean(person.include_on_invoices)
  }));
}
