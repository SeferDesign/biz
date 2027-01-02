//! The only code that talks to the network: a few calls to the Biz API with ureq.

use std::collections::HashMap;
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};

use crate::out::coded;
use serde_json::{Value, json};
use ureq::tls::{RootCerts, TlsConfig};

use crate::model::Client;
use crate::sync::ServerEntry;

pub struct Api {
    agent: ureq::Agent,
    base: String,
    token: Option<String>,
}

pub struct SyncResponse {
    pub server_time: String,
    pub entries: Vec<ServerEntry>,
}

/// "https://api.biz.localhost/v1/" -> "https://api.biz.localhost"
pub fn normalize_url(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    trimmed.strip_suffix("/v1").unwrap_or(trimmed).trim_end_matches('/').to_string()
}

impl Api {
    pub fn new(url: &str, token: Option<&str>) -> Self {
        Self::with_timeouts(url, token, Duration::from_secs(10), Duration::from_secs(30))
    }

    /// For syncs nobody is watching: give up sooner, so a dead network does not leave processes hanging around.
    pub fn background(url: &str, token: Option<&str>) -> Self {
        Self::with_timeouts(url, token, Duration::from_secs(5), Duration::from_secs(20))
    }

    fn with_timeouts(url: &str, token: Option<&str>, connect: Duration, global: Duration) -> Self {
        // The platform verifier uses the system certificate store, so the local mkcert certificates are trusted.
        let config = ureq::Agent::config_builder()
            .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
            .http_status_as_error(false)
            .timeout_connect(Some(connect))
            .timeout_global(Some(global))
            .build();
        Self { agent: config.into(), base: normalize_url(url), token: token.map(String::from) }
    }

    /// The site this client talks to, such as "https://api.biz.localhost".
    pub fn site(&self) -> &str {
        &self.base
    }

    /// A GET of an absolute URL (an OAuth endpoint), with an optional bearer token.
    pub fn get_url(&self, url: &str, token: Option<&str>) -> Result<(u16, Value)> {
        let mut request = self.agent.get(url);
        if let Some(token) = token {
            request = request.header("Authorization", format!("Bearer {token}"));
        }
        self.finish(request.call())
    }

    /// A form POST to an absolute URL, which is how OAuth token, device and revocation endpoints are called.
    pub fn post_form(&self, url: &str, fields: &[(&str, &str)]) -> Result<(u16, Value)> {
        self.finish(self.agent.post(url).send_form(fields.iter().copied()))
    }

    /// A JSON POST to an absolute URL (client registration).
    pub fn post_json_url(&self, url: &str, body: &Value) -> Result<(u16, Value)> {
        self.finish(self.agent.post(url).send_json(body))
    }

    fn finish(&self, sent: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Result<(u16, Value)> {
        let mut response = sent.map_err(|error| coded("offline", format!("could not reach {}: {error}", self.base)))?;
        let status = response.status().as_u16();
        let json = response.body_mut().read_json::<Value>().unwrap_or(Value::Null);
        Ok((status, json))
    }

    fn call(&self, method: &str, path: &str, body: Option<&Value>, token: Option<&str>) -> Result<(u16, Value)> {
        let url = format!("{}/v1{path}", self.base);
        let token = token.or(self.token.as_deref());
        let sent = match (method, body) {
            ("GET", _) => {
                let mut request = self.agent.get(&url);
                if let Some(token) = token {
                    request = request.header("Authorization", format!("Bearer {token}"));
                }
                request.call()
            }
            ("DELETE", _) => {
                let mut request = self.agent.delete(&url);
                if let Some(token) = token {
                    request = request.header("Authorization", format!("Bearer {token}"));
                }
                request.call()
            }
            (_, body) => {
                let mut request = self.agent.post(&url);
                if let Some(token) = token {
                    request = request.header("Authorization", format!("Bearer {token}"));
                }
                request.send_json(body.cloned().unwrap_or(Value::Null))
            }
        };
        let mut response = sent.map_err(|error| coded("offline", format!("could not reach {}: {error}", self.base)))?;
        let status = response.status().as_u16();
        let json = response.body_mut().read_json::<Value>().unwrap_or(Value::Null);
        Ok((status, json))
    }

    fn fail(status: u16, body: &Value, what: &str) -> anyhow::Error {
        let detail = body.get("error").and_then(Value::as_str).map(String::from).unwrap_or_else(|| format!("HTTP {status}"));
        match status {
            401 => coded("unauthorized", format!("{what}: {detail}. Run `biz login` to sign in again.")),
            _ => anyhow!("{what}: {detail}"),
        }
    }

    /// Signs in with a password and returns a session token. It expires, so `biz login` only uses it to register an API key.
    pub fn login(&self, email: &str, password: &str, otp: Option<&str>) -> Result<Option<String>> {
        let mut body = json!({ "email": email, "password": password });
        if let Some(otp) = otp {
            body["otp_attempt"] = json!(otp);
        }
        let (status, response) = self.call("POST", "/auth/login", Some(&body), None)?;
        match status {
            200 => Ok(response.get("access_token").and_then(Value::as_str).map(String::from)),
            401 => Ok(None),
            _ => Err(Self::fail(status, &response, "sign-in failed")),
        }
    }

    pub fn register_key(&self, session_token: &str, label: &str, key: &str) -> Result<()> {
        let (status, response) = self.call("POST", "/auth/api-keys", Some(&json!({ "label": label, "key": key })), Some(session_token))?;
        if status == 201 { Ok(()) } else { Err(Self::fail(status, &response, "could not save an API key")) }
    }

    pub fn end_session(&self, session_token: &str) {
        let _ = self.call("POST", "/auth/logout", None, Some(session_token));
    }

    /// Cheap authenticated request: proves the saved key works.
    pub fn check(&self) -> Result<u16> {
        Ok(self.call("GET", "/clients?page=1&page_size=1", None, None)?.0)
    }

    pub fn clients(&self) -> Result<Vec<Client>> {
        let (status, response) = self.call("GET", "/clients", None, None)?;
        if status != 200 {
            return Err(Self::fail(status, &response, "could not load clients"));
        }
        let rows = response.as_array().context("the clients response was not a list")?;
        // Invoice dates are a nice-to-have (they tell which clients are still active), so a failure here must not
        // stop the client list from refreshing.
        let invoices = match self.call("GET", "/invoices", None, None) {
            Ok((200, Value::Array(invoices))) => invoices,
            _ => Vec::new(),
        };
        Ok(parse_clients(rows, &invoices))
    }

    /// One push-and-pull round trip. `entries` may be empty to only pull.
    pub fn sync(&self, since: Option<&str>, entries: &[Value]) -> Result<SyncResponse> {
        let mut body = json!({ "entries": entries });
        if let Some(since) = since {
            body["since"] = json!(since);
        }
        let (status, response) = self.call("POST", "/time-entries/sync", Some(&body), None)?;
        if status != 200 {
            bail!(Self::fail(status, &response, "sync failed"));
        }
        let server_time = response.get("server_time").and_then(Value::as_str).context("the sync response had no server_time")?.to_string();
        let entries = response.get("entries").and_then(Value::as_array).context("the sync response had no entries")?;
        Ok(SyncResponse { server_time, entries: entries.iter().filter_map(ServerEntry::from_json).collect() })
    }
}

/// A plain, unauthenticated GET of a public URL (the install script), trusting the system certificate store.
pub fn get_text(url: &str) -> Result<(u16, String)> {
    let config = ureq::Agent::config_builder()
        .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)))
        .build();
    let agent: ureq::Agent = config.into();
    let mut response = agent.get(url).call().map_err(|error| coded("offline", format!("{error}")))?;
    let status = response.status().as_u16();
    Ok((status, response.body_mut().read_to_string().unwrap_or_default()))
}

/// A GET of a public JSON API that gives up quickly and says nothing about why, for lookups that must never get in the way.
pub fn get_json_quickly(url: &str, seconds: u64) -> Option<String> {
    let config = ureq::Agent::config_builder()
        .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(seconds)))
        .build();
    let agent: ureq::Agent = config.into();
    // GitHub's API refuses requests that do not say who is asking.
    let mut response = agent.get(url).header("User-Agent", "biz-cli").header("Accept", "application/vnd.github+json").call().ok()?;
    if response.status().as_u16() != 200 {
        return None;
    }
    response.body_mut().read_to_string().ok()
}

/// Turns the server's client and invoice lists into the clients the CLI keeps, sorted by name.
fn parse_clients(rows: &[Value], invoices: &[Value]) -> Vec<Client> {
    let flag = |row: &Value, key: &str| match row.get(key) {
        Some(Value::Bool(value)) => *value,
        Some(Value::Number(number)) => number.as_i64() != Some(0),
        _ => true,
    };
    let text = |row: &Value, key: &str| row.get(key).and_then(Value::as_str).filter(|value| !value.is_empty()).map(String::from);
    // The server writes every timestamp the same way, so comparing them as text finds the newest.
    let mut latest_invoice: HashMap<u64, String> = HashMap::new();
    for invoice in invoices {
        let (Some(client_id), Some(created_at)) = (invoice.get("client_id").and_then(client_id), text(invoice, "created_at")) else {
            continue;
        };
        let newest = latest_invoice.entry(client_id).or_default();
        if created_at > *newest {
            *newest = created_at;
        }
    }
    let mut clients: Vec<Client> = rows
        .iter()
        .filter_map(|row| {
            let id = row.get("id")?.as_u64()?;
            Some(Client {
                id,
                name: row.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
                rate: row.get("currentrate").and_then(Value::as_f64),
                time_billable: flag(row, "time_billable"),
                created_at: text(row, "created_at"),
                latest_invoice_at: latest_invoice.get(&id).cloned(),
            })
        })
        .collect();
    clients.sort_by_key(|client| client.name.to_lowercase());
    clients
}

/// A client id as the server sends it: a number, or a string of digits.
fn client_id(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str().and_then(|text| text.trim().parse().ok()))
}

#[cfg(test)]
mod tests {
    use super::{normalize_url, parse_clients};
    use serde_json::json;

    #[test]
    fn clients_carry_their_creation_date_and_newest_invoice() {
        let clients = parse_clients(
            &[
                json!({ "id": 2, "name": "beta", "currentrate": 90.0, "created_at": "2023-01-02T03:04:05.000Z" }),
                json!({ "id": 1, "name": "Alpha", "time_billable": false }),
            ],
            &[
                json!({ "client_id": 2, "created_at": "2024-03-01T00:00:00.000Z" }),
                json!({ "client_id": "2", "created_at": "2025-06-01T00:00:00.000Z" }),
                json!({ "client_id": 2, "created_at": "2024-12-01T00:00:00.000Z" }),
                json!({ "client_id": 9, "created_at": "2025-12-01T00:00:00.000Z" }),
                json!({ "client_id": 2 }),
            ],
        );
        assert_eq!(clients.iter().map(|client| client.name.as_str()).collect::<Vec<_>>(), ["Alpha", "beta"]);
        assert_eq!((clients[0].created_at.clone(), clients[0].latest_invoice_at.clone()), (None, None));
        assert!(!clients[0].time_billable);
        assert_eq!(clients[1].created_at.as_deref(), Some("2023-01-02T03:04:05.000Z"));
        assert_eq!(clients[1].latest_invoice_at.as_deref(), Some("2025-06-01T00:00:00.000Z"));
    }

    #[test]
    fn a_list_saved_by_an_older_biz_still_loads() {
        let client: crate::model::Client = serde_json::from_str(r#"{"id":1,"name":"A","rate":null,"time_billable":true}"#).unwrap();
        assert_eq!((client.created_at, client.latest_invoice_at), (None, None));
    }

    #[test]
    fn urls_are_reduced_to_the_site() {
        for text in ["https://api.biz.localhost", "https://api.biz.localhost/", "https://api.biz.localhost/v1", " https://api.biz.localhost/v1/ "] {
            assert_eq!(normalize_url(text), "https://api.biz.localhost", "{text}");
        }
    }
}
