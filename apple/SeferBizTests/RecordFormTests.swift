import Foundation
import Testing
@testable import Sefer_Biz

struct RecordFormTests {
    private func object<Body: Encodable>(_ body: Body) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: APIClient.encoder.encode(body)) as? [String: Any])
    }

    @Test func numbersReadTheWayPeopleTypeThem() {
        #expect(NumberInput.parse("1,234.50") == 1234.5)
        #expect(NumberInput.parse("$99") == 99)
        #expect(NumberInput.parse(" 7 ") == 7)
        #expect(NumberInput.parse("") == nil)
        #expect(NumberInput.parse("abc") == nil)
        #expect(NumberInput.plain(28) == "28")
        #expect(NumberInput.plain(28.5) == "28.5")
        #expect(NumberInput.plain(1234.56) == "1234.56")
        #expect(NumberInput.plain(nil) == "")
        #expect(NumberInput.plain(0) == "0")
    }

    @Test func emailsParseLikeTheWebApp() {
        #expect(EmailList.parse("a@x.example, b@x.example;c@x.example").emails == ["a@x.example", "b@x.example", "c@x.example"])
        #expect(EmailList.parse("A@x.example a@x.example").emails == ["A@x.example"])
        #expect(EmailList.parse("").emails.isEmpty)
        #expect(EmailList.parse("nope").error != nil)
        #expect(EmailList.parse("a@x.example, b@x.example, c@x.example, d@x.example").error != nil)
    }

    @Test func clientBodiesSendExplicitNullsToClearThings() throws {
        var client = ClientInput()
        client.name = "Acme"
        client.accountingEmails = ["a@x.example"]
        let sent = try object(client)
        #expect(sent["name"] as? String == "Acme")
        #expect(sent["email_accounting"] as? String == "a@x.example")
        #expect(sent["email_accounting_2"] is NSNull)
        #expect(sent["email_accounting_3"] is NSNull)
        #expect(sent["parent_id"] is NSNull)
        #expect(sent["currentrate"] is NSNull)
        #expect(sent["payment_terms"] as? String == "Net 15")
        #expect(sent["time_billable"] as? Bool == true)
        #expect(sent["site_url"] as? String == "")
    }

    @Test func keyPeopleAreSentAsAListAndChecked() throws {
        var client = ClientInput()
        client.name = "Acme"
        client.keyPeople = [KeyPerson(name: "Dana", email: "dana@x.example", includeOnInvoices: true), KeyPerson(name: "Sam", email: nil, includeOnInvoices: false)]
        let people = try #require(try object(client)["key_people"] as? [[String: Any]])
        #expect(people.count == 2)
        #expect(people[0]["name"] as? String == "Dana")
        #expect(people[0]["email"] as? String == "dana@x.example")
        #expect(people[0]["include_on_invoices"] as? Bool == true)
        #expect(people[1]["include_on_invoices"] as? Bool == false)
        #expect((try object(ClientInput())["key_people"] as? [Any])?.isEmpty == true)

        var draft = KeyPersonDraft()
        #expect(draft.isBlank)
        #expect(draft.problem != nil)
        draft.name = " Dana "
        #expect(draft.problem == nil)
        draft.includeOnInvoices = true
        #expect(draft.problem != nil)
        draft.email = "nope"
        #expect(draft.problem != nil)
        draft.email = "dana@x.example, sam@x.example"
        #expect(draft.problem != nil)
        draft.email = " dana@x.example "
        #expect(draft.problem == nil)
        #expect(draft.person == KeyPerson(name: "Dana", email: "dana@x.example", includeOnInvoices: true))
        #expect([KeyPersonDraft(), draft].allValid)
        #expect(![KeyPersonDraft(KeyPerson(name: "", email: "a@x.example", includeOnInvoices: false))].allValid)
    }

    @Test func recordBodiesUseTheAPIsFieldNames() throws {
        let expense = try object(ExpenseInput(name: "Hosting", vendorId: 4, date: "2026-12-06", cost: 12.5, account: "Business", notes: ""))
        #expect(expense["vendor_id"] as? Int == 4)
        #expect(expense["cost"] as? Double == 12.5)

        let year = try object(YearInput(year: 2027, taxrate: 0.28, goalYear: 100_000, goalsMonths: Array(repeating: 1000, count: 12)))
        #expect(year["goal_year"] as? Double == 100_000)
        #expect((year["goals_months"] as? [Double])?.count == 12)
        #expect(year["taxrate"] as? Double == 0.28)

        let everyone = try object(TemplateInput(name: "Monthly", description: "Work for {current_month}", clientId: nil))
        #expect(everyone["client_id"] is NSNull)
        let forClient = try object(TemplateInput(name: "Monthly", description: "x", clientId: 3))
        #expect(forClient["client_id"] as? Int == 3)
    }

    @Test func yearsKeepTheirDatabaseIdForSaving() throws {
        let year = try APIClient.decoder.decode(YearRecord.self, from: Data(#"{"id": 4, "year": 2026, "taxrate": 0.28, "goal_year": 358000, "goals_months": [1, 2]}"#.utf8))
        #expect(year.databaseId == 4)
        #expect(year.id == 2026)
        let dashboardCopy = try APIClient.decoder.decode(YearRecord.self, from: Data(#"{"year": 2026, "goal_year": 1}"#.utf8))
        #expect(dashboardCopy.databaseId == nil)
    }
}
