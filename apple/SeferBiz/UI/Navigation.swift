import SwiftUI

/// Everything one screen can link to. Detail screens load their record by id, so a link works from anywhere.
enum Route: Hashable {
    case client(Int)
    case invoice(Int)
    case expense(Int)
    case vendor(Int)
    case timeEntry(Int)
    case year(Int)
    case recurringInvoices
    case recurringExpenses
    case templates
    case timeCharts
}

/// Picks the screen for a route.
struct RouteScreen: View {
    let route: Route

    var body: some View {
        switch route {
        case .client(let id): ClientDetailView(id: id)
        case .invoice(let id): InvoiceDetailView(id: id)
        case .expense(let id): ExpenseDetailView(id: id)
        case .vendor(let id): VendorDetailView(id: id)
        case .timeEntry(let id): TimeEntryDetailView(id: id)
        case .year(let year): YearDetailView(year: year)
        case .recurringInvoices: RecurringInvoicesView()
        case .recurringExpenses: RecurringExpensesView()
        case .templates: TemplatesView()
        case .timeCharts: TimeChartsView()
        }
    }
}

/// A list that opens its records beside it when there is room (iPad, Mac, an unfolded iPhone Duo) and one after the other
/// on a phone. The detail side is its own stack, so links between records push inside it.
struct MasterDetail<Master: View>: View {
    let emptyTitle: String
    let emptyImage: String
    @ViewBuilder let master: (Binding<Route?>) -> Master

    @State private var selection: Route?

    var body: some View {
        NavigationSplitView {
            master($selection)
                .navigationSplitViewColumnWidth(min: 320, ideal: 400, max: 520)
        } detail: {
            NavigationStack {
                Group {
                    if let selection {
                        RouteScreen(route: selection)
                    } else {
                        ContentUnavailableView(emptyTitle, systemImage: emptyImage)
                    }
                }
                .navigationDestination(for: Route.self) { RouteScreen(route: $0) }
            }
            .id(selection)
        }
    }
}
