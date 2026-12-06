//! How results leave the program. With `--json` every command prints exactly one JSON object on stdout (and nothing else,
//! so another program such as Raycast can parse it) and never asks a question; without it, people get the usual text.
//!
//! Success is `{"ok": true, ...}`. Failure is `{"ok": false, "error": "...", "code": "..."}` with exit status 1. The
//! `code` is stable, so a caller can react without reading English:
//! `not_signed_in`, `unauthorized`, `offline`, `invalid_input`, `no_timer`, `timer_running`, `busy`, `not_found`,
//! `update_failed`, `usage`, or plain `error`.

use std::fmt;

use serde_json::{Map, Value, json};

use crate::duration::format_duration;
use crate::model::Entry;

pub struct Out {
    pub json: bool,
}

impl Out {
    /// Prints `text` for people, or `{"ok": true, ...data}` for programs.
    pub fn done(&self, text: impl AsRef<str>, data: Value) {
        if self.json {
            println!("{}", success(data));
        } else {
            println!("{}", text.as_ref());
        }
    }

    /// A line only people read.
    pub fn say(&self, text: impl AsRef<str>) {
        if !self.json {
            println!("{}", text.as_ref());
        }
    }

    /// A warning only people read (on stderr).
    pub fn warn(&self, text: impl AsRef<str>) {
        if !self.json {
            eprintln!("{}", text.as_ref());
        }
    }
}

pub fn success(data: Value) -> Value {
    let mut fields = Map::new();
    fields.insert("ok".into(), Value::Bool(true));
    if let Value::Object(more) = data {
        fields.extend(more);
    }
    Value::Object(fields)
}

pub fn failure(error: &anyhow::Error) -> Value {
    json!({ "ok": false, "error": format!("{error:#}"), "code": code_of(error) })
}

pub fn usage_failure(message: &str) -> Value {
    json!({ "ok": false, "error": message.trim(), "code": "usage" })
}

/// An error with a stable machine-readable code.
#[derive(Debug)]
pub struct Coded {
    pub code: &'static str,
    pub message: String,
}

impl fmt::Display for Coded {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for Coded {}

pub fn coded(code: &'static str, message: impl Into<String>) -> anyhow::Error {
    anyhow::Error::new(Coded { code, message: message.into() })
}

/// The code of the first coded error in the chain (context added on top does not hide it), or "error".
pub fn code_of(error: &anyhow::Error) -> &'static str {
    error.chain().find_map(|cause| cause.downcast_ref::<Coded>()).map_or("error", |coded| coded.code)
}

fn round_hours(minutes: u32) -> f64 {
    (f64::from(minutes) / 60.0 * 100.0).round() / 100.0
}

/// One time entry, as other programs see it. `minutes` is the exact value; `hours` is only for display.
pub fn entry_json(entry: &Entry) -> Value {
    json!({
        "id": entry.short_id(),
        "uuid": entry.uuid,
        "date": entry.date.to_string(),
        "time": entry.time,
        "client_id": entry.client_id,
        "client": entry.client,
        "minutes": entry.minutes,
        "hours": round_hours(entry.minutes),
        "duration": format_duration(entry.minutes),
        "billable": entry.billable,
        "archived": entry.archived(),
        "invoice": entry.invoice,
        "description": entry.description,
    })
}

#[cfg(test)]
mod tests {
    use anyhow::Context;
    use chrono::NaiveDate;

    use super::*;

    #[test]
    fn success_puts_ok_first_and_merges_the_data() {
        let value = success(json!({ "entries": [1, 2], "totals": { "minutes": 90 } }));
        assert_eq!(value, json!({ "ok": true, "entries": [1, 2], "totals": { "minutes": 90 } }));
        assert_eq!(success(json!({})), json!({ "ok": true }));
    }

    #[test]
    fn failures_carry_a_stable_code_even_with_context_on_top() {
        assert_eq!(failure(&anyhow::anyhow!("boom")), json!({ "ok": false, "error": "boom", "code": "error" }));
        let offline = coded("offline", "could not reach the server");
        assert_eq!(code_of(&offline), "offline");
        let wrapped = Err::<(), _>(offline).context("could not download the script").unwrap_err();
        assert_eq!(code_of(&wrapped), "offline");
        assert_eq!(failure(&wrapped)["error"], "could not download the script: could not reach the server");
        assert_eq!(usage_failure("  unexpected argument\n"), json!({ "ok": false, "error": "unexpected argument", "code": "usage" }));
    }

    #[test]
    fn an_entry_has_exact_minutes_and_a_display_only_hours_value() {
        let entry = Entry {
            uuid: "123e4567-e89b-42d3-a456-426614174000".into(),
            date: NaiveDate::from_ymd_opt(2026, 12, 5).unwrap(),
            time: Some("14:05".into()),
            client_id: 7,
            client: "Acme".into(),
            minutes: 20,
            billable: false,
            invoice: Some(280),
            description: "Work".into(),
        };
        assert_eq!(
            entry_json(&entry),
            json!({
                "id": "123e4567", "uuid": "123e4567-e89b-42d3-a456-426614174000", "date": "2026-12-05", "time": "14:05", "client_id": 7,
                "client": "Acme", "minutes": 20, "hours": 0.33, "duration": "20m", "billable": false, "archived": true, "invoice": 280,
                "description": "Work"
            })
        );
        let mut open = entry;
        open.invoice = None;
        open.time = None;
        let value = entry_json(&open);
        assert_eq!((value["archived"].clone(), value["invoice"].clone(), value["time"].clone()), (json!(false), Value::Null, Value::Null));
    }
}
