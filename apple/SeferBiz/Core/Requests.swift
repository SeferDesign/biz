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
