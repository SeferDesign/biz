import Foundation

nonisolated enum APIError: LocalizedError, Sendable {
    case unauthorized
    case server(status: Int, message: String)
    case transport(String)
    case decoding(String)
    case badURL

    var errorDescription: String? {
        switch self {
        case .unauthorized: "Your sign-in is no longer valid. Sign in again."
        case .server(_, let message): message
        case .transport(let message): message
        case .decoding(let message): "The server sent something unexpected (\(message))."
        case .badURL: "That server address is not a valid URL."
        }
    }
}

/// A thin client for the biz API (`<server>/v1/...`). Mostly reads; `write` and `action` are for the few saves the app makes, and `post` is for the
/// debug password sign-in. Requests carry the bearer token from `credentials`, which refreshes OAuth tokens as they expire.
nonisolated struct APIClient: Sendable {
    let baseURL: URL
    var credentials: Credentials?

    /// Reads the server allows are kept in memory only, so unchanged ones come back as 304 and no record reaches the disk.
    static let session: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.urlCache = URLCache(memoryCapacity: 10_000_000, diskCapacity: 0)
        return URLSession(configuration: configuration)
    }()

    static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }()

    func get<Value: Decodable & Sendable>(_ path: String, query: [String: String] = [:]) async throws -> Value {
        let data = try await send(method: "GET", path: path, query: query, body: nil)
        do {
            return try Self.decoder.decode(Value.self, from: data)
        } catch {
            throw APIError.decoding(Self.describe(error))
        }
    }

    func getData(_ path: String, query: [String: String] = [:]) async throws -> Data {
        try await send(method: "GET", path: path, query: query, body: nil)
    }

    @discardableResult
    func post(_ path: String, body: [String: String]? = nil, bearer: String? = nil) async throws -> Data {
        let payload = try body.map { try JSONSerialization.data(withJSONObject: $0) }
        return try await send(method: "POST", path: path, query: [:], body: payload, bearer: bearer)
    }

    static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        return encoder
    }()

    /// Sends a JSON body with POST, PATCH, … and decodes the record the API answers with.
    func write<Body: Encodable & Sendable, Value: Decodable & Sendable>(_ method: String, _ path: String, body: Body) async throws -> Value {
        let data = try await writeData(method, path, body: body)
        do {
            return try Self.decoder.decode(Value.self, from: data)
        } catch {
            throw APIError.decoding(Self.describe(error))
        }
    }

    /// The same, for calls whose answer is not needed.
    @discardableResult
    func writeData<Body: Encodable & Sendable>(_ method: String, _ path: String, body: Body) async throws -> Data {
        try await send(method: method, path: path, query: [:], body: try Self.encoder.encode(body))
    }

    /// A call with no body (an action, like sending an invoice).
    @discardableResult
    func action(_ method: String, _ path: String) async throws -> Data {
        try await send(method: method, path: path, query: [:], body: nil)
    }

    private func send(method: String, path: String, query: [String: String], body: Data?, bearer: String? = nil) async throws -> Data {
        guard var components = URLComponents(url: baseURL.appending(path: "v1" + path), resolvingAgainstBaseURL: false) else {
            throw APIError.badURL
        }
        if !query.isEmpty {
            components.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        guard let url = components.url else { throw APIError.badURL }

        var token: String?
        if let bearer { token = bearer } else if let credentials { token = try await credentials.bearer() }
        var (data, http) = try await transfer(url: url, method: method, body: body, token: token)
        // The server can turn away a token the clock says is still good (it was revoked, or the clocks differ). Refresh once and retry.
        if http.statusCode == 401, bearer == nil, let credentials, let rejected = token,
           let fresh = try await credentials.refresh(rejecting: rejected) {
            (data, http) = try await transfer(url: url, method: method, body: body, token: fresh)
        }
        switch http.statusCode {
        case 200..<300: return data
        case 401: throw APIError.unauthorized
        default:
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw APIError.server(status: http.statusCode, message: message ?? "The server answered \(http.statusCode).")
        }
    }

    private func transfer(url: URL, method: String, body: Data?, token: String?) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await Self.session.data(for: request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw APIError.transport(Self.describe(transport: error, host: baseURL.host()))
        }
        guard let http = response as? HTTPURLResponse else { throw APIError.transport("No response from the server.") }
        return (data, http)
    }

    private static func describe(transport error: Error, host: String?) -> String {
        guard let urlError = error as? URLError else { return error.localizedDescription }
        switch urlError.code {
        case .notConnectedToInternet, .networkConnectionLost: return "You are offline."
        case .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .timedOut:
            return "Could not reach \(host ?? "the server"). Check the server address and your connection."
        case .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateHasUnknownRoot, .secureConnectionFailed:
            return "\(host ?? "The server")'s certificate is not trusted on this device."
        default: return urlError.localizedDescription
        }
    }

    private static func describe(_ error: Error) -> String {
        guard let decoding = error as? DecodingError else { return error.localizedDescription }
        switch decoding {
        case .keyNotFound(let key, _): return "missing \(key.stringValue)"
        case .typeMismatch(_, let context), .valueNotFound(_, let context), .dataCorrupted(let context):
            return context.codingPath.map(\.stringValue).joined(separator: ".")
        @unknown default: return "unreadable"
        }
    }
}
