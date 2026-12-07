import SwiftUI

// MARK: Loading

/// Loads one value when it appears (and again on pull to refresh or when `reloadID` changes), then shows it.
struct Loaded<Value: Sendable, Content: View>: View {
    @Environment(AppSession.self) private var session
    var reloadID: AnyHashable = 0
    let load: (APIClient) async throws -> Value
    @ViewBuilder let content: (Value) -> Content

    @State private var phase: Phase = .loading

    private enum Phase {
        case loading
        case loaded(Value)
        case failed(String)
    }

    var body: some View {
        Group {
            switch phase {
            case .loading:
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .loaded(let value):
                content(value)
            case .failed(let message):
                ContentUnavailableView {
                    Label("Couldn’t load", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(message)
                } actions: {
                    Button("Try Again") { Task { await refresh() } }
                }
            }
        }
        // SwiftUI can cancel a view's task while the view is still on screen (seen after a sheet closes in a split view), and the
        // load would then never finish. Running it in its own task lets it complete either way.
        .task(id: ReloadKey(id: reloadID, dataVersion: session.dataVersion)) { await Task { await refresh() }.value }
        .refreshable { await refresh() }
    }

    private struct ReloadKey: Hashable {
        let id: AnyHashable
        let dataVersion: Int
    }

    private func refresh() async {
        guard let api = session.api else {
            phase = .failed(APIError.badURL.localizedDescription)
            return
        }
        do {
            phase = .loaded(try await load(api))
        } catch is CancellationError {
        } catch APIError.unauthorized {
            session.signOut()
        } catch {
            phase = .failed(error.localizedDescription)
        }
    }
}

/// Pages through a collection with `page` and `page_size`, loading the next page as the end of the list scrolls into view.
@Observable
final class PagedLoader<Item: Decodable & Sendable & Identifiable> where Item.ID: Sendable {
    private(set) var items: [Item] = []
    private(set) var total = 0
    private(set) var totalMinutes: Int?
    private(set) var isLoading = false
    private(set) var hasLoaded = false
    private(set) var error: String?
    private var generation = 0
    static var pageSize: Int { 30 }

    var hasMore: Bool { items.count < total }

    func reload(api: APIClient, path: String, query: [String: String]) async throws {
        generation += 1
        let mine = generation
        isLoading = true
        defer { if mine == generation { isLoading = false } }
        do {
            let page: Page<Item> = try await api.get(path, query: query.merging(["page": "1", "page_size": String(Self.pageSize)]) { $1 })
            guard mine == generation else { return }
            items = page.items
            total = page.total
            totalMinutes = page.totalMinutes
            error = nil
            hasLoaded = true
        } catch is CancellationError {
            throw CancellationError()
        } catch APIError.unauthorized {
            throw APIError.unauthorized
        } catch {
            guard mine == generation else { return }
            self.error = error.localizedDescription
            hasLoaded = true
        }
    }

    func loadMore(api: APIClient, path: String, query: [String: String]) async throws {
        guard !isLoading, hasMore else { return }
        let mine = generation
        isLoading = true
        defer { if mine == generation { isLoading = false } }
        let next = items.count / Self.pageSize + 1
        do {
            let page: Page<Item> = try await api.get(path, query: query.merging(["page": String(next), "page_size": String(Self.pageSize)]) { $1 })
            guard mine == generation else { return }
            let known = Set(items.map(\.id))
            items += page.items.filter { !known.contains($0.id) }
            total = page.total
            error = nil
        } catch is CancellationError {
            throw CancellationError()
        } catch APIError.unauthorized {
            throw APIError.unauthorized
        } catch {
            guard mine == generation else { return }
            self.error = error.localizedDescription
        }
    }
}

/// A selectable list of one API collection, paged. `header` sits above the rows (filters, totals).
struct PagedList<Item: Decodable & Sendable & Identifiable & Hashable, Header: View, Row: View>: View where Item.ID: Sendable {
    @Environment(AppSession.self) private var session
    let path: String
    var query: [String: String] = [:]
    var emptyTitle = "Nothing here yet"
    @Binding var selection: Route?
    @ViewBuilder let header: (PagedLoader<Item>) -> Header
    @ViewBuilder let row: (Item) -> Row

    @State private var loader = PagedLoader<Item>()

    private struct Key: Hashable {
        let path: String
        let query: [String: String]
        let dataVersion: Int
    }

    var body: some View {
        List(selection: $selection) {
            header(loader)
            ForEach(loader.items) { item in
                row(item)
                    .onAppear {
                        if item.id == loader.items.last?.id { Task { await loadMore() } }
                    }
            }
            if loader.isLoading, !loader.items.isEmpty {
                ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
            }
        }
        .overlay {
            if !loader.hasLoaded {
                ProgressView()
            } else if let error = loader.error, loader.items.isEmpty {
                ContentUnavailableView {
                    Label("Couldn’t load", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try Again") { Task { await reload() } }
                }
            } else if loader.items.isEmpty {
                ContentUnavailableView(emptyTitle, systemImage: "tray")
            }
        }
        .task(id: Key(path: path, query: query, dataVersion: session.dataVersion)) { await Task { await reload() }.value }
        .refreshable { await reload() }
    }

    private func reload() async {
        guard let api = session.api else { return }
        do { try await loader.reload(api: api, path: path, query: query) } catch APIError.unauthorized { session.signOut() } catch {}
    }

    private func loadMore() async {
        guard let api = session.api else { return }
        do { try await loader.loadMore(api: api, path: path, query: query) } catch APIError.unauthorized { session.signOut() } catch {}
    }
}

// MARK: Building blocks

struct StatusBadge: View {
    let status: String

    private var color: Color {
        switch status.lowercased() {
        case "paid", "succeeded", "active", "billable": Theme.success
        case "sent", "scheduled", "processing", "submitted", "open": Theme.info
        case "due", "planned", "paused": Theme.warning
        case "overdue", "failed": Theme.danger
        default: .secondary
        }
    }

    var body: some View {
        Text(status.lowercased())
            .font(.caption.weight(.medium))
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .foregroundStyle(color)
            .background(color.opacity(0.14), in: .capsule)
    }
}

/// A card with a small caption, a big value, and optional detail lines.
struct StatCard<Detail: View>: View {
    let title: String
    let value: String
    var systemImage: String?
    var tint: Color = .secondary
    var badge: String?
    @ViewBuilder var detail: Detail

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Label {
                    Text(title)
                } icon: {
                    if let systemImage { Image(systemName: systemImage).foregroundStyle(tint) }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
                Spacer(minLength: 8)
                if let badge { StatusBadge(status: badge) }
            }
            Text(value)
                .font(.title2.weight(.semibold))
                .monospacedDigit()
                .minimumScaleFactor(0.7)
                .lineLimit(1)
            detail
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(.fill.quaternary, in: .rect(cornerRadius: 16))
        .accessibilityElement(children: .combine)
    }
}

extension StatCard where Detail == EmptyView {
    init(title: String, value: String, systemImage: String? = nil, tint: Color = .secondary, badge: String? = nil) {
        self.init(title: title, value: value, systemImage: systemImage, tint: tint, badge: badge) { EmptyView() }
    }
}

/// One "label … value" line inside a card.
struct CardLine: View {
    let label: String
    let value: String
    var valueColor: Color = .primary
    var bold = false

    var body: some View {
        HStack {
            Text(label).foregroundStyle(.secondary)
            Spacer(minLength: 8)
            Text(value).monospacedDigit().foregroundStyle(valueColor)
        }
        .font(.subheadline.weight(bold ? .semibold : .regular))
    }
}

/// A titled block of content on the Overview and Years screens.
struct SectionCard<Content: View>: View {
    let title: String
    var note: String?
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                if let note { Text(note).font(.caption).foregroundStyle(.secondary) }
            }
            .accessibilityAddTraits(.isHeader)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Cards that sit side by side when there is room: two on a folded phone's landscape, more on an unfolded Duo, iPad or Mac.
struct AdaptiveGrid<Content: View>: View {
    var minimum: CGFloat = 280
    @ViewBuilder var content: Content

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: minimum), spacing: 12, alignment: .top)], alignment: .leading, spacing: 12) {
            content
        }
    }
}

/// Scrolling page content that stays a readable width on a wide window.
struct PageScroll<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                content
            }
            .padding()
            .frame(maxWidth: 1100, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }
}

extension View {
    /// Compact titles on iOS; macOS has no such thing.
    func inlineTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    func largeTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.large)
        #else
        self
        #endif
    }
}

/// A row that links to a client, invoice, … by its route.
struct RouteLink<Label: View>: View {
    let route: Route
    @ViewBuilder var label: Label

    var body: some View {
        NavigationLink(value: route) { label }
    }
}

struct MoneyRow: View {
    let primary: String
    var secondary: String?
    var tertiary: String?
    let amount: String
    var badge: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(primary).font(.body.weight(.medium)).lineLimit(1)
                if let secondary { Text(secondary).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                if let tertiary { Text(tertiary).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                Text(amount).monospacedDigit().font(.body)
                if let badge { StatusBadge(status: badge) }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

/// Sets a Form up as the detail screen used everywhere.
struct DetailForm<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        Form { content }
            .formStyle(.grouped)
    }
}

/// A detail line that hides itself when there is nothing to show.
struct DetailLine: View {
    let label: String
    let value: String?

    var body: some View {
        if let value = value?.nilIfBlank {
            LabeledContent(label) {
                Text(value).multilineTextAlignment(.trailing).textSelection(.enabled)
            }
        }
    }
}
