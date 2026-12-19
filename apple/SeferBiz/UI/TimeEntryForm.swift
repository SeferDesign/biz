import SwiftUI

/// What the form is for: a new entry (optionally for one client), or an existing one.
struct TimeEntryFormTarget: Identifiable {
    let id = UUID()
    var entry: TimeEntry?
    var clientId: Int?
}

/// Logs a new time entry or edits one, the way the web app's time form does: client, date, optional time of day,
/// time spent ("1h30m"), description, and whether it is billable (a new entry follows the client's default).
struct TimeEntryFormView: View {
    @Environment(AppSession.self) private var session
    let target: TimeEntryFormTarget

    @State private var clients: [Client] = []
    @State private var openTime: [TimeSummary] = []
    @State private var loadError: String?
    @State private var clientId: Int?
    @State private var date: Date
    @State private var hasTime: Bool
    @State private var time: Date
    @State private var durationText: String
    @State private var notes: String
    @State private var billable: Bool
    @State private var billableChosen = false

    init(target: TimeEntryFormTarget) {
        self.target = target
        let entry = target.entry
        _clientId = State(initialValue: entry?.clientId ?? target.clientId)
        _date = State(initialValue: Format.localDate(entry?.date) ?? Date())
        _hasTime = State(initialValue: entry == nil ? true : (entry?.time?.nilIfBlank != nil))
        _time = State(initialValue: Format.localTime(entry?.time) ?? Date())
        _durationText = State(initialValue: entry.map { DurationInput.format($0.minutes) } ?? "")
        _notes = State(initialValue: entry?.description ?? "")
        _billable = State(initialValue: entry?.isBillable ?? true)
    }

    private var minutes: Int? { DurationInput.parse(durationText) }

    var body: some View {
        FormSheet(title: target.entry == nil ? "Log Time" : "Edit Time Entry",
                  saveLabel: target.entry == nil ? "Log Time" : "Save Changes",
                  canSave: clientId != nil && minutes != nil, message: loadError, save: save) {
            Section {
                Picker("Client", selection: $clientId) {
                    Text("Choose…").tag(Int?.none)
                    ForEach(clients) { Text($0.displayName).tag(Int?.some($0.id)) }
                }
                DatePicker("Date", selection: $date, displayedComponents: .date)
                Toggle("Time of day", isOn: $hasTime)
                if hasTime { DatePicker("Time", selection: $time, displayedComponents: .hourAndMinute) }
            }

            Section {
                TextField("Time spent, like 1h30m", text: $durationText)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                    .autocorrectionDisabled()
            } header: {
                Text("Time spent")
            } footer: {
                if durationText.nilIfBlank == nil {
                    Text("Minutes (90), hours (1.5h), or both (1h30m). Up to 24 hours.")
                } else if let minutes {
                    Text("\(DurationInput.format(minutes)) · \(Format.hours(minutes)) hours")
                } else {
                    Text("That isn’t a time. Try 90, 1.5h or 1h30m, up to 24 hours.").foregroundStyle(Theme.danger)
                }
            }

            Section {
                TextField("Description", text: $notes, axis: .vertical).lineLimit(3...8)
                Toggle("Billable", isOn: Binding(get: { billable }, set: { billable = $0; billableChosen = true }))
            } footer: {
                if let invoiceId = target.entry?.invoiceId {
                    Text("This time is archived on invoice #\(invoiceId). Changing it does not change that invoice.")
                } else if let client = clients.first(where: { $0.id == clientId }), client.timeBillable?.isOn != true {
                    Text("\(client.displayName)’s time is usually unbillable.")
                }
            }

            if target.entry == nil { openTimeSection }
        }
        .task { await loadClients() }
        .onChange(of: clientId) { applyClientDefault() }
    }

    /// All open time (not yet archived on an invoice): one row per client with billable (bold) and unbillable hours, and totals.
    @ViewBuilder private var openTimeSection: some View {
        let rows = openTime.filter { $0.openBillableMinutes + $0.openUnbillableMinutes > 0 }
        if !rows.isEmpty {
            let billable = rows.reduce(0) { $0 + $1.openBillableMinutes }
            let unbillable = rows.reduce(0) { $0 + $1.openUnbillableMinutes }
            Section {
                HStack {
                    Text("Client").frame(maxWidth: .infinity, alignment: .leading)
                    Text("Billable").fontWeight(.bold).frame(minWidth: 56, alignment: .trailing)
                    Text("Unbillable").frame(minWidth: 56, alignment: .trailing)
                }
                .font(Theme.tiny).foregroundStyle(Theme.secondary).accessibilityHidden(true)
                ForEach(rows) { row in
                    openTimeRow(row.clientName ?? "Client \(row.clientId)", billable: row.openBillableMinutes, unbillable: row.openUnbillableMinutes)
                }
                openTimeRow("Total", billable: billable, unbillable: unbillable).fontWeight(.semibold)
            } header: {
                Text("Open time (hours)")
            } footer: {
                Text("Billable and unbillable time not yet archived on an invoice.")
            }
        }
    }

    private func openTimeRow(_ name: String, billable: Int, unbillable: Int) -> some View {
        HStack {
            Text(name).frame(maxWidth: .infinity, alignment: .leading)
            Text(Format.hours(billable)).fontWeight(.bold).monospacedDigit().frame(minWidth: 56, alignment: .trailing)
            Text(Format.hours(unbillable)).monospacedDigit().frame(minWidth: 56, alignment: .trailing)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(name): \(Format.hours(billable)) billable hours, \(Format.hours(unbillable)) unbillable hours")
    }

    private func loadClients() async {
        guard let api = session.api else { return }
        do {
            let all: [Client] = try await api.get("/clients")
            clients = all.sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
            applyClientDefault()
            if target.entry == nil { openTime = (try? await api.get("/time-entries/summary")) ?? [] }
        } catch APIError.unauthorized {
            session.signOut()
        } catch is CancellationError {
        } catch {
            loadError = error.localizedDescription
        }
    }

    /// A new entry starts out billable (or not) as its client's "Time is billable" setting says, until it is chosen by hand.
    private func applyClientDefault() {
        guard target.entry == nil, !billableChosen, let client = clients.first(where: { $0.id == clientId }) else { return }
        billable = client.timeBillable?.isOn ?? true
    }

    private func save(_ api: APIClient) async throws {
        guard let clientId, let minutes else { return }
        let body = TimeEntryInput(
            clientId: clientId, date: Format.localDay(date), time: hasTime ? Format.localClock(time) : "",
            minutes: minutes, description: notes.trimmingCharacters(in: .whitespacesAndNewlines), billable: billable
        )
        if let entry = target.entry {
            try await api.writeData("PATCH", "/time-entries/\(entry.id)", body: body)
        } else {
            try await api.writeData("POST", "/time-entries", body: body)
        }
    }
}
