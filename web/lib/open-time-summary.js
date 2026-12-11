// One row per client that has open time (not yet archived on an invoice), with billable, unbillable and total minutes,
// plus a totals row. Rows come from GET /time-entries/summary; minutes are summed before they are shown as hours.
export function openTimeSummary(summary) {
  const rows = (Array.isArray(summary) ? summary : [])
    .map((row) => {
      const billable = Number(row.open_billable_minutes) || 0;
      const unbillable = Number(row.open_unbillable_minutes) || 0;
      return { clientId: row.client_id, clientName: row.client_name, billable, unbillable, total: billable + unbillable };
    })
    .filter((row) => row.total > 0);
  const totals = rows.reduce(
    (sum, row) => ({ billable: sum.billable + row.billable, unbillable: sum.unbillable + row.unbillable, total: sum.total + row.total }),
    { billable: 0, unbillable: 0, total: 0 }
  );
  return { rows, totals };
}
