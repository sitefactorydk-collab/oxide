//! The connector catalogue (Phase 28b): servers from the official MCP Registry
//! (`registry.modelcontextprotocol.io`), a short list Oxide suggests, and what it takes to
//! add one. `oxide-mcp`'s `registry` module reads the registry and builds config entries;
//! these types are what the Plugins page sees.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::Timestamp;

/// One way to run a registry server.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum RegistryOptionKind {
    /// A hosted server reached over Streamable HTTP (`remotes`).
    Remote,
    /// An npm package, run with `npx`.
    Npm,
    /// A PyPI package, run with `uvx` (Oxide's own uv when none is installed).
    Pypi,
    /// A container image, run with `docker run`.
    Oci,
    /// Something Oxide can't run from the catalogue (an `.mcpb`, NuGet, a legacy SSE
    /// remote, a package that serves HTTP); `whyNot` says what to do instead.
    Unsupported,
}

/// Where a form value goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum RegistryFieldTarget {
    /// An HTTP header of a remote server.
    Header,
    /// A `{variable}` in a remote server's URL.
    UrlVariable,
    /// An environment variable of a local server.
    Env,
    /// A command-line argument (or a `{variable}` inside one).
    Argument,
}

/// One value the user is asked for before a server is added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RegistryField {
    /// Stable key within its option (`header:X-Key`, `url:tenant`, `env:API_KEY`,
    /// `arg:package:0`, `arg:runtime:1:source_path`); the form sends values under it.
    pub key: String,
    pub target: RegistryFieldTarget,
    /// What the user sees (the variable's or header's name, an argument's flag).
    pub label: String,
    pub description: String,
    pub required: bool,
    /// Kept in the OS keychain, never in `oxide_config.json`.
    pub secret: bool,
    pub default: Option<String>,
    /// Allowed values, if the server lists them.
    pub choices: Vec<String>,
    /// `string`, `number`, `boolean` or `filepath`, as the registry says.
    pub format: Option<String>,
}

/// One way to add a registry server: a remote or a package.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RegistryOption {
    /// `remote:<index>` or `package:<index>` in the server's `server.json`.
    pub id: String,
    pub kind: RegistryOptionKind,
    /// "Hosted · mcp.example.com", "npm · @scope/name 1.2.0".
    pub label: String,
    /// The package or image name, or the remote's URL (with its `{variables}`).
    pub identifier: String,
    /// Why Oxide can't add this one, for [`RegistryOptionKind::Unsupported`].
    pub why_not: Option<String>,
    pub fields: Vec<RegistryField>,
}

/// A server as the registry describes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RegistryServer {
    /// Reverse-DNS name, e.g. `io.github.owner/server`.
    pub name: String,
    pub title: Option<String>,
    pub description: String,
    pub version: String,
    pub website_url: Option<String>,
    pub repository_url: Option<String>,
    /// An `https:` icon from the server's metadata.
    pub icon: Option<String>,
    /// `active`, `deprecated` or `deleted`.
    pub status: String,
    pub published_at: Option<String>,
    pub updated_at: Option<String>,
    /// Remotes first, then packages, as listed.
    pub options: Vec<RegistryOption>,
}

impl RegistryServer {
    /// The name shown on cards: the title, else the last part of the name.
    pub fn display_name(&self) -> String {
        self.title
            .clone()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| {
                self.name
                    .rsplit('/')
                    .next()
                    .unwrap_or(&self.name)
                    .to_owned()
            })
    }

    /// Whether Oxide can add it at all.
    pub fn can_add(&self) -> bool {
        self.options
            .iter()
            .any(|o| o.kind != RegistryOptionKind::Unsupported)
    }
}

/// Why Oxide suggests a server (`crates/oxide-mcp/catalogue.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogueNote {
    pub category: String,
    pub why: String,
}

/// A card in the catalogue.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CatalogueItem {
    pub server: RegistryServer,
    /// Set for servers on Oxide's suggested list.
    pub suggested: Option<CatalogueNote>,
    /// Local names of connectors added from this registry server.
    pub added_as: Vec<String>,
}

/// A page of the catalogue (the suggested list, or registry results).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CataloguePage {
    pub items: Vec<CatalogueItem>,
    /// Pass back to get the next page (registry results only).
    pub next_cursor: Option<String>,
    /// Some or all of it came from the saved copy because the registry couldn't be reached.
    pub offline: bool,
    /// When the oldest part of it was fetched from the registry.
    pub fetched_at: Option<Timestamp>,
    /// Suggested servers that couldn't be loaded (offline with nothing saved).
    pub missing: Vec<String>,
}

/// What a connector added from the registry remembers (`oxide.servers.<name>.registry`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RegistryRef {
    /// The registry name, e.g. `com.notion/mcp`.
    pub name: String,
    pub version: String,
    /// The [`RegistryOption::id`] it was added with.
    pub option: String,
    /// The form's values that aren't secret (secrets are in the keychain).
    #[serde(default)]
    pub values: BTreeMap<String, String>,
}

/// A connector from the registry with a newer version there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RegistryUpdate {
    /// The connector's name in Oxide.
    pub server: String,
    pub registry_name: String,
    pub current: String,
    pub latest: String,
}

/// A connector added from the registry, for its settings or update dialog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RegistryConnector {
    /// The connector's name in Oxide.
    pub server: String,
    pub reference: RegistryRef,
    /// Secret field keys with a value in the keychain (the form may leave them empty).
    pub saved_secrets: Vec<String>,
}

/// The form's answer: add (or update) a connector from the registry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RegistryAdd {
    pub registry_name: String,
    pub version: String,
    pub option: String,
    /// The connector's name in Oxide.
    pub name: String,
    /// Field key → value. A secret left empty on an update keeps the saved one.
    pub values: BTreeMap<String, String>,
    /// Replaces this connector (an update or a change of settings).
    pub replace: Option<String>,
    /// Local servers: the user saw the command and chose to run it (trusts it).
    pub start: bool,
}

/// What adding a server will do, shown before it is added (the consent step).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RegistryPlan {
    /// The connector's name in Oxide.
    pub name: String,
    pub kind: RegistryOptionKind,
    /// Local servers: the exact command line, secrets shown as `••••`.
    pub command_line: Option<String>,
    /// Environment variables it gets (names only).
    pub env: Vec<String>,
    /// Remote servers: the URL.
    pub url: Option<String>,
    /// Header names it sends.
    pub headers: Vec<String>,
    /// Values that go to the keychain (field labels).
    pub secrets: Vec<String>,
    /// A local server runs a program on this computer: ask before its first start.
    pub needs_consent: bool,
    /// Required values that are still empty (labels); nothing can be added until they're filled.
    pub missing: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(title: Option<&str>, kinds: &[RegistryOptionKind]) -> RegistryServer {
        RegistryServer {
            name: "io.github.someone/weather".into(),
            title: title.map(str::to_owned),
            description: String::new(),
            version: "1.0.0".into(),
            website_url: None,
            repository_url: None,
            icon: None,
            status: "active".into(),
            published_at: None,
            updated_at: None,
            options: kinds
                .iter()
                .enumerate()
                .map(|(i, k)| RegistryOption {
                    id: format!("package:{i}"),
                    kind: *k,
                    label: String::new(),
                    identifier: String::new(),
                    why_not: None,
                    fields: vec![],
                })
                .collect(),
        }
    }

    #[test]
    fn names_and_whether_it_can_be_added() {
        assert_eq!(server(None, &[]).display_name(), "weather");
        assert_eq!(server(Some("Weather"), &[]).display_name(), "Weather");
        assert_eq!(server(Some(" "), &[]).display_name(), "weather");
        assert!(!server(None, &[RegistryOptionKind::Unsupported]).can_add());
        assert!(
            server(
                None,
                &[RegistryOptionKind::Unsupported, RegistryOptionKind::Npm]
            )
            .can_add()
        );
    }

    #[test]
    fn serializes_for_the_frontend() {
        assert_eq!(
            serde_json::to_value(RegistryFieldTarget::UrlVariable).expect("json"),
            "urlVariable"
        );
        let r: RegistryRef =
            serde_json::from_str(r#"{"name":"a/b","version":"1","option":"remote:0"}"#)
                .expect("old refs without values read");
        assert!(r.values.is_empty());
    }
}
