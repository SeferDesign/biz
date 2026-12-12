// Prints the people the migration would create from each client's contact and accounting emails, without changing
// anything, so the names can be checked before deploying (an address like accounting@ is named after the contact).
//
//   DATABASE_URL=mysql://... npm run db:preview-people --workspace @seferbiz/api
import { closePool, getPool } from './pool.js';
import { peopleFromLegacy } from '../people.js';

try {
  const [clients] = await getPool().query(
    'SELECT id, name, contact, email_accounting, email_accounting_2, email_accounting_3 FROM clients ORDER BY id'
  );
  for (const client of clients) {
    const people = peopleFromLegacy(client);
    console.log(`#${client.id} ${client.name ?? '(unnamed)'}${people.length ? '' : '  (no people)'}`);
    for (const person of people) {
      console.log(`    ${person.name}${person.email ? ` <${person.email}>` : ' (no email)'}${person.include_on_invoices ? '  [invoices]' : ''}`);
    }
  }
} finally {
  await closePool();
}
