import Foundation

// The JSON bodies the app sends, encoded with snake_case keys (`APIClient.encoder`).

nonisolated struct TimeEntryInput: Encodable, Sendable {
    let clientId: Int
    let date: String
    /// "HH:mm", or "" for no time of day.
    let time: String
    let minutes: Int
    let description: String
    let billable: Bool
}

nonisolated struct InvoicePaidInput: Encodable, Sendable {
    var status = "paid"
    let paiddate: String
    /// Left out when no payment method is chosen.
    let paymenttype: String?
}

nonisolated struct TriageDismissInput: Encodable, Sendable {
    let itemKey: String
}

/// The payment methods the web app offers for a client's preferred method.
nonisolated enum PaymentMethod {
    static let all = ["Check", "Credit Card", "Zelle", "PayPal", "Stripe", "ACH", "Cryptocurrency", "Cash", "Venmo", "Other"]
}

// MARK: Phase 2 records. The keys are written out in snake_case, and cleared values are sent as explicit nulls.

nonisolated struct ExpenseInput: Encodable, Sendable {
    let name: String
    let vendorId: Int
    let date: String
    let cost: Double
    let account: String
    let notes: String

    private enum CodingKeys: String, CodingKey {
        case name, date, cost, account, notes
        case vendorId = "vendor_id"
    }
}

nonisolated struct VendorInput: Encodable, Sendable {
    let name: String
    /// "" for none.
    let category: String
    let notes: String
}

nonisolated struct YearInput: Encodable, Sendable {
    let year: Int
    /// A fraction (0.28), not a percentage.
    let taxrate: Double
    let goalYear: Double
    let goalsMonths: [Double]

    private enum CodingKeys: String, CodingKey {
        case year, taxrate
        case goalYear = "goal_year"
        case goalsMonths = "goals_months"
    }
}

nonisolated struct TemplateInput: Encodable, Sendable {
    let name: String
    let description: String
    /// nil is sent as null: a template for every client.
    let clientId: Int?

    private enum CodingKeys: String, CodingKey {
        case name, description
        case clientId = "client_id"
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(name, forKey: .name)
        try container.encode(description, forKey: .description)
        try container.encode(clientId, forKey: .clientId)
    }
}

nonisolated struct ClientInput: Encodable, Sendable {
    var parentId: Int?
    var name = ""
    var contact = ""
    /// Up to three; the first is the billing email. Unused columns are cleared.
    var accountingEmails: [String] = []
    var siteUrl = ""
    var federalein = ""
    var currentrate: Double?
    var paymentTerms = "Net 15"
    /// "" for none.
    var preferredPaymenttype = ""
    var timeBillable = true
    var archiveTimeOnInvoice = true
    var address1 = ""
    var address2 = ""
    var city = ""
    var state = ""
    var zipcode = ""
    var international = false
    var intinfo = ""

    private enum CodingKeys: String, CodingKey {
        case name, contact, federalein, currentrate, address1, address2, city, state, zipcode, international, intinfo
        case parentId = "parent_id"
        case siteUrl = "site_url"
        case paymentTerms = "payment_terms"
        case preferredPaymenttype = "preferred_paymenttype"
        case timeBillable = "time_billable"
        case archiveTimeOnInvoice = "archive_time_on_invoice"
        case emailAccounting = "email_accounting"
        case emailAccounting2 = "email_accounting_2"
        case emailAccounting3 = "email_accounting_3"
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(parentId, forKey: .parentId)
        try container.encode(name, forKey: .name)
        try container.encode(contact, forKey: .contact)
        try container.encode(accountingEmails.indices.contains(0) ? accountingEmails[0] : nil, forKey: .emailAccounting)
        try container.encode(accountingEmails.indices.contains(1) ? accountingEmails[1] : nil, forKey: .emailAccounting2)
        try container.encode(accountingEmails.indices.contains(2) ? accountingEmails[2] : nil, forKey: .emailAccounting3)
        try container.encode(siteUrl, forKey: .siteUrl)
        try container.encode(federalein, forKey: .federalein)
        try container.encode(currentrate, forKey: .currentrate)
        try container.encode(paymentTerms, forKey: .paymentTerms)
        try container.encode(preferredPaymenttype, forKey: .preferredPaymenttype)
        try container.encode(timeBillable, forKey: .timeBillable)
        try container.encode(archiveTimeOnInvoice, forKey: .archiveTimeOnInvoice)
        try container.encode(address1, forKey: .address1)
        try container.encode(address2, forKey: .address2)
        try container.encode(city, forKey: .city)
        try container.encode(state, forKey: .state)
        try container.encode(zipcode, forKey: .zipcode)
        try container.encode(international, forKey: .international)
        try container.encode(intinfo, forKey: .intinfo)
    }
}

/// The lists the web app offers in its forms.
nonisolated enum FormOptions {
    static let expenseAccounts = ["Business", "Personal"]
    static let paymentTerms = ["Net 15", "Net 30", "Net 60", "Net 90"]
    static let vendorCategories = [
        "Software", "Transporation", "Web Service", "Supplies", "Business Service",
        "Travel", "Contractor", "Meals and Entertainment", "Education", "Charity", "Other"
    ]
}
