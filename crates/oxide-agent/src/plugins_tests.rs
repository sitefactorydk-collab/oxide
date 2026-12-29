use std::collections::BTreeMap;

use oxide_core::{
    AppSettings, ChromeStatus, Extension, ExtensionInfo, ExtensionItem, ExtensionServerType,
    ExtensionStatus, McpCapabilities, McpServerState, McpStatus, McpTransport, PairedBrowser,
    PluginEntry, PluginKind, PluginSource, PluginStatus, Skill, SkillInput, WebSearchProvider,
};

use super::*;
use crate::Skills;

fn server(name: &str, transport: McpTransport, status: McpStatus) -> McpServerState {
    McpServerState {
        name: name.into(),
        transport,
        summary: format!("npx {name}"),
        status,
        error: None,
        era: None,
        protocol_version: None,
        server_name: None,
        server_version: None,
        instructions: None,
        capabilities: McpCapabilities::default(),
        tools: 0,
        resources: 0,
        prompts: 0,
        restarts: 0,
        signed_in: false,
        extension: None,
        trust_changed: false,
        updated_at: 0,
    }
}

fn ext_info(name: &str) -> ExtensionInfo {
    ExtensionInfo {
        name: name.into(),
        display_name: "Weather".into(),
        version: "1.0.0".into(),
        description: "Forecasts for any city".into(),
        long_description: None,
        author: "Ann Example".into(),
        author_url: None,
        homepage: None,
        repository: None,
        license: None,
        manifest_version: "0.3".into(),
        server_type: ExtensionServerType::Node,
        tools: vec![ExtensionItem {
            name: "forecast".into(),
            description: None,
        }],
        prompts: Vec::new(),
        tools_generated: false,
        keywords: Vec::new(),
        platforms: Vec::new(),
        runtimes: BTreeMap::new(),
        fields: Vec::new(),
        icon: Some("data:image/png;base64,AA==".into()),
    }
}

fn extension(name: &str, enabled: bool, status: ExtensionStatus) -> Extension {
    Extension {
        info: Some(ext_info(name)),
        name: name.into(),
        version: "1.0.0".into(),
        enabled,
        status,
        problem: None,
        dir: format!("C:/ext/{name}"),
        values: BTreeMap::new(),
        secrets_set: Vec::new(),
        installed_at: 0,
    }
}

fn skill(folder: &str, enabled: bool) -> Skill {
    Skill {
        name: folder.into(),
        description: format!("Use for {folder}"),
        folder: folder.into(),
        path: format!("C:/skills/{folder}"),
        enabled,
        always: false,
        license: None,
        files: 0,
        problem: None,
        updated_at: 0,
        built_in: false,
        replaces_built_in: false,
    }
}

struct Fixture {
    servers: Vec<McpServerState>,
    tool_names: BTreeMap<String, Vec<String>>,
    extensions: Vec<Extension>,
    skills: Vec<Skill>,
    settings: AppSettings,
    chrome: ChromeStatus,
    computer_supported: bool,
    registry: BTreeMap<String, oxide_core::RegistryRef>,
}

impl Fixture {
    fn new() -> Self {
        Self {
            servers: Vec::new(),
            tool_names: BTreeMap::new(),
            extensions: Vec::new(),
            skills: Vec::new(),
            settings: AppSettings::default(),
            chrome: ChromeStatus::default(),
            computer_supported: true,
            registry: BTreeMap::new(),
        }
    }

    fn build(&self) -> Vec<PluginEntry> {
        build(&PluginSources {
            servers: &self.servers,
            tool_names: &self.tool_names,
            extensions: &self.extensions,
            skills: &self.skills,
            settings: &self.settings,
            chrome: &self.chrome,
            computer_supported: self.computer_supported,
            registry: &self.registry,
            bundles: &[],
        })
    }
}

fn find<'a>(list: &'a [PluginEntry], id: &str) -> &'a PluginEntry {
    list.iter()
        .find(|e| e.id == id)
        .unwrap_or_else(|| panic!("{id} is in the list"))
}

#[test]
fn every_kind_is_in_the_list_with_its_status() {
    let mut f = Fixture::new();
    let mut everything = server("everything", McpTransport::Stdio, McpStatus::Running);
    everything.tools = 2;
    everything.server_name = Some("example-servers/everything".into());
    everything.server_version = Some("1.0.0".into());
    f.tool_names
        .insert("everything".into(), vec!["echo".into(), "add".into()]);
    let mut broken = server("broken", McpTransport::Stdio, McpStatus::Error);
    broken.error = Some("The command “nope” wasn’t found.".into());
    let docs = server("docs", McpTransport::Http, McpStatus::NeedsAuth);
    let off = server("off", McpTransport::Stdio, McpStatus::Disabled);
    let mut weather_server = server("weather", McpTransport::Stdio, McpStatus::Running);
    weather_server.extension = Some("Weather".into());
    weather_server.tools = 1;
    f.tool_names
        .insert("weather".into(), vec!["forecast".into()]);
    f.servers = vec![everything, broken, docs, off, weather_server];
    f.extensions = vec![extension("weather", true, ExtensionStatus::Ready)];
    f.skills = vec![skill("web-research", true), skill("haiku", false)];

    let list = f.build();
    // Connectors first (config order), the extension's server only once, as the extension.
    let ids: Vec<&str> = list.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "connector:everything",
            "connector:broken",
            "connector:docs",
            "connector:off",
            "extension:weather",
            "skill:web-research",
            "skill:haiku",
            "builtIn:chrome",
            "builtIn:browser",
            "builtIn:computer",
            "builtIn:web-search",
        ]
    );

    let e = find(&list, "connector:everything");
    assert_eq!(e.kind, PluginKind::Connector);
    assert_eq!(e.source, PluginSource::Local);
    assert_eq!(e.status, PluginStatus::Ready);
    assert_eq!(e.tools, 2);
    assert_eq!(e.tool_names, ["echo", "add"]);
    assert_eq!(e.note.as_deref(), Some("example-servers/everything 1.0.0"));
    assert!(e.enabled && e.can_toggle && e.removable);

    let b = find(&list, "connector:broken");
    assert_eq!(b.status, PluginStatus::Failed);
    assert_eq!(
        b.problem.as_deref(),
        Some("The command “nope” wasn’t found.")
    );
    assert!(b.needs_attention());
    assert_eq!(b.tools, 0);

    let d = find(&list, "connector:docs");
    assert_eq!(d.source, PluginSource::Remote);
    assert_eq!(d.status, PluginStatus::NeedsSignIn);
    assert!(d.needs_attention());

    let o = find(&list, "connector:off");
    assert_eq!(o.status, PluginStatus::Off);
    assert!(!o.enabled && !o.needs_attention());

    let w = find(&list, "extension:weather");
    assert_eq!(w.kind, PluginKind::Extension);
    assert_eq!(w.name, "Weather");
    assert_eq!(w.description, "Forecasts for any city");
    assert_eq!(w.status, PluginStatus::Ready);
    assert_eq!(w.tool_names, ["forecast"]);
    assert_eq!(w.server.as_deref(), Some("weather"));
    assert!(w.icon.is_some());

    let r = find(&list, "skill:web-research");
    assert_eq!((r.kind, r.status), (PluginKind::Skill, PluginStatus::Ready));
    assert_eq!(r.folder.as_deref(), Some("web-research"));
    let h = find(&list, "skill:haiku");
    assert_eq!(h.status, PluginStatus::Off);
    assert!(!h.enabled);
}

#[test]
fn extensions_show_setup_problems_and_their_manifest_tools() {
    let mut f = Fixture::new();
    let mut needs = extension("weather", true, ExtensionStatus::NeedsSetup);
    needs.problem = Some("Fill in: API key".into());
    f.extensions = vec![needs];
    let list = f.build();
    let w = find(&list, "extension:weather");
    assert_eq!(w.status, PluginStatus::NeedsSetup);
    assert_eq!(w.problem.as_deref(), Some("Fill in: API key"));
    assert!(w.needs_attention());
    // No server yet: the manifest's tools.
    assert_eq!(
        (w.tools, w.tool_names.clone()),
        (1, vec!["forecast".to_owned()])
    );

    // Missing Node.js shows as the server's error.
    let mut f = Fixture::new();
    f.extensions = vec![extension("weather", true, ExtensionStatus::Ready)];
    let mut s = server("weather", McpTransport::Stdio, McpStatus::Error);
    s.extension = Some("Weather".into());
    s.error = Some("Node.js isn’t installed.".into());
    f.servers = vec![s];
    let w = find(&f.build(), "extension:weather").clone();
    assert_eq!(w.status, PluginStatus::Failed);
    assert_eq!(w.problem.as_deref(), Some("Node.js isn’t installed."));

    // Turned off: off, whatever else.
    let mut f = Fixture::new();
    f.extensions = vec![extension("weather", false, ExtensionStatus::NeedsSetup)];
    let w = find(&f.build(), "extension:weather").clone();
    assert_eq!(w.status, PluginStatus::Off);
    assert!(!w.needs_attention());
}

#[test]
fn a_server_waiting_for_trust_needs_attention() {
    let mut f = Fixture::new();
    let mut s = server("everything", McpTransport::Stdio, McpStatus::NeedsTrust);
    s.trust_changed = true;
    f.servers = vec![s];
    let e = find(&f.build(), "connector:everything").clone();
    assert_eq!(e.status, PluginStatus::NeedsTrust);
    assert!(e.problem.as_deref().is_some_and(|p| p.contains("changed")));
    assert!(e.needs_attention());
}

#[test]
fn built_in_tools_follow_their_settings() {
    let mut f = Fixture::new();
    let list = f.build();
    for id in [
        "builtIn:chrome",
        "builtIn:browser",
        "builtIn:computer",
        "builtIn:web-search",
    ] {
        let e = find(&list, id);
        assert_eq!(e.kind, PluginKind::BuiltIn);
        assert_eq!(e.source, PluginSource::Included);
        assert!(!e.removable, "{id} can't be removed");
        assert_eq!(e.settings.as_deref(), id.strip_prefix("builtIn:"));
    }
    assert_eq!(find(&list, "builtIn:chrome").status, PluginStatus::Off);
    assert_eq!(find(&list, "builtIn:browser").status, PluginStatus::Off);
    // Anthropic's own search is on by default.
    let ws = find(&list, "builtIn:web-search");
    assert_eq!(ws.status, PluginStatus::Ready);
    assert_eq!(ws.note.as_deref(), Some("Anthropic models only"));
    assert!(!ws.can_toggle);

    // Chrome: not paired → set up; paired → waiting; connected → ready; port taken → failed.
    f.settings.capabilities.chrome = oxide_core::CapabilityLevel::On;
    assert_eq!(
        find(&f.build(), "builtIn:chrome").status,
        PluginStatus::NeedsSetup
    );
    f.chrome.paired = vec![PairedBrowser {
        id: "b1".into(),
        name: "Chrome 142 on Windows".into(),
        extension_id: "abcdefghijklmnop".into(),
        paired_at: 0,
        last_seen: None,
    }];
    assert_eq!(
        find(&f.build(), "builtIn:chrome").status,
        PluginStatus::Waiting
    );
    f.chrome.connected = Some("Chrome 142 on Windows".into());
    let c = find(&f.build(), "builtIn:chrome").clone();
    assert_eq!(c.status, PluginStatus::Ready);
    assert_eq!(c.note.as_deref(), Some("Connected: Chrome 142 on Windows"));
    f.chrome.error = Some("Port 52790 is taken.".into());
    assert_eq!(
        find(&f.build(), "builtIn:chrome").status,
        PluginStatus::Failed
    );

    f.settings.capabilities.computer = oxide_core::CapabilityLevel::On;
    f.computer_supported = false;
    assert_eq!(
        find(&f.build(), "builtIn:computer").status,
        PluginStatus::Failed
    );

    f.settings.web_search.provider = WebSearchProvider::Brave;
    assert_eq!(
        find(&f.build(), "builtIn:web-search").note.as_deref(),
        Some("Brave Search")
    );
    f.settings.web_search.provider = WebSearchProvider::None;
    f.settings.web_search.anthropic_native = false;
    assert_eq!(
        find(&f.build(), "builtIn:web-search").status,
        PluginStatus::Off
    );
}

#[test]
fn ids_name_what_they_point_at() {
    for id in [
        "connector:everything",
        "extension:weather",
        "skill:web-research",
        "builtIn:chrome",
        "builtIn:browser",
        "builtIn:computer",
        "builtIn:web-search",
    ] {
        let t = PluginTarget::parse(id).expect("parses");
        assert_eq!(t.id(), id);
    }
    // A server name may hold a colon.
    assert_eq!(
        PluginTarget::parse("connector:a:b"),
        Ok(PluginTarget::Server("a:b".into()))
    );
    assert!(PluginTarget::parse("builtIn:sandbox").is_err());
    assert!(PluginTarget::parse("skill:").is_err());
    assert!(PluginTarget::parse("everything").is_err());
    assert!(PluginTarget::parse("theme:dark").is_err());
}

#[test]
fn set_enabled_reaches_each_kind() {
    assert_eq!(
        PluginTarget::parse("connector:everything"),
        Ok(PluginTarget::Server("everything".into()))
    );
    assert_eq!(
        PluginTarget::parse("extension:weather"),
        Ok(PluginTarget::Extension("weather".into()))
    );
    assert_eq!(
        PluginTarget::parse("skill:web-research"),
        Ok(PluginTarget::Skill("web-research".into()))
    );
    let mut s = AppSettings::default();
    set_built_in(&mut s, BuiltIn::Chrome, true).expect("chrome");
    set_built_in(&mut s, BuiltIn::Browser, true).expect("browser");
    set_built_in(&mut s, BuiltIn::Computer, true).expect("computer");
    let c = &s.capabilities;
    assert!(c.chrome.is_on() && c.browser.is_on() && c.computer.is_on());
    set_built_in(&mut s, BuiltIn::Browser, false).expect("browser off");
    assert!(!s.capabilities.browser.is_on() && s.capabilities.chrome.is_on());
    // Web search is set up in Settings, and nothing changes.
    let before = s.clone();
    assert!(set_built_in(&mut s, BuiltIn::WebSearch, false).is_err());
    assert_eq!(s, before);
}

#[test]
fn built_ins_cant_be_removed() {
    assert!(PluginTarget::Server("x".into()).removable());
    assert!(PluginTarget::Extension("x".into()).removable());
    assert!(PluginTarget::Skill("x".into()).removable());
    for b in BuiltIn::ALL {
        assert!(!PluginTarget::BuiltIn(b).removable());
    }
}

#[test]
fn a_skill_turned_off_leaves_the_system_prompt() {
    let dir = tempfile::tempdir().expect("tmp");
    let skills = Skills::new(dir.path().to_path_buf());
    let s = skills
        .create(&SkillInput {
            name: "web-research".into(),
            description: "Use when the user asks to look something up".into(),
            body: "Search, then read at least two pages.".into(),
        })
        .expect("created");
    skills.set_always(&s.folder, true).expect("always");
    let prompt = |sk: &Skills| {
        let usable: Vec<(String, String)> = sk
            .usable()
            .into_iter()
            .map(|s| (s.name, s.description))
            .collect();
        crate::skills::skills_prompt(&usable)
    };
    assert!(prompt(&skills).is_some_and(|p| p.contains("web-research")));
    assert_eq!(skills.always_blocks().len(), 1);

    // What the Plugins page's switch does for a skill.
    let Ok(PluginTarget::Skill(folder)) = PluginTarget::parse(&format!("skill:{}", s.folder))
    else {
        panic!("a skill id");
    };
    skills.set_enabled(&folder, false).expect("off");
    assert_eq!(prompt(&skills), None);
    assert!(skills.always_blocks().is_empty());
    let entry = skill_entry(&skills, &folder);
    assert_eq!(entry.status, PluginStatus::Off);

    skills.set_enabled(&folder, true).expect("on");
    assert!(prompt(&skills).is_some_and(|p| p.contains("web-research")));
    assert_eq!(skill_entry(&skills, &folder).status, PluginStatus::Ready);
}

fn skill_entry(skills: &Skills, folder: &str) -> PluginEntry {
    let mut f = Fixture::new();
    f.skills = skills.list();
    find(&f.build(), &format!("skill:{folder}")).clone()
}

#[test]
fn connectors_from_the_registry_say_so() {
    let mut f = Fixture::new();
    f.servers = vec![
        server("docs", McpTransport::Http, McpStatus::Running),
        server("mine", McpTransport::Stdio, McpStatus::Running),
    ];
    let r = oxide_core::RegistryRef {
        name: "com.microsoft/microsoft-learn-mcp".into(),
        version: "1.0.0".into(),
        option: "remote:0".into(),
        values: BTreeMap::new(),
    };
    f.registry.insert("docs".into(), r.clone());
    let list = f.build();
    assert_eq!(find(&list, "connector:docs").registry, Some(r));
    assert_eq!(find(&list, "connector:mine").registry, None);
}

#[test]
fn bundle_ids_round_trip() {
    let t = PluginTarget::parse("bundle:tools@acme-tools").expect("parses");
    assert_eq!(t, PluginTarget::Bundle("tools@acme-tools".into()));
    assert_eq!(t.id(), "bundle:tools@acme-tools");
    assert!(t.removable());
}
