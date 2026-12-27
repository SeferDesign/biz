import SwiftUI
import SeferBrand

/// Biz's look is Sefer Design Co.'s (`SeferBrand`, from github.com/SeferDesign/brand), shared with pm and the web app: a quiet interface on
/// cool neutral grey and white, one blue accent, 14 pt text, one 40 pt line per record, hairline dividers, capsule labels.
/// Nothing is defined here: every color is a role of `BrandTheme.biz`, and type and layout are `BrandFont` and `BrandLayout`. These names
/// are the ones the views already use, so a screen says `Theme.secondary` where the brand says `mutedForeground`. A color, size or
/// radius is changed in the brand's tokens, never here (see its guidelines/design.md).
enum Theme {
    private static let biz = BrandTheme.biz

    /// Blue, and a lighter one on the dark canvas. `AccentColor` in the asset catalog is the same (`brand accent biz`).
    static let accent = biz.primary
    /// A wash of the accent: the selected row, the block you are in.
    static let accentSoft = biz.accentSoft
    /// Text and marks drawn on the accent.
    static let onAccent = biz.primaryForeground

    static let canvas = biz.background
    /// What the page's sheet and the sidebar lie on.
    static let chrome = biz.chrome
    static let raised = biz.raised
    static let hover = biz.hover
    static let selected = biz.selected
    static let divider = biz.divider
    /// The label color: text on the page.
    static let primary = biz.foreground
    static let secondary = biz.mutedForeground
    static let tertiary = biz.subtleForeground

    // Money is success (in), danger (out) and muted (the goal); a record's status uses the same roles.
    static let revenue = biz.success
    static let expenses = biz.danger
    static let goal = biz.mutedForeground
    static let success = biz.success
    static let warning = biz.warning
    static let info = biz.info
    static let danger = biz.danger
    static let successSoft = biz.successSoft
    static let warningSoft = biz.warningSoft
    static let infoSoft = biz.infoSoft
    static let dangerSoft = biz.dangerSoft

    /// Chart series that are neither money in nor out.
    static let palette: [Color] = [biz.chart1, biz.chart2, biz.chart3, biz.chart4, biz.chart5]

    /// 1 on the Mac, 1.1 on iPhone and iPad: sizes drawn beside the text grow with it.
    static let scale = BrandFont.scale
    static let body = BrandFont.body
    /// A record's title in a list: a touch heavier than the text around it.
    static let rowTitle = BrandFont.rowTitle
    static let small = BrandFont.small
    static let tiny = BrandFont.tiny
    static let title = BrandFont.title
    static let heading = BrandFont.heading
    /// What a row of a list, the sidebar or a group's header stands at least as tall as: the Mac's pointer is exact, but a finger needs 44 pt.
    static let rowHeight = BrandLayout.rowHeight
    static let touchHeight = BrandLayout.touchHeight
    static let headerHeight = BrandLayout.headerHeight
}
