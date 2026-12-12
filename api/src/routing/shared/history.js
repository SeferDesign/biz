const numericFields = new Set([
  'account', 'client_id', 'parent_id', 'cost', 'goal_year', 'hours', 'id', 'minutes', 'rate', 'recurring_rule_id', 'taxrate', 'total', 'vendor_id', 'year'
]);
const booleanFields = new Set(['active', 'archive_time', 'archive_time_on_invoice', 'billable', 'time_billable', 'discount', 'hourly', 'international', 'is_planned', 'last_day', 'paid']);

export const historyFields = {
  // contact and the accounting emails are not listed: people replace them, and the email columns just mirror people.
  client: ['parent_id', 'name', 'site_url', 'logo', 'address1', 'address2', 'zipcode', 'city', 'state',
    'international', 'intinfo',
    'preferred_paymenttype', 'currentrate', 'payment_terms', 'time_billable', 'archive_time_on_invoice', 'people'],
  invoice: ['client_id', 'date', 'cost', 'paid', 'paiddate', 'paymenttype', 'description', 'status', 'currency', 'scheduled_date', 'scheduled_time'],
  invoiceLine: ['description', 'hours', 'rate', 'total', 'hourly', 'discount'],
  expense: ['name', 'vendor_id', 'date', 'cost', 'notes', 'account', 'is_planned', 'recurring_rule_id'],
  recurringExpense: ['name', 'vendor_id', 'cost', 'account', 'interval_unit', 'interval_count', 'start_date', 'end_date'],
  recurringInvoice: ['name', 'client_id', 'day_of_month', 'last_day', 'run_time', 'delivery', 'archive_time', 'currency', 'description',
    'line_items', 'start_date', 'end_date', 'active'],
  timeEntry: ['client_id', 'date', 'time', 'minutes', 'description', 'billable'],
  vendor: ['name', 'category', 'notes'],
  year: ['year', 'taxrate', 'goal_year', 'goals_months']
};

function normalizedValue(field, value) {
  if (value === undefined || value === null) return null;
  if (field === 'goals_months' && typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  if (booleanFields.has(field)) return Boolean(value);
  if (numericFields.has(field) && value !== '' && Number.isFinite(Number(value))) return Number(value);
  if (value instanceof Date) return value.toISOString();
  return value;
}

export async function writeHistory(store, req, { entityType, entityId, action, changeMode = action, before, after, fields }) {
  const changes = {};
  for (const field of fields) {
    const oldValue = normalizedValue(field, before?.[field]);
    const newValue = normalizedValue(field, after?.[field]);
    if (oldValue === null && newValue === null) continue;
    if (changeMode === 'updated' && JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    if (changeMode === 'created' && after?.[field] === undefined) continue;
    if (changeMode === 'deleted' && before?.[field] === undefined) continue;
    changes[field] = {
      from: changeMode === 'created' ? null : oldValue,
      to: changeMode === 'deleted' ? null : newValue
    };
  }
  if (!Object.keys(changes).length) return null;
  return store.recordHistory({
    entity_type: entityType,
    entity_id: Number(entityId),
    action,
    actor_user_id: req.authUser?.id ?? null,
    actor_email: req.authUser?.email ?? null,
    source: req.authSource || 'api',
    changes
  });
}
