import { businessDate } from '../date.js';

const daySeconds = 86_400;
// A failed bank payment stays on the ledger with a matching failure refund, so counting both nets it out.
const saleTypes = new Set(['charge', 'payment', 'payment_failure_refund']);
// An adjustment is a dispute taken out of, or returned to, the balance.
const refundTypes = new Set(['refund', 'payment_refund', 'adjustment']);

// A calendar year of the Stripe balance ledger, in cents: what was charged (the figure on a 1099-K), what Stripe kept,
// what went back to clients, and each successful charge with the invoice it was for.
export async function stripeYear(stripe, year) {
  const created = { gte: Date.UTC(year, 0, 1) / 1000 - daySeconds, lt: Date.UTC(year + 1, 0, 1) / 1000 + daySeconds };
  const totals = { chargeCents: 0, feeCents: 0, refundCents: 0, payments: [] };
  for await (const entry of stripe.balanceTransactions.list({ created, limit: 100, expand: ['data.source'] })) {
    const date = businessDate(new Date(entry.created * 1000));
    if (!date.startsWith(`${year}-`)) continue;
    if (entry.type === 'stripe_fee') totals.feeCents -= entry.amount;
    else if (saleTypes.has(entry.type)) {
      totals.chargeCents += entry.amount;
      totals.feeCents += entry.fee;
      const charge = entry.source;
      if (entry.type !== 'payment_failure_refund' && charge?.status !== 'failed') {
        totals.payments.push({
          id: charge?.id ?? entry.id, date, cents: charge?.amount ?? entry.amount,
          currency: (charge?.currency ?? entry.currency ?? 'usd').toUpperCase(),
          invoiceId: Number(charge?.metadata?.invoice_id) || null, method: charge?.metadata?.payment_method ?? null
        });
      }
    } else if (refundTypes.has(entry.type)) {
      totals.refundCents -= entry.amount;
      totals.feeCents += entry.fee;
    }
  }
  return totals;
}
