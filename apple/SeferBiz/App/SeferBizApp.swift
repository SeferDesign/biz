import SwiftUI

@main
struct SeferBizApp: App {
    @State private var session = AppSession()
    @State private var router = AppRouter()
    #if os(macOS)
    @State private var updater = AppUpdater.shared
    #endif

    #if os(macOS)
    var body: some Scene {
        // One window (`Window`, not `WindowGroup`), so a seferbiz:// link goes to it instead of opening a second.
        Window("Sefer Biz", id: "main") {
            RootView()
                .environment(session)
                .environment(router)
                #if DEBUG
                .task { await DebugSnapshots.runIfRequested(router: router, session: session) }
                #endif
        }
        .defaultSize(width: 1180, height: 780)
        .commands {
            // Sefer Biz > Check for Updates…, in the downloaded app only (see AppUpdater).
            if updater.isEnabled {
                CommandGroup(after: .appInfo) {
                    Button("Check for Updates…") { updater.checkForUpdates() }
                }
            }
        }

        // The standard Settings window: Sefer Biz > Settings… and Command-comma.
        Settings {
            SettingsView()
                .environment(session)
                .frame(width: 460, height: updater.isEnabled ? 560 : 420)
        }
    }
    #else
    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(router)
        }
    }
    #endif
}
