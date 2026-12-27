import SwiftUI
import SeferBrand
#if os(macOS)
import SDCUpdate
#endif

/// Starts Biz, or on the Mac only an empty application when it is there to host unit tests: no window and nothing that takes the keyboard.
@main
enum BizMain {
    static func main() {
        #if os(macOS)
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil {
            NSApplication.shared.setActivationPolicy(.accessory)
            NSApplication.shared.run()
            return
        }
        #endif
        SeferBizApp.main()
    }
}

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
            CommandGroup(replacing: .sidebar) { SidebarCommand().menuIcons() }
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
