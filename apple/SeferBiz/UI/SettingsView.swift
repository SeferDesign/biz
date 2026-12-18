import SwiftUI

struct SettingsView: View {
    @Environment(AppSession.self) private var session
    @State private var confirmSignOut = false
    #if os(macOS)
    @State private var updater = AppUpdater.shared
    #endif

    /// The release number (YYYY.MM.NNN, the same as `biz --version`), or "dev" / "dev-<commit>" for a build from source.
    private var release: String { Bundle.main.infoDictionary?["BizVersion"] as? String ?? "dev" }
    private var build: String { Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1" }

    /// The web app lives at the API's address without the "api." prefix.
    private var webURL: URL? {
        guard let api = session.api?.baseURL, var parts = URLComponents(url: api, resolvingAgainstBaseURL: false),
              let host = parts.host, host.hasPrefix("api.") else { return nil }
        parts.host = String(host.dropFirst(4))
        return parts.url
    }

    var body: some View {
        Form {
            Group {
                Section("Account") {
                    DetailLine(label: "Signed in as", value: session.email)
                    DetailLine(label: "Server", value: session.serverAddress)
                    if let webURL { Link("Open on the web", destination: webURL) }
                }
                if session.isSignedIn {
                    Section {
                        Button("Sign Out", role: .destructive) { confirmSignOut = true }
                    } footer: {
                        Text("This device’s API key stays valid until you revoke it under Settings › API keys on the web.")
                    }
                }
                Section("About") {
                    DetailLine(label: "Version", value: release)
                    DetailLine(label: "Build", value: build)
                }
                #if os(macOS)
                if updater.isEnabled {
                    Section {
                        Toggle("Install updates automatically", isOn: $updater.installsAutomatically)
                        Button("Check for Updates…") { updater.checkForUpdates() }
                    } header: {
                        Text("Updates")
                    } footer: {
                        Text("Sefer Biz checks for a new release every few hours. Turned off, it asks before installing one.")
                    }
                }
                #endif
            }
            .listRowBackground(Theme.raised)
        }
        .pageForm()
        .navigationTitle("Settings")
        .confirmationDialog("Sign out of Sefer Biz?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign Out", role: .destructive) { session.signOut() }
        }
    }
}
