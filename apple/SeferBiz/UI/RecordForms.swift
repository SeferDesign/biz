import SwiftUI

// The forms for expenses, vendors, clients, years and invoice templates. Each follows the web app's form for the same record
// (`web/lib/record-fields.js`), sends only what the API's validation allows, and shows the server's message when it refuses.

// MARK: Expense

struct ExpenseFormView: View {
    let target: FormTarget<Expense>

    @State private var name: String
    @State private var vendorId: Int?
    @State private var date: Date
    @State private var costText: String
    @State private var account: String
    @State private var notes: String

    init(target: FormTarget<Expense>) {
        self.target = target
        let expense = target.record
        _name = State(initialValue: expense?.name ?? "")
        _vendorId = State(initialValue: expense?.vendorId ?? target.presetId)
        _date = State(initialValue: Format.localDate(expense?.date) ?? Date())
        _costText = State(initialValue: NumberInput.plain(expense?.cost))
        _account = State(initialValue: expense?.account?.nilIfBlank ?? "Business")
        _notes = State(initialValue: expense?.notes ?? "")
    }

    private var cost: Double? { NumberInput.parse(costText).flatMap { $0 >= 0 ? $0 : nil } }

    var body: some View {
        FormSheet(title: target.record == nil ? "New Expense" : "Edit Expense", saveLabel: target.record == nil ? "Add Expense" : "Save Changes",
                  canSave: name.nilIfBlank != nil && vendorId != nil && cost != nil, save: save) {
            Section {
                TextField("Expense name", text: $name)
                VendorPicker(selection: $vendorId)
                DatePicker("Date", selection: $date, displayedComponents: .date)
                NumberField(title: "Cost", text: $costText)
                OptionPicker(title: "Account", selection: $account, options: FormOptions.expenseAccounts)
            }
            Section("Notes") { TextField("Notes", text: $notes, axis: .vertical).lineLimit(3...8) }
        }
    }

    private func save(_ api: APIClient) async throws {
        guard let vendorId, let cost else { return }
        let body = ExpenseInput(name: name.trimmingCharacters(in: .whitespacesAndNewlines), vendorId: vendorId, date: Format.localDay(date),
                                cost: cost, account: account, notes: notes.trimmingCharacters(in: .whitespacesAndNewlines))
        if let expense = target.record {
            try await api.writeData("PATCH", "/expenses/\(expense.id)", body: body)
        } else {
            try await api.writeData("POST", "/expenses", body: body)
        }
    }
}

// MARK: Vendor

struct VendorFormView: View {
    let target: FormTarget<Vendor>

    @State private var name: String
    @State private var category: String
    @State private var notes: String

    init(target: FormTarget<Vendor>) {
        self.target = target
        _name = State(initialValue: target.record?.name ?? "")
        _category = State(initialValue: target.record?.category ?? "")
        _notes = State(initialValue: target.record?.notes ?? "")
    }

    var body: some View {
        FormSheet(title: target.record == nil ? "New Vendor" : "Edit Vendor", saveLabel: target.record == nil ? "Add Vendor" : "Save Changes",
                  canSave: name.nilIfBlank != nil, save: save) {
            Section {
                TextField("Vendor name", text: $name)
                OptionPicker(title: "Category", selection: $category, options: FormOptions.vendorCategories, noneLabel: "None")
            }
            Section("Notes") { TextField("Notes", text: $notes, axis: .vertical).lineLimit(3...8) }
        }
    }

    private func save(_ api: APIClient) async throws {
        let body = VendorInput(name: name.trimmingCharacters(in: .whitespacesAndNewlines), category: category,
                               notes: notes.trimmingCharacters(in: .whitespacesAndNewlines))
        if let vendor = target.record {
            try await api.writeData("PATCH", "/vendors/\(vendor.id)", body: body)
        } else {
            try await api.writeData("POST", "/vendors", body: body)
        }
    }
}

// MARK: Client

struct ClientFormView: View {
    let target: FormTarget<Client>

    @State private var values: ClientInput
    @State private var emailsText: String
    @State private var people: [KeyPersonDraft]
    @State private var rateText: String

    init(target: FormTarget<Client>) {
        self.target = target
        var input = ClientInput()
        if let client = target.record {
            input.parentId = client.parentId
            input.name = client.name ?? ""
            input.contact = client.contact ?? ""
            input.siteUrl = client.siteUrl ?? ""
            input.federalein = client.federalein ?? ""
            input.paymentTerms = client.paymentTerms?.nilIfBlank ?? "Net 15"
            input.preferredPaymenttype = client.preferredPaymenttype ?? ""
            input.timeBillable = client.timeBillable?.isOn ?? true
            input.archiveTimeOnInvoice = client.archiveTimeOnInvoice?.isOn ?? true
            input.address1 = client.address1 ?? ""
            input.address2 = client.address2 ?? ""
            input.city = client.city ?? ""
            input.state = client.state ?? ""
            input.zipcode = client.zipcode ?? ""
            input.international = client.international?.isOn ?? false
            input.intinfo = client.intinfo ?? ""
        }
        _values = State(initialValue: input)
        // The three accounting columns read as one field; the legacy single `email` is left alone.
        _emailsText = State(initialValue: [target.record?.emailAccounting, target.record?.emailAccounting2, target.record?.emailAccounting3]
            .compactMap { $0?.nilIfBlank }.joined(separator: ", "))
        _people = State(initialValue: (target.record?.keyPeople ?? []).map(KeyPersonDraft.init))
        _rateText = State(initialValue: NumberInput.plain(target.record?.currentrate))
    }

    private var emails: (emails: [String], error: String?) { EmailList.parse(emailsText) }
    private var rate: Double? { NumberInput.parse(rateText) }
    private var rateIsValid: Bool { rateText.nilIfBlank == nil || (rate ?? -1) >= 0 }

    var body: some View {
        FormSheet(title: target.record == nil ? "New Client" : "Edit Client", saveLabel: target.record == nil ? "Add Client" : "Save Changes",
                  canSave: values.name.nilIfBlank != nil && emails.error == nil && rateIsValid && people.allValid, save: save) {
            Section("Main info") {
                ClientPicker(title: "Parent client", selection: $values.parentId, noneLabel: "None", excluding: target.record?.id)
                TextField("Company name", text: $values.name)
                TextField("Contact", text: $values.contact)
                TextField("Accounting emails", text: $emailsText, axis: .vertical)
                    #if os(iOS)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    #endif
                    .autocorrectionDisabled()
                TextField("Website", text: $values.siteUrl)
                    #if os(iOS)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    #endif
                    .autocorrectionDisabled()
                TextField("Federal EIN", text: $values.federalein)
                if let problem = emails.error {
                    Text(problem).font(.footnote).foregroundStyle(Theme.danger)
                } else {
                    Text("Up to three, separated by commas. The first is the billing email.").font(.footnote).foregroundStyle(.secondary)
                }
            }
            Section {
                ForEach($people) { $person in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("Person \((people.firstIndex(where: { $0.id == person.id }) ?? 0) + 1)").font(.caption).foregroundStyle(.secondary)
                            Spacer()
                            Button("Remove", role: .destructive) { people.removeAll { $0.id == person.id } }
                                .font(.caption)
                                .buttonStyle(.borderless)
                        }
                        TextField("Name", text: $person.name)
                        TextField("Email (optional)", text: $person.email)
                            #if os(iOS)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            #endif
                            .autocorrectionDisabled()
                        Toggle("Include on invoice emails", isOn: $person.includeOnInvoices)
                        if !person.isBlank, let problem = person.problem {
                            Text(problem).font(.footnote).foregroundStyle(Theme.danger)
                        }
                    }
                }
                if people.count < KeyPersonDraft.limit {
                    Button { people.append(KeyPersonDraft()) } label: { Label("Add Person", systemImage: "plus.circle") }
                }
            } header: {
                Text("Key people")
            } footer: {
                Text("People at the client. Those included on invoice emails are copied on every invoice sent to this client.")
            }
            Section("Payment terms") {
                NumberField(title: "Hourly rate", text: $rateText)
                OptionPicker(title: "Payment terms", selection: $values.paymentTerms, options: FormOptions.paymentTerms)
                OptionPicker(title: "Preferred payment method", selection: $values.preferredPaymenttype, options: PaymentMethod.all, noneLabel: "None")
            }
            Section {
                Toggle("Time is billable", isOn: $values.timeBillable)
                Toggle("Archive time on invoices", isOn: $values.archiveTimeOnInvoice)
            } header: {
                Text("Time options")
            } footer: {
                Text("Turn billable off for retainer clients. Archiving moves a client’s open time onto an invoice when one is created.")
            }
            Section("Address") {
                TextField("Address line 1", text: $values.address1)
                TextField("Address line 2", text: $values.address2)
                TextField("City", text: $values.city)
                TextField("State / region", text: $values.state)
                TextField("Postal code", text: $values.zipcode)
                Toggle("International client", isOn: $values.international)
                TextField("International billing information", text: $values.intinfo, axis: .vertical)
            }
        }
    }

    private func save(_ api: APIClient) async throws {
        var body = values
        body.name = values.name.trimmingCharacters(in: .whitespacesAndNewlines)
        body.accountingEmails = emails.emails
        body.keyPeople = people.filled.map(\.person)
        body.currentrate = rateText.nilIfBlank == nil ? nil : rate
        if let client = target.record {
            try await api.writeData("PATCH", "/clients/\(client.id)", body: body)
        } else {
            try await api.writeData("POST", "/clients", body: body)
        }
    }
}

// MARK: Year

struct YearFormView: View {
    let target: FormTarget<YearRecord>

    @State private var yearText: String
    @State private var taxText: String
    @State private var goalText: String
    @State private var monthText: [String]

    init(target: FormTarget<YearRecord>) {
        self.target = target
        let record = target.record
        _yearText = State(initialValue: record.map { String($0.year) } ?? target.presetId.map(String.init) ?? "")
        _taxText = State(initialValue: record.map { NumberInput.plain(($0.taxrate ?? 0) * 100) } ?? "")
        _goalText = State(initialValue: NumberInput.plain(record?.goalYear))
        _monthText = State(initialValue: (0..<12).map { index in
            let goal = record?.goalsMonths.flatMap { $0.indices.contains(index) ? $0[index] : nil } ?? nil
            return goal.map { NumberInput.plain($0) } ?? ""
        })
    }

    private var year: Int? { Int(yearText.trimmingCharacters(in: .whitespaces)).flatMap { (1900...9999).contains($0) ? $0 : nil } }
    private var tax: Double? { taxText.nilIfBlank == nil ? 0 : NumberInput.parse(taxText).flatMap { (0...100).contains($0) ? $0 : nil } }
    private var goal: Double? { goalText.nilIfBlank == nil ? 0 : NumberInput.parse(goalText).flatMap { $0 >= 0 ? $0 : nil } }
    private var months: [Double]? {
        let values = monthText.map { $0.nilIfBlank == nil ? 0 : NumberInput.parse($0) }
        return values.allSatisfy { ($0 ?? -1) >= 0 } ? values.compactMap { $0 } : nil
    }

    var body: some View {
        FormSheet(title: target.record == nil ? "New Year" : "Edit \(target.record?.year ?? 0)", saveLabel: target.record == nil ? "Add Year" : "Save Changes",
                  canSave: year != nil && tax != nil && goal != nil && months != nil, save: save) {
            Section {
                LabeledContent("Calendar year") {
                    TextField("Year", text: $yearText, prompt: Text("2027"))
                        .multilineTextAlignment(.trailing)
                        #if os(iOS)
                        .keyboardType(.numberPad)
                        #endif
                        .labelsHidden()
                }
                NumberField(title: "Tax rate (%)", text: $taxText, prompt: "0")
                NumberField(title: "Annual goal", text: $goalText)
            }
            Section {
                ForEach(0..<12, id: \.self) { index in
                    NumberField(title: Format.monthName(index + 1), text: $monthText[index])
                }
            } header: {
                Text("Monthly goals")
            } footer: {
                Text("A month left empty counts as 0.")
            }
        }
    }

    private func save(_ api: APIClient) async throws {
        guard let year, let tax, let goal, let months else { return }
        let body = YearInput(year: year, taxrate: tax / 100, goalYear: goal, goalsMonths: months)
        if let record = target.record, let id = record.databaseId {
            try await api.writeData("PATCH", "/years/\(id)", body: body)
        } else {
            try await api.writeData("POST", "/years", body: body)
        }
    }
}

// MARK: Invoice template

struct TemplateFormView: View {
    let target: FormTarget<InvoiceTemplate>

    @State private var name: String
    @State private var clientId: Int?
    @State private var text: String

    init(target: FormTarget<InvoiceTemplate>) {
        self.target = target
        _name = State(initialValue: target.record?.name ?? "")
        _clientId = State(initialValue: target.record?.clientId)
        _text = State(initialValue: target.record?.description ?? "")
    }

    var body: some View {
        FormSheet(title: target.record == nil ? "New Template" : "Edit Template", saveLabel: target.record == nil ? "Add Template" : "Save Changes",
                  canSave: name.nilIfBlank != nil && text.nilIfBlank != nil, save: save) {
            Section {
                TextField("Template name", text: $name)
                ClientPicker(title: "Use for", selection: $clientId, noneLabel: "Every client")
            }
            Section {
                TextField("Description", text: $text, axis: .vertical).lineLimit(6...14)
            } header: {
                Text("Description")
            } footer: {
                Text("Use {today} or {yesterday} for a date (YYYY-MM-DD), {current_month} or {last_month} for a month name, and {current_year} for the year.")
            }
        }
    }

    private func save(_ api: APIClient) async throws {
        let body = TemplateInput(name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                                 description: text.trimmingCharacters(in: .whitespacesAndNewlines), clientId: clientId)
        if let template = target.record {
            try await api.writeData("PATCH", "/invoice-templates/\(template.id)", body: body)
        } else {
            try await api.writeData("POST", "/invoice-templates", body: body)
        }
    }
}
