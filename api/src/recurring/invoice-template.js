const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Expands the same placeholders as the invoice description templates in the web
// app, relative to the invoice's run date (YYYY-MM-DD).
export function expandInvoiceTemplate(text, runDate) {
  const [year, month, day] = runDate.split('-').map(Number);
  const isoDate = (date) => date.toISOString().slice(0, 10);
  const yesterday = isoDate(new Date(Date.UTC(year, month - 1, day - 1)));
  const lastMonth = new Date(Date.UTC(year, month - 2, 1)).getUTCMonth();
  return String(text ?? '')
    .replaceAll('{today}', runDate)
    .replaceAll('{yesterday}', yesterday)
    .replaceAll('{current_month}', monthNames[month - 1])
    .replaceAll('{last_month}', monthNames[lastMonth])
    .replaceAll('{current_year}', String(year));
}
