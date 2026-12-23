import Charts
import SwiftUI
import SeferBrand
import SeferUI

struct TimeChartsView: View {
    private enum Mode: String, CaseIterable, Identifiable {
        case calendar = "Calendar", timeline = "Timeline", clients = "Clients", weekdays = "Weekdays"
        var id: String { rawValue }
    }

    @State private var range = TimeStats.Range.days90
    @State private var billing = TimeBillingFilter.all
    @State private var mode = Mode.calendar
    @State private var grouping: TimeStats.Grouping?

    private var today: String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    private var reloadKey: String { "\(range.rawValue)|\(billing.rawValue)" }

    var body: some View {
        let today = today
        Loaded(reloadID: reloadKey, load: { api in
            var query = ["to": today]
            if let from = range.start(today: today) { query["from"] = from }
            switch billing {
            case .all: break
            case .billable: query["billable"] = "true"
            case .unbillable: query["billable"] = "false"
            }
            return try await api.get("/time-entries", query: query) as [TimeEntry]
        }) { entries in
            PageScroll {
                controls
                content(entries: entries, today: today)
            }
        }
        .navigationTitle("Time charts")
        .inlineTitle()
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Picker("Range", selection: $range) { ForEach(TimeStats.Range.allCases) { Text($0.rawValue).tag($0) } }
                Picker("Billing", selection: $billing) { ForEach(TimeBillingFilter.allCases) { Text($0.rawValue).tag($0) } }
                Spacer(minLength: 0)
            }
            Picker("View", selection: $mode) { ForEach(Mode.allCases) { Text($0.rawValue).tag($0) } }
                .pickerStyle(.segmented)
                .labelsHidden()
        }
    }

    @ViewBuilder
    private func content(entries: [TimeEntry], today: String) -> some View {
        let summary = TimeStats.summarize(entries)
        let from = range.start(today: today) ?? entries.map(\.date).min() ?? today
        if entries.isEmpty {
            EmptyState("No time logged", icon: "clock", detail: "Nothing was logged in this range.")
        } else {
            AdaptiveGrid(minimum: 150) {
                StatCard(title: "Total", value: "\(Format.hours(summary.totalMinutes)) h") {
                    Text("\(summary.entryCount) entries").font(Theme.tiny).foregroundStyle(Theme.secondary)
                }
                StatCard(title: "Billable", value: "\(Format.hours(summary.billableMinutes)) h") {
                    Text("\(Format.hours(summary.unbillableMinutes)) h unbillable").font(Theme.tiny).foregroundStyle(Theme.secondary)
                }
                StatCard(title: "Active days", value: String(summary.activeDays)) {
                    Text("\(Format.hours(summary.averagePerActiveDay)) h per active day").font(Theme.tiny).foregroundStyle(Theme.secondary)
                }
                if let busiest = summary.busiestDay {
                    StatCard(title: "Busiest day", value: "\(Format.hours(busiest.minutes)) h") {
                        Text(Format.day(busiest.date)).font(Theme.tiny).foregroundStyle(Theme.secondary)
                    }
                }
            }
            switch mode {
            case .calendar:
                SectionCard(title: "Calendar", note: "Darker days have more time") {
                    CalendarHeatmap(entries: entries, from: from, to: today)
                }
            case .timeline:
                let selected = grouping ?? TimeStats.defaultGrouping(from: from, to: today)
                SectionCard(title: "Timeline") {
                    Picker("Group by", selection: Binding(get: { selected }, set: { grouping = $0 })) {
                        ForEach(TimeStats.Grouping.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    HoursChart(buckets: TimeStats.timeline(entries, grouping: selected), title: "Hours by \(selected.rawValue.lowercased())")
                }
            case .clients:
                SectionCard(title: "Clients", note: "Ranked by time logged") { ClientRanking(entries: entries, total: summary.totalMinutes) }
            case .weekdays:
                SectionCard(title: "Weekdays", note: "Time logged on each day of the week") {
                    HoursChart(buckets: TimeStats.weekdays(entries), title: "Hours by weekday")
                }
            }
        }
    }
}

private struct HoursChart: View {
    let buckets: [TimeStats.Bucket]
    let title: String

    var body: some View {
        Chart(buckets) { bucket in
            BarMark(x: .value("Period", bucket.label), y: .value("Hours", Double(bucket.minutes) / 60))
                .foregroundStyle(Theme.palette[2])
        }
        .chartXAxis { AxisMarks(preset: .automatic, values: .automatic(desiredCount: 8)) }
        .frame(height: 220)
        .accessibilityLabel(title)
        .accessibilityValue(buckets.map { "\($0.label) \(Format.hours($0.minutes)) hours" }.joined(separator: ", "))
    }
}

private struct ClientRanking: View {
    let entries: [TimeEntry]
    let total: Int

    var body: some View {
        let rows = TimeStats.clientTotals(entries)
        let top = Double(rows.first?.minutes ?? 1)
        VStack(spacing: 12) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                NavigationLink(value: Route.client(row.id)) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(row.name).font(Theme.rowTitle)
                            Spacer()
                            Text("\(Format.hours(row.minutes)) h").monospacedDigit()
                            Text(String(format: "%.0f%%", total > 0 ? Double(row.minutes) / Double(total) * 100 : 0))
                                .foregroundStyle(Theme.secondary).frame(minWidth: 36, alignment: .trailing)
                        }
                        ProgressBar(value: Double(row.minutes) / top, tint: Theme.palette[index % Theme.palette.count])
                        Text("\(Format.hours(row.billableMinutes)) h billable · \(row.days) days").font(Theme.tiny).foregroundStyle(Theme.secondary)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// A GitHub-style grid: one column per week, Monday to Sunday down the side, one block per year in the range.
private struct CalendarHeatmap: View {
    let entries: [TimeEntry]
    let from: String
    let to: String

    private let cell: CGFloat = 14
    private let gap: CGFloat = 3

    private struct Day: Identifiable {
        let date: String
        let minutes: Int
        var id: String { date }
    }

    private struct Week: Identifiable {
        let id: String
        let days: [Day?]
        let monthLabel: String?
    }

    var body: some View {
        let totals = Dictionary(entries.map { (String($0.date.prefix(10)), $0.minutes) }, uniquingKeysWith: +)
        let positive = totals.values.filter { $0 > 0 }.sorted()
        let thresholds = [0.25, 0.5, 0.75].map { fraction in
            positive.isEmpty ? 0 : positive[max(Int((Double(positive.count) * fraction).rounded(.up)) - 1, 0)]
        }
        let firstYear = Int(from.prefix(4)) ?? 0, lastYear = Int(to.prefix(4)) ?? 0
        VStack(alignment: .leading, spacing: 16) {
            ForEach(Array(firstYear...max(firstYear, lastYear)).reversed(), id: \.self) { year in
                VStack(alignment: .leading, spacing: 6) {
                    Text(String(year)).font(Theme.small.weight(.semibold))
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(alignment: .top, spacing: gap) {
                            ForEach(weeks(year: year, totals: totals)) { week in
                                VStack(spacing: gap) {
                                    Text(week.monthLabel ?? " ").font(.system(size: 9)).foregroundStyle(Theme.secondary).frame(height: 12).fixedSize()
                                    ForEach(0..<7, id: \.self) { row in
                                        block(week.days[row], thresholds: thresholds)
                                    }
                                }
                            }
                        }
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(year): \(Format.hours(totals.filter { $0.key.hasPrefix(String(year)) }.values.reduce(0, +))) hours on \(totals.keys.filter { $0.hasPrefix(String(year)) }.count) days")
            }
        }
    }

    private func block(_ day: Day?, thresholds: [Int]) -> some View {
        let level = day.map { level($0.minutes, thresholds) } ?? -1
        return RoundedRectangle(cornerRadius: 3)
            .fill(level < 0 ? Color.clear : (level == 0 ? Color.secondary.opacity(0.15) : Theme.revenue.opacity([0.0, 0.3, 0.5, 0.75, 1.0][level])))
            .frame(width: cell, height: cell)
    }

    private func level(_ minutes: Int, _ thresholds: [Int]) -> Int {
        if minutes <= 0 { return 0 }
        if minutes <= thresholds[0] { return 1 }
        if minutes <= thresholds[1] { return 2 }
        if minutes <= thresholds[2] { return 3 }
        return 4
    }

    private func weeks(year: Int, totals: [String: Int]) -> [Week] {
        let start = max(from, "\(year)-01-01"), end = min(to, "\(year)-12-31")
        guard start <= end, let startDate = Format.date(start) else { return [] }
        // Back up to the Monday that starts the first week.
        let offset = (Format.calendar.component(.weekday, from: startDate) + 5) % 7
        var cursor = Format.addDays(start, -offset)
        var weeks: [Week] = []
        var lastMonth = ""
        while cursor <= end {
            var days: [Day?] = []
            var label: String?
            for step in 0..<7 {
                let date = Format.addDays(cursor, step)
                if date < start || date > end {
                    days.append(nil)
                } else {
                    days.append(Day(date: date, minutes: totals[date] ?? 0))
                    let month = String(date.prefix(7))
                    if month != lastMonth {
                        lastMonth = month
                        label = Format.monthName(Int(date.dropFirst(5).prefix(2)) ?? 1, short: true)
                    }
                }
            }
            weeks.append(Week(id: cursor, days: days, monthLabel: label))
            cursor = Format.addDays(cursor, 7)
        }
        return weeks
    }
}
