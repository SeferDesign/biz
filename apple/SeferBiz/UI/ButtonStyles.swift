import SwiftUI

// The pointer's fill and the app's button styles (hover, quiet, prominent).

/// The Mac's pointer lighting a control up: a faint fill behind it while the pointer is over it (a press fills it a little more).
/// `inset` grows the fill past the control, for a bare icon, without moving anything. The iPhone has no pointer, so nothing shows.
struct HoverFill: ViewModifier {
    var radius: CGFloat = 6
    var inset: CGFloat = 0
    var pressed = false
    @Environment(\.isEnabled) private var enabled
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .background {
                RoundedRectangle(cornerRadius: radius).fill(pressed ? Theme.selected : hovering && enabled ? Theme.hover : .clear).padding(-inset)
            }
            .animation(.easeOut(duration: 0.12), value: hovering)
            .onHover { hovering = $0 }
    }
}

extension View {
    func hoverFill(radius: CGFloat = 6, inset: CGFloat = 0, pressed: Bool = false) -> some View {
        modifier(HoverFill(radius: radius, inset: inset, pressed: pressed))
    }
}

/// A button with no look of its own that lights up under the pointer: the plain style for icon buttons and rows.
struct HoverButtonStyle: ButtonStyle {
    var inset: CGFloat = 0

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.hoverFill(inset: inset, pressed: configuration.isPressed)
    }
}

extension ButtonStyle where Self == HoverButtonStyle {
    /// For a row or a labelled button.
    static var hover: HoverButtonStyle { HoverButtonStyle() }
    /// For a bare icon, whose fill reaches 4 pt past it.
    static var hoverIcon: HoverButtonStyle { HoverButtonStyle(inset: 4) }
}

/// A button with Linear's quiet look: grey text and a hairline, accent when it is the main action. It darkens under the pointer.
struct QuietButtonStyle: ButtonStyle {
    var prominent = false

    func makeBody(configuration: Configuration) -> some View {
        Lit(configuration: configuration, prominent: prominent)
    }

    private struct Lit: View {
        var configuration: ButtonStyleConfiguration
        var prominent: Bool
        @Environment(\.isEnabled) private var enabled
        @State private var hovering = false

        var body: some View {
            let lit = hovering && enabled
            configuration.label
                // A Label in a list or form row on iOS is drawn as its icon alone, which left buttons blank: always show both.
                .labelStyle(.titleAndIcon)
                .font(Theme.small.weight(.medium))
                .lineLimit(1).fixedSize()
                .foregroundStyle(prominent ? Theme.onAccent : Theme.primary)
                .padding(.horizontal, 10)
                .frame(height: Platform.isPhone ? 32 : 26)
                .background(prominent ? Theme.accent : configuration.isPressed || lit ? Theme.selected : Theme.hover, in: RoundedRectangle(cornerRadius: 6))
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(prominent ? .clear : Theme.divider, lineWidth: 1))
                .opacity(!enabled ? 0.4 : configuration.isPressed ? 0.85 : prominent && lit ? 0.9 : 1)
                .animation(.easeOut(duration: 0.12), value: lit)
                .onHover { hovering = $0 }
        }
    }
}

extension ButtonStyle where Self == QuietButtonStyle {
    static var quiet: QuietButtonStyle { QuietButtonStyle() }
    static var prominent: QuietButtonStyle { QuietButtonStyle(prominent: true) }
}
