//! The connector catalogue (Phase 28b): the official MCP Registry's REST API, read with a
//! day-long cache in app data so the page works offline, and Oxide's short suggested list
//! (`catalogue.json`).
//!
//! API (checked 2026-12-05 against the registry's `docs/reference/api`): `GET
//! /v0.1/servers` with `search` (a substring of the name, at least 3 characters),
//! `version=latest`, `limit` and `cursor` (opaque; follow `metadata.nextCursor` with the same
//! filters), and `GET /v0.1/servers/{name}/versions/{version}` (`latest` allowed; the name is
//! URL-encoded). Entries are `{"server": <server.json>, "_meta": {…official: {status, …}}}`.

pub mod server_json;

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;

use oxide_core::{
    CatalogueItem, CatalogueNote, CataloguePage, RegistryAdd, RegistryRef, RegistryServer,
    RegistryUpdate, Timestamp,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use server_json::{
    Built, MASK, RawServer, build, mask_secrets, parse_entry, secret_keys, secret_keys_in,
    secret_placeholder, suggested_name,
};

use crate::McpError;
use crate::config::OxideConfig;
use crate::log::now_ms;

/// The official registry.
pub const REGISTRY_URL: &str = "https://registry.modelcontextprotocol.io";
pub const CACHE_FILE_NAME: &str = "mcp-registry-cache.json";
/// How long a saved answer is used without asking the registry again.
pub const FRESH_MS: i64 = 24 * 60 * 60 * 1000;
/// Saved answers kept (the oldest go first).
const MAX_CACHED: usize = 400;
/// Results per page.
pub const PAGE_SIZE: u32 = 30;
/// The registry refuses shorter searches.
pub const MIN_SEARCH_CHARS: usize = 3;

const CATALOGUE: &str = include_str!("../../catalogue.json");

/// A suggested server (`catalogue.json`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Suggestion {
    pub name: String,
    pub category: String,
    pub why: String,
}

/// Oxide's suggested list, in order.
pub fn suggestions() -> Vec<Suggestion> {
    #[derive(Deserialize)]
    struct File {
        servers: Vec<Suggestion>,
    }
    serde_json::from_str::<File>(CATALOGUE)
        .map(|f| f.servers)
        .unwrap_or_default()
}

/// The note on a suggested server's card.
pub fn suggestion_note(name: &str) -> Option<CatalogueNote> {
    suggestions()
        .into_iter()
        .find(|s| s.name == name)
        .map(|s| CatalogueNote {
            category: s.category,
            why: s.why,
        })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheEntry {
    fetched_at: Timestamp,
    body: Value,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct CacheFile {
    version: u32,
    /// Path and query → answer.
    entries: BTreeMap<String, CacheEntry>,
}

/// An answer and where it came from.
#[derive(Debug, Clone)]
pub struct Fetched<T> {
    pub value: T,
    pub fetched_at: Timestamp,
    /// From the saved copy because the registry couldn't be reached.
    pub offline: bool,
}

/// A server with what's needed to build its config entry.
#[derive(Debug, Clone)]
pub struct Found {
    pub raw: RawServer,
    pub view: RegistryServer,
}

/// A page of search results.
#[derive(Debug, Clone)]
pub struct Listing {
    pub servers: Vec<Found>,
    pub next_cursor: Option<String>,
}

/// Reads the registry. Cheap to share behind an `Arc`.
pub struct Registry {
    base: String,
    cache_path: Option<PathBuf>,
    http: reqwest::Client,
    cache: tokio::sync::Mutex<Option<CacheFile>>,
}

impl Registry {
    /// `base` is the registry's origin ([`REGISTRY_URL`]); `cache_path` the saved answers
    /// (`None` keeps them in memory only).
    pub fn new(base: &str, cache_path: Option<PathBuf>) -> Result<Self, McpError> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            .user_agent(format!("Oxide/{}", oxide_core::version()))
            .build()
            .map_err(|e| McpError::Network(e.to_string()))?;
        Ok(Self {
            base: base.trim_end_matches('/').to_owned(),
            cache_path,
            http,
            cache: tokio::sync::Mutex::new(None),
        })
    }

    async fn load_cache(&self, slot: &mut Option<CacheFile>) {
        if slot.is_some() {
            return;
        }
        let file = match &self.cache_path {
            Some(p) => tokio::fs::read_to_string(p)
                .await
                .ok()
                .and_then(|t| serde_json::from_str::<CacheFile>(&t).ok())
                .unwrap_or_default(),
            None => CacheFile::default(),
        };
        *slot = Some(file);
    }

    async fn save_cache(&self, file: &CacheFile) {
        let Some(path) = &self.cache_path else { return };
        let Ok(text) = serde_json::to_string(file) else {
            return;
        };
        let tmp = path.with_extension("json.tmp");
        if tokio::fs::write(&tmp, text).await.is_ok()
            && let Err(e) = tokio::fs::rename(&tmp, path).await
        {
            tracing::warn!("couldn't save the MCP Registry cache: {e}");
        }
    }

    /// GET `path` (with its query): a fresh saved answer, else the registry, else (offline)
    /// any saved answer.
    async fn get(&self, path: &str, refresh: bool) -> Result<Fetched<Value>, McpError> {
        let mut guard = self.cache.lock().await;
        self.load_cache(&mut guard).await;
        let saved = guard.as_ref().and_then(|c| c.entries.get(path)).cloned();
        if !refresh
            && let Some(s) = &saved
            && now_ms() - s.fetched_at < FRESH_MS
        {
            return Ok(Fetched {
                value: s.body.clone(),
                fetched_at: s.fetched_at,
                offline: false,
            });
        }
        drop(guard);
        match self.fetch(path).await {
            Ok(body) => {
                let fetched_at = now_ms();
                let mut guard = self.cache.lock().await;
                self.load_cache(&mut guard).await;
                if let Some(file) = guard.as_mut() {
                    file.version = 1;
                    file.entries.insert(
                        path.to_owned(),
                        CacheEntry {
                            fetched_at,
                            body: body.clone(),
                        },
                    );
                    while file.entries.len() > MAX_CACHED {
                        let oldest = file
                            .entries
                            .iter()
                            .min_by_key(|(_, e)| e.fetched_at)
                            .map(|(k, _)| k.clone());
                        match oldest {
                            Some(k) => file.entries.remove(&k),
                            None => break,
                        };
                    }
                    self.save_cache(file).await;
                }
                Ok(Fetched {
                    value: body,
                    fetched_at,
                    offline: false,
                })
            }
            // Not found is an answer, not a network problem.
            Err(e @ McpError::Config(_)) => Err(e),
            Err(e) => match saved {
                Some(s) => {
                    tracing::info!("MCP Registry unreachable ({e}); using the saved copy");
                    Ok(Fetched {
                        value: s.body,
                        fetched_at: s.fetched_at,
                        offline: true,
                    })
                }
                None => Err(e),
            },
        }
    }

    async fn fetch(&self, path: &str) -> Result<Value, McpError> {
        let url = format!("{}{path}", self.base);
        let resp = self
            .http
            .get(&url)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|e| McpError::Network(format!("the MCP Registry: {}", McpError::from(e))))?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(McpError::Config(
                "the MCP Registry doesn't list that server".into(),
            ));
        }
        if status.as_u16() == 422 {
            return Err(McpError::Config(format!(
                "type at least {MIN_SEARCH_CHARS} characters to search the MCP Registry"
            )));
        }
        if !status.is_success() {
            return Err(McpError::Network(format!(
                "the MCP Registry answered HTTP {}",
                status.as_u16()
            )));
        }
        resp.json::<Value>()
            .await
            .map_err(|e| McpError::Protocol(format!("the MCP Registry's answer: {e}")))
    }

    /// Searches the registry (latest versions; deleted servers left out). An empty search
    /// lists everything.
    pub async fn search(
        &self,
        query: &str,
        cursor: Option<&str>,
        refresh: bool,
    ) -> Result<Fetched<Listing>, McpError> {
        let query = query.trim();
        if !query.is_empty() && query.chars().count() < MIN_SEARCH_CHARS {
            return Err(McpError::Config(format!(
                "type at least {MIN_SEARCH_CHARS} characters to search the MCP Registry"
            )));
        }
        // The serializer isn't `Send`: build the query in a block so it's gone before the
        // `.await` (Tauri commands need `Send` futures).
        let path = {
            let mut q = url::form_urlencoded::Serializer::new(String::new());
            q.append_pair("version", "latest");
            q.append_pair("limit", &PAGE_SIZE.to_string());
            if !query.is_empty() {
                q.append_pair("search", query);
            }
            if let Some(c) = cursor.filter(|c| !c.is_empty()) {
                q.append_pair("cursor", c);
            }
            format!("/v0.1/servers?{}", q.finish())
        };
        let fetched = self.get(&path, refresh).await?;
        let listing = parse_listing(&fetched.value)?;
        Ok(Fetched {
            value: listing,
            fetched_at: fetched.fetched_at,
            offline: fetched.offline,
        })
    }

    /// One server at a version (`latest` for the newest).
    pub async fn server(
        &self,
        name: &str,
        version: &str,
        refresh: bool,
    ) -> Result<Fetched<Found>, McpError> {
        let path = format!(
            "/v0.1/servers/{}/versions/{}",
            encode_segment(name),
            encode_segment(version)
        );
        let fetched = self.get(&path, refresh).await?;
        let (raw, view) = parse_entry(&fetched.value)?;
        Ok(Fetched {
            value: Found { raw, view },
            fetched_at: fetched.fetched_at,
            offline: fetched.offline,
        })
    }

    /// The suggested servers, in the list's order, and the names that couldn't be loaded.
    pub async fn suggested(
        &self,
        refresh: bool,
    ) -> (Vec<(Suggestion, Fetched<Found>)>, Vec<String>) {
        let list = suggestions();
        let answers = futures_util::future::join_all(
            list.iter().map(|s| self.server(&s.name, "latest", refresh)),
        )
        .await;
        let mut found = Vec::new();
        let mut missing = Vec::new();
        for (s, a) in list.into_iter().zip(answers) {
            match a {
                Ok(f) if f.value.view.status != "deleted" => found.push((s, f)),
                Ok(_) => missing.push(s.name),
                Err(e) => {
                    tracing::info!("suggested connector {} not loaded: {e}", s.name);
                    missing.push(s.name);
                }
            }
        }
        (found, missing)
    }
}

/// A card: the server, Oxide's note if it's suggested, and the connectors made from it.
pub fn item(view: RegistryServer, cfg: &OxideConfig) -> CatalogueItem {
    let added_as = cfg
        .registry_refs()
        .into_iter()
        .filter(|(_, r)| r.name == view.name)
        .map(|(n, _)| n)
        .collect();
    CatalogueItem {
        suggested: suggestion_note(&view.name),
        server: view,
        added_as,
    }
}

/// The suggested servers as a catalogue page.
pub async fn suggested_page(reg: &Registry, cfg: &OxideConfig, refresh: bool) -> CataloguePage {
    let (found, missing) = reg.suggested(refresh).await;
    let offline = found.iter().any(|(_, f)| f.offline);
    let fetched_at = found.iter().map(|(_, f)| f.fetched_at).min();
    CataloguePage {
        items: found
            .into_iter()
            .map(|(_, f)| item(f.value.view, cfg))
            .collect(),
        next_cursor: None,
        offline,
        fetched_at,
        missing,
    }
}

/// A page of registry results.
pub async fn search_page(
    reg: &Registry,
    cfg: &OxideConfig,
    query: &str,
    cursor: Option<&str>,
    refresh: bool,
) -> Result<CataloguePage, McpError> {
    let f = reg.search(query, cursor, refresh).await?;
    Ok(CataloguePage {
        items: f
            .value
            .servers
            .into_iter()
            .map(|s| item(s.view, cfg))
            .collect(),
        next_cursor: f.value.next_cursor,
        offline: f.offline,
        fetched_at: Some(f.fetched_at),
        missing: Vec::new(),
    })
}

/// Connectors whose registry server has a newer version (unreachable ones are skipped).
pub async fn updates(reg: &Registry, cfg: &OxideConfig, refresh: bool) -> Vec<RegistryUpdate> {
    let refs = cfg.registry_refs();
    let answers = futures_util::future::join_all(
        refs.iter()
            .map(|(_, r)| reg.server(&r.name, "latest", refresh)),
    )
    .await;
    refs.into_iter()
        .zip(answers)
        .filter_map(|((server, r), a)| {
            let latest = a.ok()?.value.view.version;
            if !is_newer(&r.version, &latest) {
                return None;
            }
            Some(RegistryUpdate {
                server,
                registry_name: r.name,
                current: r.version,
                latest,
            })
        })
        .collect()
}

/// Builds what `add` asks for: the connector, and what it remembers about the registry.
/// `saved` lists secret field keys already in the keychain for `add.replace`.
pub async fn prepare(
    reg: &Registry,
    add: &RegistryAdd,
    saved: &[String],
) -> Result<(Built, RegistryRef), McpError> {
    let found = reg.server(&add.registry_name, &add.version, false).await?;
    let Found { raw, view } = found.value;
    let built = build(&raw, &view, &add.option, &add.name, &add.values, saved)?;
    let reference = RegistryRef {
        name: view.name.clone(),
        version: view.version.clone(),
        option: add.option.clone(),
        values: built.values.clone(),
    };
    Ok((built, reference))
}

/// A path segment with everything but unreserved characters percent-encoded (a slash in a
/// server name becomes `%2F`).
pub fn encode_segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A `GET /v0.1/servers` answer.
pub fn parse_listing(body: &Value) -> Result<Listing, McpError> {
    let list = body
        .get("servers")
        .and_then(Value::as_array)
        .ok_or_else(|| McpError::Protocol("the MCP Registry sent no server list".into()))?;
    let mut servers = Vec::new();
    for entry in list {
        match parse_entry(entry) {
            Ok((raw, view)) if view.status != "deleted" => servers.push(Found { raw, view }),
            Ok(_) => {}
            Err(e) => tracing::debug!("skipped a registry entry: {e}"),
        }
    }
    let next_cursor = body
        .get("metadata")
        .and_then(|m| m.get("nextCursor"))
        .and_then(Value::as_str)
        .filter(|c| !c.is_empty())
        .map(str::to_owned);
    Ok(Listing {
        servers,
        next_cursor,
    })
}

/// Whether `latest` is newer than `current` (dotted numbers compared as numbers; anything
/// else: different means newer, since the registry only reports its latest).
pub fn is_newer(current: &str, latest: &str) -> bool {
    fn parts(v: &str) -> Option<Vec<u64>> {
        v.trim_start_matches('v')
            .split(['-', '+'])
            .next()?
            .split('.')
            .map(|p| p.parse().ok())
            .collect()
    }
    match (parts(current), parts(latest)) {
        (Some(a), Some(b)) => b > a,
        _ => current.trim() != latest.trim(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_suggested_list_reads() {
        let s = suggestions();
        assert!(s.len() >= 10);
        assert!(s.iter().all(|x| x.name.contains('/') && !x.why.is_empty()));
        assert!(suggestion_note("com.notion/mcp").is_some());
        assert!(suggestion_note("nope/nope").is_none());
    }

    #[test]
    fn names_are_encoded_as_one_segment() {
        assert_eq!(encode_segment("com.notion/mcp"), "com.notion%2Fmcp");
        assert_eq!(encode_segment("1.0.0+b"), "1.0.0%2Bb");
    }

    /// Tauri commands await these, so their futures must be `Send` (checked at compile time).
    #[allow(dead_code, clippy::let_underscore_future)]
    fn futures_are_send(reg: &Registry, cfg: &OxideConfig, add: &RegistryAdd) {
        fn send<T: Send>(_: T) {}
        send(reg.search("abc", Some("c"), false));
        send(reg.server("a/b", "latest", false));
        send(reg.suggested(false));
        send(suggested_page(reg, cfg, false));
        send(search_page(reg, cfg, "abc", None, false));
        send(updates(reg, cfg, false));
        send(prepare(reg, add, &[]));
    }

    #[test]
    fn versions_compare() {
        assert!(is_newer("1.2.0", "1.10.0"));
        assert!(!is_newer("1.10.0", "1.2.0"));
        assert!(!is_newer("2.0.0", "2.0.0"));
        assert!(is_newer("2026.11.1", "2026.12.5"));
        assert!(is_newer("1.0.0-beta", "1.0.1"));
        assert!(is_newer("abc", "abd"));
        assert!(!is_newer("abc", "abc"));
    }
}
