//! Reading Claude Code's public plugin format (Phase 28c): `.claude-plugin/plugin.json`, the
//! standard layout (`skills/`, `.mcp.json`, …), `userConfig`, and marketplaces
//! (`.claude-plugin/marketplace.json`). Only the format is read; none of Claude Code's code is
//! used. Errors are written for users.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

use oxide_core::{BundleField, BundleFieldKind, McpServerConfig, McpTransport};
use serde_json::{Map, Value};

use crate::skills::{SKILL_FILE, parse_skill_md};

/// The manifest's place inside a plugin.
pub const MANIFEST: &str = ".claude-plugin/plugin.json";
/// A marketplace's file inside its repository.
pub const MARKETPLACE: &str = ".claude-plugin/marketplace.json";

/// Plugin and marketplace names: letters, digits, `.`, `_` and `-`, starting with a letter
/// or digit, no `..` (the rule both formats share).
pub fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && name.len() <= 128
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// A path the manifest names, relative to the plugin's root: it must start with `./` (or be
/// `.` where `allow_root`), use `/`, and stay inside the plugin.
pub fn component_path(raw: &str, allow_root: bool) -> Result<PathBuf, String> {
    let bad = |why: &str| Err(format!("“{raw}” {why}"));
    if allow_root && (raw == "." || raw == "./") {
        return Ok(PathBuf::new());
    }
    let Some(rest) = raw.strip_prefix("./") else {
        return bad("must start with ./");
    };
    if rest.contains('\\') {
        return bad("must use / between folders");
    }
    relative(rest).ok_or_else(|| format!("“{raw}” leads outside the plugin"))
}

/// A `/`-separated relative path with no `..`, absolute parts or drive letters.
pub fn relative(rest: &str) -> Option<PathBuf> {
    if rest.starts_with('/') || rest.contains(':') {
        return None;
    }
    let mut out = PathBuf::new();
    for c in Path::new(rest.trim_end_matches('/')).components() {
        match c {
            Component::Normal(p) => out.push(p),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

fn text(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// `author` is an object with a `name` (some write a plain string).
fn author(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::String(s)) => text(Some(&Value::String(s.clone()))),
        Some(Value::Object(o)) => text(o.get("name")),
        _ => None,
    }
}

/// One path or a list of paths.
fn paths(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    }
}

/// A plugin's manifest, merged with its marketplace entry where that applies.
#[derive(Debug, Clone, Default)]
pub struct Manifest {
    pub name: String,
    pub display_name: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
    pub author: Option<String>,
    pub homepage: Option<String>,
    /// Extra skill folders (added to `skills/`).
    pub skills: Vec<String>,
    /// `mcpServers` as written: paths, inline maps, or a list of both.
    pub mcp_servers: Option<Value>,
    pub user_config: Vec<BundleField>,
    /// The whole object, for the parts Oxide doesn't use.
    pub raw: Map<String, Value>,
}

/// Component keys a marketplace entry may add to a plugin's own manifest (`strict`).
const ENTRY_COMPONENTS: [&str; 6] = [
    "commands",
    "agents",
    "skills",
    "hooks",
    "outputStyles",
    "themes",
];

impl Manifest {
    /// Reads a manifest object (`plugin.json`, or a marketplace entry standing in for one).
    pub fn read(v: &Value, fallback_name: &str) -> Result<Self, String> {
        let Value::Object(o) = v else {
            return Err("plugin.json must be a JSON object".into());
        };
        let name = text(o.get("name")).unwrap_or_else(|| fallback_name.to_owned());
        let mut user_config = Vec::new();
        if let Some(uc) = o.get("userConfig") {
            let Value::Object(m) = uc else {
                return Err("userConfig must be an object".into());
            };
            for (k, v) in m {
                user_config.push(field(k, v)?);
            }
        }
        Ok(Self {
            name,
            display_name: text(o.get("displayName")),
            version: text(o.get("version")),
            description: text(o.get("description")),
            author: author(o.get("author")),
            homepage: text(o.get("homepage")).or_else(|| text(o.get("repository"))),
            skills: paths(o.get("skills")),
            mcp_servers: o.get("mcpServers").cloned(),
            user_config,
            raw: o.clone(),
        })
    }

    /// The manifest a marketplace plugin installs with: its own `plugin.json` when it has
    /// one (the entry's display fields win, and with `strict` the entry's components are
    /// added), else the entry itself.
    pub fn merged(
        own: Option<&Value>,
        entry: Option<&Value>,
        dir_name: &str,
    ) -> Result<Self, String> {
        let entry_obj = entry.and_then(Value::as_object);
        let entry_name = entry_obj.and_then(|o| text(o.get("name")));
        let fallback = entry_name.clone().unwrap_or_else(|| dir_name.to_owned());
        let Some(own) = own else {
            return match entry {
                Some(e) => Self::read(e, &fallback),
                None => Ok(Self {
                    name: fallback,
                    ..Self::default()
                }),
            };
        };
        let mut m = Self::read(own, &fallback)?;
        let Some(e) = entry_obj else { return Ok(m) };
        let strict = e.get("strict").and_then(Value::as_bool).unwrap_or(true);
        let adds: Vec<&str> = ENTRY_COMPONENTS
            .into_iter()
            .filter(|k| e.contains_key(*k))
            .collect();
        if !strict && !adds.is_empty() {
            return Err(format!(
                "the plugin has conflicting manifests: both its plugin.json and its marketplace \
                 entry name components ({})",
                adds.join(", ")
            ));
        }
        m.skills.extend(paths(e.get("skills")));
        for k in adds.iter().filter(|k| **k != "skills") {
            if let Some(v) = e.get(*k) {
                m.raw.insert(format!("entry:{k}"), v.clone());
            }
        }
        // The entry's display fields win; the manifest's version wins.
        if let Some(n) = entry_name {
            m.name = n;
        }
        m.display_name = text(e.get("displayName")).or(m.display_name);
        m.description = text(e.get("description")).or(m.description);
        m.author = author(e.get("author")).or(m.author);
        m.homepage = text(e.get("homepage")).or(m.homepage);
        if m.version.is_none() {
            m.version = text(e.get("version"));
        }
        Ok(m)
    }
}

/// One `userConfig` option.
fn field(key: &str, v: &Value) -> Result<BundleField, String> {
    let ok_key = key
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if !ok_key {
        return Err(format!(
            "userConfig key “{key}” must be letters, digits and _ and not start with a digit"
        ));
    }
    let Value::Object(o) = v else {
        return Err(format!("userConfig.{key} must be an object"));
    };
    let kind = match o.get("type").and_then(Value::as_str) {
        Some("string") => BundleFieldKind::String,
        Some("number") => BundleFieldKind::Number,
        Some("boolean") => BundleFieldKind::Boolean,
        Some("directory") => BundleFieldKind::Directory,
        Some("file") => BundleFieldKind::File,
        Some(other) => return Err(format!("userConfig.{key} has an unknown type “{other}”")),
        None => return Err(format!("userConfig.{key} needs a type")),
    };
    let default = match o.get("default") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Array(a)) => Some(
            a.iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        Some(other) => Some(other.to_string()),
    };
    Ok(BundleField {
        key: key.to_owned(),
        title: text(o.get("title")).unwrap_or_else(|| key.to_owned()),
        description: text(o.get("description")).unwrap_or_default(),
        kind,
        required: o.get("required").and_then(Value::as_bool).unwrap_or(false),
        sensitive: o.get("sensitive").and_then(Value::as_bool).unwrap_or(false),
        default,
        options: o
            .get("options")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default(),
        multiple: o.get("multiple").and_then(Value::as_bool).unwrap_or(false),
        min: o.get("min").and_then(Value::as_f64),
        max: o.get("max").and_then(Value::as_f64),
        value: None,
        saved: false,
    })
}

/// A skill a plugin brings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SkillDir {
    /// From its `SKILL.md` (else the folder's name).
    pub name: String,
    /// Relative to the plugin's root (empty for a plugin that is one skill).
    pub dir: PathBuf,
}

/// What a plugin holds, read from its folder and manifest.
#[derive(Debug, Clone, Default)]
pub struct Components {
    pub skills: Vec<SkillDir>,
    /// Server entries by their name in the plugin, before substitution.
    pub servers: BTreeMap<String, Value>,
    /// Parts Oxide has no equivalent for, in words.
    pub unused: Vec<String>,
    pub warnings: Vec<String>,
}

fn skill_in(root: &Path, dir: &Path) -> Option<SkillDir> {
    let text = std::fs::read_to_string(root.join(dir).join(SKILL_FILE)).ok()?;
    let (front, _) = parse_skill_md(&text);
    let name = front
        .name
        .filter(|n| !n.trim().is_empty())
        .or_else(|| dir.file_name().map(|n| n.to_string_lossy().into_owned()))
        .unwrap_or_else(|| "skill".into());
    Some(SkillDir {
        name,
        dir: dir.to_path_buf(),
    })
}

/// The skills in a skills folder: the folder itself when it holds a `SKILL.md`, else each
/// subfolder that does.
fn skills_under(root: &Path, dir: &Path, out: &mut Vec<SkillDir>) {
    if let Some(s) = skill_in(root, dir) {
        out.push(s);
        return;
    }
    let Ok(rd) = std::fs::read_dir(root.join(dir)) else {
        return;
    };
    let mut subs: Vec<String> = rd
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| !n.starts_with('.'))
        .collect();
    subs.sort();
    for n in subs {
        if let Some(s) = skill_in(root, &dir.join(&n)) {
            out.push(s);
        }
    }
}

/// The servers in an MCP config file: `{"mcpServers": {...}}` or the map itself.
fn servers_in(v: &Value) -> Option<&Map<String, Value>> {
    let o = v.as_object()?;
    match o.get("mcpServers") {
        Some(Value::Object(m)) => Some(m),
        _ if o.values().all(Value::is_object) => Some(o),
        _ => None,
    }
}

fn read_json(path: &Path) -> Result<Value, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("couldn't read it: {e}"))?;
    serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(&text))
        .map_err(|e| format!("it isn't valid JSON: {e}"))
}

impl Components {
    pub fn read(root: &Path, m: &Manifest) -> Result<Self, String> {
        let mut c = Self::default();
        // Skills: skills/ plus the folders the manifest adds; a plugin that is one skill.
        let mut seen = Vec::new();
        if root.join("skills").is_dir() {
            skills_under(root, Path::new("skills"), &mut c.skills);
        }
        for p in &m.skills {
            let rel = component_path(p, true).map_err(|e| format!("skills: {e}"))?;
            if !root.join(&rel).is_dir() {
                return Err(format!("skills: “{p}” isn't a folder in the plugin"));
            }
            skills_under(root, &rel, &mut c.skills);
        }
        if c.skills.is_empty()
            && m.skills.is_empty()
            && let Some(s) = skill_in(root, Path::new(""))
        {
            c.skills.push(s);
        }
        c.skills.retain(|s| {
            let new = !seen.contains(&s.dir);
            seen.push(s.dir.clone());
            new
        });

        // Servers: .mcp.json first, then what mcpServers declares (later names replace).
        let mcp = root.join(".mcp.json");
        if mcp.is_file() {
            let v = read_json(&mcp).map_err(|e| format!(".mcp.json: {e}"))?;
            match servers_in(&v) {
                Some(map) => c.servers.extend(map.clone()),
                None => return Err(".mcp.json has no servers in it".into()),
            }
        }
        let declared = match &m.mcp_servers {
            None => Vec::new(),
            Some(Value::Array(a)) => a.clone(),
            Some(other) => vec![other.clone()],
        };
        for d in declared {
            match d {
                Value::Object(map) => c.servers.extend(map),
                Value::String(p) => {
                    let lower = p.to_ascii_lowercase();
                    if lower.ends_with(".mcpb") || lower.ends_with(".dxt") {
                        c.unused.push(format!(
                            "MCP bundle ({p}): install it on its own with Add → Upload a file"
                        ));
                        continue;
                    }
                    let rel = component_path(&p, false).map_err(|e| format!("mcpServers: {e}"))?;
                    let v = read_json(&root.join(&rel)).map_err(|e| format!("{p}: {e}"))?;
                    let map = servers_in(&v).ok_or_else(|| format!("{p} has no servers in it"))?;
                    c.servers.extend(map.clone());
                }
                _ => return Err("mcpServers must be a path, an object or a list".into()),
            }
        }

        // Everything else is listed, not run.
        let has = |p: &str| root.join(p).exists();
        let key = |k: &str| m.raw.contains_key(k) || m.raw.contains_key(&format!("entry:{k}"));
        let mut unused = |cond: bool, what: &str| {
            if cond {
                c.unused.push(what.to_owned());
            }
        };
        unused(has("commands") || key("commands"), "Slash commands");
        unused(has("agents") || key("agents"), "Agents");
        unused(has("hooks/hooks.json") || key("hooks"), "Hooks");
        unused(
            has(".lsp.json") || key("lspServers"),
            "Language servers (LSP)",
        );
        unused(has("output-styles") || key("outputStyles"), "Output styles");
        unused(has("workflows") || key("workflows"), "Workflows");
        let experimental = m.raw.get("experimental").and_then(Value::as_object);
        unused(
            has("themes")
                || key("themes")
                || experimental.is_some_and(|e| e.contains_key("themes")),
            "Themes",
        );
        unused(
            has("monitors/monitors.json")
                || key("monitors")
                || experimental.is_some_and(|e| e.contains_key("monitors")),
            "Monitors",
        );
        unused(has("bin"), "Programs in bin/ (added to Claude Code's PATH)");
        unused(key("channels"), "Message channels");
        if let Some(deps) = m.raw.get("dependencies").and_then(Value::as_array)
            && !deps.is_empty()
        {
            let names: Vec<String> = deps
                .iter()
                .filter_map(|d| match d {
                    Value::String(s) => Some(s.clone()),
                    Value::Object(o) => text(o.get("name")),
                    _ => None,
                })
                .collect();
            c.warnings.push(format!(
                "It expects these plugins too: {}. Oxide doesn't install them for you.",
                names.join(", ")
            ));
        }
        Ok(c)
    }
}

/// Fills in `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}` and `${user_config.KEY}`.
/// Sensitive options become `${oxide-secret:…}` placeholders when they have a value
/// (`saved`), else nothing.
pub struct Subst<'a> {
    pub root: String,
    pub data: String,
    pub fields: &'a [BundleField],
    /// Non-sensitive values by key (lists one per line).
    pub values: &'a BTreeMap<String, String>,
}

/// Where a substituted text goes: a server's config, or a skill the model reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fill {
    Server,
    Skill,
}

/// The keychain key Oxide keeps a sensitive option under (per server).
pub fn secret_key(key: &str) -> String {
    format!("user_config.{key}")
}

impl Subst<'_> {
    fn value(&self, key: &str, into: Fill) -> Option<String> {
        let f = self.fields.iter().find(|f| f.key == key)?;
        // A secret that was never given is left empty (a placeholder would stop the server).
        if f.sensitive && !f.saved {
            return Some(match into {
                Fill::Server => String::new(),
                Fill::Skill => format!("[{} isn't set]", f.title),
            });
        }
        if f.sensitive {
            return Some(match into {
                Fill::Server => oxide_mcp::registry::secret_placeholder(&secret_key(key)),
                Fill::Skill => format!("[{} is kept secret]", f.title),
            });
        }
        let v = self
            .values
            .get(key)
            .filter(|v| !v.trim().is_empty())
            .cloned()
            .or_else(|| f.default.clone())
            .unwrap_or_default();
        // A list goes into one argument as Claude Code joins it: with commas.
        Some(if f.multiple {
            v.lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join(",")
        } else {
            v
        })
    }

    pub fn fill(&self, text: &str, into: Fill) -> String {
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        while let Some(i) = rest.find("${") {
            out.push_str(&rest[..i]);
            let after = &rest[i + 2..];
            let Some(end) = after.find('}') else {
                out.push_str(&rest[i..]);
                return out;
            };
            let name = &after[..end];
            let replaced = match name {
                "CLAUDE_PLUGIN_ROOT" => Some(self.root.clone()),
                "CLAUDE_PLUGIN_DATA" => Some(self.data.clone()),
                _ => name
                    .strip_prefix("user_config.")
                    .and_then(|k| self.value(k, into)),
            };
            match replaced {
                Some(v) => out.push_str(&v),
                None => out.push_str(&rest[i..i + 2 + end + 1]),
            }
            rest = &after[end + 1..];
        }
        out.push_str(rest);
        out
    }

    /// Every string in a JSON value, filled.
    pub fn fill_json(&self, v: &Value, into: Fill) -> Value {
        match v {
            Value::String(s) => Value::String(self.fill(s, into)),
            Value::Array(a) => Value::Array(a.iter().map(|x| self.fill_json(x, into)).collect()),
            Value::Object(o) => Value::Object(
                o.iter()
                    .map(|(k, x)| (k.clone(), self.fill_json(x, into)))
                    .collect(),
            ),
            other => other.clone(),
        }
    }
}

/// A plugin's server entry as Oxide runs it: placeholders filled, and the plugin's folders in
/// a local server's environment (as Claude Code exports them). Warnings for what Oxide does
/// differently.
pub fn server_config(
    name: &str,
    entry: &Value,
    subst: &Subst<'_>,
) -> Result<(McpServerConfig, Vec<String>), String> {
    let mut warnings = Vec::new();
    let raw = entry.to_string();
    let ty = entry.get("type").and_then(Value::as_str).unwrap_or("");
    if matches!(ty, "ws" | "websocket") {
        return Err("it's reached over a WebSocket, which Oxide doesn't speak".into());
    }
    if ty == "sse" {
        warnings.push(format!(
            "{name} uses the older SSE transport; Oxide connects with Streamable HTTP, which \
             some of these servers also answer."
        ));
    }
    if entry.get("headersHelper").is_some() {
        warnings.push(format!(
            "{name} gets its headers from a helper command, which Oxide doesn't run."
        ));
    }
    if raw.contains("${CLAUDE_PROJECT_DIR}") {
        warnings.push(format!(
            "{name} refers to ${{CLAUDE_PROJECT_DIR}} (Claude Code's project folder), which Oxide \
             has no equivalent for."
        ));
    }
    let filled = subst.fill_json(entry, Fill::Server);
    let mut cfg = oxide_mcp::config::entry_to_config(name, &filled)?;
    if cfg.transport == McpTransport::Stdio {
        cfg.env
            .entry("CLAUDE_PLUGIN_ROOT".into())
            .or_insert_with(|| subst.root.clone());
        cfg.env
            .entry("CLAUDE_PLUGIN_DATA".into())
            .or_insert_with(|| subst.data.clone());
    }
    let others = env_refs(&cfg);
    if !others.is_empty() {
        warnings.push(format!(
            "{name} refers to environment variables ({}); Oxide passes these through as written.",
            others.join(", ")
        ));
    }
    Ok((cfg, warnings))
}

/// `${NAME}` references left after substitution (other than Oxide's secrets).
fn env_refs(cfg: &McpServerConfig) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let texts = std::iter::once(&cfg.command)
        .chain(cfg.args.iter())
        .chain(cfg.env.values())
        .chain(std::iter::once(&cfg.url))
        .chain(cfg.headers.values());
    for t in texts {
        let mut rest = t.as_str();
        while let Some(i) = rest.find("${") {
            let after = &rest[i + 2..];
            let Some(end) = after.find('}') else { break };
            let name = &after[..end];
            if !name.starts_with("oxide-secret:") && !out.iter().any(|o| o == name) {
                out.push(name.to_owned());
            }
            rest = &after[end + 1..];
        }
    }
    out
}

/// Where a marketplace plugin is fetched from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    /// A folder inside the marketplace's own repository.
    Relative(PathBuf),
    /// A GitHub repository, or a folder in one.
    Github {
        repo: String,
        reference: Option<String>,
        path: Option<PathBuf>,
    },
    /// A zip file over HTTPS.
    Archive { url: String, sha256: Option<String> },
    /// One Oxide can't fetch, and why.
    Unsupported(String),
}

impl Source {
    /// In words, for the Browse list.
    pub fn label(&self) -> String {
        match self {
            Self::Relative(_) => "In this marketplace".into(),
            Self::Github { repo, path, .. } => match path {
                Some(p) => format!("GitHub: {repo} ({})", p.display()),
                None => format!("GitHub: {repo}"),
            },
            Self::Archive { url, .. } => match url::Url::parse(url) {
                Ok(u) => format!("Zip from {}", u.host_str().unwrap_or("the web")),
                Err(_) => "Zip file".into(),
            },
            Self::Unsupported(_) => "Not supported".into(),
        }
    }
}

/// `owner/repo` with GitHub's characters.
pub fn github_repo(s: &str) -> Option<String> {
    let s = s.trim().trim_end_matches('/');
    let s = s.strip_suffix(".git").unwrap_or(s);
    let (owner, repo) = s.split_once('/')?;
    let ok_owner =
        !owner.is_empty() && owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let ok_repo = !repo.is_empty()
        && repo != "."
        && repo != ".."
        && repo
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    (ok_owner && ok_repo).then(|| format!("{owner}/{repo}"))
}

/// A `https://github.com/owner/repo[.git][/tree/<ref>]` address: the repository and ref.
pub fn github_url(s: &str) -> Option<(String, Option<String>)> {
    let u = url::Url::parse(s.trim()).ok()?;
    if u.scheme() != "https" || !matches!(u.host_str(), Some("github.com" | "www.github.com")) {
        return None;
    }
    let parts: Vec<&str> = u.path().trim_matches('/').split('/').collect();
    let repo = github_repo(&format!("{}/{}", parts.first()?, parts.get(1)?))?;
    let reference = match parts.get(2) {
        Some(&"tree") if parts.len() > 3 => Some(parts[3..].join("/")),
        _ => None,
    };
    Some((repo, reference))
}

fn pin(o: &Map<String, Value>) -> Option<String> {
    text(o.get("sha")).or_else(|| text(o.get("ref")))
}

const NEEDS_GIT: &str = "It's fetched with git from a server other than GitHub, and Oxide \
                         downloads plugins over HTTPS without git.";

/// Reads an entry's `source`.
pub fn source(v: Option<&Value>, plugin_root: Option<&str>) -> Source {
    match v {
        Some(Value::String(s)) => {
            if s == "." || s == "./" {
                return Source::Relative(PathBuf::new());
            }
            if let Some(rest) = s.strip_prefix("./") {
                return match relative(rest).filter(|_| !rest.contains('\\')) {
                    Some(p) => Source::Relative(p),
                    None => Source::Unsupported(format!(
                        "Its path “{s}” leads outside the marketplace."
                    )),
                };
            }
            // A bare name under metadata.pluginRoot.
            if !s.contains('/') && !s.contains('\\') && valid_name(s) {
                let base = plugin_root
                    .map(|r| component_path(r, true))
                    .unwrap_or(Ok(PathBuf::new()));
                return match base {
                    Ok(b) if plugin_root.is_some() => Source::Relative(b.join(s)),
                    _ => Source::Unsupported(format!("Its path “{s}” must start with ./")),
                };
            }
            Source::Unsupported(format!("Its path “{s}” must start with ./"))
        }
        Some(Value::Object(o)) => match o.get("source").and_then(Value::as_str) {
            Some("github") => match text(o.get("repo")).as_deref().and_then(github_repo) {
                Some(repo) => Source::Github {
                    repo,
                    reference: pin(o),
                    path: None,
                },
                None => {
                    Source::Unsupported("Its GitHub repository isn't written as owner/repo.".into())
                }
            },
            Some("url") => match text(o.get("url")).as_deref().and_then(github_url) {
                Some((repo, r)) => Source::Github {
                    repo,
                    reference: pin(o).or(r),
                    path: None,
                },
                None => Source::Unsupported(NEEDS_GIT.into()),
            },
            Some("git-subdir") => {
                let url = text(o.get("url")).unwrap_or_default();
                let repo = github_repo(&url)
                    .map(|r| (r, None))
                    .or_else(|| github_url(&url));
                let path = text(o.get("path")).and_then(|p| relative(p.trim_start_matches("./")));
                match (repo, path) {
                    (Some((repo, r)), Some(path)) if !path.as_os_str().is_empty() => {
                        Source::Github {
                            repo,
                            reference: pin(o).or(r),
                            path: Some(path),
                        }
                    }
                    (Some(_), _) => Source::Unsupported(
                        "Its folder in the repository isn't a safe path.".into(),
                    ),
                    (None, _) => Source::Unsupported(NEEDS_GIT.into()),
                }
            }
            Some("archive") => match text(o.get("url")) {
                Some(url) if url.starts_with("https://") => Source::Archive {
                    url,
                    sha256: text(o.get("sha256")).map(|s| s.to_ascii_lowercase()),
                },
                _ => Source::Unsupported("Its zip file isn't on an https:// address.".into()),
            },
            Some("npm") => Source::Unsupported(
                "It's an npm package; Oxide doesn't install plugins from npm.".into(),
            ),
            Some("command") => Source::Unsupported(
                "It's made by running a command on your computer, which Oxide doesn't do for \
                 plugins."
                    .into(),
            ),
            Some(other) => {
                Source::Unsupported(format!("Oxide doesn't know the source type “{other}”."))
            }
            None => Source::Unsupported("Its source has no type.".into()),
        },
        _ => Source::Unsupported("It has no source.".into()),
    }
}

/// One plugin a marketplace lists.
#[derive(Debug, Clone)]
pub struct Entry {
    pub name: String,
    pub source: Source,
    /// The whole entry (it can stand in for a manifest).
    pub raw: Value,
    pub description: Option<String>,
    pub display_name: Option<String>,
    pub version: Option<String>,
    pub category: Option<String>,
    pub author: Option<String>,
}

/// A marketplace file.
#[derive(Debug, Clone)]
pub struct MarketFile {
    pub name: String,
    pub description: String,
    pub owner: String,
    pub plugins: Vec<Entry>,
    /// Entries that couldn't be read, with why.
    pub skipped: Vec<String>,
}

/// Names reserved for Anthropic's own marketplaces (from the public marketplace reference).
const RESERVED: [&str; 19] = [
    "claude-code-marketplace",
    "claude-code-plugins",
    "claude-plugins-official",
    "anthropic-marketplace",
    "anthropic-plugins",
    "agent-skills",
    "anthropic-agent-skills",
    "life-sciences",
    "knowledge-work-plugins",
    "claude-for-legal",
    "claude-for-financial-services",
    "financial-services-plugins",
    "first-party-plugins",
    "claude-tag-plugins",
    "claude-community",
    "claude-plugins-community",
    "healthcare",
    "anthropic-plugin-directory",
    "claude-plugin-directory",
];

/// A name only Anthropic's own repositories may use.
pub fn reserved(name: &str) -> bool {
    let n = name.to_ascii_lowercase().replace(['.', '_'], "-");
    RESERVED.contains(&n.trim_end_matches('-'))
}

impl MarketFile {
    pub fn read(v: &Value) -> Result<Self, String> {
        let Value::Object(o) = v else {
            return Err("marketplace.json must be a JSON object".into());
        };
        let name = text(o.get("name")).ok_or("marketplace.json has no name")?;
        if !valid_name(&name) {
            return Err(format!(
                "the marketplace's name “{name}” may use only letters, digits, “.”, “_” and “-”"
            ));
        }
        let owner = author(o.get("owner")).unwrap_or_default();
        let meta = o.get("metadata").and_then(Value::as_object);
        let description = text(o.get("description"))
            .or_else(|| meta.and_then(|m| text(m.get("description"))))
            .unwrap_or_default();
        let plugin_root = meta.and_then(|m| text(m.get("pluginRoot")));
        let list = o
            .get("plugins")
            .and_then(Value::as_array)
            .ok_or("marketplace.json has no plugins list")?;
        let mut plugins: Vec<Entry> = Vec::new();
        let mut skipped = Vec::new();
        for (i, p) in list.iter().enumerate() {
            let Some(po) = p.as_object() else {
                skipped.push(format!("plugins[{i}] isn't an object"));
                continue;
            };
            let Some(pname) = text(po.get("name")).filter(|n| valid_name(n)) else {
                skipped.push(format!("plugins[{i}] has no usable name"));
                continue;
            };
            if plugins.iter().any(|e| e.name == pname) {
                skipped.push(format!("“{pname}” is listed twice"));
                continue;
            }
            plugins.push(Entry {
                source: source(po.get("source"), plugin_root.as_deref()),
                raw: p.clone(),
                description: text(po.get("description")),
                display_name: text(po.get("displayName")),
                version: text(po.get("version")),
                category: text(po.get("category")),
                author: author(po.get("author")),
                name: pname,
            });
        }
        Ok(Self {
            name,
            description,
            owner,
            plugins,
            skipped,
        })
    }
}

#[cfg(test)]
#[path = "format_tests.rs"]
mod tests;
