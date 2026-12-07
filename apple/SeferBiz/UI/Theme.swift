import SwiftUI

/// The web app's palette, with light and dark variants.
enum Theme {
    static let revenue = Color(light: .hex(0x479b68), dark: .hex(0x5bb57e))
    static let expenses = Color(light: .hex(0xc95d61), dark: .hex(0xdc7a7d))
    static let goal = Color(light: .hex(0x8b929b), dark: .hex(0x9aa1aa))
    static let success = Color(light: .hex(0x357052), dark: .hex(0x91c6a4))
    static let warning = Color(light: .hex(0x88621f), dark: .hex(0xd9b573))
    static let info = Color(light: .hex(0x496d99), dark: .hex(0x9bb9dc))
    static let danger = Color(light: .hex(0xa34e5a), dark: .hex(0xe0a0ab))
    /// Behind grouped forms, for screens that narrow the form on a wide window.
    static var groupedBackground: Color {
        #if canImport(UIKit)
        Color(uiColor: .systemGroupedBackground)
        #else
        Color(nsColor: .windowBackgroundColor)
        #endif
    }

    static let palette: [Color] = [
        Color(light: .hex(0xd18b58), dark: .hex(0xdba074)),
        Color(light: .hex(0x419f95), dark: .hex(0x5ab8ad)),
        Color(light: .hex(0x547fa8), dark: .hex(0x78a0c6)),
        Color(light: .hex(0xc4a044), dark: .hex(0xd6b563)),
        Color(light: .hex(0xaa76ac), dark: .hex(0xc08fc2))
    ]
}

extension Color {
    static func hex(_ value: UInt32) -> Color {
        Color(red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255, blue: Double(value & 0xff) / 255)
    }

    init(light: Color, dark: Color) {
        #if canImport(UIKit)
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light) })
        #else
        self.init(nsColor: NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? NSColor(dark) : NSColor(light)
        })
        #endif
    }
}
