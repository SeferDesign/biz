import SwiftUI
import SeferBrand
import SeferUI

// The calm look's page chrome (SeferUI, guidelines/calm.md). The Mac draws its own header at the top of the page's sheet in place of the
// system toolbar; an iPhone or iPad keeps the navigation bar. Screens say `.page(title) { actions }` and `PageAction`s for both.

extension EnvironmentValues {
    /// A sidebar is beside the page (the Mac, a wide iPad): lists select in place and draw their own rows.
    @Entry var wideLayout = false
    /// A page pushed onto a stack: the Mac's header draws the way back.
    @Entry var pagePushed = false
    /// Set where the header is the first from the window's edge while the Mac's sidebar is away.
    @Entry var showSidebarButton: (() -> Void)?
    /// The second of an iPad's two panes: the navigation bar has no room for its title.
    @Entry var titleInPage = false
}

extension View {
    func page<Actions: View>(_ title: String, @ViewBuilder actions: () -> Actions) -> some View {
        modifier(PageChrome(title: title, actions: actions()))
    }

    func page(_ title: String) -> some View {
        modifier(PageChrome(title: title, actions: EmptyView()))
    }
}

private struct PageChrome<Actions: View>: ViewModifier {
    let title: String
    let actions: Actions
    #if os(macOS)
    @Environment(\.pagePushed) private var pushed
    @Environment(\.showSidebarButton) private var showSidebar
    @Environment(\.dismiss) private var dismiss
    #else
    @Environment(\.wideLayout) private var wide
    @Environment(\.titleInPage) private var titleInPage
    #endif

    func body(content: Content) -> some View {
        #if os(macOS)
        VStack(spacing: 0) {
            PageHeader(showSidebar: showSidebar) {
                if pushed { HeaderBackButton { dismiss() } }
                Text(title).font(BrandFont.sized(14, weight: .semibold)).foregroundStyle(Theme.primary).lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
            } centre: {
            } trailing: {
                actions
            }
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .navigationTitle(title)
        .navigationBarBackButtonHidden()
        #else
        // Wrapped only where the title is drawn: a stack around a scrolling page would stop its large title collapsing.
        Group {
            if titleInPage {
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).font(BrandFont.sized(14, weight: .semibold)).foregroundStyle(Theme.primary).lineLimit(1)
                        .padding(.horizontal, 24).padding(.vertical, 8).accessibilityAddTraits(.isHeader)
                    content.frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                content
            }
        }
            .navigationTitle(title)
            // Beside the sidebar the page lies on the sheet; a navigation stack would otherwise paint over its corners.
            .containerBackground(wide ? Color.clear : Theme.canvas, for: .navigation)
            .toolbar {
                if Actions.self != EmptyView.self {
                    ToolbarItemGroup(placement: .primaryAction) { actions }
                }
            }
        #endif
    }
}

/// One of a page's buttons: an icon in the Mac's header, a toolbar button elsewhere.
struct PageAction: View {
    let title: String
    let icon: String
    var isBusy = false
    let action: () -> Void

    init(_ title: String, icon: String, isBusy: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.isBusy = isBusy
        self.action = action
    }

    var body: some View {
        #if os(macOS)
        if isBusy {
            ProgressView().controlSize(.small)
        } else {
            Button(action: action) { HeaderIcon(icon) }
                .buttonStyle(.hoverIcon).help(title).accessibilityLabel(title)
        }
        #else
        if isBusy { ProgressView() } else { Button(title, icon: icon, action: action) }
        #endif
    }
}

/// A page's further actions.
struct PageMenu<Items: View>: View {
    @ViewBuilder var items: Items

    var body: some View {
        #if os(macOS)
        HeaderMenu(icon: "ellipsis", label: "More") { items }
        #else
        Menu("More", icon: "ellipsis") { items }
        #endif
    }
}

/// A filter said as a word, opening the others.
struct FilterChoice<Value: RawRepresentable & CaseIterable & Hashable>: View where Value.RawValue == String {
    let label: String
    let anyTitle: String
    @Binding var selection: Value

    var body: some View {
        #if os(macOS)
        HeaderChoice(label: label,
                     selection: Binding(get: { selection.rawValue }, set: { if let value = Value(rawValue: $0) { selection = value } }),
                     options: Value.allCases.map { (value: $0.rawValue, title: title($0)) })
        #else
        Menu {
            Picker(label, selection: $selection) {
                ForEach(Array(Value.allCases), id: \.self) { Text(title($0)).tag($0) }
            }
        } label: {
            HStack(spacing: 6) {
                Text(title(selection))
                Lucide("chevron-down", size: 13)
            }
            .font(BrandFont.small)
            .foregroundStyle(Theme.secondary)
            .fixedSize()
            .frame(minHeight: BrandLayout.touchHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(label): \(title(selection))")
        #endif
    }

    private func title(_ value: Value) -> String {
        value.rawValue == "All" ? anyTitle : value.rawValue
    }
}

extension View {
    /// The page's own background on a phone; beside the sidebar the sheet draws it.
    func canvasBackground() -> some View {
        modifier(CanvasBackground())
    }

    /// What sits above a list's rows (filters, a total), lined up with them.
    func filterRow() -> some View {
        modifier(FilterRow())
    }
}

private struct CanvasBackground: ViewModifier {
    @Environment(\.wideLayout) private var wide

    func body(content: Content) -> some View {
        content.background(wide ? Color.clear : Theme.canvas)
    }
}

private struct FilterRow: ViewModifier {
    @Environment(\.wideLayout) private var wide

    func body(content: Content) -> some View {
        if wide {
            content.frame(maxWidth: .infinity, minHeight: BrandLayout.compactRowHeight, alignment: .leading).padding(.horizontal, BrandLayout.rowInset).padding(.bottom, 4)
        } else {
            content.listRowSeparator(.hidden).listRowBackground(Theme.canvas)
        }
    }
}
