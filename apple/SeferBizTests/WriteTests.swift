import Foundation
import Testing
@testable import Sefer_Biz

struct WriteTests {
    @Test func durationsParseTheWayTheWebAppDoes() {
        let cases: [String: Int] = [
            "90": 90, " 45 ": 45, "30m": 30, "30 min": 30, "1.5h": 90, "2h": 120, "2 hours": 120, "0.25h": 15,
            "1h30m": 90, "1h 30m": 90, "1 hr 5 mins": 65, "1:30": 90, "0:45": 45, "24h": 1440, "1H30M": 90
        ]
        for (text, minutes) in cases { #expect(DurationInput.parse(text) == minutes, "\(text)") }
    }

    @Test func durationsRejectAnythingUnclearOrOutOfRange() {
        for text in ["", " ", "abc", "0", "-15", "1.5", "1:75", "25h", "1441", "1h-5m", "h", "m", "1h30", "90 minutes later"] {
            #expect(DurationInput.parse(text) == nil, "\(text)")
        }
    }

    @Test func durationsFormatAndRoundTrip() {
        #expect(DurationInput.format(90) == "1h 30m")
        #expect(DurationInput.format(45) == "45m")
        #expect(DurationInput.format(120) == "2h")
        for minutes in [1, 20, 59, 60, 61, 90, 725, 1440] { #expect(DurationInput.parse(DurationInput.format(minutes)) == minutes) }
    }

    @Test func timeEntryBodiesUseTheAPIsFieldNames() throws {
        let body = TimeEntryInput(clientId: 3, date: "2026-12-06", time: "", minutes: 90, description: "Wireframes", billable: false)
        let object = try #require(try JSONSerialization.jsonObject(with: APIClient.encoder.encode(body)) as? [String: Any])
        #expect(object["client_id"] as? Int == 3)
        #expect(object["time"] as? String == "")
        #expect(object["minutes"] as? Int == 90)
        #expect(object["billable"] as? Bool == false)
        #expect(object.count == 6)
    }

    @Test func markPaidLeavesOutAnUnsetPaymentMethod() throws {
        let bare = try JSONSerialization.jsonObject(with: APIClient.encoder.encode(InvoicePaidInput(paiddate: "2026-12-06", paymenttype: nil))) as? [String: String]
        #expect(bare == ["status": "paid", "paiddate": "2026-12-06"])
        let full = try JSONSerialization.jsonObject(with: APIClient.encoder.encode(InvoicePaidInput(paiddate: "2026-12-06", paymenttype: "ACH"))) as? [String: String]
        #expect(full?["paymenttype"] == "ACH")
        let dismissal = try JSONSerialization.jsonObject(with: APIClient.encoder.encode(TriageDismissInput(itemKey: "draft:279"))) as? [String: String]
        #expect(dismissal == ["item_key": "draft:279"])
    }

    @Test func localDatesRoundTrip() throws {
        let date = try #require(Format.localDate("2026-12-06"))
        #expect(Format.localDay(date) == "2026-12-06")
        let time = try #require(Format.localTime("14:05"))
        #expect(Format.localClock(time) == "14:05")
    }

    @Test func triageItemsCarryTheirDismissKeys() throws {
        let item = try APIClient.decoder.decode(Triage.Item.self, from: Data(#"{"id": 279, "dismiss_key": "draft:279", "days_old": 2}"#.utf8))
        #expect(item.dismissKey == "draft:279")
    }
}
