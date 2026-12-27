import Foundation
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The few things that differ between the Mac and an iPhone or iPad. AppKit stays in `Mac/` or behind `#if os(macOS)`, UIKit behind
/// `#if !os(macOS)`; anything the two disagree on goes here.
nonisolated enum Platform {
    #if os(macOS)
    static let isMac = true
    #else
    static let isMac = false
    #endif

    /// Whether this is an iPhone (a screen too narrow for a sidebar, whose content is laid out in one column).
    @MainActor
    static var isPhone: Bool {
        #if os(macOS)
        false
        #else
        UIDevice.current.userInterfaceIdiom == .phone
        #endif
    }

    /// Opens a web address in the default browser or app.
    @MainActor
    static func open(_ url: URL) {
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }
}

#if !os(macOS)
extension Platform {
    /// Puts the keyboard away, whichever field has it.
    @MainActor
    static func hideKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}
#endif
