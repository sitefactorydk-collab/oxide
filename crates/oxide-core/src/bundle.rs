//! Plugin bundles and marketplaces (Phase 28c). Oxide reads Claude Code's public plugin
//! format (`.claude-plugin/plugin.json`, `skills/`, `.mcp.json`, `userConfig`; marketplaces in
//! `.claude-plugin/marketplace.json`) and uses the parts it has an equivalent for: skills and
//! MCP servers. Everything else a plugin carries is listed as "not used by Oxide".

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::Timestamp;

/// The kind of value a `userConfig` option takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BundleFieldKind {
    String,
    Number,
    Boolean,
    Directory,
    File,
}

/// One `userConfig` option, as the install and Configure forms show it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BundleField {
    pub key: String,
    pub title: String,
    pub description: String,
    pub kind: BundleFieldKind,
    pub required: bool,
    /// Kept in the system's keychain, never in a file; masked in the form.
    pub sensitive: bool,
    /// The default, written as text.
    pub default: Option<String>,
    /// A fixed list of allowed values (a picker).
    pub options: Vec<String>,
    /// A list of strings, entered one per line.
    pub multiple: bool,
    pub min: Option<f64>,
    pub max: Option<f64>,
    /// The value saved last time (not for sensitive options).
    pub value: Option<String>,
    /// A sensitive option that has a saved value (leave it empty to keep it).
    pub saved: bool,
}

/// An MCP server a bundle adds, as it will be run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BundleServer {
    /// Its name in Oxide's connectors.
    pub name: String,
    /// Its name inside the plugin.
    pub original: String,
    /// Runs a command on this computer (otherwise it's reached over HTTP).
    pub local: bool,
    /// The command line or address, with secrets hidden.
    pub command: String,
    /// Environment variable names it gets (values aren't shown).
    pub env: Vec<String>,
}

/// What installing (or updating, or re-configuring) a bundle will do. Shown before anything
/// is written; `stagingId` names the downloaded copy waiting for `install_bundle`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BundlePreview {
    pub staging_id: String,
    /// `<plugin>@<marketplace>`, or `<plugin>@file` for a bundle installed from a file.
    pub id: String,
    pub name: String,
    pub display_name: String,
    pub version: Option<String>,
    pub description: String,
    pub author: Option<String>,
    pub homepage: Option<String>,
    pub marketplace: Option<String>,
    /// The skills it adds, by name.
    pub skills: Vec<String>,
    pub servers: Vec<BundleServer>,
    /// Parts Oxide has no equivalent for ("Hooks (hooks/hooks.json)").
    pub unused: Vec<String>,
    /// Things worth knowing that don't stop the install.
    pub warnings: Vec<String>,
    pub fields: Vec<BundleField>,
    /// Already installed: the version it replaces ("" when it had none).
    pub installed_version: Option<String>,
    /// An update with the same files as the installed copy: nothing new.
    pub unchanged: bool,
}

/// The answer to a preview: install it with these values.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BundleInstall {
    pub staging_id: String,
    /// `userConfig` values by key (lists one per line). An empty sensitive value keeps the
    /// saved one.
    pub values: BTreeMap<String, String>,
    /// The user saw the commands and chose to run them; otherwise local servers wait for
    /// **Trust and start**.
    pub start: bool,
}

/// An installed bundle.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct InstalledBundle {
    /// `<plugin>@<marketplace>` (or `@file`).
    pub id: String,
    pub name: String,
    pub display_name: String,
    pub version: Option<String>,
    pub description: String,
    pub author: Option<String>,
    pub homepage: Option<String>,
    pub marketplace: Option<String>,
    pub enabled: bool,
    /// Its skills' folders in the skills folder.
    pub skills: Vec<String>,
    /// Its servers' names in the connectors.
    pub servers: Vec<String>,
    pub unused: Vec<String>,
    pub fields: Vec<BundleField>,
    /// Where its files are.
    pub path: String,
    pub installed_at: Timestamp,
    pub updated_at: Timestamp,
}

/// One plugin a marketplace lists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct MarketplacePlugin {
    pub name: String,
    pub display_name: String,
    pub description: String,
    pub version: Option<String>,
    pub category: Option<String>,
    pub author: Option<String>,
    /// Where it's fetched from, in words ("In this marketplace", "GitHub: acme/tools").
    pub source: String,
    /// Oxide can fetch it.
    pub supported: bool,
    pub why_not: Option<String>,
    /// Installed: its version ("" when it has none).
    pub installed: Option<String>,
    /// Installed, and the marketplace has something newer.
    pub update: bool,
}

/// A marketplace the user added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Marketplace {
    pub name: String,
    pub description: String,
    pub owner: String,
    /// What the user typed, tidied (`acme/plugins`, `acme/plugins@v2`, or the URL).
    pub source: String,
    /// A web page for it (the repository, or the file's address).
    pub url: String,
    pub plugins: Vec<MarketplacePlugin>,
    pub added_at: Timestamp,
    pub fetched_at: Timestamp,
    /// The last refresh failed; the list is the saved one.
    pub problem: Option<String>,
}
