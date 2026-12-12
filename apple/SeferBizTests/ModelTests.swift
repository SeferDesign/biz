import Foundation
import Testing
@testable import Sefer_Biz

struct ModelTests {
    private func decode<Value: Decodable>(_ json: String) throws -> Value {
        try APIClient.decoder.decode(Value.self, from: Data(json.utf8))
    }

    @Test func invoiceReadsZeroOneBooleansAndDerivesStatus() throws {
        let invoice: Invoice = try decode("""
        {"id": 7, "client_id": 2, "date": "2026-01-02", "cost": 1900, "paid": 0, "status": "draft",
         "scheduled_date": "2026-02-01", "client_name": "Acme", "display_id": "acme-100007"}
        """)
        #expect(invoice.isPaid == false)
        #expect(invoice.displayStatus == "scheduled")
        #expect(invoice.label == "acme-100007")
        #expect(invoice.amount == 1900)
    }

    @Test func processingPaymentOverridesStatus() throws {
        let invoice: Invoice = try decode(#"{"id": 1, "status": "sent", "payment_status": "processing"}"#)
        #expect(invoice.displayStatus == "processing")
    }

    @Test func dashboardYearRecordsHaveNoDatabaseId() throws {
        let dashboard: Dashboard = try decode("""
        {"year": 2026, "asOf": "2026-12-06", "openInvoices": {"count": 2, "total": 10},
         "monthlyRevenue": {"2026-01": 5}, "monthlyExpenses": {"2026-01": 1.5},
         "yearRevenue": 5, "yearRevenueToDate": 5, "yearExpenses": 1.5,
         "yearRecords": [{"year": 2026, "goal_year": 120, "goals_months": [null, 20]}],
         "recentInvoices": [], "triage": null}
        """)
        #expect(dashboard.yearRecords.first?.id == 2026)
        #expect(dashboard.yearRecords.first?.goal(forMonth: 2) == 20)
        // A month without its own goal gets an even share of the annual goal.
        #expect(dashboard.yearRecords.first?.goal(forMonth: 1) == 10)
    }

    @Test func pagedResponsesCarryTotals() throws {
        let page: Page<TimeEntry> = try decode("""
        {"items": [{"id": 1, "client_id": 3, "date": "2026-12-04", "time": "17:00", "minutes": 60,
                    "billable": true, "invoice_id": null, "client_name": "Theta"}],
         "total": 122, "total_minutes": 16545, "page": 1, "pageSize": 1}
        """)
        #expect(page.total == 122)
        #expect(page.totalMinutes == 16545)
        #expect(page.items.first?.isBillable == true)
    }

    @Test func clientAddressAndEmails() throws {
        let client: Client = try decode("""
        {"id": 1, "name": "Alpha", "address1": "100 Plaza", "address2": "Suite 2", "city": "Springfield", "state": "IL", "zipcode": "62701",
         "email_accounting": "a@x.example", "email": "a@x.example", "email_accounting_2": "b@x.example"}
        """)
        #expect(client.mailingAddress == "100 Plaza\nSuite 2\nSpringfield, IL 62701")
        #expect(client.accountingEmails == ["a@x.example", "b@x.example"])
    }

    @Test func clientPeople() throws {
        let client: Client = try decode(#"{"id": 1, "people": [{"name": "Dana", "email": "d@x.example", "include_on_invoices": true}, {"name": "Sam", "email": null, "include_on_invoices": false}]}"#)
        #expect(client.people == [Person(name: "Dana", email: "d@x.example", includeOnInvoices: true), Person(name: "Sam", email: nil, includeOnInvoices: false)])
        let portal: Client = try decode(#"{"id": 2, "name": "Alpha"}"#)
        #expect(portal.people == nil)
    }

    @Test func invoiceEmailsComeFromThePeopleIncludedOnInvoices() throws {
        let client: Client = try decode(#"{"id": 1, "contact": "Old Contact", "email_accounting": "legacy@x.example", "people": [{"name": "Left out", "email": "out@x.example", "include_on_invoices": false}, {"name": "Dana", "email": "dana@x.example", "include_on_invoices": true}, {"name": "No email", "email": null, "include_on_invoices": true}, {"name": "Sam", "email": "SAM@x.example", "include_on_invoices": true}, {"name": "Repeat", "email": "sam@x.example", "include_on_invoices": true}]}"#)
        #expect(client.invoiceEmails == ["dana@x.example", "SAM@x.example"])
        #expect(client.billingEmail == "dana@x.example")
        #expect(client.contactName == "Left out")
        let legacy: Client = try decode(#"{"id": 2, "contact": "Old Contact", "email_accounting": "legacy@x.example", "people": []}"#)
        #expect(legacy.invoiceEmails == ["legacy@x.example"])
        #expect(legacy.contactName == "Old Contact")
    }

    @Test func serverAddressesAreNormalized() {
        #expect(AppSession.normalizedURL("api.biz.example/v1/")?.absoluteString == "https://api.biz.example")
        #expect(AppSession.normalizedURL("https://api.biz.loc:9443")?.port == 9443)
        #expect(AppSession.normalizedURL("not a url") == nil)
    }
}
