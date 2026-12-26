import Foundation

/// The money maths behind the Overview and Years screens, ported from the web app's `chart-data.js`.
nonisolated enum Finance {
    /// The year most likely being filed: last year through April, this year after, or else the newest. `years` is newest first.
    static func defaultTaxYear(_ years: [Int], today: Date, calendar: Calendar = .current) -> Int? {
        let parts = calendar.dateComponents([.year, .month], from: today)
        let wanted = (parts.year ?? 0) - ((parts.month ?? 1) <= 4 ? 1 : 0)
        return years.contains(wanted) ? wanted : years.first
    }

    struct Month: Identifiable, Hashable, Sendable {
        let year: Int
        let month: Int
        var id: String { key }
        var key: String { String(format: "%04d-%02d", year, month) }
        var label: String { Format.monthName(month, short: true) }
        var longLabel: String { Format.monthName(month) }
    }

    struct MonthlyRow: Identifiable, Hashable, Sendable {
        let month: Month
        let revenue: Double
        let expenses: Double
        let goal: Double?
        var id: String { month.id }
    }

    struct Quarter: Identifiable, Hashable, Sendable {
        let number: Int
        let firstMonth: String
        let lastMonth: String
        let income: Double
        let taxEstimate: Double
        let paymentEstimate: Double
        var id: Int { number }
    }

    struct CategoryTotal: Identifiable, Hashable, Sendable {
        let name: String
        let value: Double
        var id: String { name }
    }

    static func round(_ value: Double) -> Double { (value * 100).rounded() / 100 }

    static func isPaid(_ invoice: Invoice) -> Bool { invoice.isPaid }

    /// The `count` months ending with the month of `asOf`, oldest first.
    static func trailingMonths(_ count: Int, endingAt asOf: String) -> [Month] {
        guard let end = Format.date(asOf) else { return [] }
        let parts = Format.calendar.dateComponents([.year, .month], from: end)
        return (0..<count).reversed().compactMap { back in
            var components = DateComponents(year: parts.year, month: (parts.month ?? 1) - back, day: 1, hour: 12)
            components.calendar = Format.calendar
            guard let date = components.date else { return nil }
            let value = Format.calendar.dateComponents([.year, .month], from: date)
            return Month(year: value.year ?? 0, month: value.month ?? 1)
        }
    }

    static func calendarMonths(_ year: Int) -> [Month] {
        (1...12).map { Month(year: year, month: $0) }
    }

    static func daysInYear(_ year: Int) -> Int {
        let start = Format.date("\(year)-01-01")!
        let next = Format.date("\(year + 1)-01-01")!
        return Format.calendar.dateComponents([.day], from: start, to: next).day ?? 365
    }

    /// Counts today as elapsed; past years are complete and future years have not started.
    static func daysElapsed(year: Int, asOf: String) -> Int {
        guard let today = Format.date(asOf), let start = Format.date("\(year)-01-01") else { return 0 }
        let elapsed = (Format.calendar.dateComponents([.day], from: start, to: today).day ?? 0) + 1
        return min(max(elapsed, 0), daysInYear(year))
    }

    static func annualRunRate(total: Double, year: Int, asOf: String) -> Double? {
        let elapsed = daysElapsed(year: year, asOf: asOf)
        return elapsed > 0 ? total / Double(elapsed) * Double(daysInYear(year)) : nil
    }

    static func monthlyRunRate(total: Double, year: Int, asOf: String) -> Double? {
        guard let annual = annualRunRate(total: total, year: year, asOf: asOf), annual > 0 else { return nil }
        return round(annual / 12)
    }

    static func monthlyRows(
        months: [Month], invoices: [Invoice] = [], expenses: [Expense] = [], years: [YearRecord] = []
    ) -> [MonthlyRow] {
        var revenue: [String: Double] = [:]
        for invoice in invoices where isPaid(invoice) {
            let key = String((invoice.paiddate ?? invoice.date ?? "").prefix(7))
            revenue[key, default: 0] += invoice.amount
        }
        var spending: [String: Double] = [:]
        for expense in expenses where !expense.planned {
            spending[String((expense.date ?? "").prefix(7)), default: 0] += expense.cost ?? 0
        }
        return months.map { month in
            MonthlyRow(
                month: month,
                revenue: round(revenue[month.key] ?? 0),
                expenses: round(spending[month.key] ?? 0),
                goal: years.first { $0.year == month.year }?.goal(forMonth: month.month)
            )
        }
    }

    // IRS estimated-tax payment periods as [first, last] month; they differ from calendar quarters.
    private static let paymentPeriods = [(1, 3), (4, 5), (6, 8), (9, 12)]

    static func quarterlyTaxes(_ rows: [MonthlyRow], taxRate: Double?) -> [Quarter] {
        let rate = taxRate ?? 0
        func revenue(_ first: Int, _ last: Int) -> Double {
            round(rows[(first - 1)..<min(last, rows.count)].reduce(0) { $0 + $1.revenue })
        }
        return paymentPeriods.enumerated().map { index, period in
            let income = revenue(index * 3 + 1, index * 3 + 3)
            return Quarter(
                number: index + 1,
                firstMonth: Format.monthName(index * 3 + 1),
                lastMonth: Format.monthName(index * 3 + 3),
                income: income,
                taxEstimate: round(income * rate),
                paymentEstimate: round(revenue(period.0, period.1) * rate)
            )
        }
    }

    static func categoryTotals(expenses: [Expense], vendors: [Vendor]) -> [CategoryTotal] {
        let categories = Dictionary(vendors.map { ($0.id, $0.category?.nilIfBlank ?? "Uncategorized") }, uniquingKeysWith: { first, _ in first })
        var totals: [String: Double] = [:]
        for expense in expenses where !expense.planned {
            totals[categories[expense.vendorId ?? -1] ?? "Uncategorized", default: 0] += expense.cost ?? 0
        }
        return totals.map { CategoryTotal(name: $0.key, value: round($0.value)) }
            .filter { $0.value > 0 }
            .sorted { $0.value > $1.value }
    }
}
