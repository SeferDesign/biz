import Foundation

/// The sections of the app, one per tab.
nonisolated enum AppSection: String, Hashable, Sendable, CaseIterable {
    case overview, clients, invoices, time, vendors, expenses, years, settings
}

/// A `seferbiz://` link, in either of two forms:
///
///     seferbiz://invoice/279                       open an invoice (also client, expense, vendor, time, year)
///     seferbiz://invoices                          open a section (clients, invoices, time, vendors, expenses, years, settings, overview)
///     seferbiz://year/2026/schedule-c              a year's tax screens: schedule-c, stripe, checklist
///     seferbiz://recurring-invoices                recurring-expenses, templates, time-charts
///     seferbiz://x-callback-url/invoice?id=279&x-success=other://done&x-error=other://failed
///
/// The second is the x-callback-url form (http://x-callback-url.com): the same names, with the id as a path part or `id`,
/// and optional `x-success` and `x-error` URLs that are opened when the link has been followed or cannot be.
nonisolated struct DeepLink: Equatable, Sendable {
    enum Target: Equatable, Sendable {
        case section(AppSection)
        case route(Route)
    }

    /// Why a link could not be followed, and where to report it if the caller gave an `x-error` URL.
    struct Failure: Error, Equatable, Sendable {
        let message: String
        let errorCallback: URL?
    }

    static let scheme = "seferbiz"
    static let callbackHost = "x-callback-url"

    let target: Target
    let success: URL?
    let cancel: URL?

    /// The link without its scheme, like "invoice/279".
    var path: String {
        switch target {
        case .section(let section): section.rawValue
        case .route(let route): route.linkPath
        }
    }

    static func parse(_ url: URL) -> Result<DeepLink, Failure> {
        guard url.scheme?.lowercased() == scheme, let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return .failure(Failure(message: "That isn’t a Biz link.", errorCallback: nil))
        }
        let query = Dictionary((components.queryItems ?? []).map { ($0.name.lowercased(), $0.value ?? "") }, uniquingKeysWith: { first, _ in first })
        func callback(_ name: String) -> URL? {
            query[name].flatMap { URL(string: $0) }.flatMap { isSafeCallback($0) ? $0 : nil }
        }
        let errorURL = callback("x-error")
        func fail(_ message: String) -> Result<DeepLink, Failure> { .failure(Failure(message: message, errorCallback: errorURL)) }

        var segments = ([components.host] + components.path.split(separator: "/").map(String.init))
            .compactMap { $0 }.filter { !$0.isEmpty }.map { $0.lowercased() }
        if segments.first == callbackHost { segments.removeFirst() }
        guard let name = segments.first else { return .success(DeepLink(target: .section(.overview), success: callback("x-success"), cancel: callback("x-cancel"))) }
        let idText = segments.count > 1 ? segments[1] : query["id"]

        func make(_ target: Target) -> Result<DeepLink, Failure> {
            .success(DeepLink(target: target, success: callback("x-success"), cancel: callback("x-cancel")))
        }
        /// A record when there is an id, otherwise its whole section.
        func record(_ route: (Int) -> Route, section: AppSection) -> Result<DeepLink, Failure> {
            guard let idText, !idText.isEmpty else { return make(.section(section)) }
            guard let id = Int(idText), id > 0 else { return fail("“\(idText)” isn’t a valid id.") }
            return make(.route(route(id)))
        }

        switch name {
        case "overview", "home": return make(.section(.overview))
        case "settings": return make(.section(.settings))
        case "client", "clients": return record(Route.client, section: .clients)
        case "invoice", "invoices": return record(Route.invoice, section: .invoices)
        case "expense", "expenses": return record(Route.expense, section: .expenses)
        case "vendor", "vendors": return record(Route.vendor, section: .vendors)
        case "year", "years":
            guard segments.count > 2 else { return record(Route.year, section: .years) }
            guard let page = TaxScreen(rawValue: segments[2]) else { return fail("Biz doesn’t have “\(segments[2])”.") }
            return record({ .tax($0, page) }, section: .years)
        case "time": return record(Route.timeEntry, section: .time)
        case "time-charts", "charts": return make(.route(.timeCharts))
        case "recurring-invoices": return make(.route(.recurringInvoices))
        case "recurring-expenses": return make(.route(.recurringExpenses))
        case "templates": return make(.route(.templates))
        default: return fail("Biz doesn’t have “\(name)”.")
        }
    }

    /// A callback may open another app, but never a web page or a file.
    static func isSafeCallback(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return false }
        return !["http", "https", "file", "javascript", "data"].contains(scheme)
    }

    /// The callback URL with extra query items, as x-callback-url asks (`errorCode` and `errorMessage` for an error).
    static func callback(_ url: URL, adding items: [(String, String)]) -> URL {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        components.queryItems = (components.queryItems ?? []) + items.map { URLQueryItem(name: $0.0, value: $0.1) }
        return components.url ?? url
    }
}

extension Route {
    /// The link for this route, like "invoice/279".
    nonisolated var linkPath: String {
        switch self {
        case .client(let id): "client/\(id)"
        case .invoice(let id): "invoice/\(id)"
        case .expense(let id): "expense/\(id)"
        case .vendor(let id): "vendor/\(id)"
        case .timeEntry(let id): "time/\(id)"
        case .year(let year): "year/\(year)"
        case .tax(let year, let screen): "year/\(year)/\(screen.rawValue)"
        case .recurringInvoices: "recurring-invoices"
        case .recurringExpenses: "recurring-expenses"
        case .templates: "templates"
        case .timeCharts: "time-charts"
        }
    }

    /// The tab that shows this route.
    nonisolated var section: AppSection {
        switch self {
        case .client: .clients
        case .invoice, .recurringInvoices, .templates: .invoices
        case .expense, .recurringExpenses: .expenses
        case .vendor: .vendors
        case .timeEntry, .timeCharts: .time
        case .year, .tax: .years
        }
    }
}
