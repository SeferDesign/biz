import SwiftUI

enum TimeStatusFilter: String, CaseIterable, Identifiable {
    case all = "All", open = "Open", archived = "Archived"
    var id: String { rawValue }
}

enum TimeBillingFilter: String, CaseIterable, Identifiable {
    case all = "All", billable = "Billable", unbillable = "Unbillable"
    var id: String { rawValue }
}

struct TimeView: View {
    @State private var status = TimeStatusFilter.all
    @State private var billing = TimeBillingFilter.all
    @State private var logging: TimeEntryFormTarget?

    private var query: [String: String] {
        var query: [String: String] = [:]
        switch status {
        case .all: break
        case .open: query["archived"] = "false"
        case .archived: query["archived"] = "true"
        }
        switch billing {
        case .all: break
        case .billable: query["billable"] = "true"
        case .unbillable: query["billable"] = "false"
        }
        return query
    }

    var body: some View {
        MasterDetail(emptyTitle: "Select a time entry", emptyImage: "clock") { selection in
            PagedList<TimeEntry, _, _>(path: "/time-entries", query: query, emptyTitle: "No time logged", selection: selection, header: { loader in
                Section {
                    Button { logging = TimeEntryFormTarget() } label: { Label("Log Time", systemImage: "plus.circle.fill") }
                    Picker("Status", selection: $status) { ForEach(TimeStatusFilter.allCases) { Text($0.rawValue).tag($0) } }
                    Picker("Billing", selection: $billing) { ForEach(TimeBillingFilter.allCases) { Text($0.rawValue).tag($0) } }
                    if let minutes = loader.totalMinutes {
                        LabeledContent("\(loader.total) entries") { Text("\(Format.hours(minutes)) hours").monospacedDigit().fontWeight(.semibold) }
                    }
                }
            }) { entry in
                NavigationLink(value: Route.timeEntry(entry.id)) {
                    MoneyRow(
                        primary: entry.clientName ?? Format.emptyValue,
                        secondary: entry.description?.nilIfBlank,
                        tertiary: "\(Format.day(entry.date)) · \(Format.clock(entry.time)) · \(entry.invoiceId == nil ? "Open" : "Archived")",
                        amount: "\(Format.hours(entry.minutes)) h",
                        badge: entry.isBillable ? nil : "unbillable"
                    )
                }
            }
            .navigationTitle("Time")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Log Time", systemImage: "plus") { logging = TimeEntryFormTarget() }
                }
                ToolbarItem(placement: .secondaryAction) {
                    Button("Charts", systemImage: "chart.bar") { selection.wrappedValue = .timeCharts }
                }
            }
        }
        .sheet(item: $logging) { TimeEntryFormView(target: $0) }
    }
}

struct TimeEntryDetailView: View {
    let id: Int
    @State private var editing: TimeEntryFormTarget?

    var body: some View {
        Loaded(reloadID: id, load: { api in try await api.get("/time-entries/\(id)") as TimeEntry }) { entry in
            DetailForm {
                Section {
                    LabeledContent("Client") {
                        if let clientId = entry.clientId, let name = entry.clientName { NavigationLink(name, value: Route.client(clientId)) } else { Text(Format.emptyValue) }
                    }
                    DetailLine(label: "Date", value: Format.day(entry.date))
                    DetailLine(label: "Time", value: Format.clock(entry.time))
                    DetailLine(label: "Time spent", value: "\(Format.hours(entry.minutes)) hours (\(Self.duration(entry.minutes)))")
                    DetailLine(label: "Billing", value: entry.isBillable ? "Billable" : "Unbillable")
                    LabeledContent("Status") {
                        if let invoiceId = entry.invoiceId { NavigationLink("Archived on invoice #\(invoiceId)", value: Route.invoice(invoiceId)) } else { Text("Open") }
                    }
                }
                if let description = entry.description?.nilIfBlank {
                    Section("Description") { Text(description).textSelection(.enabled) }
                }
            }
            .navigationTitle("\(entry.clientName ?? "Time entry") · \(Format.shortDay(entry.date))")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Edit", systemImage: "pencil") { editing = TimeEntryFormTarget(entry: entry) }
                }
            }
        }
        .sheet(item: $editing) { TimeEntryFormView(target: $0) }
        .inlineTitle()
    }

    /// 135 minutes as "2h 15m".
    private static func duration(_ minutes: Int) -> String {
        let hours = minutes / 60, rest = minutes % 60
        return hours > 0 ? (rest > 0 ? "\(hours)h \(rest)m" : "\(hours)h") : "\(rest)m"
    }
}
