import SwiftUI
import SeferBrand
import SeferUI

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
                EmptyState("Couldn’t load", icon: "triangle-alert", detail: message) {
                    Button("Try Again") { Task { await refresh() } }.buttonStyle(.quiet)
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
    /// Where a row leads.
    let route: (Item) -> Route
    @ViewBuilder let row: (Item) -> Row

    @Environment(\.wideLayout) private var wide
    @State private var loader = PagedLoader<Item>()

    private struct Key: Hashable {
        let path: String
        let query: [String: String]
        let dataVersion: Int
    }

    var body: some View {
        Group {
            if wide { lines } else { list }
        }
        .overlay {
            if !loader.hasLoaded {
                ProgressView()
            } else if let error = loader.error, loader.items.isEmpty {
                EmptyState("Couldn’t load", icon: "triangle-alert", detail: error) {
                    Button("Try Again") { Task { await reload() } }.buttonStyle(.quiet)
                }
            } else if loader.items.isEmpty {
                EmptyState(emptyTitle, icon: "inbox")
            }
        }
        .task(id: Key(path: path, query: query, dataVersion: session.dataVersion)) { await Task { await reload() }.value }
        .refreshable { await reload() }
    }

    /// Beside the sidebar: one line each, rounded under the pointer and when selected, moved through with the arrows.
    private var lines: some View {
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    header(loader)
                    ForEach(loader.items) { item in
                        let target = route(item)
                        Button { selection = target } label: {
                            row(item).lineRow(isSelected: selection == target)
                        }
                        .buttonStyle(.plain)
                        .id(target)
                        .onAppear { loadMore(after: item) }
                    }
                    if loader.isLoading, !loader.items.isEmpty {
                        ProgressView().frame(maxWidth: .infinity)
                    }
                }
                .padding(.bottom, BrandLayout.sheetInset)
            }
            .canvasBackground()
            .listKeys(loader.items.map(route), selection: $selection) { selection = $0 }
            .onChange(of: selection) { if let selection { scroll.scrollTo(selection) } }
        }
    }

    private var list: some View {
        List(selection: $selection) {
            header(loader)
            ForEach(loader.items) { item in
                NavigationLink(value: route(item)) { row(item) }
                    .frame(minHeight: BrandLayout.touchHeight)
                    .listRowSeparator(.hidden)
                    .listRowBackground(Theme.canvas)
                    .onAppear { loadMore(after: item) }
            }
            if loader.isLoading, !loader.items.isEmpty {
                ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
            }
        }
        // A List with a selection is what collapses the phone's split view into pushes.
        .environment(\.defaultMinListRowHeight, BrandLayout.touchHeight)
        .quietList()
    }

    private func loadMore(after item: Item) {
        if item.id == loader.items.last?.id { Task { await loadMore() } }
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

/// A record's status, as quiet words: red only for what is late or failed.
struct StatusBadge: View {
    let status: String

    var body: some View {
        MetaText(status.lowercased(), isDanger: ["overdue", "failed"].contains(status.lowercased()))
    }
}

/// What a screen says when it has nothing to show, or could not load: a quiet icon, a title, a line of detail and maybe a button.
struct EmptyState<Actions: View>: View {
    var title: String
    var icon: String
    var detail: String?
    @ViewBuilder var actions: Actions

    init(_ title: String, icon: String, detail: String? = nil, @ViewBuilder actions: () -> Actions) {
        self.title = title
        self.icon = icon
        self.detail = detail
        self.actions = actions()
    }

    var body: some View {
        VStack(spacing: 10) {
            Lucide(icon, size: 28 * Theme.scale).foregroundStyle(Theme.tertiary).accessibilityHidden(true)
            Text(title).font(Theme.heading).foregroundStyle(Theme.primary)
            if let detail { Text(detail).font(Theme.small).foregroundStyle(Theme.secondary).multilineTextAlignment(.center) }
            actions
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }
}

extension EmptyState where Actions == EmptyView {
    init(_ title: String, icon: String, detail: String? = nil) {
        self.init(title, icon: icon, detail: detail) { EmptyView() }
    }
}

/// A small caption, a big value, and optional detail lines.
struct StatCard<Detail: View>: View {
    let title: String
    let value: String
    var icon: String?
    var tint: Color = Theme.secondary
    var badge: String?
    @ViewBuilder var detail: Detail

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Label {
                    Text(title)
                } icon: {
                    if let icon { Lucide(icon, size: 14).foregroundStyle(tint) }
                }
                .font(Theme.small)
                .foregroundStyle(Theme.secondary)
                Spacer(minLength: 8)
                if let badge { StatusBadge(status: badge) }
            }
            Text(value)
                .font(BrandFont.sized(22, .title2, weight: .semibold))
                .tracking(-0.3)
                .monospacedDigit()
                .minimumScaleFactor(0.7)
                .lineLimit(1)
                .foregroundStyle(Theme.primary)
            detail
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}

extension StatCard where Detail == EmptyView {
    init(title: String, value: String, icon: String? = nil, tint: Color = Theme.secondary, badge: String? = nil) {
        self.init(title: title, value: value, icon: icon, tint: tint, badge: badge) { EmptyView() }
    }
}

/// One "label … value" line inside a card.
struct CardLine: View {
    let label: String
    let value: String
    var valueColor: Color = Theme.primary
    var bold = false

    var body: some View {
        HStack {
            Text(label).foregroundStyle(Theme.secondary)
            Spacer(minLength: 8)
            Text(value).monospacedDigit().foregroundStyle(valueColor)
        }
        .font(Theme.small.weight(bold ? .semibold : .regular))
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
                Text(title).font(Theme.heading).foregroundStyle(Theme.primary)
                if let note { Text(note).font(Theme.tiny).foregroundStyle(Theme.secondary) }
            }
            .accessibilityAddTraits(.isHeader)
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Blocks that sit side by side when there is room: two on a folded phone's landscape, more on an unfolded Duo, iPad or Mac.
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
            .padding(Platform.isPhone ? 16 : 24)
            // The page's column, so the header's title and the blocks under it start together.
            .frame(maxWidth: BrandLayout.pageWidth + 48, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .canvasBackground()
    }
}

extension View {
    /// A summary that has to stand apart from the rows around it (the Overview's figures, what needs attention): the raised
    /// surface with a hairline around it.
    func cardSurface() -> some View {
        let shape = RoundedRectangle(cornerRadius: BrandLayout.radius, style: .continuous)
        return background(Theme.raised, in: shape).overlay(shape.strokeBorder(Theme.divider, lineWidth: 1))
    }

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

    /// A list on the page's own canvas with hairline separators, in place of the system's inset grouped look.
    func quietList() -> some View {
        listStyle(.plain)
            .scrollContentBackground(.hidden)
            .canvasBackground()
            .listRowSeparator(.hidden)
    }

    /// A form that is a whole page sits on the page's own background: a grouped form paints a different color of its own.
    func pageForm() -> some View {
        formStyle(.grouped)
            .scrollContentBackground(.hidden)
            .background(Theme.canvas)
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

/// One record on one line: its name, a quiet description, then plain words about it and the amount. `stacked` puts a description
/// that has to be read in full under the name.
struct MoneyRow: View {
    let primary: String
    var secondary: String?
    var tertiary: String?
    let amount: String
    var badge: String?
    var stacked = false

    var body: some View {
        Group {
            if stacked {
                line {
                    VStack(alignment: .leading, spacing: 2) {
                        name
                        if let secondary { description(secondary) }
                    }
                }
            } else if Platform.isMac {
                line {
                    name.layoutPriority(1)
                    if let secondary { description(secondary) }
                }
                .lineLimit(1)
            } else {
                // A finger's row has no room to lose: it grows rather than cutting the description off.
                ViewThatFits(in: .horizontal) {
                    line {
                        name.fixedSize()
                        if let secondary { description(secondary).fixedSize() }
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            name
                            Spacer(minLength: 0)
                            money
                        }
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            if let secondary { description(secondary).lineLimit(1) }
                            Spacer(minLength: 0)
                            words
                        }
                    }
                }
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func line<Lead: View>(@ViewBuilder _ lead: () -> Lead) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            lead()
            Spacer(minLength: 0)
            words
            money
        }
    }

    @ViewBuilder private var words: some View {
        if let badge { StatusBadge(status: badge).fixedSize() }
        if let tertiary { MetaText(tertiary).lineLimit(1).fixedSize() }
    }

    private var money: some View {
        Text(amount).monospacedDigit().font(Theme.body).foregroundStyle(Theme.primary).fixedSize()
    }

    private func description(_ text: String) -> some View {
        Text(text).font(Theme.small).foregroundStyle(Theme.secondary)
    }

    private var name: some View {
        Text(primary).font(Theme.body).foregroundStyle(Theme.primary).lineLimit(1)
    }
}

/// A record's page: its facts as label and value lines under quiet headings, without boxes. Takes `Section`s, as a `Form` does.
struct DetailForm<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Group(sections: content) { sections in
                    ForEach(sections) { section in
                        VStack(alignment: .leading, spacing: 0) {
                            if !section.header.isEmpty {
                                section.header.font(Theme.small.weight(.medium)).foregroundStyle(Theme.tertiary)
                                    .padding(.bottom, 4).accessibilityAddTraits(.isHeader)
                            }
                            ForEach(subviews: section.content) { line in
                                line.padding(.vertical, 3).frame(maxWidth: .infinity, minHeight: BrandLayout.compactRowHeight, alignment: .leading)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, Platform.isPhone ? 16 : 24)
            .padding(.vertical, 12)
            .frame(maxWidth: 720, alignment: .leading)
            // At the column's start, under the header's title.
            .frame(maxWidth: BrandLayout.pageWidth + 48, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .font(Theme.body)
        .labeledContentStyle(PropertyLine())
        .buttonStyle(.plain)
        .canvasBackground()
    }
}

private struct PropertyLine: LabeledContentStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            configuration.label.foregroundStyle(Theme.tertiary).frame(width: 150, alignment: .leading)
            configuration.content.foregroundStyle(Theme.primary).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// A detail line that hides itself when there is nothing to show.
struct DetailLine: View {
    let label: String
    let value: String?

    var body: some View {
        if let value = value?.nilIfBlank {
            LabeledContent(label) {
                Text(value).textSelection(.enabled)
            }
        }
    }
}
