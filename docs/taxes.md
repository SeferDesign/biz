# Taxes

Each year's page (web and Apple apps) has a **Schedule C** section with the figures to type into TurboTax, and a CSV of
them. The MCP server has `get_schedule_c`, and the API `GET /v1/years/{id}/schedule-c` and `.../schedule-c/csv`. The `biz`
command has no year commands, so it has no tax one. TurboTax Online imports neither this CSV nor any other Schedule C file
we know of.

The figures are cash basis, through today:

- **Gross receipts:** invoices by the day they were paid.
- **Expenses:** by expense date, leaving out planned expenses, the **Personal** account and the **Charity** category
  (not a business expense on Schedule C).
- **Lines:** the vendor's category decides. Change a vendor's category to move its expenses.

| Vendor category | Line |
| --- | --- |
| Advertising | 8 |
| Transporation | 9 |
| Contractor | 11 |
| Insurance | 15 |
| Legal and Professional | 17 |
| Office | 18 |
| Supplies | 22 |
| Taxes and Licenses | 23 |
| Travel | 24a |
| Meals and Entertainment (counted at 50%) | 24b |
| Utilities | 25 |
| Software, Web Service, Business Service, Education, Other, none | 27b, listed by category |

The lines are those of the 2026 form (`api/src/routing/shared/schedule-c.js`); check them when the IRS publishes a new one.

Not worked out here: business use of your home (line 30), depreciation, and the standard mileage rate (line 9 totals what
you recorded). Entertainment is not deductible, so take any out of the meals figure.
