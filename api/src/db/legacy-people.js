// How a client's old fields (a `contact` name and up to three accounting emails) become people. Only the migration that did
// it (0012) and the importer of the old Rails database use this; the columns themselves are gone (migration 0013).
import { peopleInvoiceEmails } from '../people.js';

const legacyEmailKeys = ['email_accounting', 'email_accounting_2', 'email_accounting_3'];

const trimmed = (value) => String(value ?? '').trim();
// The part before the @, which is all the name there is to go on for an address that never had one.
const nameFromEmail = (email) => trimmed(email.split('@')[0]) || email;

// Contact fields that were filled in with "no value" text, which must not become someone's name.
const placeholderContact = /^(n\/?a|none|no contact|tbd|unknown|[-.?]+)$/i;

// A client's people as the old fields describe them: accounting email 1 belongs to the contact (named by it), emails 2 and 3
// are named after their addresses, and everyone with an address is included on invoices, as they were. A contact with no
// email 1 becomes a person with no address.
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
