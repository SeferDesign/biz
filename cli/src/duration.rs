//! Durations, times of day, and dates as people type and read them. Time is stored and synced as whole minutes; hours
//! (to the hundredth) are only for display, and are converted after adding up the minutes.

use chrono::{Duration, NaiveDate};

pub const MAX_MINUTES: u32 = 24 * 60;

fn digits(text: &str) -> Option<u32> {
    if text.is_empty() || !text.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn compact(text: &str) -> String {
    text.trim().to_lowercase().chars().filter(|c| !c.is_whitespace()).collect()
}

/// "90" is minutes; "1.5h", "1h30m", "1h 30m", "30m", and "1:30" work too. Returns 1 to 1440 minutes.
pub fn parse_duration(text: &str) -> Option<u32> {
    let value = compact(text);
    if value.is_empty() {
        return None;
    }
    let minutes: u64 = if let Some(number) = digits(&value) {
        u64::from(number)
    } else if let Some((hours, minutes)) = value.split_once(':') {
        let (hours, minutes) = (digits(hours)?, digits(minutes)?);
        if minutes >= 60 {
            return None;
        }
        u64::from(hours) * 60 + u64::from(minutes)
    } else {
        parse_units(&value)?
    };
    let minutes = u32::try_from(minutes).ok()?;
    (1..=MAX_MINUTES).contains(&minutes).then_some(minutes)
}

fn parse_units(value: &str) -> Option<u64> {
    let (mut rest, mut total) = (value, 0u64);
    let (mut hours_seen, mut minutes_seen) = (false, false);
    while !rest.is_empty() {
        let number_len = rest.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(rest.len());
        if number_len == 0 {
            return None;
        }
        let (number, after) = rest.split_at(number_len);
        let unit_len = after.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(after.len());
        let (unit, tail) = after.split_at(unit_len);
        match unit {
            "h" | "hr" | "hrs" | "hour" | "hours" => {
                if hours_seen {
                    return None;
                }
                hours_seen = true;
                let hours: f64 = number.parse().ok()?;
                total += (hours * 60.0).round() as u64;
            }
            "m" | "min" | "mins" | "minute" | "minutes" => {
                if minutes_seen || number.contains('.') {
                    return None;
                }
                minutes_seen = true;
                total += number.parse::<u64>().ok()?;
            }
            _ => return None,
        }
        rest = tail;
    }
    (hours_seen || minutes_seen).then_some(total)
}

/// 90 -> "1h 30m", 45 -> "45m", 120 -> "2h".
pub fn format_duration(minutes: u32) -> String {
    let (hours, rest) = (minutes / 60, minutes % 60);
    match (hours, rest) {
        (0, rest) => format!("{rest}m"),
        (hours, 0) => format!("{hours}h"),
        (hours, rest) => format!("{hours}h {rest}m"),
    }
}

/// Minutes as hours to the hundredth: 90 -> "1.50".
pub fn format_hours(minutes: u32) -> String {
    format!("{:.2}", f64::from(minutes) / 60.0)
}

/// Total minutes as hours, for sums that can exceed one entry's limit.
pub fn format_total_hours(minutes: i64) -> String {
    format!("{:.2}", minutes as f64 / 60.0)
}

/// "14:05", "2:05pm", "2pm", "9:30 AM" -> "HH:MM" (24-hour), as stored.
pub fn parse_time(text: &str) -> Option<String> {
    let value = compact(text);
    let (body, afternoon) = if let Some(body) = value.strip_suffix("am") {
        (body, Some(false))
    } else if let Some(body) = value.strip_suffix("pm") {
        (body, Some(true))
    } else {
        (value.as_str(), None)
    };
    let (hours, minutes) = match body.split_once(':') {
        Some((hours, minutes)) => (digits(hours)?, digits(minutes)?),
        None => (digits(body)?, 0),
    };
    if minutes >= 60 {
        return None;
    }
    let hour = match afternoon {
        Some(pm) => {
            if !(1..=12).contains(&hours) {
                return None;
            }
            hours % 12 + if pm { 12 } else { 0 }
        }
        None => {
            if hours >= 24 {
                return None;
            }
            hours
        }
    };
    Some(format!("{hour:02}:{minutes:02}"))
}

/// A stored "HH:MM" as US 12-hour time: "14:05" -> "2:05 PM". Anything else shows as an empty marker.
pub fn clock12(time: &str) -> String {
    let Some((hours, minutes)) = time.split_once(':') else { return "—".into() };
    let (Some(hours), Some(minutes)) = (digits(hours), digits(minutes.get(..2).unwrap_or(minutes))) else { return "—".into() };
    if hours >= 24 || minutes >= 60 {
        return "—".into();
    }
    format!("{}:{minutes:02} {}", if hours % 12 == 0 { 12 } else { hours % 12 }, if hours < 12 { "AM" } else { "PM" })
}

/// "today", "yesterday", or YYYY-MM-DD.
pub fn parse_date(text: &str, today: NaiveDate) -> Option<NaiveDate> {
    match text.trim().to_lowercase().as_str() {
        "today" => Some(today),
        "yesterday" => today.checked_sub_signed(Duration::days(1)),
        other => NaiveDate::parse_from_str(other, "%Y-%m-%d").ok(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn durations_parse_minutes_hours_and_clock_forms() {
        let cases = [
            ("90", 90), (" 45 ", 45), ("30m", 30), ("30 min", 30), ("1.5h", 90), ("2h", 120), ("2 hours", 120), ("0.25h", 15),
            ("1h30m", 90), ("1h 30m", 90), ("1 hr 5 mins", 65), ("1:30", 90), ("0:45", 45), ("24h", 1440), ("1H30M", 90),
        ];
        for (text, minutes) in cases {
            assert_eq!(parse_duration(text), Some(minutes), "{text}");
        }
    }

    #[test]
    fn durations_reject_anything_unclear_or_out_of_range() {
        for text in ["", " ", "abc", "0", "-15", "1.5", "1:75", "25h", "1441", "1h-5m", "h", "m", "1h30", "90 minutes later", "1h1h", "1.5m"] {
            assert_eq!(parse_duration(text), None, "{text}");
        }
    }

    #[test]
    fn durations_format_and_round_trip() {
        assert_eq!(format_duration(90), "1h 30m");
        assert_eq!(format_duration(45), "45m");
        assert_eq!(format_duration(120), "2h");
        for minutes in [1, 20, 59, 60, 61, 90, 725, 1440] {
            assert_eq!(parse_duration(&format_duration(minutes)), Some(minutes));
        }
    }

    #[test]
    fn hours_are_converted_once_after_adding_up() {
        assert_eq!(format_hours(90), "1.50");
        assert_eq!(format_hours(20), "0.33");
        // Three 20-minute entries are exactly one hour; three 0.33 h entries would be 0.99.
        assert_eq!(format_total_hours(20 + 20 + 20), "1.00");
    }

    #[test]
    fn times_parse_to_24_hour_and_display_in_12_hour() {
        let cases = [("14:05", "14:05"), ("2:05pm", "14:05"), ("2pm", "14:00"), ("9:30 AM", "09:30"), ("12am", "00:00"), ("12pm", "12:00"), ("0:15", "00:15"), ("9", "09:00")];
        for (text, stored) in cases {
            assert_eq!(parse_time(text).as_deref(), Some(stored), "{text}");
        }
        for text in ["", "24:00", "13pm", "0am", "7:60", "noon", "2:5x"] {
            assert_eq!(parse_time(text), None, "{text}");
        }
        assert_eq!(clock12("00:30"), "12:30 AM");
        assert_eq!(clock12("12:00"), "12:00 PM");
        assert_eq!(clock12("14:05"), "2:05 PM");
        assert_eq!(clock12("23:45"), "11:45 PM");
        assert_eq!(clock12("14:05:30"), "2:05 PM");
        assert_eq!(clock12("nope"), "—");
    }

    #[test]
    fn dates_parse_words_and_iso() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 5).unwrap();
        assert_eq!(parse_date("today", today), Some(today));
        assert_eq!(parse_date("Yesterday", today), NaiveDate::from_ymd_opt(2026, 12, 4));
        assert_eq!(parse_date("2026-02-28", today), NaiveDate::from_ymd_opt(2026, 2, 28));
        assert_eq!(parse_date("2026-02-31", today), None);
        assert_eq!(parse_date("soon", today), None);
    }
}
