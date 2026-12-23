import SwiftUI
import SeferBrand
#if os(macOS)
import SDCUpdate
#endif

@main
struct SeferBizApp: App {
    @State private var session = AppSession()
    @State private var router = AppRouter()
    #if os(macOS)
    var body: some Scene {
        // One window (`Window`, not `WindowGroup`), so a seferbiz:// link goes to it instead of opening a second.
        Window("Biz", id: "main") {
            RootView()
                .environment(session)
                .environment(router)
                .appUpdates(.biz)
                .brandTheme(.biz)
                #if DEBUG
                .task { await DebugSnapshots.runIfRequested(router: router, session: session) }
                #endif
        }
        .defaultSize(width: 1180, height: 780)
        .commands {
            // Biz > Check for Updates…, where sdc-update can be asked (see AppUpdater.biz).
            if AppUpdater.biz.canCheck {
                CommandGroup(after: .appInfo) {
                    Button("Check for Updates…") { Task { await AppUpdater.biz.checkForUpdate() } }
                }
            }
        }

        // The standard Settings window: Biz > Settings… and Command-comma.
        Settings {
            SettingsView()
                .environment(session)
                .brandTheme(.biz)
                .frame(width: 460, height: 420)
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
