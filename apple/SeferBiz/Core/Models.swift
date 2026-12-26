import Foundation

// The API's JSON, decoded with `convertFromSnakeCase`. Every type is `nonisolated` so it can be decoded off the main actor.

/// MySQL booleans arrive as 0/1 from some routes and true/false from others.
nonisolated struct FlexBool: Hashable, Sendable, Decodable {
    let isOn: Bool

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let bool = try? container.decode(Bool.self) {
            isOn = bool
        } else if let number = try? container.decode(Int.self) {
            isOn = number != 0
        } else if let text = try? container.decode(String.self) {
            isOn = text == "true" || text == "1"
        } else {
            isOn = false
        }
    }
}

nonisolated struct Page<Item: Decodable & Sendable>: Decodable, Sendable {
    let items: [Item]
    let total: Int
    let page: Int
    let pageSize: Int
    let totalMinutes: Int?
}

nonisolated struct SessionUser: Decodable, Sendable {
    let id: Int
    let email: String
    let firstName: String?
    let lastName: String?
}

/// A person at a client: a name, optionally an email, and whether they are copied on the client's invoice emails.
nonisolated struct Person: Hashable, Sendable, Codable {
    var name: String
    var email: String?
    var includeOnInvoices: Bool
}

nonisolated struct Client: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let parentId: Int?
    let name: String?
    let siteUrl: String?
    let address1: String?
    let address2: String?
    let zipcode: String?
    let city: String?
    let state: String?
    let international: FlexBool?
    let intinfo: String?
    let preferredPaymenttype: String?
    let currentrate: Double?
    let federalein: String?
    let paymentTerms: String?
    let timeBillable: FlexBool?
    let archiveTimeOnInvoice: FlexBool?
    /// Missing from the client portal view and from servers that predate people.
    let people: [Person]?

    var displayName: String { name?.nilIfBlank ?? "Unnamed client" }
    var billingEmail: String? { invoiceEmails.first }
    /// Who invoice emails go to: the people included on invoices. The first address is the To, the rest are copied.
    var invoiceEmails: [String] {
        var seen = Set<String>()
        return (people ?? []).filter(\.includeOnInvoices).compactMap { $0.email?.nilIfBlank }.filter { seen.insert($0.lowercased()).inserted }
    }
    /// The first person, shown under the client's name.
    var contactName: String? { people?.first?.name.nilIfBlank }
    var mailingAddress: String? {
        let cityLine = [city?.nilIfBlank, [state?.nilIfBlank, zipcode?.nilIfBlank].compactMap { $0 }.joined(separator: " ").nilIfBlank]
            .compactMap { $0 }.joined(separator: ", ")
        let lines = [address1?.nilIfBlank, address2?.nilIfBlank, cityLine.nilIfBlank].compactMap { $0 }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }
}

nonisolated struct Invoice: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let clientId: Int?
    let date: String?
    let cost: Double?
    let total: Double?
    let paid: FlexBool?
    let paiddate: String?
    let paymenttype: String?
    let description: String?
    let status: String?
    let scheduledDate: String?
    let scheduledTime: String?
    let currency: String?
    let paymentStatus: String?
    let clientName: String?
    let displayId: String?
    let displayIdNumber: String?

    var amount: Double { cost ?? total ?? 0 }
    var isPaid: Bool { paid?.isOn == true || status == "paid" }
    var label: String { displayId?.nilIfBlank ?? displayIdNumber?.nilIfBlank ?? String(id) }
    var clientLabel: String { clientName?.nilIfBlank ?? "Client \(clientId.map(String.init) ?? "—")" }
    /// Mirrors the web app: processing payments and scheduled drafts get their own status.
    var displayStatus: String {
        var value = status?.nilIfBlank ?? (isPaid ? "paid" : "draft")
        if value != "paid", paymentStatus == "processing" { value = "processing" }
        if value == "draft", scheduledDate != nil { value = "scheduled" }
        return value
    }
}

nonisolated struct InvoiceLine: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let description: String?
    let hours: Double?
    let rate: Double?
    let total: Double?
    let amount: Double?
    let hourly: FlexBool?
    let discount: FlexBool?
}

nonisolated struct InvoicePayment: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let method: String?
    let status: String?
    let submittedAt: String?
    let completedAt: String?
    let amount: Double?
    let currency: String?
    let failureMessage: String?

    var methodLabel: String {
        switch method {
        case "us_bank_account": "ACH"
        case "card": "Card"
        default: method ?? "—"
        }
    }
}

nonisolated struct InvoiceEmailSend: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let recipient: String?
    let sentAt: String?
}

nonisolated struct InvoiceTemplate: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let clientId: Int?
    let name: String
    let description: String?
}

nonisolated struct RuleLine: Hashable, Sendable, Decodable {
    let description: String?
    let hours: Double?
    let rate: Double?
    let total: Double?
}

nonisolated struct RecurringInvoice: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let name: String
    let clientId: Int?
    let dayOfMonth: Int?
    let lastDay: FlexBool?
    let runTime: String?
    let delivery: String?
    let archiveTime: FlexBool?
    let currency: String?
    let description: String?
    let lineItems: [RuleLine]?
    let startDate: String?
    let endDate: String?
    let nextDate: String?
    let active: FlexBool?
    let lastError: String?

    var isActive: Bool { active?.isOn == true }
    var schedule: String {
        let day = lastDay?.isOn == true ? "Last day" : Format.ordinal(dayOfMonth ?? 1)
        return "\(day) of each month at \(String((runTime ?? "").prefix(5)))"
    }
    var statusLabel: String { isActive ? "Active" : (nextDate != nil ? "Paused" : "Ended") }
}

nonisolated struct Expense: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let name: String?
    let vendorId: Int?
    let vendorName: String?
    let date: String?
    let cost: Double?
    let notes: String?
    let account: String?
    let isPlanned: FlexBool?
    let recurringRuleId: Int?

    var planned: Bool { isPlanned?.isOn == true }
}

nonisolated struct RecurringExpense: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let name: String
    let vendorId: Int?
    let cost: Double?
    let account: String?
    let notes: String?
    let intervalUnit: String?
    let intervalCount: Int?
    let startDate: String?
    let endDate: String?
    let nextDate: String?
    let active: FlexBool?

    var isActive: Bool { active?.isOn == true }
    var frequency: String {
        let count = intervalCount ?? 1
        return "Every \(count) \(intervalUnit ?? "month")\(count == 1 ? "" : "s")"
    }
}

nonisolated struct Vendor: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let name: String
    let category: String?
    let notes: String?
    let expenseCount: Int?
    let expenseTotal: Double?
}

nonisolated struct TimeEntry: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let clientId: Int?
    let date: String
    let time: String?
    let minutes: Int
    let description: String?
    let billable: FlexBool?
    let invoiceId: Int?
    let clientName: String?

    var isBillable: Bool { billable?.isOn == true }
}

nonisolated struct TimeSummary: Identifiable, Hashable, Sendable, Decodable {
    let clientId: Int
    let clientName: String?
    let openBillableMinutes: Int
    let openBillableEntries: Int
    let openUnbillableMinutes: Int
    let openUnbillableEntries: Int
    let archivedBillableMinutes: Int
    let archivedUnbillableMinutes: Int

    var id: Int { clientId }
}

nonisolated struct YearRecord: Identifiable, Hashable, Sendable, Decodable {
    /// The dashboard's year records carry no database id, so a year is identified by its number.
    var id: Int { year }
    /// The row's database id, needed to save changes (absent on the dashboard's copies).
    let databaseId: Int?
    let year: Int
    let taxrate: Double?
    let goalYear: Double?
    let goalsMonths: [Double?]?
    let expensesTotal: Double?
    let incomeTotal: Double?
    // Only on the single-year route.
    let asOf: String?
    let incomeToDate: Double?
    let netIncome: Double?
    let taxOwed: Double?

    private enum CodingKeys: String, CodingKey {
        case databaseId = "id"
        case year, taxrate, goalYear, goalsMonths, expensesTotal, incomeTotal, asOf, incomeToDate, netIncome, taxOwed
    }

    /// The goal for a month (1...12): its own goal, or an even share of the annual goal.
    func goal(forMonth month: Int) -> Double? {
        if let goals = goalsMonths, goals.indices.contains(month - 1), let goal = goals[month - 1], goal > 0 { return goal }
        if let annual = goalYear, annual > 0 { return (annual / 12 * 100).rounded() / 100 }
        return nil
    }
}

nonisolated struct YearIncome: Decodable, Sendable {
    let year: Int
    let invoices: [Invoice]
    let total: Double?
    let clients: [YearClientIncome]
}

nonisolated struct YearClientIncome: Identifiable, Hashable, Sendable, Decodable {
    let id: Int
    let name: String
    let invoiceCount: Int
    let total: Double
}

nonisolated struct YearExpenses: Decodable, Sendable {
    let year: Int
    let expenses: [Expense]
    let total: Double?
}

nonisolated struct ScheduleC: Decodable, Sendable {
    nonisolated struct Line: Identifiable, Decodable, Sendable {
        var id: String { line }
        let line: String
        let label: String
        let amount: Double
        let categories: [Category]
    }

    nonisolated struct Category: Identifiable, Decodable, Sendable {
        var id: String { category }
        let category: String
        let amount: Double
    }

    nonisolated struct Excluded: Decodable, Sendable {
        let reason: String
        let amount: Double
    }

    nonisolated struct Stripe: Decodable, Sendable {
        let status: String
        let charges: Double?
        let fees: Double?
        let refunds: Double?
    }

    nonisolated struct Group: Identifiable, Decodable, Sendable {
        var id: String { key }
        let key: String
        let title: String
        let items: [Item]
    }

    nonisolated struct Item: Decodable, Sendable {
        nonisolated struct Record: Decodable, Sendable {
            let type: String
            let id: Int
        }

        let label: String
        let detail: String
        let amount: Double
        let record: Record?
    }

    let grossReceipts: Double
    let processingFees: Double
    let returns: Double
    let stripe: Stripe
    let checklist: [Group]
    let lines: [Line]
    let totalExpenses: Double
    let netProfit: Double
    let excluded: [Excluded]
}

// MARK: Dashboard

nonisolated struct Dashboard: Decodable, Sendable {
    nonisolated struct Open: Decodable, Sendable {
        let count: Int
        let total: Double
    }

    let year: Int
    let asOf: String
    let openInvoices: Open?
    let monthlyRevenue: [String: Double]
    let monthlyExpenses: [String: Double]
    let yearRevenue: Double
    let yearRevenueToDate: Double
    let yearExpenses: Double
    let yearRecords: [YearRecord]
    let recentInvoices: [Invoice]
    let triage: Triage?
}

nonisolated struct Triage: Decodable, Sendable {
    nonisolated struct Group: Decodable, Sendable {
        let count: Int
        let total: Double
        let items: [Item]
    }

    nonisolated struct Item: Identifiable, Hashable, Sendable, Decodable {
        let id: Int
        let clientId: Int?
        let date: String?
        let cost: Double?
        let total: Double?
        let currency: String?
        let clientName: String?
        let displayId: String?
        let displayIdNumber: String?
        let daysOld: Int?
        let dismissKey: String?

        var amount: Double { cost ?? total ?? 0 }
        var label: String { displayIdNumber?.nilIfBlank ?? displayId?.nilIfBlank ?? String(id) }
    }

    nonisolated struct Scheduled: Identifiable, Hashable, Sendable, Decodable {
        let kind: String
        let id: Int
        let clientName: String?
        let name: String?
        let date: String?
        let time: String?
        let delivery: String?
        let currency: String?
        let amount: Double?
        let dismissKey: String?

        var key: String { "\(kind):\(id)" }
    }

    nonisolated struct FailedRule: Identifiable, Hashable, Sendable, Decodable {
        let id: Int
        let name: String
        let lastError: String?
        let dismissKey: String?
    }

    let overdueAfterDays: Int
    let drafts: Group
    let overdue: Group
    let scheduled: [Scheduled]
    let scheduledCount: Int
    let failedRules: [FailedRule]
    let dismissedCount: Int

    var attentionCount: Int { drafts.count + overdue.count + failedRules.count }
}

extension String {
    nonisolated var nilIfBlank: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
