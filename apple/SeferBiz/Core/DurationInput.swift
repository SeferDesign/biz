import Foundation

/// What people type for time spent, and back. Ported from the web app's `web/lib/duration.js`; time is whole minutes.
nonisolated enum DurationInput {
    static let maxMinutes = 24 * 60

    /// "90" is minutes; "1.5h", "1h30m", "1h 30m", "30m" and "1:30" work too. Whole minutes from 1 to 1440, or nil.
    static func parse(_ text: String) -> Int? {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return nil }
        var minutes: Int?
        if captures(#"^\d+$"#, in: value) != nil {
            minutes = Int(value)
        } else if let clock = captures(#"^(\d+):(\d{1,2})$"#, in: value) {
            if let hours = clock[1].flatMap({ Int($0) }), let rest = clock[2].flatMap({ Int($0) }), rest < 60 { minutes = hours * 60 + rest }
        } else if let hours = captures(#"^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?$"#, in: value) {
            minutes = hours[1].flatMap { Double($0) }.map { Int(($0 * 60).rounded()) }
        } else if let parts = captures(#"^(?:(\d+)\s*h(?:ours?|rs?)?\s*)?(?:(\d+)\s*m(?:ins?|inutes?)?)?$"#, in: value), parts[1] != nil || parts[2] != nil {
            minutes = (parts[1].flatMap { Int($0) } ?? 0) * 60 + (parts[2].flatMap { Int($0) } ?? 0)
        }
        guard let minutes, (1...maxMinutes).contains(minutes) else { return nil }
        return minutes
    }

    /// 90 -> "1h 30m", 45 -> "45m", 120 -> "2h".
    static func format(_ minutes: Int) -> String {
        let hours = minutes / 60, rest = minutes % 60
        return [hours > 0 ? "\(hours)h" : nil, rest > 0 || hours == 0 ? "\(rest)m" : nil].compactMap { $0 }.joined(separator: " ")
    }

    /// The capture groups of a whole-string, case-insensitive match (index 0 is the whole match), or nil.
    private static func captures(_ pattern: String, in text: String) -> [String?]? {
        guard let expression = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        guard let match = expression.firstMatch(in: text, range: range) else { return nil }
        return (0..<match.numberOfRanges).map { index in
            Range(match.range(at: index), in: text).map { String(text[$0]) }
        }
    }
}
