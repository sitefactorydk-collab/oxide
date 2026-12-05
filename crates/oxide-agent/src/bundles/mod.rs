//! Plugin bundles and marketplaces (Phase 28c), in Claude Code's public format.
//!
//! A marketplace is a GitHub repository (or the address of a `marketplace.json`) that lists
//! plugins. Oxide downloads over HTTPS (no git), shows what a plugin brings before anything
//! is written, and installs the parts it has an equivalent for: skills go into the skills
//! folder, MCP servers into `oxide_config.json`. The plugin's own files stay under
//! `<data>/plugins/<marketplace>/<plugin>/` (its `${CLAUDE_PLUGIN_ROOT}`). Removing a plugin
//! removes its skills and servers together.
//!
//! Files under `<data>/plugins/`: `state.json` (marketplaces and installed plugins),
//! `.marketplaces/<name>/` (a GitHub marketplace's files), `.data/<id>/` (each plugin's
//! `${CLAUDE_PLUGIN_DATA}`), `.staging/` (downloads waiting for the user's answer).

pub mod fetch;
pub mod format;

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use oxide_core::extension::skill_slug;
use oxide_core::{
    BundleField, BundleFieldKind, BundleInstall, BundlePreview, BundleServer, InstalledBundle,
    Marketplace, MarketplacePlugin, McpTransport,
};
use oxide_mcp::McpManager;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::skills::Skills;
use fetch::Fetch;
use format::{Components, Entry, Fill, MANIFEST, MARKETPLACE, Manifest, MarketFile, Source, Subst};

/// The marketplace part of ids of plugins installed from a file.
pub const FROM_FILE: &str = "file";
const STATE_FILE: &str = "state.json";
/// Most bytes a `marketplace.json` fetched by its address may have.
const MAX_MARKET_JSON: u64 = 5 * 1024 * 1024;

/// Errors are written for users.
pub type BundleResult<T> = Result<T, String>;

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// Where a marketplace comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MarketSource {
    Github {
        repo: String,
        reference: Option<String>,
    },
    /// A `marketplace.json` by its address (its plugins can't live beside it).
    Url { url: String },
}

impl MarketSource {
    /// What the user typed, tidied: `owner/repo`, `owner/repo@ref`, or the address.
    ///
    /// GitHub repositories are written `owner/repo` (`@ref` or `#ref` for a branch, tag or
    /// commit) or as their `https://github.com/…` address; anything else on `https://` is
    /// read as the address of a `marketplace.json`.
    pub fn parse(input: &str) -> BundleResult<Self> {
        let s = input.trim();
        if s.starts_with("http://") {
            return Err("Use an https:// address.".into());
        }
        if s.starts_with("https://") {
            if let Some((repo, reference)) = format::github_url(s)
                && !s.to_ascii_lowercase().ends_with(".json")
            {
                return Ok(Self::Github { repo, reference });
            }
            return url::Url::parse(s)
                .map(|_| Self::Url { url: s.to_owned() })
                .map_err(|_| "That address isn't valid.".to_owned());
        }
        let (repo, reference) = match s.split_once(['@', '#']) {
            Some((r, f)) if !f.trim().is_empty() => (r, Some(f.trim().to_owned())),
            _ => (s, None),
        };
        match format::github_repo(repo) {
            Some(repo) => Ok(Self::Github { repo, reference }),
            None => Err(
                "Enter a GitHub repository as owner/repo, or the https:// address of a \
                 marketplace.json."
                    .into(),
            ),
        }
    }

    pub fn label(&self) -> String {
        match self {
            Self::Github {
                repo,
                reference: Some(r),
            } => format!("{repo}@{r}"),
            Self::Github { repo, .. } => repo.clone(),
            Self::Url { url } => url.clone(),
        }
    }

    fn page(&self) -> String {
        match self {
            Self::Github { repo, .. } => fetch::github_page(repo),
            Self::Url { url } => url.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MarketRecord {
    name: String,
    source: MarketSource,
    added_at: i64,
    fetched_at: i64,
    problem: Option<String>,
    /// The `marketplace.json` as last fetched.
    file: Value,
}

/// A skill or server a plugin installed: its name in Oxide and in the plugin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Part {
    name: String,
    original: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    id: String,
    name: String,
    display_name: String,
    version: Option<String>,
    description: String,
    author: Option<String>,
    homepage: Option<String>,
    marketplace: Option<String>,
    enabled: bool,
    skills: Vec<Part>,
    servers: Vec<Part>,
    unused: Vec<String>,
    /// The options, with the non-sensitive values saved.
    fields: Vec<BundleField>,
    /// The marketplace entry's `source` when installed (a changed pin means an update).
    source: Value,
    /// A fingerprint of the plugin's files as downloaded.
    hash: String,
    path: String,
    installed_at: i64,
    updated_at: i64,
}

impl Record {
    fn view(&self) -> InstalledBundle {
        InstalledBundle {
            id: self.id.clone(),
            name: self.name.clone(),
            display_name: self.display_name.clone(),
            version: self.version.clone(),
            description: self.description.clone(),
            author: self.author.clone(),
            homepage: self.homepage.clone(),
            marketplace: self.marketplace.clone(),
            enabled: self.enabled,
            skills: self.skills.iter().map(|p| p.name.clone()).collect(),
            servers: self.servers.iter().map(|p| p.name.clone()).collect(),
            unused: self.unused.clone(),
            fields: self.fields.clone(),
            path: self.path.clone(),
            installed_at: self.installed_at,
            updated_at: self.updated_at,
        }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct State {
    marketplaces: Vec<MarketRecord>,
    installed: Vec<Record>,
}

/// A downloaded plugin waiting for the user's answer.
struct Staged {
    preview: BundlePreview,
    /// The staging folder (deleted when done).
    dir: PathBuf,
    /// The plugin's root inside it.
    root: PathBuf,
    comps: Components,
    source: Value,
    /// Server names in the plugin → in Oxide.
    server_names: BTreeMap<String, String>,
    replace: Option<Record>,
}

struct Inner {
    root: PathBuf,
    skills: Skills,
    mcp: McpManager,
    fetch: Arc<dyn Fetch>,
    /// One change at a time (state.json, the folders, the config).
    op: tokio::sync::Mutex<()>,
    staged: Mutex<HashMap<String, Staged>>,
}

/// Installed plugin bundles and the marketplaces they come from. Cheap to clone.
#[derive(Clone)]
pub struct Bundles {
    inner: Arc<Inner>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// A path as plugins see it: forward slashes (as Claude Code passes them on Windows too).
fn path_text(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

/// A folder name for a plugin id (`a@b` → `a-b`).
fn id_folder(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect()
}

fn read_json(path: &Path) -> BundleResult<Option<Value>> {
    match std::fs::read_to_string(path) {
        Ok(t) => serde_json::from_str(t.strip_prefix('\u{feff}').unwrap_or(&t))
            .map(Some)
            .map_err(|e| format!("{} isn't valid JSON: {e}", path_name(path))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("couldn't read {}: {e}", path_name(path))),
    }
}

fn path_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Whether a value counts as filled in.
fn filled(v: Option<&String>) -> bool {
    v.is_some_and(|v| !v.trim().is_empty())
}

/// Checks the form's values against the options.
fn check_values(fields: &[BundleField], values: &BTreeMap<String, String>) -> BundleResult<()> {
    for f in fields {
        let v = values.get(&f.key);
        if !filled(v) {
            let has_default = f.default.as_deref().is_some_and(|d| !d.trim().is_empty());
            if f.required && !has_default && !(f.sensitive && f.saved) {
                return Err(format!("Fill in “{}” first.", f.title));
            }
            continue;
        }
        let v = v.map(|v| v.trim()).unwrap_or_default();
        match f.kind {
            BundleFieldKind::Number => {
                let n: f64 = v
                    .parse()
                    .map_err(|_| format!("“{}” must be a number.", f.title))?;
                if f.min.is_some_and(|m| n < m) || f.max.is_some_and(|m| n > m) {
                    return Err(format!("“{}” is out of range.", f.title));
                }
            }
            BundleFieldKind::Boolean if !matches!(v, "true" | "false") => {
                return Err(format!("“{}” must be on or off.", f.title));
            }
            _ => {}
        }
        if !f.options.is_empty() && !f.options.iter().any(|o| o == v) {
            return Err(format!("Pick one of the choices for “{}”.", f.title));
        }
    }
    Ok(())
}

/// A server's command line or address for the preview, secrets hidden.
fn shown(cfg: &oxide_core::McpServerConfig) -> String {
    let text = match cfg.transport {
        McpTransport::Http => cfg.url.clone(),
        McpTransport::Stdio => {
            let mut parts = vec![quote(&cfg.command)];
            parts.extend(cfg.args.iter().map(|a| quote(a)));
            parts.join(" ")
        }
    };
    oxide_mcp::registry::mask_secrets(&text)
}

fn quote(s: &str) -> String {
    if s.is_empty() || s.contains(char::is_whitespace) {
        format!("\"{s}\"")
    } else {
        s.to_owned()
    }
}

impl Bundles {
    /// `root` is `<data>/plugins`. Downloads left waiting from an earlier run are removed.
    pub fn new(root: PathBuf, skills: Skills, mcp: McpManager, fetch: Arc<dyn Fetch>) -> Self {
        let _ = std::fs::remove_dir_all(root.join(".staging"));
        Self {
            inner: Arc::new(Inner {
                root,
                skills,
                mcp,
                fetch,
                op: tokio::sync::Mutex::new(()),
                staged: Mutex::new(HashMap::new()),
            }),
        }
    }

    pub fn root(&self) -> &Path {
        &self.inner.root
    }

    fn load(&self) -> State {
        std::fs::read_to_string(self.inner.root.join(STATE_FILE))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    fn save(&self, state: &State) -> BundleResult<()> {
        let root = &self.inner.root;
        std::fs::create_dir_all(root)
            .map_err(|e| format!("couldn't make the plugins folder: {e}"))?;
        let text = serde_json::to_string_pretty(state).unwrap_or_else(|_| "{}".into());
        let tmp = root.join(format!("{STATE_FILE}.tmp"));
        std::fs::write(&tmp, text)
            .and_then(|()| std::fs::rename(&tmp, root.join(STATE_FILE)))
            .map_err(|e| format!("couldn't save the plugin list: {e}"))
    }

    /// Installed bundles, by name.
    pub fn list(&self) -> Vec<InstalledBundle> {
        let mut out: Vec<InstalledBundle> =
            self.load().installed.iter().map(Record::view).collect();
        out.sort_by_key(|b| b.display_name.to_lowercase());
        out
    }

    pub fn get(&self, id: &str) -> BundleResult<InstalledBundle> {
        self.load()
            .installed
            .iter()
            .find(|r| r.id == id)
            .map(Record::view)
            .ok_or_else(|| format!("there's no plugin “{id}”"))
    }

    /// The bundle a connector or skill came with, if any (`server` by name, `skill` by folder).
    pub fn owner(&self, server: Option<&str>, skill: Option<&str>) -> Option<InstalledBundle> {
        self.load()
            .installed
            .iter()
            .find(|r| {
                server.is_some_and(|n| r.servers.iter().any(|p| p.name == n))
                    || skill.is_some_and(|n| r.skills.iter().any(|p| p.name == n))
            })
            .map(Record::view)
    }

    // ---- Marketplaces -----------------------------------------------------------------

    /// The marketplaces, with what each lists and what's installed or newer.
    pub fn marketplaces(&self) -> Vec<Marketplace> {
        let state = self.load();
        state
            .marketplaces
            .iter()
            .map(|m| self.market_view(m, &state))
            .collect()
    }

    fn market_dir(&self, name: &str) -> PathBuf {
        self.inner.root.join(".marketplaces").join(name)
    }

    fn market_view(&self, rec: &MarketRecord, state: &State) -> Marketplace {
        let file = MarketFile::read(&rec.file).ok();
        let dir = self.market_dir(&rec.name);
        let plugins = file
            .as_ref()
            .map(|f| {
                f.plugins
                    .iter()
                    .map(|e| self.entry_view(rec, e, &dir, state))
                    .collect()
            })
            .unwrap_or_default();
        Marketplace {
            name: rec.name.clone(),
            description: file
                .as_ref()
                .map(|f| f.description.clone())
                .unwrap_or_default(),
            owner: file.as_ref().map(|f| f.owner.clone()).unwrap_or_default(),
            source: rec.source.label(),
            url: rec.source.page(),
            plugins,
            added_at: rec.added_at,
            fetched_at: rec.fetched_at,
            problem: rec.problem.clone(),
        }
    }

    fn entry_view(
        &self,
        rec: &MarketRecord,
        e: &Entry,
        dir: &Path,
        state: &State,
    ) -> MarketplacePlugin {
        let id = format!("{}@{}", e.name, rec.name);
        let installed = state.installed.iter().find(|r| r.id == id);
        let from_url = matches!(rec.source, MarketSource::Url { .. });
        let (supported, why_not) = match &e.source {
            Source::Unsupported(why) => (false, Some(why.clone())),
            Source::Relative(_) if from_url => (
                false,
                Some(
                    "It's kept inside the marketplace, which was added by its address; add the \
                     marketplace as owner/repo to install it."
                        .into(),
                ),
            ),
            _ => (true, None),
        };
        // A plugin inside the marketplace: its own plugin.json fills in what the entry lacks.
        let own = match &e.source {
            Source::Relative(p) if !from_url => {
                read_json(&dir.join(p).join(MANIFEST)).ok().flatten()
            }
            _ => None,
        };
        let own_text = |k: &str| {
            own.as_ref()
                .and_then(|o| o.get(k))
                .and_then(Value::as_str)
                .map(str::to_owned)
        };
        let version = own_text("version").or_else(|| e.version.clone());
        let update = installed.is_some_and(|r| {
            let source = e.raw.get("source").cloned().unwrap_or(Value::Null);
            match &e.source {
                Source::Relative(p) if !from_url => {
                    let d = dir.join(p);
                    d.is_dir() && fetch::folder_hash(&d) != r.hash
                }
                _ => {
                    source != r.source
                        || (version.is_some() && r.version.is_some() && version != r.version)
                }
            }
        });
        MarketplacePlugin {
            name: e.name.clone(),
            display_name: e
                .display_name
                .clone()
                .or_else(|| own_text("displayName"))
                .unwrap_or_else(|| e.name.clone()),
            description: e
                .description
                .clone()
                .or_else(|| own_text("description"))
                .unwrap_or_default(),
            version,
            category: e.category.clone(),
            author: e.author.clone(),
            source: e.source.label(),
            supported,
            why_not,
            installed: installed.map(|r| r.version.clone().unwrap_or_default()),
            update,
        }
    }

    /// Downloads a marketplace's file (and, from GitHub, its repository, which holds the
    /// plugins kept inside it).
    async fn fetch_market(&self, source: &MarketSource) -> BundleResult<(Value, Option<PathBuf>)> {
        match source {
            MarketSource::Url { url } => {
                let bytes = self.inner.fetch.get(url, MAX_MARKET_JSON).await?;
                let v = serde_json::from_slice(&bytes)
                    .map_err(|e| format!("that address doesn't give a marketplace.json: {e}"))?;
                Ok((v, None))
            }
            MarketSource::Github { repo, reference } => {
                let url = fetch::github_zip(repo, reference.as_deref());
                let bytes = self.inner.fetch.get(&url, fetch::MAX_DOWNLOAD).await?;
                let tmp = self
                    .inner
                    .root
                    .join(".marketplaces")
                    .join(format!(".new-{}", uuid::Uuid::now_v7()));
                let top = match fetch::unzip(&bytes, &tmp) {
                    Ok(t) => t,
                    Err(e) => {
                        let _ = std::fs::remove_dir_all(&tmp);
                        return Err(e);
                    }
                };
                match read_json(&top.join(MARKETPLACE)) {
                    Ok(Some(v)) => Ok((v, Some(tmp))),
                    Ok(None) => {
                        let _ = std::fs::remove_dir_all(&tmp);
                        Err(format!(
                            "{repo} has no {MARKETPLACE}, so it isn't a plugin marketplace"
                        ))
                    }
                    Err(e) => {
                        let _ = std::fs::remove_dir_all(&tmp);
                        Err(e)
                    }
                }
            }
        }
    }

    /// Puts a downloaded GitHub marketplace in place of the saved one.
    fn keep_market_files(&self, name: &str, tmp: Option<PathBuf>) -> BundleResult<()> {
        let Some(tmp) = tmp else { return Ok(()) };
        let top = fetch::only_folder(&tmp.join("files")).unwrap_or_else(|| tmp.join("files"));
        let dest = self.market_dir(name);
        let _ = std::fs::remove_dir_all(&dest);
        let result = std::fs::rename(&top, &dest)
            .or_else(|_| fetch::copy_dir(&top, &dest).map_err(std::io::Error::other))
            .map_err(|e| format!("couldn't keep the marketplace's files: {e}"));
        let _ = std::fs::remove_dir_all(&tmp);
        result
    }

    /// Adds a marketplace (`owner/repo`, `owner/repo@ref`, a GitHub address, or the address of
    /// a `marketplace.json`). Adding one that's there already refreshes it.
    pub async fn add_marketplace(&self, input: &str) -> BundleResult<Marketplace> {
        let source = MarketSource::parse(input)?;
        let _g = self.inner.op.lock().await;
        let (v, tmp) = self.fetch_market(&source).await?;
        let cleanup = |tmp: &Option<PathBuf>| {
            if let Some(t) = tmp {
                let _ = std::fs::remove_dir_all(t);
            }
        };
        let file = match MarketFile::read(&v) {
            Ok(f) => f,
            Err(e) => {
                cleanup(&tmp);
                return Err(e);
            }
        };
        let official = matches!(&source, MarketSource::Github { repo, .. } if repo.to_ascii_lowercase().starts_with("anthropics/"));
        if format::reserved(&file.name) && !official {
            cleanup(&tmp);
            return Err(format!(
                "“{}” is the name of one of Anthropic's own marketplaces, and this one doesn't \
                 come from Anthropic's repositories",
                file.name
            ));
        }
        if file.name == FROM_FILE || file.name.starts_with('.') {
            cleanup(&tmp);
            return Err(format!(
                "Oxide can't add a marketplace called “{}”",
                file.name
            ));
        }
        let mut state = self.load();
        if let Some(other) = state
            .marketplaces
            .iter()
            .find(|m| m.name == file.name && m.source != source)
        {
            cleanup(&tmp);
            return Err(format!(
                "You already have a marketplace called “{}” (from {}). Remove it first.",
                file.name,
                other.source.label()
            ));
        }
        self.keep_market_files(&file.name, tmp)?;
        let now = now_ms();
        let rec = MarketRecord {
            name: file.name.clone(),
            source,
            added_at: now,
            fetched_at: now,
            problem: None,
            file: v,
        };
        match state.marketplaces.iter_mut().find(|m| m.name == rec.name) {
            Some(m) => {
                m.fetched_at = now;
                m.problem = None;
                m.file = rec.file.clone();
            }
            None => state.marketplaces.push(rec),
        }
        self.save(&state)?;
        tracing::info!("added the plugin marketplace {}", file.name);
        let rec = state
            .marketplaces
            .iter()
            .find(|m| m.name == file.name)
            .ok_or("the marketplace went missing")?;
        Ok(self.market_view(rec, &state))
    }

    /// Fetches a marketplace again. When it can't be reached, the saved list stays and says
    /// why.
    pub async fn refresh_marketplace(&self, name: &str) -> BundleResult<Marketplace> {
        let _g = self.inner.op.lock().await;
        self.refresh_locked(name).await
    }

    async fn refresh_locked(&self, name: &str) -> BundleResult<Marketplace> {
        let mut state = self.load();
        let source = state
            .marketplaces
            .iter()
            .find(|m| m.name == name)
            .map(|m| m.source.clone())
            .ok_or_else(|| format!("there's no marketplace “{name}”"))?;
        let fetched = self.fetch_market(&source).await;
        let fetched = fetched.and_then(|(v, tmp)| match MarketFile::read(&v) {
            Ok(f) if f.name == name => Ok((v, tmp)),
            Ok(f) => {
                if let Some(t) = &tmp {
                    let _ = std::fs::remove_dir_all(t);
                }
                Err(format!(
                    "it's now called “{}”; remove it and add it again",
                    f.name
                ))
            }
            Err(e) => {
                if let Some(t) = &tmp {
                    let _ = std::fs::remove_dir_all(t);
                }
                Err(e)
            }
        });
        let ok = match fetched {
            Ok((v, tmp)) => {
                self.keep_market_files(name, tmp)?;
                if let Some(m) = state.marketplaces.iter_mut().find(|m| m.name == name) {
                    m.file = v;
                    m.fetched_at = now_ms();
                    m.problem = None;
                }
                true
            }
            Err(e) => {
                tracing::warn!("couldn't refresh the marketplace {name}: {e}");
                if let Some(m) = state.marketplaces.iter_mut().find(|m| m.name == name) {
                    m.problem = Some(e);
                }
                false
            }
        };
        self.save(&state)?;
        let rec = state
            .marketplaces
            .iter()
            .find(|m| m.name == name)
            .ok_or("the marketplace went missing")?;
        let view = self.market_view(rec, &state);
        if !ok {
            return Err(view.problem.clone().unwrap_or_default());
        }
        Ok(view)
    }

    /// Removes a marketplace and every plugin installed from it.
    pub async fn remove_marketplace(&self, name: &str) -> BundleResult<()> {
        let _g = self.inner.op.lock().await;
        let state = self.load();
        if !state.marketplaces.iter().any(|m| m.name == name) {
            return Err(format!("there's no marketplace “{name}”"));
        }
        let ids: Vec<String> = state
            .installed
            .iter()
            .filter(|r| r.marketplace.as_deref() == Some(name))
            .map(|r| r.id.clone())
            .collect();
        for id in ids {
            self.remove_locked(&id).await?;
        }
        let mut state = self.load();
        state.marketplaces.retain(|m| m.name != name);
        self.save(&state)?;
        let _ = std::fs::remove_dir_all(self.market_dir(name));
        let _ = std::fs::remove_dir_all(self.inner.root.join(name));
        Ok(())
    }

    // ---- Previews -----------------------------------------------------------------------

    fn new_staging(&self) -> (String, PathBuf) {
        let id = uuid::Uuid::now_v7().to_string();
        let dir = self.inner.root.join(".staging").join(&id);
        (id, dir)
    }

    /// Downloads a marketplace plugin and says what installing it will do.
    pub async fn preview_marketplace_plugin(
        &self,
        marketplace: &str,
        plugin: &str,
    ) -> BundleResult<BundlePreview> {
        let state = self.load();
        let rec = state
            .marketplaces
            .iter()
            .find(|m| m.name == marketplace)
            .ok_or_else(|| format!("there's no marketplace “{marketplace}”"))?
            .clone();
        let replace = state
            .installed
            .iter()
            .find(|r| r.id == format!("{plugin}@{marketplace}"))
            .cloned();
        self.stage_entry(&rec, plugin, replace).await
    }

    async fn stage_entry(
        &self,
        rec: &MarketRecord,
        plugin: &str,
        replace: Option<Record>,
    ) -> BundleResult<BundlePreview> {
        let file = MarketFile::read(&rec.file)?;
        let entry = file
            .plugins
            .iter()
            .find(|e| e.name == plugin)
            .ok_or_else(|| format!("“{}” doesn't list “{plugin}”", rec.name))?;
        let (staging_id, dir) = self.new_staging();
        let root = match self.download_entry(rec, entry, &dir).await {
            Ok(r) => r,
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dir);
                return Err(e);
            }
        };
        let source = entry.raw.get("source").cloned().unwrap_or(Value::Null);
        self.stage(
            staging_id,
            dir,
            root,
            Some(&entry.raw),
            Some(rec.name.clone()),
            source,
            replace,
        )
        .await
    }

    /// Gets a plugin's files into `dir`; returns its root.
    async fn download_entry(
        &self,
        rec: &MarketRecord,
        entry: &Entry,
        dir: &Path,
    ) -> BundleResult<PathBuf> {
        match &entry.source {
            Source::Unsupported(why) => Err(why.clone()),
            Source::Relative(p) => {
                if matches!(rec.source, MarketSource::Url { .. }) {
                    return Err(
                        "This plugin is kept inside a marketplace that was added by its address, \
                         so it can't be downloaded. Add the marketplace as owner/repo instead."
                            .into(),
                    );
                }
                let src = self.market_dir(&rec.name).join(p);
                if !src.is_dir() {
                    return Err(format!(
                        "the marketplace has no folder “{}”; refresh it and try again",
                        path_text(p)
                    ));
                }
                let root = dir.join("files");
                fetch::copy_dir(&src, &root)?;
                Ok(root)
            }
            Source::Github {
                repo,
                reference,
                path,
            } => {
                let bytes = self
                    .inner
                    .fetch
                    .get(
                        &fetch::github_zip(repo, reference.as_deref()),
                        fetch::MAX_DOWNLOAD,
                    )
                    .await?;
                let top = fetch::unzip(&bytes, dir)?;
                let root = match path {
                    Some(p) => top.join(p),
                    None => top,
                };
                if root.is_dir() {
                    Ok(root)
                } else {
                    Err(format!(
                        "{repo} has no folder “{}”",
                        path_text(path.as_deref().unwrap_or(Path::new("")))
                    ))
                }
            }
            Source::Archive { url, sha256 } => {
                let bytes = self.inner.fetch.get(url, fetch::MAX_DOWNLOAD).await?;
                if let Some(want) = sha256
                    && fetch::sha256_hex(&bytes) != *want
                {
                    return Err(
                        "the downloaded zip doesn't match the checksum the marketplace gives \
                         (sha256), so Oxide didn't use it"
                            .into(),
                    );
                }
                let top = fetch::unzip(&bytes, dir)?;
                Ok(plugin_root_in(&top))
            }
        }
    }

    /// Checks for a newer version of an installed plugin (fetching its marketplace first).
    /// The preview's `unchanged` says when there's nothing new.
    pub async fn preview_update(&self, id: &str) -> BundleResult<BundlePreview> {
        let rec = self
            .load()
            .installed
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| format!("there's no plugin “{id}”"))?;
        let Some(market) = rec.marketplace.clone() else {
            return Err(
                "It was installed from a file: drop the newer file on the Plugins page.".into(),
            );
        };
        {
            let _g = self.inner.op.lock().await;
            self.refresh_locked(&market).await?;
        }
        let state = self.load();
        let mrec = state
            .marketplaces
            .iter()
            .find(|m| m.name == market)
            .ok_or_else(|| format!("the marketplace “{market}” is gone"))?
            .clone();
        let name = rec.name.clone();
        self.stage_entry(&mrec, &name, Some(rec)).await
    }

    /// The installed plugin again, to change its settings (nothing is downloaded).
    pub async fn preview_installed(&self, id: &str) -> BundleResult<BundlePreview> {
        let state = self.load();
        let rec = state
            .installed
            .iter()
            .find(|r| r.id == id)
            .ok_or_else(|| format!("there's no plugin “{id}”"))?
            .clone();
        let path = PathBuf::from(&rec.path);
        if !path.is_dir() {
            return Err("Its files are missing; remove it and install it again.".into());
        }
        let entry = rec.marketplace.as_ref().and_then(|m| {
            let mrec = state.marketplaces.iter().find(|x| &x.name == m)?;
            MarketFile::read(&mrec.file)
                .ok()?
                .plugins
                .into_iter()
                .find(|e| e.name == rec.name)
                .map(|e| e.raw)
        });
        let (staging_id, dir) = self.new_staging();
        let root = dir.join("files");
        if let Err(e) = fetch::copy_dir(&path, &root) {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(e);
        }
        let source = rec.source.clone();
        let marketplace = rec.marketplace.clone();
        self.stage(
            staging_id,
            dir,
            root,
            entry.as_ref(),
            marketplace,
            source,
            Some(rec),
        )
        .await
    }

    /// A zip or folder holding `.claude-plugin/plugin.json` (at its top or one folder down).
    /// `None` when it isn't a plugin bundle (the caller tries it as a skill).
    pub async fn preview_file(&self, path: &Path) -> BundleResult<Option<BundlePreview>> {
        let (staging_id, dir) = self.new_staging();
        let root = if path.is_dir() {
            let root = plugin_root_in(path);
            if !root.join(MANIFEST).is_file() {
                return Ok(None);
            }
            let files = dir.join("files");
            if let Err(e) = fetch::copy_dir(&root, &files) {
                let _ = std::fs::remove_dir_all(&dir);
                return Err(e);
            }
            files
        } else {
            let lower = path.to_string_lossy().to_ascii_lowercase();
            if !lower.ends_with(".zip") {
                return Ok(None);
            }
            let bytes = std::fs::read(path).map_err(|e| format!("couldn't read the file: {e}"))?;
            let top = match fetch::unzip(&bytes, &dir) {
                Ok(t) => t,
                Err(e) => {
                    let _ = std::fs::remove_dir_all(&dir);
                    return Err(e);
                }
            };
            let root = plugin_root_in(&top);
            if !root.join(MANIFEST).is_file() {
                let _ = std::fs::remove_dir_all(&dir);
                return Ok(None);
            }
            root
        };
        let own = match read_json(&root.join(MANIFEST)) {
            Ok(v) => v,
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dir);
                return Err(e);
            }
        };
        let name = own
            .as_ref()
            .and_then(|o| o.get("name"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let replace = self
            .load()
            .installed
            .into_iter()
            .find(|r| r.id == format!("{name}@{FROM_FILE}"));
        self.stage(staging_id, dir, root, None, None, Value::Null, replace)
            .await
            .map(Some)
    }

    /// Reads a downloaded plugin and works out what installing it does.
    #[allow(clippy::too_many_arguments)]
    async fn stage(
        &self,
        staging_id: String,
        dir: PathBuf,
        root: PathBuf,
        entry: Option<&Value>,
        marketplace: Option<String>,
        source: Value,
        replace: Option<Record>,
    ) -> BundleResult<BundlePreview> {
        let built = self
            .plan(&root, entry, marketplace.as_deref(), replace.as_ref())
            .await;
        let (mut preview, comps, server_names) = match built {
            Ok(b) => b,
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dir);
                return Err(e);
            }
        };
        preview.staging_id = staging_id.clone();
        if let Some(r) = &replace {
            preview.unchanged = fetch::folder_hash(&root) == r.hash;
        }
        lock(&self.inner.staged).insert(
            staging_id,
            Staged {
                preview: preview.clone(),
                dir,
                root,
                comps,
                source,
                server_names,
                replace,
            },
        );
        Ok(preview)
    }

    async fn plan(
        &self,
        root: &Path,
        entry: Option<&Value>,
        marketplace: Option<&str>,
        replace: Option<&Record>,
    ) -> BundleResult<(BundlePreview, Components, BTreeMap<String, String>)> {
        let own = read_json(&root.join(MANIFEST))?;
        let dir_name = path_name(root);
        let manifest = Manifest::merged(own.as_ref(), entry, &dir_name)?;
        let name = manifest.name.clone();
        if !format::valid_name(&name) {
            return Err(format!(
                "the plugin's name “{name}” may use only letters, digits, “.”, “_” and “-”"
            ));
        }
        let market = marketplace.unwrap_or(FROM_FILE);
        let id = format!("{name}@{market}");
        let comps = Components::read(root, &manifest)?;

        // Options, with what was saved last time.
        let mut fields = manifest.user_config.clone();
        let mut saved_secrets: Vec<String> = Vec::new();
        if let Some(r) = replace {
            for p in &r.servers {
                saved_secrets.extend(self.inner.mcp.saved_secrets(&p.name).await);
            }
        }
        for f in &mut fields {
            if f.sensitive {
                f.saved = saved_secrets.contains(&format::secret_key(&f.key));
            } else {
                f.value = replace
                    .and_then(|r| r.fields.iter().find(|o| o.key == f.key))
                    .and_then(|o| o.value.clone());
            }
        }
        let values: BTreeMap<String, String> = fields
            .iter()
            .filter_map(|f| f.value.clone().map(|v| (f.key.clone(), v)))
            .collect();

        // Servers, with the names they'll have and the commands they'll run.
        let dest = self.inner.root.join(market).join(&name);
        let subst = Subst {
            root: path_text(&dest),
            data: path_text(&self.data_dir(&id)),
            fields: &fields,
            values: &values,
        };
        let server_names = self.server_names(&name, comps.servers.keys(), replace);
        let mut servers = Vec::new();
        let mut unused = comps.unused.clone();
        let mut warnings = comps.warnings.clone();
        for (orig, raw) in &comps.servers {
            let oxide_name = server_names
                .get(orig)
                .cloned()
                .unwrap_or_else(|| orig.clone());
            match format::server_config(&oxide_name, raw, &subst) {
                Ok((cfg, w)) => {
                    warnings.extend(w);
                    servers.push(BundleServer {
                        name: oxide_name,
                        original: orig.clone(),
                        local: cfg.transport == McpTransport::Stdio,
                        command: shown(&cfg),
                        env: cfg.env.keys().cloned().collect(),
                    });
                }
                Err(e) => unused.push(format!("Connector “{orig}”: {e}")),
            }
        }
        if comps.skills.is_empty() && servers.is_empty() {
            return Err(
                "There's nothing in this plugin that Oxide can use: it has no skills and no MCP \
                 servers."
                    .into(),
            );
        }
        let preview = BundlePreview {
            staging_id: String::new(),
            id,
            display_name: manifest
                .display_name
                .clone()
                .unwrap_or_else(|| name.clone()),
            name,
            version: manifest.version.clone(),
            description: manifest.description.clone().unwrap_or_default(),
            author: manifest.author.clone(),
            homepage: manifest.homepage.clone(),
            marketplace: marketplace.map(str::to_owned),
            skills: comps.skills.iter().map(|s| s.name.clone()).collect(),
            servers,
            unused,
            warnings,
            fields,
            installed_version: replace.map(|r| r.version.clone().unwrap_or_default()),
            unchanged: false,
        };
        Ok((preview, comps, server_names))
    }

    /// `${CLAUDE_PLUGIN_DATA}`: kept across updates, removed with the plugin.
    fn data_dir(&self, id: &str) -> PathBuf {
        self.inner.root.join(".data").join(id_folder(id))
    }

    /// Names for a plugin's servers in Oxide: their own when free, else `<plugin>-<server>`.
    /// An update keeps the names it had.
    fn server_names<'a>(
        &self,
        plugin: &str,
        originals: impl Iterator<Item = &'a String>,
        replace: Option<&Record>,
    ) -> BTreeMap<String, String> {
        let cfg = self.inner.mcp.config_snapshot();
        let ours: Vec<&str> = replace
            .map(|r| r.servers.iter().map(|p| p.name.as_str()).collect())
            .unwrap_or_default();
        let mut taken: Vec<String> = Vec::new();
        let mut out = BTreeMap::new();
        let free = |n: &str, taken: &[String]| {
            !n.is_empty()
                && n.chars().count() <= 64
                && !n.contains('/')
                && !taken.iter().any(|t| t == n)
                && (ours.contains(&n) || (cfg.server(n).is_none() && !cfg.is_extension(n)))
        };
        for orig in originals {
            if let Some(p) = replace.and_then(|r| r.servers.iter().find(|p| &p.original == orig)) {
                taken.push(p.name.clone());
                out.insert(orig.clone(), p.name.clone());
                continue;
            }
            let base: String = orig.replace('/', "-").chars().take(48).collect();
            let mut pick = None;
            for c in [base.clone(), format!("{plugin}-{base}")] {
                if free(&c, &taken) {
                    pick = Some(c);
                    break;
                }
            }
            let name = pick.unwrap_or_else(|| {
                (2..)
                    .map(|i| format!("{plugin}-{base}-{i}"))
                    .find(|c| free(c, &taken))
                    .unwrap_or_else(|| format!("{plugin}-{base}"))
            });
            taken.push(name.clone());
            out.insert(orig.clone(), name);
        }
        out
    }

    /// Drops a preview the user cancelled.
    pub fn discard(&self, staging_id: &str) {
        if let Some(s) = lock(&self.inner.staged).remove(staging_id) {
            let _ = std::fs::remove_dir_all(&s.dir);
        }
    }

    // ---- Install, switch, remove ---------------------------------------------------------

    /// Installs a previewed plugin (or replaces the installed one: an update or new settings).
    pub async fn install(&self, req: &BundleInstall) -> BundleResult<InstalledBundle> {
        // A value that's missing or wrong keeps the preview, so the form can be fixed.
        {
            let staged = lock(&self.inner.staged);
            let st = staged
                .get(&req.staging_id)
                .ok_or("This preview has expired; open the plugin again.")?;
            check_values(&st.preview.fields, &req.values)?;
        }
        let staged = lock(&self.inner.staged)
            .remove(&req.staging_id)
            .ok_or("This preview has expired; open the plugin again.")?;
        let _g = self.inner.op.lock().await;
        let result = self.install_locked(&staged, req).await;
        let _ = std::fs::remove_dir_all(&staged.dir);
        result
    }

    async fn install_locked(
        &self,
        st: &Staged,
        req: &BundleInstall,
    ) -> BundleResult<InstalledBundle> {
        let p = &st.preview;
        let market = p
            .marketplace
            .clone()
            .unwrap_or_else(|| FROM_FILE.to_owned());
        let dest = self.inner.root.join(&market).join(&p.name);

        // The files, in place of the old ones.
        let tmp = self
            .inner
            .root
            .join(&market)
            .join(format!(".{}.new", p.name));
        let _ = std::fs::remove_dir_all(&tmp);
        fetch::copy_dir(&st.root, &tmp)?;
        let hash = fetch::folder_hash(&tmp);
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::rename(&tmp, &dest)
            .map_err(|e| format!("couldn't put the plugin in place: {e}"))?;
        let data = self.data_dir(&p.id);
        let _ = std::fs::create_dir_all(&data);

        let mut fields = p.fields.clone();
        let mut values = BTreeMap::new();
        let mut secrets = BTreeMap::new();
        for f in &mut fields {
            let v = req
                .values
                .get(&f.key)
                .map(|v| v.trim().to_owned())
                .unwrap_or_default();
            if f.sensitive {
                f.value = None;
                if !v.is_empty() {
                    f.saved = true;
                    secrets.insert(format::secret_key(&f.key), v);
                }
            } else {
                f.value = (!v.is_empty()).then(|| v.clone());
                if !v.is_empty() {
                    values.insert(f.key.clone(), v);
                }
            }
        }
        let subst = Subst {
            root: path_text(&dest),
            data: path_text(&data),
            fields: &fields,
            values: &values,
        };
        let enabled = st.replace.as_ref().is_none_or(|r| r.enabled);
        let mut unused = p.unused.clone();
        let skills = &self.inner.skills;

        // Skills: the old copies go; the new ones keep their switches.
        let mut flags: BTreeMap<String, (bool, bool)> = BTreeMap::new();
        let old_skills = st
            .replace
            .as_ref()
            .map(|r| r.skills.clone())
            .unwrap_or_default();
        let listed = skills.list();
        for part in &old_skills {
            if let Some(s) = listed.iter().find(|s| s.folder == part.name) {
                flags.insert(part.original.clone(), (s.enabled, s.always));
            }
            if skills.has_folder(&part.name)
                && let Err(e) = skills.remove(&part.name)
            {
                tracing::warn!("couldn't remove the old skill {}: {e}", part.name);
            }
        }
        let origin = format!("plugin:{}", p.id);
        let mut skill_parts = Vec::new();
        for s in &st.comps.skills {
            let original = path_text(&s.dir);
            let reuse = old_skills
                .iter()
                .find(|o| o.original == original)
                .map(|o| o.name.clone())
                .filter(|n| !skills.has_folder(n));
            let folder = reuse.unwrap_or_else(|| unique_folder(skills, &p.name, &s.name));
            let fill = |t: &str| subst.fill(t, Fill::Skill);
            match skills.add_from_bundle(&dest.join(&s.dir), &folder, &origin, &fill) {
                Ok(added) => {
                    let (on, always) = flags.get(&original).copied().unwrap_or((true, false));
                    if !(on && enabled) {
                        let _ = skills.set_enabled(&added.folder, false);
                    }
                    if always {
                        let _ = skills.set_always(&added.folder, true);
                    }
                    skill_parts.push(Part {
                        name: added.folder,
                        original,
                    });
                }
                Err(e) => unused.push(format!("Skill “{}” couldn't be added: {e}", s.name)),
            }
        }

        // Servers: saved under their names (an update keeps them), old ones that are gone
        // are removed.
        let mcp = &self.inner.mcp;
        let snapshot = mcp.config_snapshot();
        let old_servers = st
            .replace
            .as_ref()
            .map(|r| r.servers.clone())
            .unwrap_or_default();
        let mut server_parts = Vec::new();
        for (orig, raw) in &st.comps.servers {
            let Some(name) = st.server_names.get(orig) else {
                continue;
            };
            let Ok((mut cfg, _)) = format::server_config(name, raw, &subst) else {
                continue;
            };
            let old = old_servers.iter().find(|o| &o.original == orig);
            let was_on = old
                .and_then(|o| snapshot.server(&o.name))
                .and_then(Result::ok)
                .is_none_or(|c| c.enabled);
            cfg.enabled = enabled && was_on;
            let its: BTreeMap<String, String> = oxide_mcp::registry::secret_keys(&cfg)
                .into_iter()
                .filter_map(|k| secrets.get(&k).map(|v| (k, v.clone())))
                .collect();
            let replace = old
                .map(|o| o.name.clone())
                .filter(|n| snapshot.server(n).is_some());
            match mcp.save_bundle_server(&cfg, &its, replace, req.start).await {
                Ok(()) => server_parts.push(Part {
                    name: name.clone(),
                    original: orig.clone(),
                }),
                Err(e) => unused.push(format!("Connector “{orig}” couldn't be added: {e}")),
            }
        }
        for o in &old_servers {
            if !server_parts.iter().any(|p| p.name == o.name)
                && mcp.config_snapshot().server(&o.name).is_some()
                && let Err(e) = mcp.remove_server(&o.name).await
            {
                tracing::warn!("couldn't remove the old connector {}: {e}", o.name);
            }
        }

        let now = now_ms();
        let record = Record {
            id: p.id.clone(),
            name: p.name.clone(),
            display_name: p.display_name.clone(),
            version: p.version.clone(),
            description: p.description.clone(),
            author: p.author.clone(),
            homepage: p.homepage.clone(),
            marketplace: p.marketplace.clone(),
            enabled,
            skills: skill_parts,
            servers: server_parts,
            unused,
            fields,
            source: st.source.clone(),
            hash,
            path: dest.to_string_lossy().into_owned(),
            installed_at: st.replace.as_ref().map_or(now, |r| r.installed_at),
            updated_at: now,
        };
        let mut state = self.load();
        state.installed.retain(|r| r.id != record.id);
        state.installed.push(record.clone());
        self.save(&state)?;
        tracing::info!(
            "installed the plugin {} ({} skills, {} connectors)",
            record.id,
            record.skills.len(),
            record.servers.len()
        );
        Ok(record.view())
    }

    /// Turns a plugin's skills and servers on or off together.
    pub async fn set_enabled(&self, id: &str, enabled: bool) -> BundleResult<()> {
        let _g = self.inner.op.lock().await;
        let mut state = self.load();
        let rec = state
            .installed
            .iter_mut()
            .find(|r| r.id == id)
            .ok_or_else(|| format!("there's no plugin “{id}”"))?;
        rec.enabled = enabled;
        for s in &rec.skills {
            if self.inner.skills.has_folder(&s.name) {
                self.inner.skills.set_enabled(&s.name, enabled)?;
            }
        }
        let cfg = self.inner.mcp.config_snapshot();
        for s in &rec.servers {
            if cfg.server(&s.name).is_some() {
                self.inner
                    .mcp
                    .set_enabled(&s.name, enabled)
                    .await
                    .map_err(|e| e.to_string())?;
            }
        }
        self.save(&state)
    }

    /// Removes a plugin: its skills, its servers (and their saved secrets), its files and its
    /// data folder.
    pub async fn remove(&self, id: &str) -> BundleResult<()> {
        let _g = self.inner.op.lock().await;
        self.remove_locked(id).await
    }

    async fn remove_locked(&self, id: &str) -> BundleResult<()> {
        let mut state = self.load();
        let rec = state
            .installed
            .iter()
            .find(|r| r.id == id)
            .cloned()
            .ok_or_else(|| format!("there's no plugin “{id}”"))?;
        for s in &rec.skills {
            if self.inner.skills.has_folder(&s.name) {
                self.inner.skills.remove(&s.name)?;
            }
        }
        for s in &rec.servers {
            if self.inner.mcp.config_snapshot().server(&s.name).is_some() {
                self.inner
                    .mcp
                    .remove_server(&s.name)
                    .await
                    .map_err(|e| e.to_string())?;
            }
        }
        let path = PathBuf::from(&rec.path);
        if path.starts_with(&self.inner.root) {
            let _ = std::fs::remove_dir_all(&path);
        }
        let _ = std::fs::remove_dir_all(self.data_dir(id));
        state.installed.retain(|r| r.id != id);
        self.save(&state)?;
        tracing::info!("removed the plugin {id}");
        Ok(())
    }
}

/// The plugin's root in an unpacked zip or a folder: the top, or the only folder inside it
/// when the top holds none of a plugin's parts.
fn plugin_root_in(top: &Path) -> PathBuf {
    let looks = |d: &Path| {
        d.join(".claude-plugin").is_dir()
            || d.join("skills").is_dir()
            || d.join(".mcp.json").is_file()
            || d.join("SKILL.md").is_file()
    };
    if looks(top) {
        return top.to_path_buf();
    }
    match fetch::only_folder(top) {
        Some(one) if looks(&one) => one,
        _ => top.to_path_buf(),
    }
}

/// A free folder name for a plugin's skill: the skill's own slug, else `<plugin>-<slug>`.
fn unique_folder(skills: &Skills, plugin: &str, name: &str) -> String {
    let slug = skill_slug(name);
    let slug = if slug.is_empty() {
        "skill".to_owned()
    } else {
        slug
    };
    let first = [slug.clone(), format!("{plugin}-{slug}")];
    first
        .into_iter()
        .chain((2..).map(|i| format!("{plugin}-{slug}-{i}")))
        .find(|c| !skills.has_folder(c) && !skills.root().join(c).exists())
        .unwrap_or(slug)
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
