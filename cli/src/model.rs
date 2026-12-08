use chrono::NaiveDate;

/// One logged block of time. Minutes are whole minutes; `invoice` is set once the entry is archived on an invoice.
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub uuid: String,
    pub date: NaiveDate,
    /// 24-hour "HH:MM", or none when unknown.
    pub time: Option<String>,
    pub client_id: u64,
    pub client: String,
    pub minutes: u32,
    pub billable: bool,
    pub invoice: Option<u64>,
    pub description: String,
}

impl Entry {
    /// What sync compares to notice a local edit. The invoice is the server's, so it is not part of it.
    pub fn fingerprint(&self) -> String {
        format!(
            "{}|{}|{}|{}|{}|{}",
            self.date,
            self.time.as_deref().unwrap_or(""),
            self.client_id,
            self.minutes,
            self.billable,
            self.description
        )
    }

    /// The first eight characters of the id, which `rm` and `edit` accept.
    pub fn short_id(&self) -> &str {
        &self.uuid[..8.min(self.uuid.len())]
    }

    pub fn archived(&self) -> bool {
        self.invoice.is_some()
    }
}

/// A client as the server describes it, trimmed to what the CLI needs offline.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Client {
    pub id: u64,
    pub name: String,
    pub rate: Option<f64>,
    /// Whether time logged for this client is billable unless an entry says otherwise.
    pub time_billable: bool,
    /// When the client was added, as the server writes it (ISO 8601). `None` in a list saved before the CLI kept this.
    #[serde(default)]
    pub created_at: Option<String>,
    /// When the client's newest invoice was created, as the server writes it. `None` if it has none, or the invoices
    /// couldn't be read.
    #[serde(default)]
    pub latest_invoice_at: Option<String>,
}

/// What the timer remembers between `biz start` and `biz stop`.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct Timer {
    pub client_id: u64,
    pub client: String,
    pub description: String,
    pub billable: bool,
    /// RFC 3339, in local time.
    pub started_at: String,
}
