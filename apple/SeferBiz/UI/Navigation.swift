import SwiftUI
import SeferBrand
import SeferUI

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

/// A list that opens its records beside it when there is room (a wide iPad, the Mac) and one after the other on a phone or a
/// narrow window. The detail side is its own stack, so links between records push inside it.
struct MasterDetail<Master: View>: View {
    @Environment(AppRouter.self) private var router
    @Environment(\.appSection) private var section
    @Environment(\.wideLayout) private var wide
    let emptyTitle: String
    let emptyImage: String
    @ViewBuilder let master: (Binding<Route?>) -> Master

    var body: some View {
        let selection = router.selection(for: section)
        #if os(macOS)
        // Both panes lie in the one sheet, with the split's own line between them.
        HSplitView {
            NavigationStack { master(selection) }
                .frame(minWidth: 300, idealWidth: 380, maxWidth: 440)
            detail(selection)
                .frame(minWidth: 400, maxWidth: .infinity)
                .environment(\.showSidebarButton, nil)
        }
        #else
        if !wide {
            NavigationSplitView {
                master(selection)
                    .navigationSplitViewColumnWidth(min: 340, ideal: 440, max: 560)
                    .toolbar(removing: .sidebarToggle)
            } detail: {
                detail(selection)
            }
        } else {
            GeometryReader { proxy in
                if proxy.size.width >= 700 {
                    HStack(spacing: 0) {
                        NavigationStack { master(selection) }.frame(width: proxy.size.width >= 900 ? 420 : 340)
                        Theme.divider.frame(width: 1).ignoresSafeArea()
                        // Side by side the two share one navigation bar, which names the list; the record's name goes over it.
                        detail(selection).environment(\.titleInPage, true)
                    }
                } else {
                    // Too narrow for two panes (an iPad upright): the record is pushed over the list.
                    NavigationStack(path: Binding(get: { selection.wrappedValue.map { [$0] } ?? [] }, set: { selection.wrappedValue = $0.first })) {
                        master(selection).pageDestinations()
                    }
                }
            }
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
            .pageDestinations()
        }
        .id(selection.wrappedValue)
    }
}

extension View {
    /// Pages pushed onto a stack, which the Mac's header gives a way back from.
    func pageDestinations() -> some View {
        navigationDestination(for: Route.self) { route in
            PushedPage { RouteScreen(route: route) }
        }
    }
}

/// A pushed page. The Mac has no system back button, so while the page has no header of its own (loading, or it could not) one is drawn.
private struct PushedPage<Content: View>: View {
    @ViewBuilder var content: Content
    #if os(macOS)
    @Environment(\.dismiss) private var dismiss
    #endif

    #if !os(macOS)
    @Environment(\.wideLayout) private var wide
    #endif

    var body: some View {
        #if os(macOS)
        content
            .environment(\.pagePushed, true)
            .navigationBarBackButtonHidden()
            .overlayPreferenceValue(HasPageHeader.self, alignment: .topLeading) { drawn in
                if !drawn { HeaderBackButton { dismiss() }.padding(.horizontal, 24).frame(height: PageHeaderMetrics.height) }
            }
        #else
        // Beside the sidebar an iPad pushes over the whole detail column, sheet and all, so a pushed page draws its own.
        if wide { ContentSheet { content } } else { content }
        #endif
    }
}
