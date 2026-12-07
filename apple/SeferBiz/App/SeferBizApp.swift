import SwiftUI

@main
struct SeferBizApp: App {
    @State private var session = AppSession()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
        }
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
