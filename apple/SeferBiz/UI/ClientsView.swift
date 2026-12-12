import SwiftUI

struct ClientsView: View {
    @State private var creating: FormTarget<Client>?

    var body: some View {
        MasterDetail(emptyTitle: "Select a client", emptyImage: "person.2") { selection in
            PagedList<Client, EmptyView, _>(path: "/clients", emptyTitle: "No clients yet", selection: selection, header: { _ in EmptyView() }) { client in
                NavigationLink(value: Route.client(client.id)) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(client.displayName).font(.body.weight(.medium))
                        if let contact = client.contact?.nilIfBlank { Text(contact).font(.subheadline).foregroundStyle(.secondary) }
                        HStack {
                            Text(client.billingEmail ?? Format.emptyValue)
                            Spacer()
                            if let rate = client.currentrate, rate > 0 { Text("\(Format.money(rate))/h").monospacedDigit() }
                        }
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    }
                    .padding(.vertical, 2)
                }
            }
            .navigationTitle("Clients")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("New Client", systemImage: "plus") { creating = FormTarget() }
                }
            }
        }
        .sheet(item: $creating) { ClientFormView(target: $0) }
    }
}

private struct ClientBundle: Sendable {
    let client: Client
    let allClients: [Client]
    let invoices: [Invoice]
    let time: TimeSummary?
}

struct ClientDetailView: View {
    let id: Int
    @State private var logging: TimeEntryFormTarget?
    @State private var editing: FormTarget<Client>?
    @State private var invoicing: FormTarget<InvoiceEditing>?

    var body: some View {
        Loaded(reloadID: id, load: { api in
            async let client: Client = api.get("/clients/\(id)")
            async let clients: [Client] = api.get("/clients")
            async let invoices: [Invoice] = api.get("/invoices")
            async let time: [TimeSummary] = api.get("/time-entries/summary", query: ["client_id": String(id)])
            return try await ClientBundle(client: client, allClients: clients, invoices: invoices, time: time.first)
        }) { bundle in
            ClientDetailContent(bundle: bundle)
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Edit", systemImage: "pencil") { editing = FormTarget(record: bundle.client) }
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button("New Invoice", systemImage: "doc.badge.plus") { invoicing = FormTarget(presetId: id) }
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button("Log Time", systemImage: "clock.badge.plus") { logging = TimeEntryFormTarget(clientId: id) }
                    }
                }
        }
        .sheet(item: $logging) { TimeEntryFormView(target: $0) }
        .sheet(item: $editing) { ClientFormView(target: $0) }
        .sheet(item: $invoicing) { InvoiceFormView(target: $0) }
        .inlineTitle()
    }
}

private struct ClientDetailContent: View {
    let bundle: ClientBundle

    private var client: Client { bundle.client }
    private var parent: Client? { client.parentId.flatMap { id in bundle.allClients.first { $0.id == id } } }
    private var children: [Client] { bundle.allClients.filter { $0.parentId == client.id } }
    /// Invoices for this client and its child organizations, newest first.
    private var invoices: [Invoice] {
        let ids = Set([client.id] + children.map(\.id))
        return bundle.invoices.filter { ids.contains($0.clientId ?? -1) }
            .sorted { ($0.date ?? "", $0.id) > ($1.date ?? "", $1.id) }
    }
    private var outstanding: String {
        var totals: [String: Double] = [:]
        for invoice in invoices where invoice.status != "draft" && !invoice.isPaid {
            totals[invoice.currency ?? "USD", default: 0] += invoice.amount
        }
        return totals.isEmpty ? Format.money(0) : totals.sorted { $0.key < $1.key }.map { Format.money($0.value, currency: $0.key) }.joined(separator: " · ")
    }

    var body: some View {
        DetailForm {
            Section("Main info") {
                if let parent {
                    LabeledContent("Parent") { NavigationLink(parent.displayName, value: Route.client(parent.id)) }
                }
                if !children.isEmpty {
                    ForEach(children) { child in
                        LabeledContent("Child organization") { NavigationLink(child.displayName, value: Route.client(child.id)) }
                    }
                }
                DetailLine(label: "Contact", value: client.contact)
                if !client.accountingEmails.isEmpty {
                    LabeledContent("Accounting emails") {
                        VStack(alignment: .trailing) {
                            ForEach(Array(client.accountingEmails.enumerated()), id: \.offset) { index, email in
                                Text(index == 0 && client.accountingEmails.count > 1 ? "\(email) · billing" : email).textSelection(.enabled)
                            }
                        }
                    }
                }
                ForEach(Array((client.keyPeople ?? []).enumerated()), id: \.offset) { _, person in
                    LabeledContent(person.name) {
                        VStack(alignment: .trailing) {
                            if let email = person.email?.nilIfBlank { Text(email).textSelection(.enabled) }
                            if person.includeOnInvoices { Text("On invoice emails").font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
                if let site = client.siteUrl?.nilIfBlank {
                    LabeledContent("Website") { if let url = URL(string: site) { Link(site, destination: url) } else { Text(site) } }
                }
                DetailLine(label: "Federal EIN", value: client.federalein)
                DetailLine(label: "Address", value: client.mailingAddress)
                if client.international?.isOn == true { DetailLine(label: "International client", value: "Yes") }
                DetailLine(label: "International billing information", value: client.intinfo)
            }
            Section("Payment terms") {
                DetailLine(label: "Hourly rate", value: (client.currentrate ?? 0) > 0 ? Format.money(client.currentrate) : nil)
                DetailLine(label: "Payment terms", value: client.paymentTerms?.nilIfBlank ?? "Net 15")
                DetailLine(label: "Preferred payment method", value: client.preferredPaymenttype)
                DetailLine(label: "Outstanding balance", value: outstanding)
            }
            if let time = bundle.time {
                Section("Time options") {
                    let rate = client.currentrate ?? 0
                    let openHours = Double(Format.hours(time.openBillableMinutes)) ?? 0
                    DetailLine(label: "Open billable time", value: "\(Format.hours(time.openBillableMinutes)) h"
                               + (rate > 0 && time.openBillableMinutes > 0 ? " · \(Format.money(openHours * rate)) at \(Format.money(rate))/h" : ""))
                    DetailLine(label: "Open unbillable time", value: "\(Format.hours(time.openUnbillableMinutes)) h")
                    DetailLine(label: "Archived time", value: "\(Format.hours(time.archivedBillableMinutes)) h billable · \(Format.hours(time.archivedUnbillableMinutes)) h unbillable")
                    DetailLine(label: "Time is billable", value: client.timeBillable?.isOn == true ? "Yes" : "No")
                    DetailLine(label: "Archive time on invoices", value: client.archiveTimeOnInvoice?.isOn == true ? "Yes" : "No")
                }
            }
            let paid = InvoiceMath.paidByYear(invoices)
            if !paid.rows.isEmpty {
                Section("By year") {
                    ForEach(paid.rows) { PaidYearRow(row: $0) }
                    PaidYearRow(row: paid.total).fontWeight(.semibold)
                }
            }
            Section("Invoices") {
                if invoices.isEmpty {
                    Text("No invoices yet.").foregroundStyle(.secondary)
                }
                ForEach(invoices) { invoice in
                    NavigationLink(value: Route.invoice(invoice.id)) { InvoiceRow(invoice: invoice, showClient: false) }
                }
            }
        }
        .navigationTitle(client.displayName)
    }
}

/// A year of paid invoices (or the total): the invoice count and the amount paid.
private struct PaidYearRow: View {
    let row: InvoiceMath.PaidYear

    var body: some View {
        LabeledContent {
            Text(row.amounts.sorted { $0.key < $1.key }.map { Format.money($0.value, currency: $0.key) }.joined(separator: " · ")).monospacedDigit()
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.year)
                Text(row.count == 1 ? "1 invoice" : "\(row.count) invoices").font(.caption).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
