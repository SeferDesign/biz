import Foundation

/// Invoice helpers ported from the web app (`web/lib/duration.js` and `web/lib/invoice-template.js`).
nonisolated enum InvoiceMath {
    /// Hours to bill for this much open billable time: rounded up to the next half hour and never less than an hour.
    /// 20 min -> 1, 61 min -> 1.5, 91 min -> 2; nothing to bill gives 0.
    static func hoursToBill(minutes: Int?) -> Double {
        guard let minutes, minutes > 0 else { return 0 }
        return Double(max(60, Int((Double(minutes) / 30).rounded(.up)) * 30)) / 60
    }

    static func roundMoney(_ value: Double) -> Double { (value * 100).rounded() / 100 }

    /// One year's paid invoices: how many, and the amount per currency (currencies can't be added together).
    struct PaidYear: Hashable, Identifiable {
        let year: String
        let count: Int
        let amounts: [String: Double]
        var id: String { year }
    }

    /// Paid invoices grouped by the year they were paid (the invoice date if no paid date was recorded), newest year first.
    /// Mirrors `paidInvoicesByYear` in the web app.
    static func paidByYear(_ invoices: [Invoice]) -> (rows: [PaidYear], total: PaidYear) {
        var years: [String: (count: Int, amounts: [String: Double])] = [:]
        var total = (count: 0, amounts: [String: Double]())
        for invoice in invoices where invoice.isPaid {
            guard let year = (invoice.paiddate?.nilIfBlank ?? invoice.date?.nilIfBlank).map({ String($0.prefix(4)) }) else { continue }
            let currency = invoice.currency?.nilIfBlank ?? "USD"
            var entry = years[year] ?? (0, [:])
            entry.count += 1
            entry.amounts[currency] = roundMoney((entry.amounts[currency] ?? 0) + invoice.amount)
            years[year] = entry
            total.count += 1
            total.amounts[currency] = roundMoney((total.amounts[currency] ?? 0) + invoice.amount)
        }
        let rows = years.map { PaidYear(year: $0.key, count: $0.value.count, amounts: $0.value.amounts) }.sorted { $0.year > $1.year }
        return (rows, PaidYear(year: "Total", count: total.count, amounts: total.amounts))
    }

    /// Fills {today}, {yesterday}, {current_month}, {last_month} and {current_year} in a template, in the device's calendar.
    static func expandTemplate(_ text: String, now: Date = Date(), calendar: Calendar = .current) -> String {
        let yesterday = calendar.date(byAdding: .day, value: -1, to: now) ?? now
        let lastMonth = calendar.date(byAdding: .month, value: -1, to: now) ?? now
        func day(_ date: Date) -> String {
            let parts = calendar.dateComponents([.year, .month, .day], from: date)
            return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
        }
        func month(_ date: Date) -> String { Format.monthName(calendar.component(.month, from: date)) }
        return text
            .replacingOccurrences(of: "{today}", with: day(now))
            .replacingOccurrences(of: "{yesterday}", with: day(yesterday))
            .replacingOccurrences(of: "{current_month}", with: month(now))
            .replacingOccurrences(of: "{last_month}", with: month(lastMonth))
            .replacingOccurrences(of: "{current_year}", with: String(calendar.component(.year, from: now)))
    }
}
