import SwiftUI
import SeferBrand

/// One line of an invoice or recurring invoice while it is being edited. Amounts stay as text until saved.
struct LineDraft: Identifiable, Hashable {
    let id = UUID()
    var description = ""
    var hoursText = ""
    var rateText = ""
    var totalText = ""
    /// Kept from a line being edited; the form never changes them.
    var hourly: Bool?
    var discount = false

    init() {}

    init(line: InvoiceLine) {
        description = line.description ?? ""
        hoursText = NumberInput.plain(line.hours)
        rateText = NumberInput.plain(line.rate)
        // With hours and a rate the amount is worked out, so it is only kept when it is typed.
        totalText = line.hours != nil && line.rate != nil ? "" : NumberInput.plain(line.total ?? line.amount)
        hourly = line.hourly?.isOn
        discount = line.discount?.isOn ?? false
    }

    init(rule line: RuleLine) {
        description = line.description ?? ""
        hoursText = NumberInput.plain(line.hours)
        rateText = NumberInput.plain(line.rate)
        totalText = line.hours != nil && line.rate != nil ? "" : NumberInput.plain(line.total)
    }

    /// The first line of a new invoice: the client's open billable time at the client's rate.
    init(hourlyWork hours: Double, rate: Double?) {
        description = "Hourly Work"
        hoursText = NumberInput.plain(hours)
        rateText = NumberInput.plain(rate)
    }

    var hours: Double? { NumberInput.parse(hoursText) }
    var rate: Double? { NumberInput.parse(rateText) }
    /// Hours times rate when both are there (the amount is then not editable), otherwise the amount typed.
    var isWorkedOut: Bool { hours != nil && rate != nil }
    var total: Double? { isWorkedOut ? InvoiceMath.roundMoney(hours! * rate!) : NumberInput.parse(totalText) }

    var isBlank: Bool {
        [description, hoursText, rateText, totalText].allSatisfy { $0.nilIfBlank == nil }
    }

    /// Text in a number field that does not read as a number is a mistake worth stopping for.
    var isValid: Bool {
        [hoursText, rateText, totalText].allSatisfy { $0.nilIfBlank == nil || (NumberInput.parse($0) ?? -1) >= 0 }
    }

    var invoiceLine: InvoiceLineInput {
        InvoiceLineInput(description: description.nilIfBlank, hours: hours, rate: rate, total: total ?? 0, hourly: hourly, discount: discount)
    }

    var ruleLine: RuleLineInput {
        RuleLineInput(description: description.nilIfBlank, hours: hours, rate: rate, total: isWorkedOut ? nil : total)
    }
}

extension Array where Element == LineDraft {
    /// Lines with something in them; an empty row left at the end is ignored.
    var filled: [LineDraft] { filter { !$0.isBlank } }
    var allValid: Bool { allSatisfy(\.isValid) }
    var total: Double { InvoiceMath.roundMoney(filled.reduce(0) { $0 + ($1.total ?? 0) }) }
}

/// The line items section of an invoice form: description, hours, rate and amount for each, add and remove.
struct LineItemsEditor: View {
    @Binding var lines: [LineDraft]
    var currency = "USD"
    /// Shows the running total (an invoice has one; a recurring rule's amount depends on the client's rate when it runs).
    var showsTotal = true
    var footer: String?
    var onEdit: () -> Void = {}

    var body: some View {
        Section {
            ForEach($lines) { $line in
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("Line \((lines.firstIndex(where: { $0.id == line.id }) ?? 0) + 1)").font(Theme.tiny).foregroundStyle(Theme.secondary)
                        Spacer()
                        if lines.count > 1 {
                            Button("Remove", role: .destructive) {
                                lines.removeAll { $0.id == line.id }
                                onEdit()
                            }
                            .font(Theme.tiny)
                            .buttonStyle(.borderless)
                        }
                    }
                    TextField("Description", text: $line.description, axis: .vertical).lineLimit(1...4)
                    HStack(spacing: 10) {
                        amountField("Hours", text: $line.hoursText)
                        amountField("Rate", text: $line.rateText)
                        if line.isWorkedOut {
                            VStack(alignment: .trailing, spacing: 2) {
                                Text("Amount").font(Theme.tiny).foregroundStyle(Theme.secondary)
                                Text(Format.money(line.total, currency: currency)).monospacedDigit().frame(maxWidth: .infinity, alignment: .trailing)
                            }
                        } else {
                            amountField("Amount", text: $line.totalText)
                        }
                    }
                    if !line.isValid {
                        Text("Hours, rate and amount must be numbers.").font(Theme.tiny).foregroundStyle(Theme.danger)
                    }
                }
                .onChange(of: line) { onEdit() }
            }
            Button { lines.append(LineDraft()); onEdit() } label: { Label("Add Line Item", menuIcon: "circle-plus") }
            if showsTotal {
                LabeledContent("Total") { Text(Format.money(lines.total, currency: currency)).monospacedDigit().fontWeight(.semibold) }
            }
        } header: {
            Text("Line items")
        } footer: {
            if let footer { Text(footer) }
        }
    }

    private func amountField(_ title: String, text: Binding<String>) -> some View {
        VStack(alignment: .trailing, spacing: 2) {
            Text(title).font(Theme.tiny).foregroundStyle(Theme.secondary)
            TextField(title, text: text, prompt: Text("0"))
                .multilineTextAlignment(.trailing)
                #if os(iOS)
                .keyboardType(.decimalPad)
                #endif
                .labelsHidden()
                .padding(.vertical, 6)
                .padding(.horizontal, 8)
                .background(Theme.hover, in: .rect(cornerRadius: BrandLayout.radiusMedium))
        }
    }
}

/// A menu that adds an invoice template's text to a description.
struct TemplateMenu: View {
    @Environment(AppSession.self) private var session
    let clientId: Int?
    /// Invoices fill the placeholders in as the text goes in; recurring rules keep them for when each invoice is made.
    var expandsPlaceholders = true
    @Binding var text: String

    @State private var templates: [InvoiceTemplate] = []

    var body: some View {
        Menu {
            ForEach(templates) { template in
                Button(template.name) { insert(template) }
            }
        } label: {
            Label("Insert Template", menuIcon: "list-plus")
        }
        .disabled(templates.isEmpty)
        .task(id: clientId) { await load() }
    }

    private func load() async {
        templates = []
        guard let api = session.api, let clientId else { return }
        templates = (try? await api.get("/invoice-templates", query: ["client_id": String(clientId)])) ?? []
    }

    private func insert(_ template: InvoiceTemplate) {
        let body = template.description ?? ""
        let addition = expandsPlaceholders ? InvoiceMath.expandTemplate(body) : body
        let separator = text.isEmpty || text.hasSuffix("\n") ? "" : "\n"
        text += separator + addition
    }
}
