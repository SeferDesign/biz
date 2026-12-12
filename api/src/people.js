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

// ---- The accounting emails and contact that people replace ----
//
// A client used to carry `contact` (a name) and up to three accounting emails: the first was the billing address (the
// To of an invoice email), the others were copied. People subsume all of it, so:
//   - the first person included on invoices is the To address and every other included person is copied;
//   - email_accounting, email_accounting_2 and email_accounting_3 stay as columns for now, kept equal to the first three
//     included addresses, so anything that still reads them (Stripe, the PDF, search, older apps) keeps working;
//   - `contact` is no longer read or written by anything but old clients.
// A later change drops those columns.

const legacyEmailKeys = ['email_accounting', 'email_accounting_2', 'email_accounting_3'];
export const legacyEmailColumnNames = legacyEmailKeys;

const trimmed = (value) => String(value ?? '').trim();
// The part before the @, which is all the name there is to go on for an address that never had one.
const nameFromEmail = (email) => trimmed(email.split('@')[0]) || email;

// Contact fields that were filled in with "no value" text, which must not become someone's name.
const placeholderContact = /^(n\/?a|none|no contact|tbd|unknown|[-.?]+)$/i;

// A client's people as the old fields describe them: accounting email 1 belongs to the contact (named by it), emails 2 and 3
// are named after their addresses, and everyone with an address is included on invoices, as they were. A contact with no
// email 1 becomes a person with no address. Used by the migration and the demo and imported data.
export function peopleFromLegacy(client) {
  const contact = placeholderContact.test(trimmed(client.contact)) ? '' : trimmed(client.contact);
  const people = [];
  const seen = new Set();
  if (contact && !trimmed(client.email_accounting)) people.push({ name: contact, email: null, include_on_invoices: false });
  for (const [index, key] of legacyEmailKeys.entries()) {
    const email = trimmed(client[key]);
    const lower = email.toLowerCase();
    if (!email || seen.has(lower)) continue;
    seen.add(lower);
    people.push({ name: index === 0 && contact ? contact : nameFromEmail(email), email, include_on_invoices: true });
  }
  return people;
}

// The three legacy columns as the people say they should be: the first three included addresses, then null.
export function legacyEmailColumns(people) {
  const emails = peopleInvoiceEmails({ people });
  return Object.fromEntries(legacyEmailKeys.map((key, index) => [key, emails[index] ?? null]));
}

// An older client saved the accounting emails as a list. Apply that to the people: each address in the list is included
// (kept with its name if someone has it, else added named after the address) and listed first, in order; people who were
// included but are not in the list stop being included. Nobody is deleted.
export function peopleWithLegacyEmails(people, emails) {
  const wanted = [];
  for (const email of emails.map(trimmed).filter(Boolean)) {
    if (!wanted.some((other) => other.toLowerCase() === email.toLowerCase())) wanted.push(email);
  }
  const existing = parseEmailPeople(people);
  const used = new Set();
  const listed = wanted.map((email) => {
    const match = existing.find((person, index) => !used.has(index) && person.email?.toLowerCase() === email.toLowerCase());
    if (match) used.add(existing.indexOf(match));
    return { name: match?.name ?? nameFromEmail(email), email, include_on_invoices: true };
  });
  const rest = existing.filter((_, index) => !used.has(index))
    .map((person) => ({ ...person, include_on_invoices: false }));
  return [...listed, ...rest];
}

function parseEmailPeople(people) {
  return parsePeople(people).map((person) => ({ name: person.name, email: person.email ?? null, include_on_invoices: Boolean(person.include_on_invoices) }));
}

// Who an invoice email goes to: the first included person is the To address and the rest are copied. A client nobody is
// included for falls back to its legacy columns (the same thing for any client saved since people existed).
export function invoiceRecipients(client) {
  const included = peopleInvoiceEmails(client);
  const emails = included.length ? included : [client?.email || client?.email_accounting, client?.email_accounting_2, client?.email_accounting_3]
    .map(trimmed).filter((email, index, all) => email && all.findIndex((other) => other.toLowerCase() === email.toLowerCase()) === index);
  return { to: emails[0] ?? null, cc: emails.slice(1) };
}
