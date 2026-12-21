import SwiftUI
import SeferBrand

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
        Window("Biz", id: "main") {
            RootView()
                .environment(session)
                .environment(router)
                .brandTheme(.biz)
                #if DEBUG
                .task { await DebugSnapshots.runIfRequested(router: router, session: session) }
                #endif
        }
        .defaultSize(width: 1180, height: 780)
        .commands {
            // Biz > Check for Updates…, in the downloaded app only (see AppUpdater).
            if updater.isEnabled {
                CommandGroup(after: .appInfo) {
                    Button("Check for Updates…") { updater.checkForUpdates() }
                }
            }
        }

        // The standard Settings window: Biz > Settings… and Command-comma.
        Settings {
            SettingsView()
                .environment(session)
                .brandTheme(.biz)
                .frame(width: 460, height: updater.isEnabled ? 560 : 420)
        }
    }
    #else
    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(router)
                .brandTheme(.biz)
        }
    }
    #endif
}
