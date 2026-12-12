// A client's people: the humans on the client's side. Each has a name, an optional email, and an opt-in to be copied
// (CC) on that client's invoice emails. Stored as one JSON array on the client.
export const maxPeople = 25;

const emailPattern = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const isText = (value) => typeof value === 'string';

// Checks and cleans a people value from a request. Returns { people } with trimmed names and emails (a blank email
// becomes null, a missing include_on_invoices becomes false), or { error }.
export function normalizePeople(value) {
  if (!Array.isArray(value)) return { error: 'People must be a list' };
  if (value.length > maxPeople) return { error: `A client can have at most ${maxPeople} people` };
  const people = [];
  for (const [index, person] of value.entries()) {
    const label = `Person ${index + 1}`;
    if (!person || typeof person !== 'object' || Array.isArray(person)) return { error: `${label} must be an object` };
    if (!isText(person.name) || !person.name.trim()) return { error: `${label} needs a name` };
    if (person.email != null && !isText(person.email)) return { error: `${label} email must be text` };
    const email = person.email?.trim() || null;
    if (email && !emailPattern.test(email)) return { error: `${label} email is not a valid email address` };
    const include = person.include_on_invoices ?? false;
    if (typeof include !== 'boolean') return { error: `${label} include_on_invoices must be true or false` };
    if (include && !email) return { error: `${label} needs an email to be included on invoice emails` };
    people.push({ name: person.name.trim(), email, include_on_invoices: include });
  }
  return { people };
}

// What a stored column holds, as an array: MySQL returns JSON parsed, MariaDB as text, and a client that never had any
// has NULL.
export function parsePeople(value) {
  if (value == null || value === '') return [];
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(parsed) ? parsed : [];
}

// The addresses of the people who opted in to invoice emails, in order, without repeats.
export function peopleInvoiceEmails(client) {
  const seen = new Set();
  const emails = [];
  for (const person of parsePeople(client?.people)) {
    if (!person?.include_on_invoices || !person.email) continue;
    const key = person.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    emails.push(person.email);
  }
  return emails;
}

// Who an invoice email goes to: the first included person is the To address and the rest are copied.
export function invoiceRecipients(client) {
  const emails = peopleInvoiceEmails(client);
  return { to: emails[0] ?? null, cc: emails.slice(1) };
}

// The client's billing email: the address invoices are sent to (the first included person's), or null.
export const billingEmail = (client) => invoiceRecipients(client).to;
