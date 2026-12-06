//! Working out what to push and how to fold the server's answer into the local file. No network and no files here, so
//! it is easy to test; `main.rs` does the talking.
//!
//! The server keeps whichever version of an entry has the later `updated_at`, and answers with everything that changed
//! since the last sync. So after pushing, the local file simply takes whatever the server returned.

use std::collections::{BTreeMap, BTreeSet};

use chrono::NaiveDate;
use serde_json::{Value, json};

use crate::model::Entry;
use crate::store::{Known, State};

/// An entry as the server returns it (including deleted ones, which carry `deleted_at`).
#[derive(Clone, Debug, PartialEq)]
pub struct ServerEntry {
    pub uuid: String,
    pub client_id: u64,
    pub client: String,
    pub date: NaiveDate,
    pub time: Option<String>,
    pub minutes: u32,
    pub description: String,
    pub billable: bool,
    pub invoice: Option<u64>,
    pub updated_at: String,
    pub deleted: bool,
}

impl ServerEntry {
    pub fn from_json(value: &Value) -> Option<Self> {
        let text = |key: &str| value.get(key).and_then(Value::as_str).map(String::from);
        Some(Self {
            uuid: text("uuid")?.to_lowercase(),
            client_id: value.get("client_id")?.as_u64()?,
            client: text("client_name").unwrap_or_default(),
            date: NaiveDate::parse_from_str(&text("date")?, "%Y-%m-%d").ok()?,
            time: text("time").filter(|time| !time.is_empty()),
            minutes: u32::try_from(value.get("minutes")?.as_u64()?).ok()?,
            description: text("description").unwrap_or_default(),
            billable: value.get("billable").and_then(Value::as_bool).unwrap_or(true),
            invoice: value.get("invoice_id").and_then(Value::as_u64),
            updated_at: text("updated_at")?,
            deleted: value.get("deleted_at").is_some_and(|deleted| !deleted.is_null()),
        })
    }

    fn into_entry(self) -> Entry {
        Entry {
            uuid: self.uuid,
            date: self.date,
            time: self.time,
            client_id: self.client_id,
            client: self.client,
            minutes: self.minutes,
            billable: self.billable,
            invoice: self.invoice,
            description: self.description,
        }
    }
}

/// What to send: every entry that is new or whose content differs from the last sync, and a tombstone for every entry
/// that was there at the last sync but is gone now (whether `biz rm` or your editor removed it).
pub fn plan(entries: &[Entry], state: &State, now: &str) -> Vec<Value> {
    let mut items = Vec::new();
    for entry in entries {
        let changed = state.known.get(&entry.uuid).is_none_or(|known| known.fingerprint != entry.fingerprint());
        if changed {
            items.push(json!({
                "uuid": entry.uuid,
                "client_id": entry.client_id,
                "date": entry.date.to_string(),
                "time": entry.time,
                "minutes": entry.minutes,
                "description": entry.description,
                "billable": entry.billable,
                "updated_at": state.touched.get(&entry.uuid).map_or(now, String::as_str),
            }));
        }
    }
    let present: BTreeSet<&str> = entries.iter().map(|entry| entry.uuid.as_str()).collect();
    for uuid in state.known.keys().filter(|uuid| !present.contains(uuid.as_str())) {
        let at = state.removed.get(uuid).map_or(now, String::as_str);
        items.push(json!({ "uuid": uuid, "updated_at": at, "deleted_at": at }));
    }
    items
}

#[derive(Debug, Default, PartialEq)]
pub struct Applied {
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
    /// Entries whose only change is the invoice that archived them (or no longer does).
    pub archived: usize,
}

/// Each entry's content when the plan was made (by id), to notice what changed while the network call was in flight.
pub fn snapshot(entries: &[Entry]) -> BTreeMap<String, String> {
    entries.iter().map(|entry| (entry.uuid.clone(), entry.fingerprint())).collect()
}

/// Takes the server's version of each entry it returned. `known` then matches what is on disk, so the next plan is empty
/// until something changes again.
///
/// `seen` is the snapshot from when the plan was made. If an entry was changed, added, or removed here since then (you
/// kept working while the sync ran), the server's version does not replace yours. It is recorded as what the server
/// holds, so the next sync sends your newer change.
pub fn apply(entries: &mut Vec<Entry>, state: &mut State, server: Vec<ServerEntry>, seen: &BTreeMap<String, String>) -> Applied {
    let mut applied = Applied::default();
    for incoming in server {
        let position = entries.iter().position(|entry| entry.uuid == incoming.uuid);
        let changed_since = match (position.map(|position| entries[position].fingerprint()), seen.get(&incoming.uuid)) {
            (Some(now), Some(then)) => now != *then,
            (None, Some(_)) => true,
            (Some(_), None) | (None, None) => false,
        };
        if changed_since {
            let fingerprint = seen.get(&incoming.uuid).cloned().unwrap_or_default();
            state.known.insert(incoming.uuid.clone(), Known { updated_at: incoming.updated_at.clone(), fingerprint });
            continue;
        }
        state.touched.remove(&incoming.uuid);
        state.removed.remove(&incoming.uuid);
        if incoming.deleted {
            if let Some(position) = position {
                entries.remove(position);
                applied.removed += 1;
            }
            state.known.remove(&incoming.uuid);
            continue;
        }
        let (uuid, updated_at) = (incoming.uuid.clone(), incoming.updated_at.clone());
        let entry = incoming.into_entry();
        state.known.insert(uuid, Known { updated_at, fingerprint: entry.fingerprint() });
        match position {
            Some(position) if entries[position] == entry => {}
            Some(position) => {
                // A change here that the server overruled, or one made elsewhere.
                if entries[position].fingerprint() != entry.fingerprint() {
                    applied.updated += 1;
                } else {
                    applied.archived += 1;
                }
                entries[position] = entry;
            }
            None => {
                applied.added += 1;
                entries.push(entry);
            }
        }
    }
    applied
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const B: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    fn entry(uuid: &str, minutes: u32) -> Entry {
        Entry {
            uuid: uuid.into(),
            date: NaiveDate::from_ymd_opt(2026, 12, 5).unwrap(),
            time: Some("14:05".into()),
            client_id: 1,
            client: "Acme".into(),
            minutes,
            billable: true,
            invoice: None,
            description: "Work".into(),
        }
    }

    fn server(entry: &Entry, updated_at: &str, deleted: bool) -> ServerEntry {
        ServerEntry {
            uuid: entry.uuid.clone(), client_id: entry.client_id, client: entry.client.clone(), date: entry.date,
            time: entry.time.clone(), minutes: entry.minutes, description: entry.description.clone(), billable: entry.billable,
            invoice: entry.invoice, updated_at: updated_at.into(), deleted,
        }
    }

    fn synced(entries: &[Entry]) -> State {
        let mut state = State::default();
        for entry in entries {
            state.known.insert(entry.uuid.clone(), Known { updated_at: "2026-12-05T10:00:00.000Z".into(), fingerprint: entry.fingerprint() });
        }
        state
    }

    #[test]
    fn nothing_changed_means_nothing_to_push() {
        let entries = vec![entry(A, 30)];
        assert!(plan(&entries, &synced(&entries), "2026-12-05T20:00:00.000Z").is_empty());
    }

    #[test]
    fn new_and_edited_entries_are_pushed_with_when_they_changed() {
        let (old, new) = (entry(A, 30), entry(B, 45));
        let mut state = synced(std::slice::from_ref(&old));
        // A is edited through the CLI (so its time is known); B is new and has no recorded time, so it gets "now".
        let edited = entry(A, 60);
        state.touched.insert(A.into(), "2026-12-05T18:30:00.000Z".into());
        let items = plan(&[edited, new], &state, "2026-12-05T20:00:00.000Z");
        assert_eq!(items.len(), 2);
        assert_eq!((items[0]["uuid"].as_str(), items[0]["minutes"].as_u64(), items[0]["updated_at"].as_str()), (Some(A), Some(60), Some("2026-12-05T18:30:00.000Z")));
        assert_eq!((items[1]["uuid"].as_str(), items[1]["updated_at"].as_str()), (Some(B), Some("2026-12-05T20:00:00.000Z")));
        assert_eq!((items[1]["time"].as_str(), items[1]["billable"].as_bool(), items[1]["client_id"].as_u64()), (Some("14:05"), Some(true), Some(1)));
    }

    #[test]
    fn a_removed_entry_is_pushed_as_a_tombstone_and_an_invoice_alone_is_not_an_edit() {
        let (a, b) = (entry(A, 30), entry(B, 45));
        let mut state = synced(&[a.clone(), b.clone()]);
        state.removed.insert(B.into(), "2026-12-05T19:00:00.000Z".into());
        let mut archived = a.clone();
        archived.invoice = Some(280);
        let items = plan(&[archived], &state, "2026-12-05T20:00:00.000Z");
        assert_eq!(items, vec![json!({ "uuid": B, "updated_at": "2026-12-05T19:00:00.000Z", "deleted_at": "2026-12-05T19:00:00.000Z" })]);
        // Deleted in an editor, so no recorded time: the tombstone is stamped now.
        state.removed.clear();
        let items = plan(&[], &state, "2026-12-05T20:00:00.000Z");
        assert_eq!(items.len(), 2);
        assert!(items.iter().all(|item| item["deleted_at"] == "2026-12-05T20:00:00.000Z"));
    }

    #[test]
    fn the_servers_answer_adds_updates_removes_and_leaves_nothing_to_push() {
        let (a, b, c) = (entry(A, 30), entry(B, 45), entry("cccccccc-cccc-4ccc-8ccc-cccccccccccc", 15));
        let mut entries = vec![a.clone(), b.clone()];
        let mut state = synced(&entries);
        state.touched.insert(A.into(), "2026-12-05T18:00:00.000Z".into());
        let mut a_archived = a.clone();
        a_archived.invoice = Some(12);
        let mut b_longer = b.clone();
        b_longer.minutes = 90;
        let seen = snapshot(&entries);
        let applied = apply(
            &mut entries,
            &mut state,
            vec![server(&a_archived, "2026-12-05T21:00:00.000Z", false), server(&b_longer, "2026-12-05T21:00:00.000Z", false), server(&c, "2026-12-05T21:00:00.000Z", false)],
            &seen,
        );
        assert_eq!(applied, Applied { added: 1, updated: 1, removed: 0, archived: 1 });
        assert_eq!(entries.iter().find(|entry| entry.uuid == A).unwrap().invoice, Some(12));
        assert_eq!(entries.iter().find(|entry| entry.uuid == B).unwrap().minutes, 90);
        assert!(state.touched.is_empty());
        assert!(plan(&entries, &state, "2026-12-06T00:00:00.000Z").is_empty());

        let seen = snapshot(&entries);
        let applied = apply(&mut entries, &mut state, vec![server(&c, "2026-12-05T22:00:00.000Z", true)], &seen);
        assert_eq!(applied, Applied { added: 0, updated: 0, removed: 1, archived: 0 });
        assert!(entries.iter().all(|entry| entry.uuid != c.uuid) && !state.known.contains_key(&c.uuid));
        // Deleting something we never had is quiet.
        assert_eq!(apply(&mut entries, &mut state, vec![server(&c, "2026-12-05T23:00:00.000Z", true)], &BTreeMap::new()), Applied::default());
    }

    #[test]
    fn a_server_version_that_wins_over_a_pending_local_edit_replaces_it() {
        let local = entry(A, 60);
        let mut entries = vec![local.clone()];
        let mut state = synced(&[entry(A, 30)]);
        state.touched.insert(A.into(), "2026-12-05T10:00:00.000Z".into());
        let winner = entry(A, 120);
        let seen = snapshot(&entries);
        let applied = apply(&mut entries, &mut state, vec![server(&winner, "2026-12-05T12:00:00.000Z", false)], &seen);
        assert_eq!(applied.updated, 1);
        assert_eq!(entries[0].minutes, 120);
        assert!(plan(&entries, &state, "2026-12-06T00:00:00.000Z").is_empty());
    }

    #[test]
    fn work_done_while_the_network_call_was_in_flight_is_kept_and_sent_next_time() {
        let (a, b) = (entry(A, 30), entry(B, 45));
        let mut state = synced(&[a.clone(), b.clone()]);
        // The plan saw A at 30 and B at 45, then the server answered with its copies of both.
        let seen = snapshot(&[a.clone(), b.clone()]);
        let (mut a_edited, mut entries) = (a.clone(), Vec::new());
        a_edited.minutes = 75;
        entries.push(a_edited.clone()); // A was edited here meanwhile; B was removed here meanwhile.
        let applied = apply(&mut entries, &mut state, vec![server(&a, "2026-12-05T21:00:00.000Z", false), server(&b, "2026-12-05T21:00:00.000Z", false)], &seen);
        assert_eq!(applied, Applied::default());
        assert_eq!(entries, vec![a_edited]);
        // The next plan sends A's newer edit and a tombstone for B.
        let items = plan(&entries, &state, "2026-12-06T00:00:00.000Z");
        assert_eq!(items.len(), 2);
        assert_eq!((items[0]["uuid"].as_str(), items[0]["minutes"].as_u64()), (Some(A), Some(75)));
        assert_eq!((items[1]["uuid"].as_str(), items[1]["deleted_at"].is_string()), (Some(B), true));
    }

    #[test]
    fn server_json_is_read_including_tombstones_and_missing_optional_fields() {
        let live = ServerEntry::from_json(&json!({
            "uuid": "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", "client_id": 3, "client_name": "Acme", "date": "2026-12-05", "time": "14:05",
            "minutes": 90, "description": null, "billable": false, "invoice_id": 9, "updated_at": "2026-12-05T20:00:00.000Z", "deleted_at": null
        })).unwrap();
        assert_eq!((live.uuid.as_str(), live.time.as_deref(), live.minutes, live.billable, live.invoice, live.deleted, live.description.as_str()), (A, Some("14:05"), 90, false, Some(9), false, ""));
        let gone = ServerEntry::from_json(&json!({
            "uuid": A, "client_id": 3, "date": "2026-12-05", "time": null, "minutes": 5, "updated_at": "2026-12-05T20:00:00.000Z", "deleted_at": "2026-12-05T20:00:00.000Z"
        })).unwrap();
        assert!(gone.deleted && gone.time.is_none() && gone.billable);
        assert!(ServerEntry::from_json(&json!({ "uuid": A })).is_none());
    }
}
