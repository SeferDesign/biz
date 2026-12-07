import Foundation
import Testing
@testable import Sefer_Biz

struct FormatTests {
    @Test func moneyMatchesTheWebApp() {
        #expect(Format.money(1234.5) == "$1,234.50")
        #expect(Format.money(nil) == "$0.00")
        #expect(Format.money(10, currency: "EUR") == "€10.00")
    }

    @Test func hoursAreMinutesToTheHundredth() {
        #expect(Format.hours(90) == "1.50")
        #expect(Format.hours(nil) == "0.00")
    }

    @Test func clockUsesTwelveHours() {
        #expect(Format.clock("14:05") == "2:05 PM")
        #expect(Format.clock("00:30") == "12:30 AM")
        #expect(Format.clock(nil) == "—")
    }

    @Test func daysIgnoreTheTimeZone() {
        #expect(Format.day("2026-12-04") == "Dec 4, 2026")
        #expect(Format.day("2026-12-04T23:59:00.000Z") == "Dec 4, 2026")
        #expect(Format.day("nope") == "—")
        #expect(Format.addDays("2026-12-31", 1) == "2027-01-01")
    }

    @Test func ordinals() {
        #expect(Format.ordinal(1) == "1st")
        #expect(Format.ordinal(12) == "12th")
        #expect(Format.ordinal(23) == "23rd")
    }
}
