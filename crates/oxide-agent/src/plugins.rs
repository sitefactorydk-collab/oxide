//! The Plugins page's list (Phase 28): connectors, extensions, skills and the built-in tools
//! in one list, built from what each part already keeps (the MCP manager, the extensions,
//! the skills folder, the settings). No storage of its own.

use std::collections::BTreeMap;

use oxide_core::{
    AppSettings, ChromeStatus, Extension, ExtensionStatus, InstalledBundle, McpServerState,
    McpStatus, McpTransport, PluginEntry, PluginKind, PluginSource, PluginStatus, RegistryRef,
    Skill, WebSearchProvider,
};

/// Everything the list is built from.
pub struct PluginSources<'a> {
    /// Every configured server, in config order (extensions' servers included).
    pub servers: &'a [McpServerState],
    /// Tool names of the running servers, by server name.
    pub tool_names: &'a BTreeMap<String, Vec<String>>,
    pub extensions: &'a [Extension],
    pub skills: &'a [Skill],
    pub settings: &'a AppSettings,
    pub chrome: &'a ChromeStatus,
    /// This build can control the computer.
    pub computer_supported: bool,
    /// Connectors added from the MCP Registry, by name.
    pub registry: &'a BTreeMap<String, RegistryRef>,
    /// Installed plugin bundles (Phase 28c); their skills and servers are listed under them.
    pub bundles: &'a [InstalledBundle],
}

/// Oxide's own tools on the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BuiltIn {
    Chrome,
    Browser,
    Computer,
    WebSearch,
}

impl BuiltIn {
    pub const ALL: [BuiltIn; 4] = [Self::Chrome, Self::Browser, Self::Computer, Self::WebSearch];

    /// The id's part after `builtIn:`, and the Settings section that holds its settings.
    pub fn key(self) -> &'static str {
        match self {
            Self::Chrome => "chrome",
            Self::Browser => "browser",
            Self::Computer => "computer",
            Self::WebSearch => "web-search",
        }
    }

    fn from_key(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|b| b.key() == key)
    }
}

/// What a plugin id points at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PluginTarget {
    /// An MCP server from the config file, by name.
    Server(String),
    /// A desktop extension, by name.
    Extension(String),
    /// A skill, by folder.
    Skill(String),
    BuiltIn(BuiltIn),
    /// A plugin bundle, by its id (`<plugin>@<marketplace>`).
    Bundle(String),
}

impl PluginTarget {
    pub fn parse(id: &str) -> Result<Self, String> {
        let (kind, rest) = id
            .split_once(':')
            .filter(|(_, r)| !r.is_empty())
            .ok_or_else(|| format!("“{id}” isn't a plugin"))?;
        match kind {
            "connector" => Ok(Self::Server(rest.to_owned())),
            "extension" => Ok(Self::Extension(rest.to_owned())),
            "skill" => Ok(Self::Skill(rest.to_owned())),
            "bundle" => Ok(Self::Bundle(rest.to_owned())),
            "builtIn" => BuiltIn::from_key(rest)
                .map(Self::BuiltIn)
                .ok_or_else(|| format!("there's no built-in tool called “{rest}”")),
            _ => Err(format!("“{id}” isn't a plugin")),
        }
    }

    pub fn id(&self) -> String {
        match self {
            Self::Server(n) => format!("connector:{n}"),
            Self::Extension(n) => format!("extension:{n}"),
            Self::Skill(f) => format!("skill:{f}"),
            Self::BuiltIn(b) => format!("builtIn:{}", b.key()),
            Self::Bundle(id) => format!("bundle:{id}"),
        }
    }

    /// Built-in tools are turned off, never removed.
    pub fn removable(&self) -> bool {
        !matches!(self, Self::BuiltIn(_))
    }
}

/// Turns a built-in tool on or off for new chats (its capability's default, Phase 49; the
/// caller saves and applies the settings). Web search has no switch: it needs a service picked
/// in Settings → Capabilities → Web search.
pub fn set_built_in(settings: &mut AppSettings, which: BuiltIn, on: bool) -> Result<(), String> {
    let level = if on {
        oxide_core::CapabilityLevel::On
    } else {
        oxide_core::CapabilityLevel::Off
    };
    match which {
        BuiltIn::Chrome => settings.capabilities.chrome = level,
        BuiltIn::Browser => settings.capabilities.browser = level,
        BuiltIn::Computer => settings.capabilities.computer = level,
        BuiltIn::WebSearch => {
            return Err(
                "web search is set up in Settings → Capabilities → Web search: pick a search service there".into(),
            );
        }
    }
    Ok(())
}

/// Connectors (config order), then extensions, plugin bundles, skills and the built-in tools.
/// A bundle's skills and servers keep their own entries (with `bundle` set) in their usual
/// place; the page shows them under the bundle.
pub fn build(src: &PluginSources<'_>) -> Vec<PluginEntry> {
    let owner = |kind: PluginKind, name: &str| {
        src.bundles.iter().find(|b| match kind {
            PluginKind::Connector => b.servers.iter().any(|s| s == name),
            PluginKind::Skill => b.skills.iter().any(|s| s == name),
            _ => false,
        })
    };
    let mut out = Vec::new();
    for s in src.servers.iter().filter(|s| s.extension.is_none()) {
        let mut entry = connector(s, src.tool_names);
        entry.registry = src.registry.get(&s.name).cloned();
        out.push(entry);
    }
    let mut extensions: Vec<&Extension> = src.extensions.iter().collect();
    extensions.sort_by_key(|e| display_name(e).to_lowercase());
    for e in extensions {
        let server = src.servers.iter().find(|s| s.name == e.name);
        out.push(extension(e, server, src.tool_names));
    }
    for s in src.skills {
        out.push(skill(s));
    }
    for e in &mut out {
        let name = match e.kind {
            PluginKind::Connector => e.server.clone(),
            PluginKind::Skill => e.folder.clone(),
            _ => None,
        };
        if let Some(b) = name.and_then(|n| owner(e.kind, &n)) {
            e.bundle = Some(PluginTarget::Bundle(b.id.clone()).id());
            // A part goes with its plugin: remove the plugin instead.
            e.removable = false;
        }
    }
    let bundles: Vec<PluginEntry> = src.bundles.iter().map(|b| bundle(b, &out)).collect();
    let at = out
        .iter()
        .position(|e| e.kind == PluginKind::Skill)
        .unwrap_or(out.len());
    out.splice(at..at, bundles);
    for b in BuiltIn::ALL {
        out.push(built_in(b, src));
    }
    out
}

/// A bundle's row: on or off as a whole, ready unless a part is still starting.
fn bundle(b: &InstalledBundle, parts: &[PluginEntry]) -> PluginEntry {
    let id = PluginTarget::Bundle(b.id.clone()).id();
    let mine: Vec<&PluginEntry> = parts
        .iter()
        .filter(|p| p.bundle.as_deref() == Some(id.as_str()))
        .collect();
    let missing = !std::path::Path::new(&b.path).is_dir();
    let (status, problem) = if !b.enabled {
        (PluginStatus::Off, None)
    } else if missing {
        (
            PluginStatus::Failed,
            Some("Its files are missing; remove it and install it again.".to_owned()),
        )
    } else if mine.iter().any(|p| p.status == PluginStatus::Starting) {
        (PluginStatus::Starting, None)
    } else {
        (PluginStatus::Ready, None)
    };
    let skills = mine.iter().filter(|p| p.kind == PluginKind::Skill).count();
    let servers = mine
        .iter()
        .filter(|p| p.kind == PluginKind::Connector)
        .count();
    let plural =
        |n: usize, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
    let mut note = Vec::new();
    if let Some(v) = b.version.as_deref().filter(|v| !v.is_empty()) {
        note.push(format!("Version {v}"));
    }
    if skills > 0 {
        note.push(plural(skills, "skill", "skills"));
    }
    if servers > 0 {
        note.push(plural(servers, "connector", "connectors"));
    }
    let mut tool_names: Vec<String> = Vec::new();
    for p in &mine {
        tool_names.push(p.name.clone());
        tool_names.extend(p.tool_names.iter().cloned());
    }
    PluginEntry {
        id,
        kind: PluginKind::Bundle,
        source: PluginSource::Bundle,
        name: b.display_name.clone(),
        description: b.description.clone(),
        enabled: b.enabled,
        status,
        note: (!note.is_empty()).then(|| note.join(" · ")),
        problem,
        tools: mine.iter().map(|p| p.tools).sum(),
        tool_names,
        icon: None,
        settings: None,
        server: None,
        folder: None,
        can_toggle: true,
        removable: true,
        registry: None,
        bundle: None,
    }
}

/// A server's state as the page shows it.
fn server_status(s: &McpServerState) -> (PluginStatus, Option<String>) {
    match s.status {
        McpStatus::Running => (PluginStatus::Ready, None),
        McpStatus::Starting => (PluginStatus::Starting, None),
        McpStatus::Error => (
            PluginStatus::Failed,
            Some(
                s.error
                    .clone()
                    .unwrap_or_else(|| "The server stopped with an error.".into()),
            ),
        ),
        McpStatus::NeedsAuth => (
            PluginStatus::NeedsSignIn,
            Some(
                s.error
                    .clone()
                    .unwrap_or_else(|| "Sign in to connect.".into()),
            ),
        ),
        McpStatus::NeedsTrust => (
            PluginStatus::NeedsTrust,
            Some(if s.trust_changed {
                "Its command changed since you last allowed it.".into()
            } else {
                "Oxide hasn’t run this command before.".into()
            }),
        ),
        McpStatus::Disabled | McpStatus::Stopped => (PluginStatus::Off, None),
    }
}

fn running_tools(s: &McpServerState, names: &BTreeMap<String, Vec<String>>) -> (u32, Vec<String>) {
    if s.status != McpStatus::Running {
        return (0, Vec::new());
    }
    let list = names.get(&s.name).cloned().unwrap_or_default();
    (s.tools.max(count(list.len())), list)
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

fn connector(s: &McpServerState, names: &BTreeMap<String, Vec<String>>) -> PluginEntry {
    let (status, problem) = server_status(s);
    let (tools, tool_names) = running_tools(s, names);
    PluginEntry {
        id: PluginTarget::Server(s.name.clone()).id(),
        kind: PluginKind::Connector,
        source: match s.transport {
            McpTransport::Stdio => PluginSource::Local,
            McpTransport::Http => PluginSource::Remote,
        },
        name: s.name.clone(),
        description: s.summary.clone(),
        enabled: s.status != McpStatus::Disabled,
        status,
        note: s
            .server_name
            .as_ref()
            .filter(|_| s.status == McpStatus::Running)
            .map(|n| match &s.server_version {
                Some(v) => format!("{n} {v}"),
                None => n.clone(),
            }),
        problem,
        tools,
        tool_names,
        icon: None,
        settings: None,
        server: Some(s.name.clone()),
        folder: None,
        can_toggle: true,
        removable: true,
        registry: None,
        bundle: None,
    }
}

fn display_name(e: &Extension) -> &str {
    e.info
        .as_ref()
        .map_or(e.name.as_str(), |i| i.display_name.as_str())
}

fn extension(
    e: &Extension,
    server: Option<&McpServerState>,
    names: &BTreeMap<String, Vec<String>>,
) -> PluginEntry {
    let (status, problem) = if !e.enabled {
        (PluginStatus::Off, None)
    } else {
        match e.status {
            ExtensionStatus::NeedsSetup => (
                PluginStatus::NeedsSetup,
                Some(
                    e.problem
                        .clone()
                        .unwrap_or_else(|| "A required setting is missing.".into()),
                ),
            ),
            ExtensionStatus::Unsupported | ExtensionStatus::Broken => (
                PluginStatus::Failed,
                Some(
                    e.problem
                        .clone()
                        .unwrap_or_else(|| "It can’t be used on this computer.".into()),
                ),
            ),
            ExtensionStatus::Ready => match server {
                Some(s) => {
                    let (st, p) = server_status(s);
                    // An extension that's on but whose server is off is still starting.
                    if st == PluginStatus::Off {
                        (PluginStatus::Starting, None)
                    } else {
                        (st, p.or_else(|| e.problem.clone()))
                    }
                }
                None => (PluginStatus::Starting, None),
            },
        }
    };
    let (mut tools, mut tool_names) = server.map(|s| running_tools(s, names)).unwrap_or_default();
    if tool_names.is_empty()
        && let Some(info) = &e.info
    {
        // Before its server runs, the tools its manifest lists.
        tool_names = info.tools.iter().map(|t| t.name.clone()).collect();
        tools = tools.max(count(tool_names.len()));
    }
    PluginEntry {
        id: PluginTarget::Extension(e.name.clone()).id(),
        kind: PluginKind::Extension,
        source: PluginSource::Extension,
        name: display_name(e).to_owned(),
        description: e
            .info
            .as_ref()
            .map(|i| i.description.clone())
            .unwrap_or_default(),
        enabled: e.enabled,
        status,
        note: (!e.version.is_empty()).then(|| format!("Version {}", e.version)),
        problem,
        tools,
        tool_names,
        icon: e.info.as_ref().and_then(|i| i.icon.clone()),
        settings: None,
        server: server.map(|s| s.name.clone()),
        folder: None,
        can_toggle: true,
        removable: true,
        registry: None,
        bundle: None,
    }
}

fn skill(s: &Skill) -> PluginEntry {
    let (status, problem) = if !s.enabled {
        (PluginStatus::Off, None)
    } else if let Some(p) = &s.problem {
        (PluginStatus::Failed, Some(p.clone()))
    } else {
        (PluginStatus::Ready, None)
    };
    PluginEntry {
        id: PluginTarget::Skill(s.folder.clone()).id(),
        kind: PluginKind::Skill,
        source: if s.built_in {
            PluginSource::Included
        } else {
            PluginSource::Skill
        },
        name: s.name.clone(),
        description: s.description.clone(),
        enabled: s.enabled,
        status,
        note: {
            let notes: Vec<&str> = [
                (s.replaces_built_in, "Your version"),
                (s.enabled && s.always, "Always included"),
            ]
            .into_iter()
            .filter_map(|(on, note)| on.then_some(note))
            .collect();
            (!notes.is_empty()).then(|| notes.join(" · "))
        },
        problem,
        tools: 0,
        tool_names: Vec::new(),
        icon: None,
        settings: None,
        server: None,
        folder: Some(s.folder.clone()),
        can_toggle: true,
        removable: !s.built_in,
        registry: None,
        bundle: None,
    }
}

fn built_in(which: BuiltIn, src: &PluginSources<'_>) -> PluginEntry {
    let settings = src.settings;
    let (name, description, enabled, status, note, problem) = match which {
        BuiltIn::Chrome => {
            let on = settings.capabilities.chrome.is_on();
            let c = src.chrome;
            let (status, note, problem) = if !on {
                (PluginStatus::Off, None, None)
            } else if let Some(e) = &c.error {
                (PluginStatus::Failed, None, Some(e.clone()))
            } else if let Some(b) = &c.connected {
                (PluginStatus::Ready, Some(format!("Connected: {b}")), None)
            } else if c.paired.is_empty() {
                (
                    PluginStatus::NeedsSetup,
                    None,
                    Some("Pair your Chrome with Oxide’s extension in Settings → Capabilities → Chrome.".into()),
                )
            } else {
                (
                    PluginStatus::Waiting,
                    Some("Waiting for Chrome".into()),
                    None,
                )
            };
            (
                "Chrome",
                "Your own Chrome, with your sign-ins, through Oxide’s extension: models open, \
                 read and click in its tabs.",
                on,
                status,
                note,
                problem,
            )
        }
        BuiltIn::Browser => {
            let on = settings.capabilities.browser.is_on();
            (
                "Browser agent",
                "A browser of Oxide’s own for each chat (Browser-Use and Playwright), for \
                 reading pages and whole browsing tasks.",
                on,
                if on {
                    PluginStatus::Ready
                } else {
                    PluginStatus::Off
                },
                None,
                None,
            )
        }
        BuiltIn::Computer => {
            let on = settings.capabilities.computer.is_on();
            let (status, problem) = if !on {
                (PluginStatus::Off, None)
            } else if src.computer_supported {
                (PluginStatus::Ready, None)
            } else {
                (
                    PluginStatus::Failed,
                    Some("Computer use isn’t available on this computer yet.".to_owned()),
                )
            };
            (
                "Computer use",
                "Lets models see your screen and use the mouse and keyboard. Each chat asks \
                 first, and so does each app it uses.",
                on,
                status,
                None,
                problem,
            )
        }
        BuiltIn::WebSearch => {
            let ws = &settings.web_search;
            let service = match ws.provider {
                WebSearchProvider::None => None,
                WebSearchProvider::Brave => Some("Brave Search"),
                WebSearchProvider::Tavily => Some("Tavily"),
                WebSearchProvider::Searxng => Some("SearXNG"),
            };
            let (on, status, note) = match (service, ws.anthropic_native) {
                (Some(s), _) => (true, PluginStatus::Ready, Some(s.to_owned())),
                (None, true) => (
                    true,
                    PluginStatus::Ready,
                    Some("Anthropic models only".to_owned()),
                ),
                (None, false) => (false, PluginStatus::Off, None),
            };
            (
                "Web search",
                "Search the web and read pages, through the service picked in Settings → \
                 Capabilities → Web search.",
                on,
                status,
                note,
                None,
            )
        }
    };
    PluginEntry {
        id: PluginTarget::BuiltIn(which).id(),
        kind: PluginKind::BuiltIn,
        source: PluginSource::Included,
        name: name.to_owned(),
        description: description.to_owned(),
        enabled,
        status,
        note,
        problem,
        tools: 0,
        tool_names: Vec::new(),
        icon: None,
        settings: Some(which.key().to_owned()),
        server: None,
        folder: None,
        can_toggle: which != BuiltIn::WebSearch,
        removable: false,
        registry: None,
        bundle: None,
    }
}

#[cfg(test)]
#[path = "plugins_tests.rs"]
mod tests;
