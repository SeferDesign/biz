import Link from 'next/link';
import { formatHours } from '../lib/api.js';
import { openTimeSummary } from '../lib/open-time-summary.js';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@seferdesign/ui';

// A table of all open time: one row per client, billable and unbillable hours (billable in bold), and totals.
export default function OpenTimeSummary({ summary }) {
  const { rows, totals } = openTimeSummary(summary);
  return (
    <section className="mx-auto mt-10 w-full max-w-4xl space-y-3" aria-labelledby="open-time-heading">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold" id="open-time-heading">Open time</h2>
        <p className="section-note">Time not yet archived on an invoice, in hours.</p>
      </div>
      {rows.length === 0 ? <p className="section-note">No open time.</p> : (
        <div className="table-wrap">
          <Table className="data-table">
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead className="numeric-cell font-bold text-foreground">Billable</TableHead>
                <TableHead className="numeric-cell">Unbillable</TableHead>
                <TableHead className="numeric-cell">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.clientId}>
                  <TableCell className="primary-cell">
                    <Link className="table-link" href={`/time?client_id=${row.clientId}&status=open`}>{row.clientName}</Link>
                  </TableCell>
                  <TableCell className="numeric-cell font-bold">{formatHours(row.billable)}</TableCell>
                  <TableCell className="numeric-cell">{formatHours(row.unbillable)}</TableCell>
                  <TableCell className="numeric-cell">{formatHours(row.total)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>Total</TableCell>
                <TableCell className="numeric-cell font-bold">{formatHours(totals.billable)}</TableCell>
                <TableCell className="numeric-cell">{formatHours(totals.unbillable)}</TableCell>
                <TableCell className="numeric-cell">{formatHours(totals.total)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      )}
    </section>
  );
}
