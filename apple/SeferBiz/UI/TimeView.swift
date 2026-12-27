import SwiftUI
import SeferBrand
import SeferUI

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
                HStack(spacing: 14) {
                    FilterChoice(label: "Status", anyTitle: "Any status", selection: $status)
                    FilterChoice(label: "Billing", anyTitle: "Any billing", selection: $billing)
                    Spacer(minLength: 8)
                    if let minutes = loader.totalMinutes {
                        MetaText("\(loader.total) entries, \(Format.hours(minutes)) h").monospacedDigit()
                    }
                }
                .filterRow()
            }, route: { .timeEntry($0.id) }) { entry in
                MoneyRow(
                    primary: entry.clientName ?? Format.emptyValue,
                    secondary: entry.description?.nilIfBlank,
                    tertiary: Format.shortDay(entry.date),
                    amount: "\(Format.hours(entry.minutes)) h",
                    badge: entry.isBillable ? nil : "unbillable"
                )
            }
            .page("Time") {
                PageAction("Log Time", icon: "plus") { logging = TimeEntryFormTarget() }
                PageMenu {
                    Button("Charts", icon: "chart-column") { selection.wrappedValue = .timeCharts }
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
                        if let clientId = entry.clientId, let name = entry.clientName { NavigationLink(name, value: Route.client(clientId)).foregroundStyle(Theme.accent) } else { Text(Format.emptyValue) }
                    }
                    DetailLine(label: "Date", value: Format.day(entry.date))
                    DetailLine(label: "Time", value: Format.clock(entry.time))
                    DetailLine(label: "Time spent", value: "\(Format.hours(entry.minutes)) hours (\(Self.duration(entry.minutes)))")
                    DetailLine(label: "Billing", value: entry.isBillable ? "Billable" : "Unbillable")
                    LabeledContent("Status") {
                        if let invoiceId = entry.invoiceId { NavigationLink("Archived on invoice #\(invoiceId)", value: Route.invoice(invoiceId)).foregroundStyle(Theme.accent) } else { Text("Open") }
                    }
                }
                if let description = entry.description?.nilIfBlank {
                    Section("Description") { Text(description).textSelection(.enabled) }
                }
            }
            .page("\(entry.clientName ?? "Time entry"), \(Format.shortDay(entry.date))") {
                PageAction("Edit", icon: "pencil") { editing = TimeEntryFormTarget(entry: entry) }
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
