import SwiftUI

struct RootView: View {
    @Environment(AppSession.self) private var session

    var body: some View {
        if session.isSignedIn {
            MainTabs()
        } else {
            SignInView()
        }
    }
}

/// A tab bar on a folded phone (extra tabs fall into More), a sidebar once there is room: an unfolded Duo, iPad or Mac.
struct MainTabs: View {
    enum Section: Hashable {
        case overview, clients, invoices, time, vendors, expenses, years, settings
    }

    @State private var selection: Section = .overview

    var body: some View {
        TabView(selection: $selection) {
            Tab("Overview", systemImage: "house", value: Section.overview) {
                NavigationStack {
                    OverviewView()
                        .navigationDestination(for: Route.self) { RouteScreen(route: $0) }
                }
            }
            Tab("Clients", systemImage: "person.2", value: Section.clients) { ClientsView() }
            Tab("Invoices", systemImage: "doc.text", value: Section.invoices) { InvoicesView() }
            Tab("Time", systemImage: "clock", value: Section.time) { TimeView() }
            Tab("Vendors", systemImage: "building.2", value: Section.vendors) { VendorsView() }
            Tab("Expenses", systemImage: "receipt", value: Section.expenses) { ExpensesView() }
            Tab("Years", systemImage: "calendar", value: Section.years) { YearsView() }
            Tab("Settings", systemImage: "gearshape", value: Section.settings) {
                NavigationStack { SettingsView() }
            }
        }
        .tabViewStyle(.sidebarAdaptable)
    }
}
