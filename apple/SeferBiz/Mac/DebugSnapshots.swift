#if os(macOS) && DEBUG
import AppKit
import SwiftUI

/// SEFERBIZ_TOUR_DIR=<folder in the app's container> (with the sign-in variables): visits each section and writes "<n> <section>" to
/// <folder>/step each time one is on screen, for a script outside the app to capture the window (`screencapture -l <window id>`) once
/// the text changes. SEFERBIZ_TOUR_DARK=1 draws it dark. The app stays open at the end.
@MainActor
enum DebugSnapshots {
    static func runIfRequested(router: AppRouter, session: AppSession) async {
        let environment = ProcessInfo.processInfo.environment
        guard let folder = environment["SEFERBIZ_TOUR_DIR"] else { return }
        if environment["SEFERBIZ_TOUR_DARK"] == "1" { NSApp.appearance = NSAppearance(named: .darkAqua) }
        if environment["SEFERBIZ_TOUR_LIGHT"] == "1" { NSApp.appearance = NSAppearance(named: .aqua) }
        let steps: [(String, DeepLink.Target)] = [
            ("overview", .section(.overview)), ("clients", .section(.clients)), ("client", .route(.client(1))),
            ("invoices", .section(.invoices)), ("invoice", .route(.invoice(1))), ("time", .section(.time)), ("vendors", .section(.vendors)),
            ("expenses", .section(.expenses)), ("years", .section(.years)), ("taxes", .section(.taxes)), ("settings", .section(.settings))
        ]
        while !session.isSignedIn { try? await Task.sleep(for: .seconds(1)) }
        try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        for (index, (name, target)) in steps.enumerated() {
            router.open(target)
            try? await Task.sleep(for: .seconds(3))
            try? "\(index) \(name)".write(toFile: "\(folder)/step", atomically: true, encoding: .utf8)
            try? await Task.sleep(for: .seconds(4))
        }
    }
}
#endif
