import { getPool } from './pool.js';
import { usersMethods } from './store/users.js';
import { credentialsMethods } from './store/credentials.js';
import { oauthMethods } from './store/oauth.js';
import { listingsMethods } from './store/listings.js';
import { dashboardMethods } from './store/dashboard.js';
import { historyMethods } from './store/history.js';
import { clientsMethods } from './store/clients.js';
import { invoiceTemplatesMethods } from './store/invoice-templates.js';
import { vendorsMethods } from './store/vendors.js';
import { timeEntriesMethods } from './store/time-entries.js';
import { yearsMethods } from './store/years.js';
import { expensesMethods } from './store/expenses.js';
import { recurringExpensesMethods } from './store/recurring-expenses.js';
import { recurringInvoicesMethods } from './store/recurring-invoices.js';
import { invoicesMethods } from './store/invoices.js';

export class MySqlStore {
  constructor(database = getPool()) {
    this.database = database;
  }
}

// Each module under ./store owns one resource's queries. They are attached to the prototype (non-enumerable, like
// ordinary class methods) so callers keep using a single flat store API.
for (const methods of [
  usersMethods,
  credentialsMethods,
  oauthMethods,
  listingsMethods,
  dashboardMethods,
  historyMethods,
  clientsMethods,
  invoiceTemplatesMethods,
  vendorsMethods,
  timeEntriesMethods,
  yearsMethods,
  expensesMethods,
  recurringExpensesMethods,
  recurringInvoicesMethods,
  invoicesMethods
]) {
  for (const [name, method] of Object.entries(methods)) {
    if (Object.hasOwn(MySqlStore.prototype, name)) throw new Error(`Duplicate store method: ${name}`);
    Object.defineProperty(MySqlStore.prototype, name, { value: method, writable: true, configurable: true });
  }
}
