// A client's people, as the form edits them: { name, email, include_on_invoices } rows. The API checks the same rules
// (api/src/people.js).

export const maxPeople = 25;

const emailPattern = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export const blankPerson = () => ({ name: '', email: '', include_on_invoices: false });

// The stored list as form rows: a missing email is an empty box.
export function peopleRows(people) {
  return (Array.isArray(people) ? people : []).map((person) => ({
    name: person?.name ?? '',
    email: person?.email ?? '',
    include_on_invoices: Boolean(person?.include_on_invoices)
  }));
}

// A row left completely empty is ignored, not an error.
export const isBlankPerson = (person) => !String(person.name ?? '').trim() && !String(person.email ?? '').trim() && !person.include_on_invoices;

// What stops this row from being saved, or null.
export function personProblem(person) {
  const email = String(person.email ?? '').trim();
  if (!String(person.name ?? '').trim()) return 'Add a name.';
  if (email && !emailPattern.test(email)) return `"${email}" is not a valid email address.`;
  if (!email && person.include_on_invoices) return 'Add an email to include this person on invoice emails.';
  return null;
}

// The first problem in the list, worded with the person's place in it, or null.
export function peopleListError(rows) {
  const filled = rows.filter((person) => !isBlankPerson(person));
  for (const [index, person] of filled.entries()) {
    const problem = personProblem(person);
    if (problem) return `Person ${index + 1}: ${problem}`;
  }
  return null;
}

// What the API takes: blank rows dropped, text trimmed, a blank email as null.
export function peoplePayload(rows) {
  return rows.filter((person) => !isBlankPerson(person)).map((person) => ({
    name: person.name.trim(),
    email: person.email.trim() || null,
    include_on_invoices: Boolean(person.include_on_invoices)
  }));
}

// Who an invoice email goes to, in order and without repeats (the same rule as api/src/people.js).
export function invoiceRecipients(people) {
  const emails = new Map();
  for (const person of Array.isArray(people) ? people : []) {
    if (!person?.include_on_invoices || !person.email) continue;
    const key = person.email.toLowerCase();
    if (!emails.has(key)) emails.set(key, person.email);
  }
  return [...emails.values()];
}
