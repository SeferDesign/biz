import Foundation

/// Summaries for the time charts, ported from the web app's `time-chart-data.js`.
nonisolated enum TimeStats {
    enum Range: String, CaseIterable, Identifiable, Sendable {
        case days30 = "30 days", days90 = "90 days", months6 = "6 months", months12 = "12 months", thisYear = "This year", allTime = "All time"
        var id: String { rawValue }

        /// The first day of the range, or nil for all time.
        func start(today: String) -> String? {
            switch self {
            case .days30: Format.addDays(today, -29)
            case .days90: Format.addDays(today, -89)
            case .months6: monthsBack(6, from: today)
            case .months12: monthsBack(12, from: today)
            case .thisYear: "\(today.prefix(4))-01-01"
            case .allTime: nil
            }
        }

        private func monthsBack(_ months: Int, from today: String) -> String {
            guard let date = Format.date(today), let moved = Format.calendar.date(byAdding: .month, value: -months, to: date) else { return today }
            return Format.addDays(Format.isoDay(moved), 1)
        }
    }

    enum Grouping: String, CaseIterable, Identifiable, Sendable {
        case day = "Day", week = "Week", month = "Month"
        var id: String { rawValue }
    }

    struct Summary: Sendable {
        let totalMinutes: Int
        let billableMinutes: Int
        let entryCount: Int
        let activeDays: Int
        let busiestDay: (date: String, minutes: Int)?
        var unbillableMinutes: Int { totalMinutes - billableMinutes }
        var averagePerActiveDay: Int { activeDays > 0 ? Int((Double(totalMinutes) / Double(activeDays)).rounded()) : 0 }
    }

    struct ClientTotal: Identifiable, Sendable {
        let id: Int
        let name: String
        let minutes: Int
        let billableMinutes: Int
        let days: Int
    }

    struct Bucket: Identifiable, Sendable {
        let label: String
        let sortKey: String
        let minutes: Int
        var id: String { sortKey }
    }

    static func summarize(_ entries: [TimeEntry]) -> Summary {
        var days: [String: Int] = [:]
        for entry in entries { days[String(entry.date.prefix(10)), default: 0] += entry.minutes }
        let busiest = days.max { $0.value < $1.value }
        return Summary(
            totalMinutes: entries.reduce(0) { $0 + $1.minutes },
            billableMinutes: entries.filter(\.isBillable).reduce(0) { $0 + $1.minutes },
            entryCount: entries.count,
            activeDays: days.count,
            busiestDay: busiest.map { ($0.key, $0.value) }
        )
    }

    static func clientTotals(_ entries: [TimeEntry]) -> [ClientTotal] {
        var rows: [Int: (name: String, minutes: Int, billable: Int, days: Set<String>)] = [:]
        for entry in entries {
            let id = entry.clientId ?? 0
            var row = rows[id] ?? (entry.clientName ?? "Client \(id)", 0, 0, [])
            row.minutes += entry.minutes
            if entry.isBillable { row.billable += entry.minutes }
            row.days.insert(entry.date)
            rows[id] = row
        }
        return rows.map { ClientTotal(id: $0.key, name: $0.value.name, minutes: $0.value.minutes, billableMinutes: $0.value.billable, days: $0.value.days.count) }
            .sorted { $0.minutes != $1.minutes ? $0.minutes > $1.minutes : $0.name < $1.name }
    }

    /// Minutes per day, week (starting Monday) or month, oldest first.
    static func timeline(_ entries: [TimeEntry], grouping: Grouping) -> [Bucket] {
        var totals: [String: Int] = [:]
        for entry in entries {
            totals[bucketKey(String(entry.date.prefix(10)), grouping), default: 0] += entry.minutes
        }
        return totals.sorted { $0.key < $1.key }.map { Bucket(label: bucketLabel($0.key, grouping), sortKey: $0.key, minutes: $0.value) }
    }

    /// Minutes per weekday, Monday first.
    static func weekdays(_ entries: [TimeEntry]) -> [Bucket] {
        var totals = [Int](repeating: 0, count: 7)
        for entry in entries {
            guard let date = Format.date(entry.date) else { continue }
            let weekday = (Format.calendar.component(.weekday, from: date) + 5) % 7 // Monday = 0
            totals[weekday] += entry.minutes
        }
        let names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        return names.indices.map { Bucket(label: names[$0], sortKey: String($0), minutes: totals[$0]) }
    }

    static func defaultGrouping(from: String?, to: String) -> Grouping {
        guard let from, let start = Format.date(from), let end = Format.date(to) else { return .month }
        let days = (Format.calendar.dateComponents([.day], from: start, to: end).day ?? 0) + 1
        return days <= 45 ? .day : (days <= 200 ? .week : .month)
    }

    private static func bucketKey(_ day: String, _ grouping: Grouping) -> String {
        switch grouping {
        case .day: return day
        case .month: return String(day.prefix(7))
        case .week:
            guard let date = Format.date(day) else { return day }
            let weekday = (Format.calendar.component(.weekday, from: date) + 5) % 7
            return Format.addDays(day, -weekday)
        }
    }

    private static func bucketLabel(_ key: String, _ grouping: Grouping) -> String {
        switch grouping {
        case .day, .week: return Format.shortDay(key)
        case .month:
            let parts = key.split(separator: "-").compactMap { Int($0) }
            return parts.count == 2 ? Format.monthName(parts[1], short: true) : key
        }
    }
}
