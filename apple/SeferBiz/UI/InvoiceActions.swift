import SwiftUI
import SeferBrand
import SeferUI

/// Send a draft by email, or mark an invoice paid, as the web app's invoice buttons do.
struct InvoiceActionsSection: View {
    @Environment(AppSession.self) private var session
    let invoice: Invoice
    let client: Client?

    @State private var confirmSend = false
    @State private var showPaid = false
    @State private var isSending = false
    @State private var error: String?

    /// A draft that is scheduled sends itself at its time, so it is not offered here.
    private var canSend: Bool { invoice.status == "draft" && invoice.scheduledDate == nil }
    private var canMarkPaid: Bool { !invoice.isPaid }

    private var recipients: String {
        let emails = client?.invoiceEmails ?? []
        return emails.isEmpty ? "the client’s billing contacts" : emails.joined(separator: ", ")
    }

    var body: some View {
        if canSend || canMarkPaid {
            Section {
                HStack(spacing: 8) {
                    if canSend {
                        Button {
                            confirmSend = true
                        } label: {
                            if isSending { ProgressView().controlSize(.small) } else { Label("Send Invoice", menuIcon: "send") }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(isSending)
                    }
                    if canMarkPaid {
                        Button { showPaid = true } label: { Label("Mark as Paid", menuIcon: "circle-check") }
                            .buttonStyle(.quiet)
                            .disabled(isSending)
                    }
                }
            }
            .confirmationDialog("Email invoice \(invoice.label)?", isPresented: $confirmSend, titleVisibility: .visible) {
                Button("Send Now") { Task { await send() } }
            } message: {
                Text("This emails the invoice to \(recipients) right away and marks it as sent.")
            }
            .sheet(isPresented: $showPaid) { MarkPaidSheet(invoice: invoice, client: client) }
            .alert("Couldn’t send the invoice", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(error ?? "")
            }
        }
    }

    /// The email route sends the invoice and, for a draft, marks it sent itself; it is the only call needed.
    private func send() async {
        guard let api = session.api else { return }
        isSending = true
        defer { isSending = false }
        do {
            try await api.action("POST", "/invoices/\(invoice.id)/email")
            session.didChangeData()
        } catch APIError.unauthorized {
            session.signOut()
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct MarkPaidSheet: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    let invoice: Invoice
    let client: Client?

    @State private var paidDate = Date()
    @State private var method: String
    @State private var isSaving = false
    @State private var error: String?

    init(invoice: Invoice, client: Client?) {
        self.invoice = invoice
        self.client = client
        _method = State(initialValue: invoice.paymenttype?.nilIfBlank ?? client?.preferredPaymenttype?.nilIfBlank ?? "")
    }

    private var methods: [String] {
        // An existing value that is not in the usual list stays selectable.
        method.isEmpty || PaymentMethod.all.contains(method) ? PaymentMethod.all : PaymentMethod.all + [method]
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Invoice") { Text("\(invoice.label), \(Format.money(invoice.amount, currency: invoice.currency))") }
                    DatePicker("Paid on", selection: $paidDate, displayedComponents: .date)
                    Picker("Payment method", selection: $method) {
                        Text("Not set").tag("")
                        ForEach(methods, id: \.self) { Text($0).tag($0) }
                    }
                }
                if let error {
                    Section { Label(error, icon: "triangle-alert").foregroundStyle(Theme.danger) }
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Mark as Paid")
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if isSaving { ProgressView() } else { Button("Save") { Task { await save() } } }
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 300)
        #endif
    }

    private func save() async {
        guard let api = session.api else { return }
        isSaving = true
        error = nil
        defer { isSaving = false }
        do {
            try await api.writeData("PATCH", "/invoices/\(invoice.id)",
                                    body: InvoicePaidInput(paiddate: Format.localDay(paidDate), paymenttype: method.nilIfBlank))
            session.didChangeData()
            dismiss()
        } catch APIError.unauthorized {
            session.signOut()
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}
