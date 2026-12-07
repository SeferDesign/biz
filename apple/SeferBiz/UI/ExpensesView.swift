import SwiftUI

enum ExpenseFilter: String, CaseIterable, Identifiable {
    case recent = "Recent", past = "Past", upcoming = "Upcoming"
    var id: String { rawValue }

    var query: [String: String] {
        switch self {
        case .recent: [:]
        case .past: ["inactive": "true"]
        case .upcoming: ["future": "true"]
        }
    }
}

struct ExpensesView: View {
    @State private var filter = ExpenseFilter.recent
    @State private var creating: FormTarget<Expense>?

    var body: some View {
        MasterDetail(emptyTitle: "Select an expense", emptyImage: "receipt") { selection in
            PagedList<Expense, _, _>(path: "/expenses", query: filter.query, emptyTitle: "No \(filter.rawValue.lowercased()) expenses", selection: selection, header: { _ in
                Section {
                    Button { creating = FormTarget() } label: { Label("New Expense", systemImage: "plus.circle.fill") }
                    Picker("Show", selection: $filter) {
                        ForEach(ExpenseFilter.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }
            }) { expense in
                NavigationLink(value: Route.expense(expense.id)) {
                    MoneyRow(
                        primary: expense.name ?? Format.emptyValue,
                        secondary: [expense.vendorName?.nilIfBlank, expense.account?.nilIfBlank].compactMap { $0 }.joined(separator: " · ").nilIfBlank,
                        tertiary: Format.day(expense.date),
                        amount: Format.money(expense.cost),
                        badge: filter == .upcoming && expense.planned ? "planned" : nil
                    )
                }
            }
            .navigationTitle("Expenses")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Menu("More", systemImage: "ellipsis.circle") {
                        Button("Recurring expenses", systemImage: "arrow.triangle.2.circlepath") { selection.wrappedValue = .recurringExpenses }
                    }
                }
            }
        }
        .sheet(item: $creating) { ExpenseFormView(target: $0) }
    }
}

private struct ExpenseBundle: Sendable {
    let expense: Expense
    let vendor: Vendor?
    let rule: RecurringExpense?
}

struct ExpenseDetailView: View {
    let id: Int
    @State private var editing: FormTarget<Expense>?

    var body: some View {
        Loaded(reloadID: id, load: { api in
            let expense: Expense = try await api.get("/expenses/\(id)")
            async let vendor: Vendor? = expense.vendorId == nil ? nil : try? await api.get("/vendors/\(expense.vendorId!)")
            async let rule: RecurringExpense? = expense.planned && expense.recurringRuleId != nil
                ? try? await api.get("/recurring-expenses/\(expense.recurringRuleId!)") : nil
            return await ExpenseBundle(expense: expense, vendor: vendor, rule: rule)
        }) { bundle in
            let expense = bundle.expense
            DetailForm {
                if let rule = bundle.rule, expense.planned, Int(((expense.cost ?? 0) * 100).rounded()) != Int(((rule.cost ?? 0) * 100).rounded()) {
                    Section {
                        Label("This occurrence is \(Format.money(expense.cost)); the current rule amount is \(Format.money(rule.cost)). This change applies to this occurrence only.",
                              systemImage: "exclamationmark.triangle")
                            .foregroundStyle(Theme.warning)
                    }
                }
                Section {
                    LabeledContent("Cost") { Text(Format.money(expense.cost)).monospacedDigit().fontWeight(.semibold) }
                    LabeledContent("Status") { if expense.planned { StatusBadge(status: "planned") } else { Text("Actual") } }
                    LabeledContent("Vendor") {
                        if let vendor = bundle.vendor { NavigationLink(vendor.name, value: Route.vendor(vendor.id)) } else { Text(Format.emptyValue) }
                    }
                    DetailLine(label: "Account", value: expense.account)
                    DetailLine(label: "Date", value: Format.day(expense.date))
                    DetailLine(label: "Notes", value: expense.notes)
                }
            }
            .navigationTitle(expense.name ?? "Expense")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Edit", systemImage: "pencil") { editing = FormTarget(record: expense) }
                }
            }
        }
        .sheet(item: $editing) { ExpenseFormView(target: $0) }
        .inlineTitle()
    }
}

struct RecurringExpensesView: View {
    @State private var editing: FormTarget<RecurringExpense>?

    var body: some View {
        Loaded(load: { api in
            async let rules: [RecurringExpense] = api.get("/recurring-expenses")
            async let vendors: [Vendor] = api.get("/vendors")
            return try await (rules, Dictionary(vendors.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first }))
        }) { rules, vendors in
            List {
                if rules.isEmpty { Text("No recurring expenses.").foregroundStyle(.secondary) }
                ForEach(rules) { rule in
                    VStack(alignment: .leading, spacing: 8) {
                        Button { editing = FormTarget(record: rule) } label: {
                            MoneyRow(
                                primary: rule.name,
                                secondary: [rule.vendorId.flatMap { vendors[$0] }, rule.frequency].compactMap { $0 }.joined(separator: " · "),
                                tertiary: rule.nextDate == nil ? "Ended" : "Next \(Format.day(rule.nextDate))",
                                amount: Format.money(rule.cost),
                                badge: rule.isActive ? "active" : "paused"
                            )
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Edits this rule")
                        if rule.nextDate != nil {
                            PauseResumeButton(resource: "recurring-expenses", id: rule.id, isActive: rule.isActive)
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        .navigationTitle("Recurring expenses")
        .inlineTitle()
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("New Recurring Expense", systemImage: "plus") { editing = FormTarget() }
            }
        }
        .sheet(item: $editing) { RecurringExpenseFormView(target: $0) }
    }
}
