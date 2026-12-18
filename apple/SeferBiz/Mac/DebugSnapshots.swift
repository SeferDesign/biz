#if os(macOS) && DEBUG
import AppKit
import SwiftUI

/// SEFERBIZ_SNAPSHOT_DIR=<folder> (with the sign-in variables): visits each section, writes the window to <section>.png and quits. It draws
/// the window's own view, so it works with no one at the screen (a locked Mac, a build server). SEFERBIZ_SNAPSHOT_DARK=1 draws it dark.
@MainActor
enum DebugSnapshots {
    static func runIfRequested(router: AppRouter, session: AppSession) async {
        let environment = ProcessInfo.processInfo.environment
        guard let folder = environment["SEFERBIZ_SNAPSHOT_DIR"] else { return }
        NSLog("snapshots: started, folder %@", folder)
        if environment["SEFERBIZ_SNAPSHOT_DARK"] == "1" { NSApp.appearance = NSAppearance(named: .darkAqua) }
        while !session.isSignedIn { try? await Task.sleep(for: .seconds(1)) }
        NSLog("snapshots: signed in")
        do { try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true) } catch { NSLog("snapshots: %@", error.localizedDescription) }
        let steps: [(String, DeepLink.Target)] = [
            ("overview", .section(.overview)), ("clients", .section(.clients)), ("client", .route(.client(1))),
            ("invoices", .section(.invoices)), ("invoice", .route(.invoice(1))), ("time", .section(.time)), ("vendors", .section(.vendors)),
            ("expenses", .section(.expenses)), ("years", .section(.years)), ("settings", .section(.settings))
        ]
        for (name, target) in steps {
            router.open(target)
            try? await Task.sleep(for: .seconds(3))
            guard let view = NSApp.windows.first(where: { $0.isVisible || $0.contentView != nil })?.contentView?.superview ?? NSApp.windows.first?.contentView,
                  let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { NSLog("snapshots: no view for %@", name); continue }
            view.cacheDisplay(in: view.bounds, to: bitmap)
            try? bitmap.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(folder)/\(name).png"))
        }
        NSApp.terminate(nil)
    }
}
#endif
