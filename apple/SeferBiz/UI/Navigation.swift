import SwiftUI
import SeferBrand

/// Everything one screen can link to. Detail screens load their record by id, so a link works from anywhere.
nonisolated enum Route: Hashable, Sendable {
    case client(Int)
    case invoice(Int)
    case expense(Int)
    case vendor(Int)
    case timeEntry(Int)
    case year(Int)
    case tax(Int, TaxScreen)
    case recurringInvoices
    case recurringExpenses
    case templates
    case timeCharts
}

/// The tax screens under a year, named as in the web app's paths.
nonisolated enum TaxScreen: String, Hashable, Sendable, CaseIterable {
    case scheduleC = "schedule-c", stripe, checklist

    var title: String {
        switch self {
        case .scheduleC: "Schedule C"
        case .stripe: "Stripe"
        case .checklist: "Checklist"
        }
    }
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
        case .tax(let year, let screen): TaxView(year: year, screen: screen)
        case .recurringInvoices: RecurringInvoicesView()
        case .recurringExpenses: RecurringExpensesView()
        case .templates: TemplatesView()
        case .timeCharts: TimeChartsView()
        }
    }
}

/// Where the app is: the open tab and, in each list-and-detail tab, the record selected. Links (`seferbiz://…`) set this.
@Observable
final class AppRouter {
    var section: AppSection = .overview
    private var selections: [AppSection: Route] = [:]
    /// A link that arrived before anyone was signed in; it is followed after sign-in.
    var pending: DeepLink?
    /// A link that could not be followed and had no `x-error` URL to tell.
    var linkError: String?

    func selection(for section: AppSection) -> Binding<Route?> {
        Binding(get: { self.selections[section] }, set: { self.selections[section] = $0 })
    }

    func open(_ target: DeepLink.Target) {
        switch target {
        case .section(let section):
            self.section = section
        case .route(let route):
            selections[route.section] = route
            section = route.section
        }
    }
}

extension EnvironmentValues {
    /// The tab a view is in, set by the tab bar so a list knows which selection to keep.
    @Entry var appSection: AppSection = .overview
}

/// A list that opens its records beside it when there is room (iPad, Mac, an unfolded iPhone Duo) and one after the other
/// on a phone. The detail side is its own stack, so links between records push inside it.
struct MasterDetail<Master: View>: View {
    @Environment(AppRouter.self) private var router
    @Environment(\.appSection) private var section
    let emptyTitle: String
    let emptyImage: String
    @ViewBuilder let master: (Binding<Route?>) -> Master
    #if os(macOS)
    @State private var listPath: [Route] = []
    #endif

    var body: some View {
        let selection = router.selection(for: section)
        #if os(macOS)
        // A split view nested in the window's own would squeeze its list and shift its toolbar, so the Mac lays the two panes out itself.
        HSplitView {
            NavigationStack(path: $listPath) {
                master(selection)
                    // A row is a link; here it selects the record in the pane beside the list instead of pushing it on the list's own stack.
                    .navigationDestination(for: Route.self) { _ in Color.clear }
            }
            .onChange(of: listPath) {
                if let route = listPath.last {
                    selection.wrappedValue = route
                    listPath = []
                }
            }
            .frame(minWidth: 320, idealWidth: 380, maxWidth: 440)
            detail(selection)
                .frame(minWidth: 420, maxWidth: .infinity)
        }
        #else
        NavigationSplitView {
            master(selection)
                .navigationSplitViewColumnWidth(min: 340, ideal: 440, max: 560)
                // The window's own sidebar has the toggle; a second one for this list would be a button that hides nothing useful.
                .toolbar(removing: .sidebarToggle)
        } detail: {
            detail(selection)
        }
        #endif
    }

    private func detail(_ selection: Binding<Route?>) -> some View {
        NavigationStack {
            Group {
                if let selected = selection.wrappedValue {
                    RouteScreen(route: selected)
                } else {
                    EmptyState(emptyTitle, icon: emptyImage)
                }
            }
            .navigationDestination(for: Route.self) { RouteScreen(route: $0) }
        }
        .id(selection.wrappedValue)
    }
}
