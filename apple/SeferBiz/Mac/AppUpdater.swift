#if os(macOS)
import Foundation
import SDCUpdate

extension AppUpdater {
    /// Looks for newer releases and installs them through sdc-update, which builds them from the checkout `make install-mac`
    /// registered. TestFlight builds have no update group, so they never ask; neither do tests.
    static let biz = AppUpdater(
        name: "Biz",
        backend: ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil ? HelperBackend() : nil,
        running: Bundle.main.object(forInfoDictionaryKey: "BizVersion") as? String)
}
#endif
