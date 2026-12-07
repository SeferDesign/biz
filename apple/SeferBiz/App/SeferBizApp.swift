import SwiftUI

@main
struct SeferBizApp: App {
    @State private var session = AppSession()
    @State private var router = AppRouter()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(router)
        }
        #if os(macOS)
        // A seferbiz:// link goes to the open window instead of making a new one.
        .handlesExternalEvents(matching: ["*"])
        #endif
        #if os(macOS)
        .defaultSize(width: 1180, height: 780)
        #endif

        #if os(macOS)
        // The standard Settings window: Sefer Biz > Settings… and Command-comma.
        Settings {
            SettingsView()
                .environment(session)
                .frame(width: 460, height: 420)
        }
        #endif
    }
}
