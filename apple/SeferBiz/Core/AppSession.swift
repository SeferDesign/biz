import Foundation
import Observation

/// Who is signed in and where the server is. The API key lives in the Keychain; the address and email in UserDefaults.
@Observable
final class AppSession {
    static let defaultServer = "https://api.biz.seferdesign.com"

    private(set) var apiKey: String?
    private(set) var email: String?
    var serverAddress: String

    init() {
        let defaults = UserDefaults.standard
        serverAddress = defaults.string(forKey: "serverAddress") ?? Self.defaultServer
        email = defaults.string(forKey: "email")
        apiKey = Keychain.readKey()
    }

    /// Bumped after every successful save; lists and details reload when it changes.
    private(set) var dataVersion = 0

    func didChangeData() { dataVersion += 1 }

    var isSignedIn: Bool { apiKey != nil }

    /// A client for the saved server, or nil when the address is not a usable URL.
    var api: APIClient? {
        guard let url = Self.normalizedURL(serverAddress) else { return nil }
        return APIClient(baseURL: url, apiKey: apiKey)
    }

    static func normalizedURL(_ address: String) -> URL? {
        var text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        if text.lowercased().hasSuffix("/v1") { text.removeLast(3) }
        if !text.contains("://") { text = "https://" + text }
        guard let url = URL(string: text), url.host() != nil, ["http", "https"].contains(url.scheme) else { return nil }
        return url
    }

    /// Signs in with a password, registers a long-lived API key for this device (as the `biz` command does), and drops the session.
    func signIn(server: String, email: String, password: String, otp: String) async throws {
        guard let url = Self.normalizedURL(server) else { throw APIError.badURL }
        let anonymous = APIClient(baseURL: url)
        var credentials = ["email": email.trimmingCharacters(in: .whitespaces), "password": password]
        if let code = otp.nilIfBlank { credentials["otp_attempt"] = code }

        let sessionToken: String
        do {
            let data = try await anonymous.post("/auth/login", body: credentials)
            let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            guard let token = object?["access_token"] as? String else { throw APIError.decoding("access_token") }
            sessionToken = token
        } catch APIError.unauthorized {
            throw APIError.server(status: 401, message: "Sign-in failed. Check your email and password, and the two-factor code if you use one.")
        }

        let key = "biz_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
            + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        try await anonymous.post("/auth/api-keys", body: ["label": Self.keyLabel, "key": key], bearer: sessionToken)
        _ = try? await anonymous.post("/auth/logout", bearer: sessionToken)

        guard Keychain.saveKey(key) else { throw APIError.transport("Could not save the sign-in to the Keychain.") }
        let defaults = UserDefaults.standard
        defaults.set(url.absoluteString, forKey: "serverAddress")
        defaults.set(credentials["email"], forKey: "email")
        serverAddress = url.absoluteString
        self.email = credentials["email"]
        apiKey = key
    }

    func signOut() {
        Keychain.deleteKey()
        apiKey = nil
    }

    private static var keyLabel: String {
        #if os(macOS)
        "Sefer Biz app on \(Host.current().localizedName ?? "Mac")"
        #else
        "Sefer Biz app on iPhone or iPad"
        #endif
    }
}
