import Foundation
import Testing
@testable import Biz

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

    @Test func scheduleCDecodes() throws {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let report = try decoder.decode(ScheduleC.self, from: Data("""
        {"year": 2026, "asOf": "2026-12-06", "gross_receipts": 100, "processing_fees": 3, "returns": 0, "total_expenses": 5, "net_profit": 95,
         "stripe": {"status": "off"},
         "checklist": [{"key": "vendors", "title": "Expenses without a vendor",
                        "items": [{"label": "Domain", "detail": "2026-01-02", "amount": 12, "record": {"type": "expense", "id": 7}}]}],
         "lines": [{"line": "24b", "label": "Deductible meals", "spent": 10, "amount": 5,
                    "categories": [{"category": "Meals and Entertainment", "spent": 10, "amount": 5}]}],
         "excluded": [{"reason": "Personal", "amount": 3}]}
        """.utf8))
        #expect(report.netProfit == 95)
        #expect(report.lines.first?.categories.first?.amount == 5)
        #expect(report.checklist.first?.items.first?.record?.id == 7)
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

    @Test func clientAddress() throws {
        let client: Client = try decode("""
        {"id": 1, "name": "Alpha", "address1": "100 Plaza", "address2": "Suite 2", "city": "Springfield", "state": "IL", "zipcode": "62701"}
        """)
        #expect(client.mailingAddress == "100 Plaza\nSuite 2\nSpringfield, IL 62701")
    }

    @Test func invoiceEmailsComeFromThePeopleIncludedOnInvoices() throws {
        let client: Client = try decode(#"{"id": 1, "people": [{"name": "Left out", "email": "out@x.example", "include_on_invoices": false}, {"name": "Dana", "email": "dana@x.example", "include_on_invoices": true}, {"name": "No email", "email": null, "include_on_invoices": true}, {"name": "Sam", "email": "SAM@x.example", "include_on_invoices": true}, {"name": "Repeat", "email": "sam@x.example", "include_on_invoices": true}]}"#)
        #expect(client.invoiceEmails == ["dana@x.example", "SAM@x.example"])
        #expect(client.billingEmail == "dana@x.example")
        #expect(client.contactName == "Left out")
        let none: Client = try decode(#"{"id": 2, "people": []}"#)
        #expect(none.invoiceEmails.isEmpty)
        #expect(none.billingEmail == nil)
        #expect(none.contactName == nil)
    }

    @Test func serverAddressesAreNormalized() {
        #expect(AppSession.normalizedURL("api.biz.example/v1/")?.absoluteString == "https://api.biz.example")
        #expect(AppSession.normalizedURL("https://api.biz.loc:9443")?.port == 9443)
        #expect(AppSession.normalizedURL("not a url") == nil)
    }
}
