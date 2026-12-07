import Foundation
import Testing
@testable import Sefer_Biz

struct FinanceTests {
    @Test func trailingMonthsCrossTheYearBoundary() {
        let months = Finance.trailingMonths(5, endingAt: "2026-02-10")
        #expect(months.map(\.key) == ["2025-10", "2025-11", "2025-12", "2026-01", "2026-02"])
    }

    @Test func runRateProjectsTheYear() {
        // 31 of 365 days elapsed on January 31st.
        let rate = Finance.annualRunRate(total: 3100, year: 2026, asOf: "2026-01-31")
        #expect(rate == 36500)
        #expect(Finance.daysInYear(2028) == 366)
        #expect(Finance.daysElapsed(year: 2025, asOf: "2026-06-01") == 365)
    }

    @Test func quarterlyTaxesUseIRSPaymentPeriods() {
        let months = Finance.calendarMonths(2026)
        let rows = months.map { Finance.MonthlyRow(month: $0, revenue: 100, expenses: 0, goal: nil) }
        let quarters = Finance.quarterlyTaxes(rows, taxRate: 0.25)
        #expect(quarters[0].income == 300)
        #expect(quarters[0].paymentEstimate == 75)   // Jan - Mar
        #expect(quarters[1].paymentEstimate == 50)   // Apr - May only
        #expect(quarters[2].paymentEstimate == 75)   // Jun - Aug
        #expect(quarters[3].paymentEstimate == 100)  // Sep - Dec
    }

    @Test func monthlyRowsCountOnlyPaidInvoicesAndActualExpenses() throws {
        let invoices: [Invoice] = try JSONDecoder.api("""
        [{"id": 1, "date": "2026-01-05", "paiddate": "2026-02-02", "cost": 100, "paid": 1, "status": "paid"},
         {"id": 2, "date": "2026-01-06", "cost": 999, "paid": 0, "status": "sent"}]
        """)
        let expenses: [Expense] = try JSONDecoder.api("""
        [{"id": 1, "date": "2026-02-03", "cost": 40, "is_planned": 0}, {"id": 2, "date": "2026-02-04", "cost": 500, "is_planned": 1}]
        """)
        let rows = Finance.monthlyRows(months: Finance.calendarMonths(2026), invoices: invoices, expenses: expenses)
        #expect(rows[0].revenue == 0)
        #expect(rows[1].revenue == 100)
        #expect(rows[1].expenses == 40)
    }

    @Test func timelineGroupsWeeksFromMonday() throws {
        let entries: [TimeEntry] = try JSONDecoder.api("""
        [{"id": 1, "date": "2026-12-06", "minutes": 30, "billable": true}, {"id": 2, "date": "2026-12-07", "minutes": 60, "billable": false}]
        """)
        // December 6th 2026 is a Sunday, the 7th a Monday.
        let weeks = TimeStats.timeline(entries, grouping: .week)
        #expect(weeks.map(\.sortKey) == ["2026-11-30", "2026-12-07"])
        let summary = TimeStats.summarize(entries)
        #expect(summary.totalMinutes == 90)
        #expect(summary.billableMinutes == 30)
        #expect(summary.activeDays == 2)
        #expect(TimeStats.weekdays(entries)[0].minutes == 60)
    }
}

private extension JSONDecoder {
    static func api<Value: Decodable>(_ json: String) throws -> Value {
        try APIClient.decoder.decode(Value.self, from: Data(json.utf8))
    }
}
