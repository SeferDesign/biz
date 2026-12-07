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
