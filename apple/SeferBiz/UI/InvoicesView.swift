import QuickLook
import SwiftUI

enum InvoiceFilter: String, CaseIterable, Identifiable {
    case recent = "Recent", past = "Past", upcoming = "Upcoming"
    var id: String { rawValue }

    var query: [String: String] {
        switch self {
        case .recent: ["recent": "true"]
        case .past: ["inactive": "true"]
        case .upcoming: ["future": "true"]
        }
    }
}

enum InvoiceStatusFilter: String, CaseIterable, Identifiable {
    case all = "All statuses", draft = "Draft", sent = "Sent", paid = "Paid"
    var id: String { rawValue }

    /// Combined with the date filter's query.
    var query: [String: String] { self == .all ? [:] : ["status": rawValue.lowercased()] }
}

struct InvoiceRow: View {
    let invoice: Invoice
    var showClient = true

    var body: some View {
        MoneyRow(
            primary: showClient ? invoice.clientLabel : invoice.label,
            secondary: invoice.description?.nilIfBlank,
            tertiary: (showClient ? "\(invoice.label) · " : "") + Format.day(invoice.date),
            amount: Format.money(invoice.amount, currency: invoice.currency),
            badge: invoice.displayStatus
        )
    }
}

struct InvoicesView: View {
    @State private var filter = InvoiceFilter.recent
    @State private var statusFilter = InvoiceStatusFilter.all
    @State private var creating: FormTarget<InvoiceEditing>?

    var body: some View {
        MasterDetail(emptyTitle: "Select an invoice", emptyImage: "doc.text") { selection in
            PagedList<Invoice, _, _>(path: "/invoices", query: filter.query.merging(statusFilter.query) { $1 }, emptyTitle: "No \(statusFilter == .all ? "" : statusFilter.rawValue.lowercased() + " ")\(filter.rawValue.lowercased()) invoices", selection: selection, header: { _ in
                Section {
                    Button { creating = FormTarget() } label: { Label("New Invoice", systemImage: "plus.circle.fill") }
                    Picker("Show", selection: $filter) {
                        ForEach(InvoiceFilter.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    Picker("Status", selection: $statusFilter) {
                        ForEach(InvoiceStatusFilter.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    if filter == .upcoming && statusFilter == .all { ScheduledRulesSection() }
                }
            }) { invoice in
                NavigationLink(value: Route.invoice(invoice.id)) { InvoiceRow(invoice: invoice) }
            }
            .navigationTitle("Invoices")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Menu("More", systemImage: "ellipsis.circle") {
                        Button("Recurring invoices", systemImage: "arrow.triangle.2.circlepath") { selection.wrappedValue = .recurringInvoices }
                        Button("Templates", systemImage: "text.badge.plus") { selection.wrappedValue = .templates }
                    }
                }
            }
        }
        .sheet(item: $creating) { InvoiceFormView(target: $0) }
    }
}

/// The invoices recurring rules will create, shown above the future-dated invoices.
private struct ScheduledRulesSection: View {
    @Environment(AppSession.self) private var session
    @State private var rules: [RecurringInvoice] = []
    @State private var clients: [Int: Client] = [:]

    var body: some View {
        Group {
            if !rules.isEmpty {
                Text("Scheduled by recurring rules").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                ForEach(rules) { rule in
                    let client = rule.clientId.flatMap { clients[$0] }
                    MoneyRow(
                        primary: client?.displayName ?? rule.name,
                        secondary: rule.name,
                        tertiary: Format.day(rule.nextDate),
                        amount: Format.money(estimate(rule, client: client), currency: rule.currency),
                        badge: rule.delivery == "send" ? "scheduled to send" : "scheduled draft"
                    )
                }
            }
        }
        .task {
            guard let api = session.api else { return }
            async let ruleList: [RecurringInvoice] = api.get("/recurring-invoices")
            async let clientList: [Client] = api.get("/clients")
            guard let fetchedRules = try? await ruleList, let fetchedClients = try? await clientList else { return }
            rules = fetchedRules.filter { $0.isActive && $0.nextDate != nil }.sorted { ($0.nextDate ?? "", $0.id) < ($1.nextDate ?? "", $1.id) }
            clients = Dictionary(fetchedClients.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        }
    }

    /// Estimated amount of the invoice a rule will create; blank rates use the client's rate.
    private func estimate(_ rule: RecurringInvoice, client: Client?) -> Double {
        (rule.lineItems ?? []).reduce(0) { sum, line in
            if let total = line.total { return sum + total }
            if let hours = line.hours, let rate = line.rate ?? client?.currentrate { return sum + hours * rate }
            return sum
        }
    }
}

// MARK: Detail

private struct InvoiceBundle: Sendable {
    let invoice: Invoice
    let lines: [InvoiceLine]
    let client: Client?
    let payments: [InvoicePayment]
    let emails: [InvoiceEmailSend]
}

struct InvoiceDetailView: View {
    @Environment(AppSession.self) private var session
    let id: Int
    @State private var editing: FormTarget<InvoiceEditing>?
    @State private var pdfURL: URL?
    @State private var pdfError: String?
    @State private var isLoadingPDF = false

    var body: some View {
        Loaded(reloadID: id, load: { api in
            let invoice: Invoice = try await api.get("/invoices/\(id)")
            async let lines: [InvoiceLine] = api.get("/invoices/\(id)/lines")
            async let payments: [InvoicePayment] = api.get("/invoices/\(id)/payments")
            async let emails: [InvoiceEmailSend] = api.get("/invoices/\(id)/email-sends")
            async let client: Client? = invoice.clientId == nil ? nil : try? await api.get("/clients/\(invoice.clientId!)")
            return try await InvoiceBundle(invoice: invoice, lines: lines, client: client, payments: payments, emails: emails)
        }) { bundle in
            InvoiceDetailContent(bundle: bundle)
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Edit", systemImage: "pencil") { editing = FormTarget(record: InvoiceEditing(invoice: bundle.invoice, lines: bundle.lines)) }
                    }
                }
        }
        .sheet(item: $editing) { InvoiceFormView(target: $0) }
        .navigationTitle("Invoice #\(id)")
        .inlineTitle()
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    Task { await loadPDF() }
                } label: {
                    if isLoadingPDF { ProgressView() } else { Label("PDF", systemImage: "arrow.down.doc") }
                }
                .disabled(isLoadingPDF)
            }
        }
        .quickLookPreview($pdfURL)
        .alert("Couldn’t open the PDF", isPresented: Binding(get: { pdfError != nil }, set: { if !$0 { pdfError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(pdfError ?? "")
        }
    }

    private func loadPDF() async {
        guard let api = session.api else { return }
        isLoadingPDF = true
        defer { isLoadingPDF = false }
        do {
            let data = try await api.getData("/invoices/\(id)/pdf")
            let url = FileManager.default.temporaryDirectory.appending(path: "Invoice-\(id).pdf")
            try data.write(to: url, options: .atomic)
            pdfURL = url
        } catch {
            pdfError = error.localizedDescription
        }
    }
}

private struct InvoiceDetailContent: View {
    let bundle: InvoiceBundle
    private var invoice: Invoice { bundle.invoice }

    var body: some View {
        DetailForm {
            InvoiceActionsSection(invoice: invoice, client: bundle.client)
            Section {
                LabeledContent("Amount") { Text(Format.money(invoice.amount, currency: invoice.currency)).monospacedDigit().fontWeight(.semibold) }
                LabeledContent("Status") { StatusBadge(status: invoice.displayStatus) }
                LabeledContent("Client") {
                    if let clientId = invoice.clientId {
                        NavigationLink(bundle.client?.displayName ?? invoice.clientLabel, value: Route.client(clientId))
                    } else {
                        Text(Format.emptyValue)
                    }
                }
                if invoice.isPaid { DetailLine(label: "Payment type", value: invoice.paymenttype) }
                DetailLine(label: "Issue date", value: Format.day(invoice.date))
                if invoice.isPaid { DetailLine(label: "Paid date", value: Format.day(invoice.paiddate)) }
                if let scheduled = invoice.scheduledDate {
                    DetailLine(label: "Scheduled", value: "\(Format.day(scheduled))\(invoice.scheduledTime.map { " at \(Format.clock($0))" } ?? "")")
                }
            }
            if let description = invoice.description?.nilIfBlank {
                Section("Description") { Text(description).textSelection(.enabled) }
            }
            Section("Itemized services") {
                if bundle.lines.isEmpty { Text("No line items.").foregroundStyle(.secondary) }
                ForEach(bundle.lines) { line in
                    HStack(alignment: .firstTextBaseline) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(line.description?.nilIfBlank ?? Format.emptyValue)
                            if let hours = line.hours, let rate = line.rate, rate > 0 {
                                Text("\(hours.formatted()) h × \(Format.money(rate))").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        Spacer(minLength: 8)
                        Text(Format.money(line.total ?? line.amount, currency: invoice.currency)).monospacedDigit()
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            if !bundle.payments.isEmpty {
                Section("Online payments · \(bundle.payments.count) via Stripe") {
                    ForEach(bundle.payments) { payment in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(payment.methodLabel)
                                StatusBadge(status: payment.status ?? "unknown")
                                Spacer()
                                Text(Format.money(payment.amount, currency: payment.currency)).monospacedDigit()
                            }
                            Text("Submitted \(Format.dateTime(payment.submittedAt))" + (payment.completedAt == nil ? "" : " · completed \(Format.dateTime(payment.completedAt))"))
                                .font(.caption).foregroundStyle(.secondary)
                            if let failure = payment.failureMessage?.nilIfBlank { Text(failure).font(.caption).foregroundStyle(Theme.danger) }
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
            if !bundle.emails.isEmpty {
                Section("Emailed to") {
                    ForEach(bundle.emails) { send in
                        LabeledContent(send.recipient ?? Format.emptyValue) { Text(Format.dateTime(send.sentAt)) }
                    }
                }
            }
        }
    }
}

// MARK: Recurring invoices and templates

struct RecurringInvoicesView: View {
    @State private var editing: FormTarget<RecurringInvoice>?

    var body: some View {
        Loaded(load: { api in
            async let rules: [RecurringInvoice] = api.get("/recurring-invoices")
            async let clients: [Client] = api.get("/clients")
            return try await (rules, Dictionary(clients.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }))
        }) { rules, clients in
            List {
                if rules.isEmpty { Text("No recurring invoices.").foregroundStyle(.secondary) }
                ForEach(rules) { rule in
                    VStack(alignment: .leading, spacing: 8) {
                        Button { editing = FormTarget(record: rule) } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(rule.name).font(.body.weight(.medium))
                                    Spacer()
                                    StatusBadge(status: rule.statusLabel)
                                }
                                Text(rule.clientId.flatMap { clients[$0]?.displayName } ?? Format.emptyValue).font(.subheadline)
                                Text(rule.schedule).font(.caption).foregroundStyle(.secondary)
                                Text("\(rule.delivery == "send" ? "Create and send" : "Draft") · \(rule.archiveTime?.isOn == true ? "archives logged time" : "leaves time open") · next run \(Format.day(rule.nextDate))")
                                    .font(.caption).foregroundStyle(.secondary)
                                if let error = rule.lastError?.nilIfBlank { Text(error).font(.caption).foregroundStyle(Theme.danger) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Edits this rule")
                        if rule.isActive || rule.nextDate != nil {
                            PauseResumeButton(resource: "recurring-invoices", id: rule.id, isActive: rule.isActive)
                        } else {
                            Text("Ended").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        .navigationTitle("Recurring invoices")
        .inlineTitle()
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("New Recurring Invoice", systemImage: "plus") { editing = FormTarget() }
            }
        }
        .sheet(item: $editing) { RecurringInvoiceFormView(target: $0) }
    }
}

struct TemplatesView: View {
    @State private var editing: FormTarget<InvoiceTemplate>?

    var body: some View {
        Loaded(load: { api in
            async let templates: [InvoiceTemplate] = api.get("/invoice-templates")
            async let clients: [Client] = api.get("/clients")
            return try await (templates, Dictionary(clients.map { ($0.id, $0.displayName) }, uniquingKeysWith: { first, _ in first }))
        }) { templates, clientNames in
            let global = templates.filter { $0.clientId == nil }.sorted { $0.name < $1.name }
            let byClient = Dictionary(grouping: templates.filter { $0.clientId != nil }, by: { $0.clientId! })
            List {
                if templates.isEmpty { Text("No invoice templates yet.").foregroundStyle(.secondary) }
                if !global.isEmpty {
                    Section("Global templates") { ForEach(global) { row($0) } }
                }
                ForEach(byClient.keys.sorted { (clientNames[$0] ?? "") < (clientNames[$1] ?? "") }, id: \.self) { clientId in
                    Section(clientNames[clientId] ?? "Client \(clientId)") {
                        ForEach((byClient[clientId] ?? []).sorted { $0.name < $1.name }) { row($0) }
                    }
                }
            }
        }
        .navigationTitle("Invoice templates")
        .inlineTitle()
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("New Template", systemImage: "plus") { editing = FormTarget() }
            }
        }
        .sheet(item: $editing) { TemplateFormView(target: $0) }
    }

    private func row(_ template: InvoiceTemplate) -> some View {
        Button { editing = FormTarget(record: template) } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text(template.name).font(.body.weight(.medium))
                if let description = template.description?.nilIfBlank { Text(description).font(.subheadline).foregroundStyle(.secondary).lineLimit(3) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Edits this template")
    }
}
