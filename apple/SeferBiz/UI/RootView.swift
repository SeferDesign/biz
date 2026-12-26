import SwiftUI
import SeferBrand
import SeferUI
#if os(macOS)
import SDCUpdate
#endif

struct RootView: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router
    @Environment(\.openURL) private var openURL

    var body: some View {
        @Bindable var router = router
        Group {
            if session.isSignedIn {
                MainTabs()
            } else {
                SignInView()
            }
        }
        .background(Theme.canvas)
        .tint(Theme.accent)
        .onOpenURL { handle($0) }
        .onChange(of: session.isSignedIn) {
            // A link that arrived at the sign-in screen is followed once someone has signed in.
            if session.isSignedIn, let link = router.pending {
                router.pending = nil
                follow(link)
            }
        }
        .alert("Can’t open that link", isPresented: Binding(get: { router.linkError != nil }, set: { if !$0 { router.linkError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(router.linkError ?? "")
        }
    }

    private func handle(_ url: URL) {
        switch DeepLink.parse(url) {
        case .failure(let failure):
            if let callback = failure.errorCallback {
                openURL(DeepLink.callback(callback, adding: [("errorCode", "400"), ("errorMessage", failure.message)]))
            } else {
                router.linkError = failure.message
            }
        case .success(let link):
            if session.isSignedIn { follow(link) } else { router.pending = link }
        }
    }

    private func follow(_ link: DeepLink) {
        router.open(link.target)
        if let success = link.success {
            openURL(DeepLink.callback(success, adding: [("target", link.path)]))
        }
    }
}

extension AppSection {
    var title: String {
        switch self {
        case .overview: "Overview"
        case .clients: "Clients"
        case .invoices: "Invoices"
        case .time: "Time"
        case .vendors: "Vendors"
        case .expenses: "Expenses"
        case .years: "Years"
        case .taxes: "Taxes"
        case .settings: "Settings"
        }
    }

    /// The Lucide icon of the section, in the sidebar and the tab bar.
    var icon: String {
        switch self {
        case .overview: "house"
        case .clients: "users"
        case .invoices: "file-text"
        case .time: "clock"
        case .vendors: "building-2"
        case .expenses: "receipt-text"
        case .years: "calendar"
        case .taxes: "landmark"
        case .settings: "settings"
        }
    }
}

/// The sections as a screen each. A section that is a list and its record carries its own split view; the others are a stack.
private struct SectionScreen: View {
    let section: AppSection

    var body: some View {
        switch section {
        case .overview:
            NavigationStack {
                OverviewView()
                    .navigationDestination(for: Route.self) { RouteScreen(route: $0) }
            }
        case .clients: ClientsView().environment(\.appSection, .clients)
        case .invoices: InvoicesView().environment(\.appSection, .invoices)
        case .time: TimeView().environment(\.appSection, .time)
        case .vendors: VendorsView().environment(\.appSection, .vendors)
        case .expenses: ExpensesView().environment(\.appSection, .expenses)
        case .years: YearsView().environment(\.appSection, .years)
        case .taxes:
            NavigationStack {
                TaxesView()
                    .navigationDestination(for: Route.self) { RouteScreen(route: $0) }
            }
        case .settings: NavigationStack { SettingsView() }
        }
    }
}

/// A sidebar once there is room (the Mac, an iPad, an unfolded Duo) and a tab bar on a phone (extra tabs fall into More). The choice is
/// the available width, not the size class, which a foldable reports as compact inside a split view.
struct MainTabs: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        #if os(macOS)
        SidebarWindow()
        #else
        GeometryReader { proxy in
            if proxy.size.width >= 700 { SidebarWindow() } else { phoneTabs }
        }
        #endif
    }

    #if !os(macOS)
    private var phoneTabs: some View {
        @Bindable var router = router
        return TabView(selection: $router.section) {
            ForEach(AppSection.allCases, id: \.self) { section in
                Tab(value: section) {
                    SectionScreen(section: section)
                } label: {
                    Label { Text(section.title) } icon: { Image(uiImage: Lucide.tabImage(section.icon, size: 22)) }
                }
            }
        }
        .background(Theme.canvas)
    }
    #endif
}

/// The wide layout: the sidebar of sections and the open section beside it.
private struct SidebarWindow: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        NavigationSplitView {
            Sidebar()
                .navigationSplitViewColumnWidth(min: 190, ideal: 224, max: 280)
        } detail: {
            SectionScreen(section: router.section)
                .background(Theme.canvas)
        }
        #if os(macOS)
        .frame(minWidth: 960, minHeight: 560)
        #endif
    }
}

private struct Sidebar: View {
    @Environment(AppSession.self) private var session
    @Environment(AppRouter.self) private var router

    private let records: [AppSection] = [.clients, .invoices, .time, .vendors, .expenses, .years, .taxes]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SidebarList {
                item(.overview)
                SidebarSection("Records") {
                    ForEach(records, id: \.self) { item($0) }
                }
            }
            Hairline()
            VStack(alignment: .leading, spacing: 2) {
                item(.settings)
                if let email = session.email {
                    Text(email).font(Theme.tiny).foregroundStyle(Theme.tertiary).lineLimit(1).truncationMode(.middle)
                        .padding(.horizontal, 10).padding(.vertical, 4)
                }
                #if os(macOS)
                UpdateStatusLine(.biz)
                #endif
            }
            .padding(8)
        }
        .background(Theme.sidebar)
        #if os(macOS)
        .focusable(false)
        .focusEffectDisabled()
        #endif
    }

    private func item(_ section: AppSection) -> some View {
        SidebarRow(section.title, icon: section.icon, isSelected: router.section == section) { router.section = section }
    }
}
