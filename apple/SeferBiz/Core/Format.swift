import Foundation

/// Display formatting that matches the web app: US dollars, hours to the hundredth, UTC calendar dates.
nonisolated enum Format {
    static let locale = Locale(identifier: "en_US")
    static let utc = TimeZone(identifier: "UTC")!

    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = utc
        calendar.locale = locale
        return calendar
    }()

    static let emptyValue = "—"

    static func money(_ value: Double?, currency: String? = "USD") -> String {
        (value ?? 0).formatted(.currency(code: currency?.nilIfBlank ?? "USD").locale(locale))
    }

    /// Whole dollars, for chart axes and compact cards.
    static func shortMoney(_ value: Double) -> String {
        value.formatted(.currency(code: "USD").locale(locale).precision(.fractionLength(0)))
    }

    /// "$26K", for chart axes.
    static func compactMoney(_ value: Double) -> String {
        value.formatted(.currency(code: "USD").locale(locale).notation(.compactName).precision(.fractionLength(0...1)))
    }

    /// Time is stored in whole minutes and shown as hours to the hundredth: 90 shows as 1.50.
    static func hours(_ minutes: Int?) -> String {
        String(format: "%.2f", Double(minutes ?? 0) / 60)
    }

    static func percent(_ fraction: Double?) -> String {
        String(format: "%.1f%%", (fraction ?? 0) * 100)
    }

    static func ordinal(_ day: Int) -> String {
        let suffixes = ["th", "st", "nd", "rd"]
        let value = (day % 100 >= 11 && day % 100 <= 13) || day % 10 > 3 ? 0 : day % 10
        return "\(day)\(suffixes[value])"
    }

    /// "2026-12-04" (or a longer timestamp starting with it) as a UTC noon date.
    static func date(_ value: String?) -> Date? {
        guard let value, value.count >= 10 else { return nil }
        let parts = value.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    static func day(_ value: String?) -> String {
        guard let date = date(value) else { return emptyValue }
        return date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: locale, calendar: calendar, timeZone: utc))
    }

    static func shortDay(_ value: String?) -> String {
        guard let date = date(value) else { return emptyValue }
        return date.formatted(Date.FormatStyle(locale: locale, calendar: calendar, timeZone: utc).month(.abbreviated).day())
    }

    /// A stored 24-hour "14:05" as "2:05 PM".
    static func clock(_ value: String?) -> String {
        guard let value, value.count >= 5 else { return emptyValue }
        let parts = value.prefix(5).split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2 else { return emptyValue }
        return "\(parts[0] % 12 == 0 ? 12 : parts[0] % 12):\(String(format: "%02d", parts[1])) \(parts[0] < 12 ? "AM" : "PM")"
    }

    /// A database or ISO timestamp, shown in the device's time zone.
    static func dateTime(_ value: String?) -> String {
        guard let value, let date = timestamp(value) else { return emptyValue }
        return date.formatted(Date.FormatStyle(locale: locale).month(.abbreviated).day().year().hour().minute())
    }

    static func timestamp(_ value: String) -> Date? {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = iso.date(from: value) { return date }
        iso.formatOptions = [.withInternetDateTime]
        if let date = iso.date(from: value) { return date }
        // MySQL's "2026-12-06 05:16:32" is UTC.
        let sql = DateFormatter()
        sql.locale = Locale(identifier: "en_US_POSIX")
        sql.timeZone = utc
        sql.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return sql.date(from: value)
    }

    static func isoDay(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    // Dates and times the person picks (a new time entry, a paid date) are in the device's own calendar and time zone.

    /// "2026-12-06" for the device's calendar day.
    static func localDay(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// Noon on a stored "2026-12-06" in the device's calendar, for a date picker.
    static func localDate(_ day: String?) -> Date? {
        guard let day, day.count >= 10 else { return nil }
        let parts = day.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    /// "14:05" for the device's clock.
    static func localClock(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }

    /// Today at a stored "14:05", for a time picker.
    static func localTime(_ clock: String?) -> Date? {
        guard let clock, clock.count >= 5 else { return nil }
        let parts = clock.prefix(5).split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2 else { return nil }
        return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: Date())
    }

    static func addDays(_ day: String, _ days: Int) -> String {
        guard let start = date(day), let moved = calendar.date(byAdding: .day, value: days, to: start) else { return day }
        return isoDay(moved)
    }

    static func monthName(_ month: Int, short: Bool = false) -> String {
        let names = calendar.monthSymbols
        let shortNames = calendar.shortMonthSymbols
        return (short ? shortNames : names)[max(1, min(12, month)) - 1]
    }

}
