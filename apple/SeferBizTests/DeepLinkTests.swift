import Foundation
import SwiftUI
import Testing
@testable import Biz

struct DeepLinkTests {
    private func parse(_ text: String) -> Result<DeepLink, DeepLink.Failure> { DeepLink.parse(URL(string: text)!) }
    private func link(_ text: String) throws -> DeepLink { try parse(text).get() }

    @Test func recordsOpenByIdInEitherForm() throws {
        #expect(try link("seferbiz://invoice/279").target == .route(.invoice(279)))
        #expect(try link("seferbiz://client/10").target == .route(.client(10)))
        #expect(try link("seferbiz://expense/5").target == .route(.expense(5)))
        #expect(try link("seferbiz://vendor/2").target == .route(.vendor(2)))
        #expect(try link("seferbiz://time/126").target == .route(.timeEntry(126)))
        #expect(try link("seferbiz://year/2026").target == .route(.year(2026)))
        #expect(try link("seferbiz://year/2026/schedule-c").target == .route(.tax(2026, .scheduleC)))
        // The x-callback-url form takes the id as a path part or as ?id=.
        #expect(try link("seferbiz://x-callback-url/invoice/279").target == .route(.invoice(279)))
        #expect(try link("seferbiz://x-callback-url/invoice?id=279").target == .route(.invoice(279)))
        // Plural names with an id, a leading slash and capital letters all work too.
        #expect(try link("seferbiz://Invoices/279").target == .route(.invoice(279)))
        #expect(try link("seferbiz:///invoice/279").target == .route(.invoice(279)))
    }

    @Test func sectionsAndScreensOpenWithoutAnId() throws {
        #expect(try link("seferbiz://clients").target == .section(.clients))
        #expect(try link("seferbiz://invoices").target == .section(.invoices))
        #expect(try link("seferbiz://time").target == .section(.time))
        #expect(try link("seferbiz://settings").target == .section(.settings))
        #expect(try link("seferbiz://overview").target == .section(.overview))
        #expect(try link("seferbiz://").target == .section(.overview))
        #expect(try link("seferbiz://recurring-invoices").target == .route(.recurringInvoices))
        #expect(try link("seferbiz://recurring-expenses").target == .route(.recurringExpenses))
        #expect(try link("seferbiz://templates").target == .route(.templates))
        #expect(try link("seferbiz://time-charts").target == .route(.timeCharts))
    }

    @Test func routesKnowTheirTabAndTheirLink() {
        #expect(Route.invoice(1).section == .invoices)
        #expect(Route.templates.section == .invoices)
        #expect(Route.recurringExpenses.section == .expenses)
        #expect(Route.timeCharts.section == .time)
        #expect(Route.timeEntry(9).section == .time)
        #expect(Route.year(2026).linkPath == "year/2026")
        #expect(Route.tax(2026, .checklist).linkPath == "year/2026/checklist")
        #expect(Route.tax(2026, .stripe).section == .years)
        #expect(Route.invoice(279).linkPath == "invoice/279")
    }

    @Test func callbacksAreKeptAndCarryTheirResults() throws {
        let followed = try link("seferbiz://x-callback-url/invoice/279?x-success=other%3A%2F%2Fdone%3Fsource%3Dbiz&x-cancel=other%3A%2F%2Fcancel")
        #expect(followed.success?.absoluteString == "other://done?source=biz")
        #expect(followed.cancel?.absoluteString == "other://cancel")
        let reply = DeepLink.callback(try #require(followed.success), adding: [("target", followed.path)])
        #expect(reply.absoluteString == "other://done?source=biz&target=invoice/279")
    }

    @Test func badLinksFailAndNameTheErrorCallback() throws {
        guard case .failure(let unknown) = parse("seferbiz://x-callback-url/nothing?x-error=other%3A%2F%2Ffailed") else {
            Issue.record("an unknown name should fail")
            return
        }
        #expect(unknown.errorCallback?.absoluteString == "other://failed")
        #expect(unknown.message.contains("nothing"))

        guard case .failure(let badId) = parse("seferbiz://invoice/abc") else {
            Issue.record("a bad id should fail")
            return
        }
        #expect(badId.errorCallback == nil)
        for text in ["seferbiz://invoice/0", "seferbiz://invoice/-4", "https://example.com/invoice/1"] {
            if case .success = parse(text) { Issue.record("\(text) should fail") }
        }
    }

    @Test func callbacksCannotOpenWebPagesOrFiles() throws {
        let link = try link("seferbiz://invoices?x-success=https%3A%2F%2Fexample.com")
        #expect(link.success == nil)
        #expect(DeepLink.isSafeCallback(URL(string: "shortcuts://run-shortcut")!))
        #expect(!DeepLink.isSafeCallback(URL(string: "file:///etc/hosts")!))
        #expect(!DeepLink.isSafeCallback(URL(string: "javascript:alert(1)")!))
    }

    @Test func theRouterOpensTheRightTabAndRecord() {
        let router = AppRouter()
        router.open(.route(.invoice(279)))
        #expect(router.section == .invoices)
        #expect(router.selection(for: .invoices).wrappedValue == .invoice(279))
        router.open(.section(.clients))
        #expect(router.section == .clients)
        // Going back to a tab keeps what was selected there.
        router.open(.section(.invoices))
        #expect(router.selection(for: .invoices).wrappedValue == .invoice(279))
        router.open(.route(.timeCharts))
        #expect(router.section == .time)
    }
}
