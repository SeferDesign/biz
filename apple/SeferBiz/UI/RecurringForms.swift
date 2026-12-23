import SwiftUI
import SeferBrand

// MARK: Recurring invoice

/// A recurring invoice rule, like the web app's form: it makes an invoice for a client on the same day each month, as a draft
/// or emailed right away. A line with hours but no rate uses the client's rate when the invoice is made.
struct RecurringInvoiceFormView: View {
    @Environment(AppSession.self) private var session
    let target: FormTarget<RecurringInvoice>

    @State private var clients: [Client] = []
    @State private var loadError: String?
    @State private var name: String
    @State private var clientId: Int?
    @State private var day: String
    @State private var runTime: Date
    @State private var sendsEmail: Bool
    @State private var archiveTime: Bool
    @State private var archiveChosen = false
    @State private var currency: String
    @State private var startDate: Date
    @State private var hasEnd: Bool
    @State private var endDate: Date
    @State private var descriptionText: String
    @State private var lines: [LineDraft]

    init(target: FormTarget<RecurringInvoice>) {
        self.target = target
        let rule = target.record
        _name = State(initialValue: rule?.name ?? "")
        _clientId = State(initialValue: rule?.clientId ?? target.presetId)
        _day = State(initialValue: rule.map { $0.lastDay?.isOn == true ? "last" : String($0.dayOfMonth ?? 1) } ?? "1")
        _runTime = State(initialValue: Format.localTime(rule?.runTime ?? "09:00") ?? Date())
        _sendsEmail = State(initialValue: rule?.delivery == "send")
        _archiveTime = State(initialValue: rule?.archiveTime?.isOn ?? true)
        _currency = State(initialValue: rule?.currency?.nilIfBlank ?? "USD")
        _startDate = State(initialValue: Format.localDate(rule?.startDate) ?? Date())
        _hasEnd = State(initialValue: rule?.endDate?.nilIfBlank != nil)
        _endDate = State(initialValue: Format.localDate(rule?.endDate) ?? Calendar.current.date(byAdding: .year, value: 1, to: Date()) ?? Date())
        _descriptionText = State(initialValue: rule?.description ?? "")
        _lines = State(initialValue: rule?.lineItems.flatMap { $0.isEmpty ? nil : $0.map(LineDraft.init(rule:)) } ?? [LineDraft()])
    }

    private var currencyIsValid: Bool { currency.trimmingCharacters(in: .whitespaces).count == 3 }
    private var datesAreValid: Bool { !hasEnd || Format.localDay(endDate) >= Format.localDay(startDate) }

    var body: some View {
        FormSheet(title: target.record == nil ? "New Recurring Invoice" : "Edit Recurring Invoice",
                  saveLabel: target.record == nil ? "Create Rule" : "Save Changes",
                  canSave: name.nilIfBlank != nil && clientId != nil && lines.allValid && currencyIsValid && datesAreValid,
                  message: loadError, save: save) {
            Section {
                TextField("Name, like Monthly retainer", text: $name)
                Picker("Client", selection: $clientId) {
                    Text("Choose…").tag(Int?.none)
                    ForEach(clients) { Text($0.displayName).tag(Int?.some($0.id)) }
                }
            }

            Section {
                Picker("Day of the month", selection: $day) {
                    ForEach(1...31, id: \.self) { Text(Format.ordinal($0)).tag(String($0)) }
                    Text("Last day of the month").tag("last")
                }
                DatePicker("Time of day", selection: $runTime, displayedComponents: .hourAndMinute)
                Picker("When it runs", selection: $sendsEmail) {
                    Text("Create as a draft").tag(false)
                    Text("Create and email to the client").tag(true)
                }
                DatePicker("First eligible date", selection: $startDate, displayedComponents: .date)
                Toggle("Has a last date", isOn: $hasEnd)
                if hasEnd { DatePicker("Last eligible date", selection: $endDate, displayedComponents: .date) }
            } header: {
                Text("Schedule")
            } footer: {
                if !datesAreValid {
                    Text("The last date must be on or after the first.").foregroundStyle(Theme.danger)
                } else {
                    Text("Months that are too short use their last day instead. Changes take effect from the next run; invoices already made are not changed.")
                }
            }

            Section {
                Toggle("Archive logged time", isOn: Binding(get: { archiveTime }, set: { archiveTime = $0; archiveChosen = true }))
                LabeledContent("Currency") {
                    TextField("USD", text: $currency)
                        .multilineTextAlignment(.trailing)
                        #if os(iOS)
                        .textInputAutocapitalization(.characters)
                        #endif
                        .autocorrectionDisabled()
                        .labelsHidden()
                }
            } footer: {
                Text("Archiving moves the client’s open time onto each invoice this makes.")
            }

            Section {
                TextField("Description", text: $descriptionText, axis: .vertical).lineLimit(3...8)
                TemplateMenu(clientId: clientId, expandsPlaceholders: false, text: $descriptionText)
            } header: {
                Text("Description")
            } footer: {
                Text("Placeholders: {today}, {yesterday}, {current_month}, {last_month}, {current_year}. They are filled in when each invoice is made, and also apply to line item descriptions.")
            }

            LineItemsEditor(lines: $lines, currency: currency, showsTotal: false,
                            footer: "A line with hours but no rate uses the client’s hourly rate when the invoice is made.")
        }
        .task { await loadClients() }
        .onChange(of: clientId) {
            // A new rule archives time the way its client usually does, until it is chosen by hand.
            guard target.record == nil, !archiveChosen, let client = clients.first(where: { $0.id == clientId }) else { return }
            archiveTime = client.archiveTimeOnInvoice?.isOn ?? true
        }
    }

    private func loadClients() async {
        guard let api = session.api else { return }
        do {
            let all: [Client] = try await api.get("/clients")
            clients = all.sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
        } catch APIError.unauthorized {
            session.signOut()
        } catch is CancellationError {
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func save(_ api: APIClient) async throws {
        guard let clientId else { return }
        let body = RecurringInvoiceInput(
            name: name.trimmingCharacters(in: .whitespacesAndNewlines), clientId: clientId, dayOfMonth: day,
            runTime: Format.localClock(runTime), delivery: sendsEmail ? "send" : "draft", archiveTime: archiveTime,
            currency: currency.trimmingCharacters(in: .whitespaces).uppercased(),
            description: descriptionText.trimmingCharacters(in: .whitespacesAndNewlines),
            lineItems: lines.filled.map(\.ruleLine), startDate: Format.localDay(startDate),
            endDate: hasEnd ? Format.localDay(endDate) : nil)
        if let rule = target.record {
            try await api.writeData("PATCH", "/recurring-invoices/\(rule.id)", body: body)
        } else {
            try await api.writeData("POST", "/recurring-invoices", body: body)
        }
    }
}

// MARK: Recurring expense

/// A recurring expense rule: a planned occurrence that becomes an actual expense on its date.
struct RecurringExpenseFormView: View {
    let target: FormTarget<RecurringExpense>

    @State private var name: String
    @State private var vendorId: Int?
    @State private var costText: String
    @State private var account: String
    @State private var countText: String
    @State private var unit: String
    @State private var startDate: Date
    @State private var hasEnd: Bool
    @State private var endDate: Date
    @State private var notes: String

    init(target: FormTarget<RecurringExpense>) {
        self.target = target
        let rule = target.record
        _name = State(initialValue: rule?.name ?? "")
        _vendorId = State(initialValue: rule?.vendorId ?? target.presetId)
        _costText = State(initialValue: NumberInput.plain(rule?.cost))
        _account = State(initialValue: rule?.account?.nilIfBlank ?? "Business")
        _countText = State(initialValue: String(rule?.intervalCount ?? 1))
        _unit = State(initialValue: rule?.intervalUnit?.nilIfBlank ?? "month")
        _startDate = State(initialValue: Format.localDate(rule?.startDate) ?? Date())
        _hasEnd = State(initialValue: rule?.endDate?.nilIfBlank != nil)
        _endDate = State(initialValue: Format.localDate(rule?.endDate) ?? Calendar.current.date(byAdding: .year, value: 1, to: Date()) ?? Date())
        _notes = State(initialValue: rule?.notes ?? "")
    }

    private var cost: Double? { NumberInput.parse(costText).flatMap { $0 >= 0 ? $0 : nil } }
    private var count: Int? { Int(countText.trimmingCharacters(in: .whitespaces)).flatMap { (1...52).contains($0) ? $0 : nil } }
    private var datesAreValid: Bool { !hasEnd || Format.localDay(endDate) >= Format.localDay(startDate) }

    var body: some View {
        FormSheet(title: target.record == nil ? "New Recurring Expense" : "Edit Recurring Expense",
                  saveLabel: target.record == nil ? "Create Rule" : "Save Changes",
                  canSave: name.nilIfBlank != nil && vendorId != nil && cost != nil && count != nil && datesAreValid, save: save) {
            Section {
                TextField("Expense name", text: $name)
                VendorPicker(selection: $vendorId)
                NumberField(title: "Cost", text: $costText)
                OptionPicker(title: "Account", selection: $account, options: FormOptions.expenseAccounts)
            }

            Section {
                LabeledContent("Repeat every") {
                    TextField("1", text: $countText)
                        .multilineTextAlignment(.trailing)
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        #endif
                        .labelsHidden()
                }
                Picker("Interval", selection: $unit) {
                    Text("Weeks").tag("week")
                    Text("Months").tag("month")
                    Text("Years").tag("year")
                }
                DatePicker("First occurrence", selection: $startDate, displayedComponents: .date)
                Toggle("Has a last occurrence", isOn: $hasEnd)
                if hasEnd { DatePicker("Last occurrence", selection: $endDate, displayedComponents: .date) }
            } header: {
                Text("Schedule")
            } footer: {
                if !datesAreValid {
                    Text("The last occurrence must be on or after the first.").foregroundStyle(Theme.danger)
                } else if count == nil {
                    Text("Repeat every must be a whole number from 1 to 52.").foregroundStyle(Theme.danger)
                }
            }

            Section("Notes") { TextField("Notes", text: $notes, axis: .vertical).lineLimit(3...8) }
        }
    }

    private func save(_ api: APIClient) async throws {
        guard let vendorId, let cost, let count else { return }
        let body = RecurringExpenseInput(
            name: name.trimmingCharacters(in: .whitespacesAndNewlines), vendorId: vendorId, cost: cost, account: account,
            intervalCount: count, intervalUnit: unit, startDate: Format.localDay(startDate),
            endDate: hasEnd ? Format.localDay(endDate) : nil, notes: notes.trimmingCharacters(in: .whitespacesAndNewlines))
        if let rule = target.record {
            try await api.writeData("PATCH", "/recurring-expenses/\(rule.id)", body: body)
        } else {
            try await api.writeData("POST", "/recurring-expenses", body: body)
        }
    }
}

// MARK: Pause and resume

/// The Pause or Resume button on a recurring rule's row.
struct PauseResumeButton: View {
    @Environment(AppSession.self) private var session
    /// `recurring-invoices` or `recurring-expenses`.
    let resource: String
    let id: Int
    let isActive: Bool

    @State private var isWorking = false
    @State private var error: String?

    var body: some View {
        Button {
            Task { await toggle() }
        } label: {
            if isWorking { ProgressView() } else { Label(isActive ? "Pause" : "Resume", menuIcon: isActive ? "circle-pause" : "circle-play") }
        }
        .buttonStyle(.bordered)
        .controlSize(.small)
        .disabled(isWorking)
        .alert("Couldn’t update the rule", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func toggle() async {
        guard let api = session.api else { return }
        isWorking = true
        defer { isWorking = false }
        do {
            try await api.writeData("PATCH", "/\(resource)/\(id)", body: ActiveInput(active: !isActive))
            session.didChangeData()
        } catch APIError.unauthorized {
            session.signOut()
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}
