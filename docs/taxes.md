# Taxes

Each year has three tax pages (web: `/years/2026/schedule-c`, `/stripe` and `/checklist`; also in the Apple apps): the
Schedule C figures to type into TurboTax (with a CSV), a Stripe summary and a checklist. The MCP server has `get_schedule_c`, and the API
`GET /v1/years/{id}/schedule-c` and `.../schedule-c/csv`. The `biz` command has no year commands, so it has no tax one.
TurboTax Online imports neither this CSV nor any other Schedule C file we know of.

The figures are cash basis, through today:

- **Gross receipts:** invoices by the day they were paid, plus the processing fees clients paid through Stripe.
- **Returns (line 2):** Stripe refunds and disputes.
- **Expenses:** by expense date, from the **Business** and **Personal** accounts (a Personal expense is a business purchase
  paid from a personal account), leaving out planned expenses and the **Charity** category (not a business expense on
  Schedule C). Year totals elsewhere in Biz still include Charity.
- **Lines:** the vendor's category decides. Change a vendor's category to move its expenses.

| Vendor category | Line |
| --- | --- |
| Advertising | 8 |
| Transporation | 9 |
| (Stripe's fees, read from Stripe) | 10 |
| Contractor | 11 |
| Insurance | 15 |
| Legal and Professional | 17 |
| Office | 18 |
| Rent | 20b |
| Supplies | 22 |
| Taxes and Licenses | 23 |
| Travel | 24a |
| Meals and Entertainment (counted at 50%) | 24b |
| Utilities | 25 |
| Software, Web Service, Business Service, Education, Other, none | 27b, listed by category |

The lines are those of the 2026 form (`api/src/routing/shared/schedule-c.js`); check them when the IRS publishes a new one.

## Stripe

Fees, refunds and charges are read from Stripe's balance ledger each time the report is opened, so they need
`STRIPE_SECRET_KEY` (a restricted key needs read access to balance transactions and charges). Without a key, Stripe is left
out; if the read fails, the pages say so. **Charges** is the gross figure to compare with a 1099-K. Don't also record
Stripe's fees as expenses.

## Checklist

It lists vendors with no category or a vague one, expenses without a vendor, same-day same-amount repeats, vendors that
skip a month or two, purchases of $2,500 or more that may need depreciation, and Stripe charges that don't line up with an
invoice. Items are prompts to look, not errors, and can't be dismissed.

Not worked out here: business use of your home (line 30), depreciation, and the standard mileage rate (line 9 totals what
you recorded). Entertainment is not deductible, so take any out of the meals figure.
