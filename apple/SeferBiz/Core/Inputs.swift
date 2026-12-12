import Foundation

/// Parsing for what people type into number and email fields.
nonisolated enum NumberInput {
    /// "1,234.50", "$99" and " 7 " read as numbers; empty or unclear text is nil.
    static func parse(_ text: String) -> Double? {
        let cleaned = text.replacingOccurrences(of: ",", with: "").replacingOccurrences(of: "$", with: "")
            .trimmingCharacters(in: .whitespaces)
        guard !cleaned.isEmpty, let value = Double(cleaned), value.isFinite else { return nil }
        return value
    }

    /// 28 -> "28", 28.5 -> "28.5", 1234.5 -> "1234.5": no trailing zeros, for editing.
    static func plain(_ value: Double?) -> String {
        guard let value else { return "" }
        let text = String(format: "%.2f", value)
        return text.replacingOccurrences(of: #"\.?0+$"#, with: "", options: .regularExpression)
    }
}

/// The client's up to three accounting emails, ported from `web/lib/emails.js`: the first is the billing email.
nonisolated enum EmailList {
    static let limit = 3

    /// One well-formed address, as the key people fields take.
    static func isValid(_ text: String) -> Bool {
        let parsed = parse(text)
        return parsed.error == nil && parsed.emails.count == 1
    }

    /// Commas, semicolons, spaces and new lines all separate; repeats are dropped (first kept).
    static func parse(_ text: String) -> (emails: [String], error: String?) {
        var seen = Set<String>()
        var emails: [String] = []
        for candidate in text.split(whereSeparator: { ",; \n\t".contains($0) }).map(String.init) {
            guard candidate.range(of: #"^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$"#, options: .regularExpression) != nil else {
                return ([], "“\(candidate)” is not a valid email address.")
            }
            if seen.insert(candidate.lowercased()).inserted { emails.append(candidate) }
        }
        if emails.count > limit { return ([], "Enter up to \(limit) email addresses.") }
        return (emails, nil)
    }
}

/// A key person while the client form is open. Text stays as typed until it is saved.
nonisolated struct KeyPersonDraft: Identifiable, Hashable, Sendable {
    static let limit = 25

    let id = UUID()
    var name = ""
    var email = ""
    var includeOnInvoices = false

    init() {}

    init(_ person: KeyPerson) {
        name = person.name
        email = person.email ?? ""
        includeOnInvoices = person.includeOnInvoices
    }

    /// A row left empty at the end is ignored.
    var isBlank: Bool { name.nilIfBlank == nil && email.nilIfBlank == nil && !includeOnInvoices }

    /// What stops this row from being saved, in the API's terms (ported from `api/src/key-people.js`).
    var problem: String? {
        if name.nilIfBlank == nil { return "Add a name." }
        if let email = email.nilIfBlank {
            if !EmailList.isValid(email) { return "“\(email)” is not a valid email address." }
        } else if includeOnInvoices {
            return "Add an email to include this person on invoice emails."
        }
        return nil
    }

    var person: KeyPerson {
        KeyPerson(name: name.trimmingCharacters(in: .whitespacesAndNewlines), email: email.nilIfBlank?.trimmingCharacters(in: .whitespacesAndNewlines),
                  includeOnInvoices: includeOnInvoices)
    }
}

extension Array where Element == KeyPersonDraft {
    var filled: [KeyPersonDraft] { filter { !$0.isBlank } }
    var allValid: Bool { filled.allSatisfy { $0.problem == nil } }
}
