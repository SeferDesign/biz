import SwiftUI

/// An invoice and its lines, for editing.
struct InvoiceEditing: Sendable {
    let invoice: Invoice
    let lines: [InvoiceLine]
}

/// Creates or edits an invoice the way the web app's invoice form does: client, date, description (with templates), line items,
/// and, for a new one, whether to keep it as a draft, email it, or (for a future date) schedule it, and whether to archive the
/// client's open time on it. Sending goes through the email call, which also marks the draft sent.
struct InvoiceFormView: View {
    @Environment(AppSession.self) private var session
    let target: FormTarget<InvoiceEditing>

    private enum Delivery: String, CaseIterable, Identifiable {
        case draft = "Draft", send = "Send now"
        var id: String { rawValue }
    }

    @State private var clients: [Client] = []
    @State private var summaries: [Int: TimeSummary] = [:]
    @State private var loadError: String?
    @State private var clientId: Int?
    @State private var date: Date
    @State private var sendTime: Date
    @State private var descriptionText: String
    @State private var lines: [LineDraft]
    @State private var linesEdited: Bool
    @State private var currency: String
    @State private var archiveTime = true
    @State private var archiveChosen = false
    @State private var delivery = Delivery.draft
    @State private var status: String
    @State private var paidDate: Date
    @State private var method: String
    /// Set once a new invoice has been saved, so saving again after a later step failed edits it instead of making another.
    @State private var createdId: Int?

    init(target: FormTarget<InvoiceEditing>) {
        self.target = target
        let editing = target.record
        let invoice = editing?.invoice
        _clientId = State(initialValue: invoice?.clientId ?? target.presetId)
        _date = State(initialValue: Format.localDate(invoice?.date) ?? Date())
        _sendTime = State(initialValue: Format.localTime(invoice?.scheduledTime) ?? (Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: Date()) ?? Date()))
        _descriptionText = State(initialValue: invoice?.description ?? "")
        _lines = State(initialValue: editing.map { $0.lines.isEmpty ? [LineDraft()] : $0.lines.map(LineDraft.init(line:)) } ?? [LineDraft()])
        _linesEdited = State(initialValue: editing != nil)
        _currency = State(initialValue: invoice?.currency?.nilIfBlank ?? "USD")
        _status = State(initialValue: invoice.map { $0.isPaid ? "paid" : ($0.status == "sent" ? "sent" : "draft") } ?? "draft")
        _paidDate = State(initialValue: Format.localDate(invoice?.paiddate) ?? Date())
        _method = State(initialValue: invoice?.paymenttype ?? "")
    }

    private var isNew: Bool { target.record == nil }
    private var existingId: Int? { target.record?.invoice.id ?? createdId }
    private var originalStatus: String { target.record?.invoice.status ?? "draft" }
    private var isScheduled: Bool { isNew && Format.localDay(date) > Format.localDay(Date()) }
    private var client: Client? { clients.first { $0.id == clientId } }
    private var clientName: String { client?.displayName ?? "the client" }
    private var currencyIsValid: Bool { currency.trimmingCharacters(in: .whitespaces).count == 3 }
    /// Marking a draft as sent emails it, as the web form does.
    private var willEmail: Bool {
        isNew ? (!isScheduled && delivery == .send) : (originalStatus == "draft" && status == "sent")
    }

    private var saveLabel: String {
        if !isNew { return willEmail ? "Save and Send" : "Save Changes" }
        if isScheduled { return "Create and Schedule" }
        return delivery == .send ? "Create and Send" : "Create Draft"
    }

    private var recipients: String {
        let emails = client?.invoiceEmails ?? []
        return emails.isEmpty ? "\(clientName)’s billing contacts" : emails.joined(separator: ", ")
    }

    var body: some View {
        FormSheet(title: isNew ? "New Invoice" : "Edit Invoice", saveLabel: saveLabel,
                  canSave: clientId != nil && lines.allValid && currencyIsValid, message: loadError,
                  confirmation: willEmail ? FormConfirmation(title: "Email this invoice?", message: "This emails the invoice to \(recipients) right away.", button: "Send Now") : nil,
                  save: save) {
            Section {
                Picker("Client", selection: $clientId) {
                    Text("Choose…").tag(Int?.none)
                    ForEach(clients) { Text($0.displayName).tag(Int?.some($0.id)) }
                }
                DatePicker(isNew ? "Invoice date" : "Issue date", selection: $date, displayedComponents: .date)
                if isScheduled { DatePicker("Send time", selection: $sendTime, displayedComponents: .hourAndMinute) }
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
                if isScheduled { Text("A future date schedules the invoice to be emailed at that time.") }
            }

            Section {
                TextField("Description", text: $descriptionText, axis: .vertical).lineLimit(3...8)
                TemplateMenu(clientId: clientId, text: $descriptionText)
            } header: {
                Text("Description")
            }

            LineItemsEditor(lines: $lines, currency: currency,
                            footer: "Hours times rate is worked out for you; leave the rate empty to type an amount.",
                            onEdit: { linesEdited = true })

            if isNew {
                Section {
                    if !isScheduled {
                        Picker("When", selection: $delivery) { ForEach(Delivery.allCases) { Text($0.rawValue).tag($0) } }
                            .pickerStyle(.segmented)
                    }
                    Toggle("Archive open time", isOn: Binding(get: { archiveTime }, set: { archiveTime = $0; archiveChosen = true }))
                } footer: {
                    Text(archiveCaption)
                }
            } else {
                Section("Status") {
                    Picker("Status", selection: $status) {
                        Text("Draft").tag("draft")
                        Text("Sent").tag("sent")
                        Text("Paid").tag("paid")
                    }
                    if status == "paid" {
                        DatePicker("Paid on", selection: $paidDate, displayedComponents: .date)
                        OptionPicker(title: "Payment method", selection: $method, options: PaymentMethod.all, noneLabel: "Not set")
                    }
                    if willEmail { Text("Saving emails this invoice to \(recipients).").font(Theme.tiny).foregroundStyle(Theme.secondary) }
                }
            }
        }
        .task { await load() }
        .onChange(of: clientId) { applyClientDefaults() }
    }

    private var archiveCaption: String {
        guard let client, let time = summaries[client.id], time.openBillableMinutes + time.openUnbillableMinutes > 0 else {
            return "\(clientName) has no open time."
        }
        return "Moves \(Format.hours(time.openBillableMinutes)) h billable and \(Format.hours(time.openUnbillableMinutes)) h unbillable open time for \(clientName) onto this invoice, so it is not invoiced twice."
    }

    // MARK: Loading

    private func load() async {
        guard let api = session.api else { return }
        do {
            async let clientList: [Client] = api.get("/clients")
            async let summaryList: [TimeSummary] = api.get("/time-entries/summary")
            let all = try await clientList
            clients = all.sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
            summaries = Dictionary(try await summaryList.map { ($0.clientId, $0) }, uniquingKeysWith: { first, _ in first })
            applyClientDefaults()
        } catch APIError.unauthorized {
            session.signOut()
        } catch is CancellationError {
        } catch {
            loadError = error.localizedDescription
        }
    }

    /// For a new invoice, the client decides whether open time is archived and what the first line bills, until it is edited.
    private func applyClientDefaults() {
        guard isNew, createdId == nil, let client else { return }
        if !archiveChosen { archiveTime = client.archiveTimeOnInvoice?.isOn ?? true }
        guard !linesEdited else { return }
        let hours = InvoiceMath.hoursToBill(minutes: summaries[client.id]?.openBillableMinutes)
        lines = [hours > 0 ? LineDraft(hourlyWork: hours, rate: client.currentrate) : LineDraft()]
    }

    // MARK: Saving

    private func save(_ api: APIClient) async throws {
        guard let clientId else { return }
        let filled = lines.filled
        let cost = lines.total
        let code = currency.trimmingCharacters(in: .whitespaces).uppercased()
        let text = descriptionText.trimmingCharacters(in: .whitespacesAndNewlines)

        let id: Int
        if let existing = existingId {
            // Editing: a draft being sent stays a draft until the email goes out, which is what marks it sent.
            let saved = willEmail ? "draft" : status
            try await api.writeData("PATCH", "/invoices/\(existing)", body: InvoiceEditInput(
                clientId: clientId, date: Format.localDay(date), description: text, cost: cost, currency: code, status: saved,
                paiddate: saved == "paid" ? Format.localDay(paidDate) : nil, paymenttype: saved == "paid" ? method.nilIfBlank : nil))
            id = existing
        } else {
            let scheduled = isScheduled
            let created: Invoice = try await api.write("POST", "/invoices", body: NewInvoiceInput(
                clientId: clientId, date: Format.localDay(date), description: text, cost: cost, currency: code,
                scheduledDate: scheduled ? Format.localDay(date) : nil, scheduledTime: scheduled ? Format.localClock(sendTime) : nil,
                archiveTime: archiveTime))
            createdId = created.id
            id = created.id
        }
        // The invoice exists now, so the lists should show it even if a later step fails.
        session.didChangeData()

        do {
            try await api.writeData("PUT", "/invoices/\(id)/lines", body: filled.map(\.invoiceLine))
        } catch is CancellationError {
            throw CancellationError()
        } catch APIError.unauthorized {
            throw APIError.unauthorized
        } catch {
            throw APIError.server(status: 0, message: "The invoice was saved, but its line items were not: \(error.localizedDescription) Save again to retry.")
        }
        if willEmail {
            do {
                try await api.action("POST", "/invoices/\(id)/email")
            } catch is CancellationError {
                throw CancellationError()
            } catch APIError.unauthorized {
                throw APIError.unauthorized
            } catch {
                throw APIError.server(status: 0, message: "The invoice was saved as a draft, but the email was not sent: \(error.localizedDescription) Save again to retry.")
            }
        }
    }
}
