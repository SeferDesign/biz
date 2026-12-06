const publicApiBaseUrl = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '');

if (!publicApiBaseUrl) {
  throw new Error('NEXT_PUBLIC_API_URL must be configured when building or running the web app.');
}

const apiBaseUrl = (process.env.API_INTERNAL_URL || publicApiBaseUrl).replace(/\/$/, '');

const defaultApiVersion = 'v1';
const surroundingSlashesPattern = /^\/+|\/+$/g;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)/;

export const browserApiBaseUrl = `${publicApiBaseUrl}/${defaultApiVersion}`;
export const recordsPerPage = 12;
export const businessTimeZone = process.env.NEXT_PUBLIC_TIMEZONE;

export function parsePage(value) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export async function getApiData(path, { version = defaultApiVersion, accessToken } = {}) {
  try {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const versionPrefix = version ? `/${String(version).replace(surroundingSlashesPattern, '')}` : '';
    const headers = accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined;
    const response = await fetch(`${apiBaseUrl}${versionPrefix}${normalizedPath}`, { cache: 'no-store', headers });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      return { error: body?.error || `API returned ${response.status}`, status: response.status };
    }
    return { data: body };
  } catch {
    return { error: 'The API is not reachable. Check that the API service is running.' };
  }
}

// Shown wherever a value is missing, so empty fields look the same across the site.
export const emptyValue = '—';

export function formatMoney(value, currency = 'USD') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(Number(value || 0));
}

// Time is stored in whole minutes and shown as hours to the hundredth: 90 shows as 1.50. Convert after adding up, not before.
export function formatHours(minutes) {
  return (Number(minutes || 0) / 60).toFixed(2);
}

export function formatDate(value) {
  if (!value) return emptyValue;
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return emptyValue;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
}

// A stored 24-hour HH:MM as US 12-hour time: "14:05" shows as "2:05 PM".
export function formatTime(value) {
  const match = String(value ?? '').match(timePattern);
  if (!match) return emptyValue;
  const hours = Number(match[1]);
  return `${hours % 12 || 12}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`;
}

export function formatTableDate(value) {
  if (!value) return emptyValue;
  const normalized = String(value).slice(0, 10);
  return datePattern.test(normalized) ? normalized : emptyValue;
}

export function formatDateTime(value) {
  if (!value) return emptyValue;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return emptyValue;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: businessTimeZone
  }).format(date);
}

// Date (YYYY-MM-DD) and time (HH:MM) right now in the business time zone, not UTC.
export function nowInBusinessZone(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: businessTimeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function todayInBusinessZone(now = new Date()) {
  return nowInBusinessZone(now).date;
}

// Drafts with a scheduled send show as "scheduled" in lists; actions still treat them as drafts.
export function invoiceDisplayStatus(invoice) {
  const status = invoiceStatus(invoice);
  return status === 'draft' && invoice.scheduled_date ? 'scheduled' : status;
}

export function invoiceStatus(invoice) {
  const status = invoice.status || (invoice.paid ? 'paid' : 'draft');
  return status !== 'paid' && invoice.payment_status === 'processing' ? 'processing' : status;
}

export function newestExpensesFirst(left, right) {
  return String(right.date || '').localeCompare(String(left.date || '')) || Number(right.id) - Number(left.id);
}

export function newestInvoicesFirst(left, right) {
  const dateOrder = String(right.date || '').localeCompare(String(left.date || ''));
  if (dateOrder) return dateOrder;

  const statusOrder = { draft: 0, sent: 1, paid: 2 };
  const leftStatus = String(left.status || (left.paid ? 'paid' : 'draft')).toLowerCase();
  const rightStatus = String(right.status || (right.paid ? 'paid' : 'draft')).toLowerCase();
  return (statusOrder[leftStatus] ?? 3) - (statusOrder[rightStatus] ?? 3) || Number(right.id) - Number(left.id);
}

export function invoicesByStatusFirst(left, right) {
  const statusOrder = { draft: 0, sent: 1, paid: 2 };
  const leftStatus = String(left.status || (left.paid ? 'paid' : 'draft')).toLowerCase();
  const rightStatus = String(right.status || (right.paid ? 'paid' : 'draft')).toLowerCase();
  return (statusOrder[leftStatus] ?? 3) - (statusOrder[rightStatus] ?? 3) || newestInvoicesFirst(left, right);
}
