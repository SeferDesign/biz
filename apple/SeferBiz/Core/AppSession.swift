import Foundation
import Observation

/// Who is signed in and where the server is. The sign-in itself lives in the Keychain; the address and email in UserDefaults.
@Observable
final class AppSession {
    static let defaultServer = "https://api.biz.seferdesign.com"

    private(set) var credentials: Credentials?
    private(set) var email: String?
    var serverAddress: String

    init() {
        let defaults = UserDefaults.standard
        serverAddress = defaults.string(forKey: "serverAddress") ?? Self.defaultServer
        email = defaults.string(forKey: "email")
        // OAuth tokens, or the API key an older version of the app saved; that keeps working until the person signs out.
        if let tokens = Keychain.readTokens() {
            credentials = Credentials(.oauth(tokens))
        } else if let key = Keychain.readKey() {
            credentials = Credentials(.apiKey(key))
        }
    }

    /// Bumped after every successful save; lists and details reload when it changes.
    private(set) var dataVersion = 0

    func didChangeData() { dataVersion += 1 }

    var isSignedIn: Bool { credentials != nil }

    /// A client for the saved server, or nil when the address is not a usable URL.
    var api: APIClient? {
        guard let url = Self.normalizedURL(serverAddress) else { return nil }
        return APIClient(baseURL: url, credentials: credentials)
    }

    static func normalizedURL(_ address: String) -> URL? {
        var text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        if text.lowercased().hasSuffix("/v1") { text.removeLast(3) }
        if !text.contains("://") { text = "https://" + text }
        guard let url = URL(string: text), url.host() != nil, ["http", "https"].contains(url.scheme) else { return nil }
        return url
    }

    /// Signs in with OAuth. The app never sees the password: `authenticate` shows the web sign-in page (in a system sheet, so passkeys,
    /// saved passwords and two-factor work as on the web) and returns the address the page sent the browser back to.
    func signIn(server: String, authenticate: (URL) async throws -> URL) async throws {
        guard let url = Self.normalizedURL(server) else { throw APIError.badURL }
        let endpoints = try await OAuth.discover(api: url)
        let clientId = try await OAuth.register(endpoints: endpoints, name: Self.clientName)
        let verifier = OAuth.makeVerifier()
        let state = OAuth.makeState()
        guard let authorizeURL = OAuth.authorizationURL(endpoints: endpoints, clientId: clientId, challenge: OAuth.challenge(for: verifier), state: state) else {
            throw APIError.badURL
        }

        let callback = try await authenticate(authorizeURL)
        let code = try OAuth.callbackCode(from: callback, expectedState: state)
        let tokens = try await OAuth.exchange(code: code, verifier: verifier, clientId: clientId, endpoints: endpoints)
        guard Keychain.saveTokens(tokens) else { throw APIError.transport("Could not save the sign-in to the Keychain.") }
        Keychain.deleteKey()

        let email = await OAuth.email(endpoints: endpoints, accessToken: tokens.accessToken)
        finishSignIn(url: url, email: email, credentials: Credentials(.oauth(tokens)))
    }

    #if DEBUG
    /// Debug builds only, for the simulator where typing on the web page is a chore: the older sign-in with a password, which saves
    /// an API key for this device.
    func signInWithPassword(server: String, email: String, password: String, otp: String) async throws {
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
        try await anonymous.post("/auth/api-keys", body: ["label": Self.clientName, "key": key], bearer: sessionToken)
        _ = try? await anonymous.post("/auth/logout", bearer: sessionToken)

        guard Keychain.saveKey(key) else { throw APIError.transport("Could not save the sign-in to the Keychain.") }
        Keychain.deleteTokens()
        finishSignIn(url: url, email: credentials["email"], credentials: Credentials(.apiKey(key)))
    }
    #endif

    private func finishSignIn(url: URL, email: String?, credentials: Credentials) {
        let defaults = UserDefaults.standard
        defaults.set(url.absoluteString, forKey: "serverAddress")
        defaults.set(email, forKey: "email")
        serverAddress = url.absoluteString
        self.email = email
        self.credentials = credentials
    }

    func signOut() {
        // Ending the connection on the server is best effort, so signing out works offline too.
        if let tokens = Keychain.readTokens() {
            Task.detached { await OAuth.revoke(tokens) }
        }
        Keychain.deleteTokens()
        Keychain.deleteKey()
        // Reads the API let the system keep.
        APIClient.session.configuration.urlCache?.removeAllCachedResponses()
        credentials = nil
    }

    /// How this device is named under Connected apps on the web.
    private static var clientName: String {
        #if os(macOS)
        "Biz app on \(Host.current().localizedName ?? "Mac")"
        #else
        "Biz app on iPhone or iPad"
        #endif
    }
}
