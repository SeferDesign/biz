import SeferBrand
import SwiftUI

// `Lucide`, `Label(_:icon:)` and the menu items' icons are `SeferBrand`'s, drawn from the asset catalog (`Assets.xcassets/Lucide`, made by
// `scripts/lucide.py`). Only what the package lacks is here.

#if !os(macOS)
/// The package draws a menu item's icon at the asset's 16 pt, which looks heavy in a navigation bar's glass buttons: these two draw it at
/// 14 pt on the iPhone and iPad.
extension Label where Title == Text, Icon == Image {
    init(_ title: String, menuIcon name: String) {
        self.init { Text(title) } icon: { Image(uiImage: Lucide.tabImage(name, size: 14)) }
    }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
    init(_ title: String, icon: String, role: ButtonRole? = nil, action: @escaping () -> Void) {
        self.init(role: role, action: action) { SwiftUI.Label(title, menuIcon: icon) }
    }
}
#endif

extension Menu where Label == SwiftUI.Label<Text, Image> {
    /// A menu with a Lucide icon beside its title (the "More" menu of a toolbar).
    init(_ title: String, icon: String, @ViewBuilder content: () -> Content) {
        self.init(content: content) { SwiftUI.Label(title, menuIcon: icon) }
    }
}
