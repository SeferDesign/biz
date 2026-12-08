import Foundation
import Testing
@testable import Sefer_Biz

struct InvoiceTests {
    private func object<Body: Encodable>(_ body: Body) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: APIClient.encoder.encode(body)) as? [String: Any])
    }

    @Test func hoursToBillRoundUpToTheNextHalfHour() {
        // The same cases as the web app's invoiceHours.
        #expect(InvoiceMath.hoursToBill(minutes: 20) == 1)
        #expect(InvoiceMath.hoursToBill(minutes: 61) == 1.5)
        #expect(InvoiceMath.hoursToBill(minutes: 91) == 2)
        #expect(InvoiceMath.hoursToBill(minutes: 60) == 1)
        #expect(InvoiceMath.hoursToBill(minutes: 0) == 0)
        #expect(InvoiceMath.hoursToBill(minutes: nil) == 0)
    }

    @Test func paidInvoicesGroupByPaidYearNewestFirst() throws {
        func invoice(_ json: String) throws -> Invoice { try APIClient.decoder.decode(Invoice.self, from: Data(json.utf8)) }
        let invoices = [
            try invoice(#"{"id": 1, "status": "paid", "date": "2024-12-20", "paiddate": "2025-01-03", "cost": 100.1}"#),
            try invoice(#"{"id": 2, "status": "paid", "date": "2025-02-01", "paiddate": "2025-02-10", "cost": 200.2}"#),
            try invoice(#"{"id": 3, "paid": 1, "date": "2023-05-01", "cost": 50}"#),
            try invoice(#"{"id": 4, "status": "sent", "date": "2025-03-01", "cost": 999}"#)
        ]
        let (rows, total) = InvoiceMath.paidByYear(invoices)
        #expect(rows.map(\.year) == ["2025", "2023"])
        #expect(rows[0].count == 2 && rows[0].amounts == ["USD": 300.3])
        #expect(total.count == 3 && total.amounts == ["USD": 350.3])
    }

    @Test func templatesFillTheirPlaceholders() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let now = try #require(calendar.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 12)))
        let text = InvoiceMath.expandTemplate("{today} {yesterday} {current_month} {last_month} {current_year}", now: now, calendar: calendar)
        #expect(text == "2027-01-01 2026-12-31 January December 2027")
    }

    @Test func linesWorkOutHoursTimesRate() {
        var line = LineDraft()
        line.hoursText = "1.5"
        line.rateText = "200"
        #expect(line.total == 300)
        #expect(line.isWorkedOut)
        // With no rate the typed amount is used.
        line.rateText = ""
        line.totalText = "125.5"
        #expect(line.total == 125.5)
        #expect(!line.isWorkedOut)
        line.totalText = "abc"
        #expect(!line.isValid)
    }

    @Test func totalsSkipBlankLines() {
        var first = LineDraft(); first.hoursText = "2"; first.rateText = "100"
        var second = LineDraft(); second.totalText = "50.25"
        let blank = LineDraft()
        #expect([first, second, blank].filled.count == 2)
        #expect([first, second, blank].total == 250.25)
        #expect([first, second, blank].allValid)
    }

    @Test func existingLinesKeepTheirFlagsAndWorkedOutAmounts() throws {
        let line = try APIClient.decoder.decode(InvoiceLine.self, from: Data(#"{"id": 1, "description": "Revisions", "hourly": 1, "hours": 13, "rate": 240, "total": 3120, "amount": 3120, "discount": 0}"#.utf8))
        let draft = LineDraft(line: line)
        #expect(draft.hoursText == "13" && draft.rateText == "240" && draft.totalText == "")
        let sent = try object(draft.invoiceLine)
        #expect(sent["total"] as? Double == 3120)
        #expect(sent["hourly"] as? Bool == true)
        #expect(sent["discount"] as? Bool == false)
    }

    @Test func invoiceBodiesUseTheAPIsFieldNames() throws {
        let created = try object(NewInvoiceInput(clientId: 3, date: "2026-12-06", description: "Work", cost: 300, currency: "USD", archiveTime: true))
        #expect(created["client_id"] as? Int == 3)
        #expect(created["status"] as? String == "draft")
        #expect(created["archive_time"] as? Bool == true)
        #expect(created["scheduled_date"] == nil)

        let scheduled = try object(NewInvoiceInput(clientId: 3, date: "2027-01-05", description: "", cost: 0, currency: "USD", scheduledDate: "2027-01-05", scheduledTime: "09:00", archiveTime: false))
        #expect(scheduled["scheduled_date"] as? String == "2027-01-05")
        #expect(scheduled["scheduled_time"] as? String == "09:00")

        let unpaid = try object(InvoiceEditInput(clientId: 3, date: "2026-12-06", description: "", cost: 1, currency: "USD", status: "sent", paiddate: nil, paymenttype: nil))
        #expect(unpaid["paiddate"] is NSNull)
        #expect(unpaid["paymenttype"] is NSNull)
    }

    @Test func recurringBodiesUseTheAPIsFieldNames() throws {
        let rule = try object(RecurringInvoiceInput(
            name: "Retainer", clientId: 2, dayOfMonth: "last", runTime: "09:00", delivery: "send", archiveTime: true, currency: "USD",
            description: "For {current_month}", lineItems: [RuleLineInput(description: "Retainer", hours: nil, rate: nil, total: 1500)],
            startDate: "2027-01-01", endDate: nil))
        #expect(rule["day_of_month"] as? String == "last")
        #expect(rule["run_time"] as? String == "09:00")
        #expect(rule["end_date"] is NSNull)
        #expect((rule["line_items"] as? [[String: Any]])?.first?["total"] as? Double == 1500)

        let expense = try object(RecurringExpenseInput(name: "Hosting", vendorId: 1, cost: 20, account: "Business", intervalCount: 2, intervalUnit: "month",
                                                       startDate: "2027-01-01", endDate: "2027-12-01", notes: ""))
        #expect(expense["interval_count"] as? Int == 2)
        #expect(expense["interval_unit"] as? String == "month")
        #expect(try object(ActiveInput(active: false))["active"] as? Bool == false)
    }

    @Test func rulesReadTheFieldsTheFormEdits() throws {
        let rule = try APIClient.decoder.decode(RecurringInvoice.self, from: Data("""
        {"id": 5, "name": "Retainer", "client_id": 2, "day_of_month": null, "last_day": true, "run_time": "09:00:00", "delivery": "send",
         "archive_time": true, "currency": "USD", "description": "x", "line_items": [{"description": "a", "hours": 2, "rate": null, "total": null}],
         "start_date": "2026-01-01", "end_date": null, "next_date": "2027-01-31", "active": true}
        """.utf8))
        #expect(rule.lastDay?.isOn == true)
        #expect(rule.startDate == "2026-01-01")
        #expect(rule.lineItems?.first?.hours == 2)
        #expect(rule.endDate == nil)
    }
}
