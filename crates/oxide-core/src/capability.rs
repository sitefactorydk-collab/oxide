//! Capabilities (Phase 49): what the AI may use in a chat, separate from how much it asks
//! (Manual or Auto).
//!
//! Each [`Capability`] has a [`CapabilityLevel`] on three levels: the defaults for new chats
//! (Settings), a project, and a chat. [`CapabilitySet::resolve`] picks the narrowest level
//! that says something (chat, then project, then the defaults). A capability that resolves
//! to [`CapabilityLevel::Off`] isn't offered to the model at all.
//!
//! Shell commands and Python have two "on" levels: [`CapabilityLevel::Limited`] (each command
//! or script is checked or asks, as before) and [`CapabilityLevel::Full`] (runs inside the
//! shared folders without asking; deleting, downloading and paths outside still stop). Full
//! can be set for a project or a chat, never as the default for every chat.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use specta::Type;

/// The `request_capability` tool: the model asks the user to turn on something that is off.
pub const REQUEST_CAPABILITY: &str = "request_capability";

/// Something the AI may use, or not.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, Type,
)]
#[serde(rename_all = "camelCase")]
pub enum Capability {
    /// Web search and web fetch.
    Web,
    /// Oxide's own browser (the browser agent).
    Browser,
    /// The user's Chrome, through the extension.
    Chrome,
    /// The screen, mouse and keyboard.
    Computer,
    /// The Docker sandbox.
    Sandbox,
    /// Shell commands (`run_command`: PowerShell on Windows).
    Shell,
    /// Python in the managed environment (`run_python`).
    Python,
}

impl Capability {
    /// Every capability, in the order menus show them.
    pub const ALL: [Capability; 7] = [
        Capability::Web,
        Capability::Browser,
        Capability::Chrome,
        Capability::Computer,
        Capability::Sandbox,
        Capability::Shell,
        Capability::Python,
    ];

    /// The value stored in the database and used in tool arguments.
    pub fn as_str(self) -> &'static str {
        match self {
            Capability::Web => "web",
            Capability::Browser => "browser",
            Capability::Chrome => "chrome",
            Capability::Computer => "computer",
            Capability::Sandbox => "sandbox",
            Capability::Shell => "shell",
            Capability::Python => "python",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Capability::ALL.into_iter().find(|c| c.as_str() == s)
    }

    /// Whether it has the Limited and Full levels (instead of On).
    pub fn runs_code(self) -> bool {
        matches!(self, Capability::Shell | Capability::Python)
    }

    /// What the model and the request card call it ("shell commands").
    pub fn label(self) -> &'static str {
        match self {
            Capability::Web => "web search and fetch",
            Capability::Browser => "the browser",
            Capability::Chrome => "Chrome",
            Capability::Computer => "computer use",
            Capability::Sandbox => "the sandbox",
            Capability::Shell => "shell commands",
            Capability::Python => "Python",
        }
    }

    /// The level a request card turns it on at: Limited for code, else On.
    pub fn turned_on(self) -> CapabilityLevel {
        if self.runs_code() {
            CapabilityLevel::Limited
        } else {
            CapabilityLevel::On
        }
    }

    /// The legacy built-in switch of the chat's "+" menu that stood for this capability
    /// (`ChatTools::disabled_builtins`), before Phase 49.
    fn legacy_switches(self) -> &'static [&'static str] {
        match self {
            Capability::Web => &["web_search", "web_fetch"],
            Capability::Browser => &["browser"],
            Capability::Chrome => &["chrome"],
            Capability::Computer => &["computer"],
            Capability::Sandbox => &["sandbox"],
            Capability::Shell => &["run_command"],
            Capability::Python => &["run_python"],
        }
    }
}

/// How far a capability is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum CapabilityLevel {
    /// Not offered: the model doesn't see its tools.
    Off,
    /// Offered (everything but the shell and Python).
    On,
    /// The shell or Python, each command or script checked (Auto) or asked (Manual).
    Limited,
    /// The shell or Python, running inside the shared folders without asking.
    Full,
}

impl CapabilityLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            CapabilityLevel::Off => "off",
            CapabilityLevel::On => "on",
            CapabilityLevel::Limited => "limited",
            CapabilityLevel::Full => "full",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "off" => CapabilityLevel::Off,
            "on" => CapabilityLevel::On,
            "limited" => CapabilityLevel::Limited,
            "full" => CapabilityLevel::Full,
            _ => return None,
        })
    }

    pub fn is_on(self) -> bool {
        self != CapabilityLevel::Off
    }
}

/// Where a capability's level was set.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum CapabilitySource {
    /// Settings → Permissions (the defaults for new chats).
    Default,
    /// The chat's project.
    Project,
    /// The chat itself.
    Chat,
}

/// Where a level is being set, for [`check_level`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CapabilityScope {
    Defaults,
    Project,
    Chat,
}

/// Whether `level` can be set for `cap` at `scope`: On for the five plain capabilities,
/// Limited and Full for the shell and Python, Off for all; Full not as a default.
pub fn check_level(
    cap: Capability,
    level: CapabilityLevel,
    scope: CapabilityScope,
) -> Result<(), String> {
    match level {
        CapabilityLevel::Off => Ok(()),
        CapabilityLevel::On if cap.runs_code() => Err(format!(
            "{} is Limited or Full, not On",
            capitalized(cap.label())
        )),
        CapabilityLevel::Limited | CapabilityLevel::Full if !cap.runs_code() => Err(format!(
            "only shell commands and Python have Limited and Full; {} is On or Off",
            cap.label()
        )),
        CapabilityLevel::Full if scope == CapabilityScope::Defaults => Err(format!(
            "{} can be Full for a project or a chat, not for every chat",
            capitalized(cap.label())
        )),
        _ => Ok(()),
    }
}

fn capitalized(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => String::new(),
    }
}

/// The defaults for new chats (Settings → Permissions).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(default, rename_all = "camelCase")]
pub struct CapabilityDefaults {
    pub web: CapabilityLevel,
    pub browser: CapabilityLevel,
    pub chrome: CapabilityLevel,
    pub computer: CapabilityLevel,
    pub sandbox: CapabilityLevel,
    pub shell: CapabilityLevel,
    pub python: CapabilityLevel,
}

impl Default for CapabilityDefaults {
    fn default() -> Self {
        Self {
            web: CapabilityLevel::On,
            browser: CapabilityLevel::Off,
            chrome: CapabilityLevel::Off,
            computer: CapabilityLevel::Off,
            sandbox: CapabilityLevel::Off,
            shell: CapabilityLevel::Off,
            python: CapabilityLevel::Off,
        }
    }
}

impl CapabilityDefaults {
    pub fn get(&self, cap: Capability) -> CapabilityLevel {
        match cap {
            Capability::Web => self.web,
            Capability::Browser => self.browser,
            Capability::Chrome => self.chrome,
            Capability::Computer => self.computer,
            Capability::Sandbox => self.sandbox,
            Capability::Shell => self.shell,
            Capability::Python => self.python,
        }
    }

    pub fn set(&mut self, cap: Capability, level: CapabilityLevel) {
        let slot = match cap {
            Capability::Web => &mut self.web,
            Capability::Browser => &mut self.browser,
            Capability::Chrome => &mut self.chrome,
            Capability::Computer => &mut self.computer,
            Capability::Sandbox => &mut self.sandbox,
            Capability::Shell => &mut self.shell,
            Capability::Python => &mut self.python,
        };
        *slot = level;
    }

    /// Every level valid as a default: a wrong one (Full, or On for the shell) falls back to
    /// the nearest valid level.
    pub fn normalized(mut self) -> Self {
        for cap in Capability::ALL {
            let level = self.get(cap);
            if check_level(cap, level, CapabilityScope::Defaults).is_err() {
                self.set(
                    cap,
                    match level {
                        CapabilityLevel::Off => CapabilityLevel::Off,
                        _ => cap.turned_on(),
                    },
                );
            }
        }
        self
    }
}

/// One capability set for a chat or a project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CapabilitySetting {
    pub capability: Capability,
    pub level: CapabilityLevel,
}

/// A capability's level and where it came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedCapability {
    pub level: CapabilityLevel,
    pub source: CapabilitySource,
}

/// Everything a chat's capabilities are decided by.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CapabilitySet {
    pub defaults: CapabilityDefaults,
    /// The project's (empty outside a project).
    pub project: HashMap<Capability, CapabilityLevel>,
    /// The chat's own.
    pub chat: HashMap<Capability, CapabilityLevel>,
}

impl CapabilitySet {
    /// The narrowest level that sets `cap` wins: the chat, then its project, then the default.
    pub fn resolve(&self, cap: Capability) -> ResolvedCapability {
        if let Some(&level) = self.chat.get(&cap) {
            return ResolvedCapability {
                level,
                source: CapabilitySource::Chat,
            };
        }
        if let Some(&level) = self.project.get(&cap) {
            return ResolvedCapability {
                level,
                source: CapabilitySource::Project,
            };
        }
        ResolvedCapability {
            level: self.defaults.get(cap),
            source: CapabilitySource::Default,
        }
    }

    pub fn level(&self, cap: Capability) -> CapabilityLevel {
        self.resolve(cap).level
    }

    pub fn is_on(&self, cap: Capability) -> bool {
        self.level(cap).is_on()
    }

    /// The capabilities that are off, in menu order.
    pub fn off(&self) -> Vec<Capability> {
        Capability::ALL
            .into_iter()
            .filter(|c| !self.is_on(*c))
            .collect()
    }
}

/// Settings list to a map, keeping the last valid entry per capability.
pub fn settings_map(
    settings: &[CapabilitySetting],
    scope: CapabilityScope,
) -> HashMap<Capability, CapabilityLevel> {
    settings
        .iter()
        .filter(|s| check_level(s.capability, s.level, scope).is_ok())
        .map(|s| (s.capability, s.level))
        .collect()
}

/// Moves the chat's legacy "+" menu switches for capabilities (`web_search`, `browser`, …
/// in `disabled_builtins`) to Off capabilities, and keeps one valid entry per capability.
pub fn normalize_chat_tools(tools: &mut crate::ChatTools) {
    let mut moved: Vec<Capability> = Vec::new();
    tools.disabled_builtins.retain(|b| {
        match Capability::ALL
            .into_iter()
            .find(|c| c.legacy_switches().contains(&b.as_str()))
        {
            Some(c) => {
                moved.push(c);
                false
            }
            None => true,
        }
    });
    for cap in moved {
        if !tools.capabilities.iter().any(|s| s.capability == cap) {
            tools.capabilities.push(CapabilitySetting {
                capability: cap,
                level: CapabilityLevel::Off,
            });
        }
    }
    let mut seen: Vec<Capability> = Vec::new();
    let mut kept: Vec<CapabilitySetting> = Vec::new();
    for s in tools.capabilities.iter().rev() {
        if !seen.contains(&s.capability)
            && check_level(s.capability, s.level, CapabilityScope::Chat).is_ok()
        {
            seen.push(s.capability);
            kept.push(*s);
        }
    }
    kept.sort_by_key(|s| s.capability);
    tools.capabilities = kept;
}

/// One row of a capability list (the chat's permissions menu, a project's Permissions).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityRow {
    pub capability: Capability,
    /// What applies now.
    pub level: CapabilityLevel,
    pub source: CapabilitySource,
    /// The default for new chats.
    pub default_level: CapabilityLevel,
    /// The project's own setting, in a project.
    pub project_level: Option<CapabilityLevel>,
    /// The chat's own setting (chat lists only).
    pub chat_level: Option<CapabilityLevel>,
}

/// The capability rows of a chat or a project.
pub fn capability_rows(set: &CapabilitySet) -> Vec<CapabilityRow> {
    Capability::ALL
        .into_iter()
        .map(|cap| {
            let r = set.resolve(cap);
            CapabilityRow {
                capability: cap,
                level: r.level,
                source: r.source,
                default_level: set.defaults.get(cap),
                project_level: set.project.get(&cap).copied(),
                chat_level: set.chat.get(&cap).copied(),
            }
        })
        .collect()
}

/// What the request card shows (`request_capability`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityRequest {
    pub capability: Capability,
    /// The model's reason, in its words.
    pub reason: String,
    /// The level the card turns it on at.
    pub level: CapabilityLevel,
    /// The chat is in a project ("for this project" is offered).
    pub in_project: bool,
}

/// Phase 49's one-time move of a settings document saved before it (one without
/// `capabilities`): the old "Let models use …" switches become the capability defaults
/// (shell and Python Off, whatever they were), new chats start in Auto, "Ask before web search
/// and web fetch" becomes Always ask entries, and the old switches are removed. `None` when
/// the document needs nothing; otherwise what moved, for the log.
pub fn migrate_legacy_settings(doc: &mut serde_json::Value) -> Option<Vec<String>> {
    use serde_json::{Value, json};
    let obj = doc.as_object_mut()?;
    if obj.contains_key("capabilities") {
        return None;
    }
    let mut log = Vec::new();
    let flag = |obj: &serde_json::Map<String, Value>, section: &str, key: &str| {
        obj.get(section)
            .and_then(|s| s.get(key))
            .and_then(Value::as_bool)
    };
    let mut defaults = CapabilityDefaults::default();
    for (cap, section) in [
        (Capability::Browser, "browser"),
        (Capability::Chrome, "chrome"),
        (Capability::Computer, "computer"),
        (Capability::Sandbox, "sandbox"),
    ] {
        let on = flag(obj, section, "enabled").unwrap_or(false);
        let level = if on {
            CapabilityLevel::On
        } else {
            CapabilityLevel::Off
        };
        defaults.set(cap, level);
        log.push(format!("{}: {}", cap.as_str(), level.as_str()));
    }
    for (cap, section) in [(Capability::Shell, "shell"), (Capability::Python, "python")] {
        let was = flag(obj, section, "enabled").unwrap_or(section == "python");
        log.push(format!(
            "{}: off (was {} in Settings)",
            cap.as_str(),
            if was { "on" } else { "off" }
        ));
    }
    let ask_web = flag(obj, "tools", "askBeforeWeb").unwrap_or(false);
    for (section, keys) in [
        ("browser", &["enabled", "ask"][..]),
        ("chrome", &["enabled", "ask"][..]),
        ("sandbox", &["enabled", "ask"][..]),
        ("computer", &["enabled"][..]),
        ("shell", &["enabled"][..]),
        ("python", &["enabled"][..]),
        ("tools", &["askBeforeWeb"][..]),
    ] {
        if let Some(s) = obj.get_mut(section).and_then(Value::as_object_mut) {
            for k in keys {
                s.remove(*k);
            }
        }
    }
    let tools = obj
        .entry("tools")
        .or_insert_with(|| json!({}))
        .as_object_mut()?;
    tools.insert("defaultMode".into(), json!("auto"));
    log.push("new chats start in Auto".into());
    if ask_web {
        let list = tools
            .entry("alwaysAsk")
            .or_insert_with(|| json!([]))
            .as_array_mut()?;
        for t in ["web_search", "web_fetch"] {
            if !list.iter().any(|v| v.as_str() == Some(t)) {
                list.push(json!(t));
            }
        }
        log.push("“Ask before web search and web fetch” → Always ask".into());
    }
    obj.insert("capabilities".into(), serde_json::to_value(defaults).ok()?);
    Some(log)
}

#[cfg(test)]
mod tests {
    use super::*;
    use CapabilityLevel::*;

    #[test]
    fn the_narrowest_level_wins() {
        let mut set = CapabilitySet::default();
        assert_eq!(
            set.resolve(Capability::Shell),
            ResolvedCapability {
                level: Off,
                source: CapabilitySource::Default
            }
        );
        assert!(set.is_on(Capability::Web));
        set.project.insert(Capability::Shell, Full);
        assert_eq!(
            set.resolve(Capability::Shell),
            ResolvedCapability {
                level: Full,
                source: CapabilitySource::Project
            }
        );
        set.chat.insert(Capability::Shell, Off);
        assert_eq!(
            set.resolve(Capability::Shell),
            ResolvedCapability {
                level: Off,
                source: CapabilitySource::Chat
            }
        );
        set.chat.insert(Capability::Web, Off);
        assert_eq!(
            set.off(),
            vec![
                Capability::Web,
                Capability::Browser,
                Capability::Chrome,
                Capability::Computer,
                Capability::Sandbox,
                Capability::Shell,
                Capability::Python
            ]
        );
    }

    #[test]
    fn levels_fit_their_capability_and_full_is_never_a_default() {
        use CapabilityScope::*;
        assert!(check_level(Capability::Shell, Full, Project).is_ok());
        assert!(check_level(Capability::Python, Full, Chat).is_ok());
        assert!(check_level(Capability::Shell, Full, Defaults).is_err());
        assert!(check_level(Capability::Shell, Limited, Defaults).is_ok());
        assert!(check_level(Capability::Shell, On, Chat).is_err());
        assert!(check_level(Capability::Web, Limited, Chat).is_err());
        assert!(check_level(Capability::Chrome, Full, Project).is_err());
        assert!(check_level(Capability::Chrome, On, Defaults).is_ok());
        for cap in Capability::ALL {
            assert!(check_level(cap, Off, Defaults).is_ok());
            assert_eq!(Capability::parse(cap.as_str()), Some(cap));
        }
        let d = CapabilityDefaults {
            shell: Full,
            python: On,
            web: Limited,
            ..CapabilityDefaults::default()
        }
        .normalized();
        assert_eq!((d.shell, d.python, d.web), (Limited, Limited, On));
    }

    #[test]
    fn old_settings_move_once() {
        let mut doc = serde_json::json!({
            "browser": {"enabled": true, "ask": true, "showWindow": true},
            "chrome": {"enabled": false, "ask": false, "port": 1},
            "sandbox": {"enabled": true},
            "shell": {"enabled": true, "allowlist": ["git status"]},
            "tools": {"askBeforeWeb": true, "defaultMode": "manual", "alwaysAsk": ["web_fetch"]}
        });
        let log = migrate_legacy_settings(&mut doc).expect("moved");
        assert!(log.iter().any(|l| l == "shell: off (was on in Settings)"));
        assert!(log.iter().any(|l| l == "python: off (was on in Settings)"));
        let s: crate::AppSettings = serde_json::from_value(doc.clone()).expect("parses");
        assert_eq!(s.capabilities.browser, On);
        assert_eq!(s.capabilities.chrome, Off);
        assert_eq!(s.capabilities.sandbox, On);
        assert_eq!(s.capabilities.computer, Off);
        assert_eq!(s.capabilities.shell, Off);
        assert_eq!(s.capabilities.python, Off);
        assert_eq!(s.capabilities.web, On);
        assert_eq!(s.tools.default_mode, crate::PermissionMode::Auto);
        assert_eq!(s.tools.always_ask, vec!["web_fetch", "web_search"]);
        assert_eq!(s.shell.allowlist, vec!["git status"]);
        assert!(s.browser.show_window);
        assert!(doc["browser"].get("ask").is_none());
        assert!(doc["tools"].get("askBeforeWeb").is_none());
        // Once only.
        assert!(migrate_legacy_settings(&mut doc).is_none());
    }

    #[test]
    fn legacy_switches_become_off_capabilities() {
        let mut t = crate::ChatTools {
            disabled_builtins: vec![
                "web_search".into(),
                "web_fetch".into(),
                "artifact".into(),
                "chrome".into(),
            ],
            capabilities: vec![
                CapabilitySetting {
                    capability: Capability::Shell,
                    level: On,
                },
                CapabilitySetting {
                    capability: Capability::Python,
                    level: Limited,
                },
                CapabilitySetting {
                    capability: Capability::Python,
                    level: Full,
                },
            ],
            ..Default::default()
        };
        normalize_chat_tools(&mut t);
        assert_eq!(t.disabled_builtins, vec!["artifact".to_owned()]);
        assert_eq!(
            t.capabilities,
            vec![
                CapabilitySetting {
                    capability: Capability::Web,
                    level: Off
                },
                CapabilitySetting {
                    capability: Capability::Chrome,
                    level: Off
                },
                CapabilitySetting {
                    capability: Capability::Python,
                    level: Full
                },
            ]
        );
    }
}
