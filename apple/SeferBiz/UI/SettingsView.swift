import SwiftUI

struct SettingsView: View {
    @Environment(AppSession.self) private var session
    @State private var confirmSignOut = false

    private var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "\(short) (\(build))"
    }

    /// The web app lives at the API's address without the "api." prefix.
    private var webURL: URL? {
        guard let api = session.api?.baseURL, var parts = URLComponents(url: api, resolvingAgainstBaseURL: false),
              let host = parts.host, host.hasPrefix("api.") else { return nil }
        parts.host = String(host.dropFirst(4))
        return parts.url
    }

    var body: some View {
        Form {
            Section("Account") {
                DetailLine(label: "Signed in as", value: session.email)
                DetailLine(label: "Server", value: session.serverAddress)
                if let webURL { Link("Open on the web", destination: webURL) }
            }
            Section {
                Button("Sign Out", role: .destructive) { confirmSignOut = true }
            } footer: {
                Text("This device’s API key stays valid until you revoke it under Settings › API keys on the web.")
            }
            Section("About") {
                DetailLine(label: "Version", value: version)
            }
        }
        .formStyle(.grouped)
        .navigationTitle("Settings")
        .confirmationDialog("Sign out of Sefer Biz?", isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button("Sign Out", role: .destructive) { session.signOut() }
        }
    }
}
