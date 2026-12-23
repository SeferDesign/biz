import SwiftUI
import SeferBrand

struct VendorsView: View {
    @State private var creating: FormTarget<Vendor>?

    var body: some View {
        MasterDetail(emptyTitle: "Select a vendor", emptyImage: "building-2") { selection in
            PagedList<Vendor, EmptyView, _>(path: "/vendors", emptyTitle: "No vendors yet", selection: selection, header: { _ in EmptyView() }) { vendor in
                NavigationLink(value: Route.vendor(vendor.id)) {
                    MoneyRow(
                        primary: vendor.name,
                        secondary: vendor.category?.nilIfBlank,
                        tertiary: "\(vendor.expenseCount ?? 0) expense records",
                        amount: Format.money(vendor.expenseTotal)
                    )
                }
            }
            .navigationTitle("Vendors")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("New Vendor", icon: "plus") { creating = FormTarget() }
                }
            }
        }
        .sheet(item: $creating) { VendorFormView(target: $0) }
    }
}

private struct VendorBundle: Sendable {
    let vendor: Vendor
    let expenses: [Expense]
}

struct VendorDetailView: View {
    let id: Int
    @State private var editing: FormTarget<Vendor>?
    @State private var addingExpense: FormTarget<Expense>?

    var body: some View {
        Loaded(reloadID: id, load: { api in
            async let vendor: Vendor = api.get("/vendors/\(id)")
            async let expenses: [Expense] = api.get("/expenses", query: ["inactive": "true"])
            return try await VendorBundle(vendor: vendor, expenses: expenses.filter { $0.vendorId == id }
                .sorted { ($0.date ?? "", $0.id) > ($1.date ?? "", $1.id) })
        }) { bundle in
            DetailForm {
                Section {
                    DetailLine(label: "Category", value: bundle.vendor.category)
                    DetailLine(label: "Notes", value: bundle.vendor.notes)
                    DetailLine(label: "Expense records", value: String(bundle.expenses.count))
                    DetailLine(label: "Recorded spend", value: Format.money(bundle.expenses.reduce(0) { $0 + ($1.cost ?? 0) }))
                }
                Section("Expenses") {
                    if bundle.expenses.isEmpty { Text("No expenses yet.").foregroundStyle(Theme.secondary) }
                    ForEach(bundle.expenses) { expense in
                        NavigationLink(value: Route.expense(expense.id)) {
                            MoneyRow(primary: expense.name ?? Format.emptyValue, secondary: expense.account?.nilIfBlank,
                                     tertiary: Format.day(expense.date), amount: Format.money(expense.cost))
                        }
                    }
                }
            }
            .navigationTitle(bundle.vendor.name)
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Edit", icon: "pencil") { editing = FormTarget(record: bundle.vendor) }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button("New Expense", icon: "plus") { addingExpense = FormTarget(presetId: bundle.vendor.id) }
                }
            }
        }
        .sheet(item: $editing) { VendorFormView(target: $0) }
        .sheet(item: $addingExpense) { ExpenseFormView(target: $0) }
        .inlineTitle()
    }
}
