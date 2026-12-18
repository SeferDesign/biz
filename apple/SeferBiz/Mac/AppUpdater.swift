#if os(macOS)
import Sparkle
import SwiftUI

/// In-app updates with Sparkle, for the Mac app downloaded from a GitHub release (built by scripts/release_mac.sh, which
/// sets the feed address). A build without a feed (Xcode, `make install-mac`, TestFlight) never looks for updates:
/// TestFlight updates itself, and a build from source is updated by building it again.
///
/// Updates are checked every six hours and installed when the app quits; Settings can switch the installing off.
@Observable
final class AppUpdater {
    static let shared = AppUpdater()

    /// nil when this build has no feed.
    @ObservationIgnored private let controller: SPUStandardUpdaterController?

    var isEnabled: Bool { controller != nil }

    /// Download and install updates without asking. Off, Sparkle still checks and asks first.
    var installsAutomatically: Bool {
        didSet { controller?.updater.automaticallyDownloadsUpdates = installsAutomatically }
    }

    private init() {
        let feed = Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") as? String ?? ""
        controller = feed.isEmpty ? nil : SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)
        installsAutomatically = controller?.updater.automaticallyDownloadsUpdates ?? false
    }

    func checkForUpdates() {
        controller?.checkForUpdates(nil)
    }
}
#endif
