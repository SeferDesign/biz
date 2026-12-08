import SwiftUI

@main
struct SeferBizApp: App {
    @State private var session = AppSession()
    @State private var router = AppRouter()
    #if os(macOS)
    @State private var updater = AppUpdater.shared
    #endif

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
        .commands {
            // Sefer Biz > Check for Updates…, in the downloaded app only (see AppUpdater).
            if updater.isEnabled {
                CommandGroup(after: .appInfo) {
                    Button("Check for Updates…") { updater.checkForUpdates() }
                }
            }
        }
        #endif

        #if os(macOS)
        // The standard Settings window: Sefer Biz > Settings… and Command-comma.
        Settings {
            SettingsView()
                .environment(session)
                .frame(width: 460, height: updater.isEnabled ? 560 : 420)
        }
        #endif
    }
}
