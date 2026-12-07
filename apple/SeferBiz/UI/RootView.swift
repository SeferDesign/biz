import SwiftUI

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

/// A tab bar on a folded phone (extra tabs fall into More), a sidebar once there is room: an unfolded Duo, iPad or Mac.
struct MainTabs: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.section) {
            Tab("Overview", systemImage: "house", value: AppSection.overview) {
                NavigationStack {
                    OverviewView()
                        .navigationDestination(for: Route.self) { RouteScreen(route: $0) }
                }
            }
            Tab("Clients", systemImage: "person.2", value: AppSection.clients) { ClientsView().environment(\.appSection, .clients) }
            Tab("Invoices", systemImage: "doc.text", value: AppSection.invoices) { InvoicesView().environment(\.appSection, .invoices) }
            Tab("Time", systemImage: "clock", value: AppSection.time) { TimeView().environment(\.appSection, .time) }
            Tab("Vendors", systemImage: "building.2", value: AppSection.vendors) { VendorsView().environment(\.appSection, .vendors) }
            Tab("Expenses", systemImage: "receipt", value: AppSection.expenses) { ExpensesView().environment(\.appSection, .expenses) }
            Tab("Years", systemImage: "calendar", value: AppSection.years) { YearsView().environment(\.appSection, .years) }
            Tab("Settings", systemImage: "gearshape", value: AppSection.settings) {
                NavigationStack { SettingsView() }
            }
        }
        .tabViewStyle(.sidebarAdaptable)
    }
}
