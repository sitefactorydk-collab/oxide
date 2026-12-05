//! Bundles against a table of downloads: marketplaces from GitHub and by address, every
//! source Oxide fetches, install, settings, updates and removal leaving nothing behind.

use std::collections::HashMap;
use std::sync::Mutex as StdMutex;

use oxide_mcp::archive::write_zip;
use oxide_mcp::oauth::{MemoryTokens, TokenStore};
use serde_json::json;

use super::fetch::{FetchFuture, github_zip, sha256_hex};
use super::*;
use crate::plugins::{self, PluginSources};

/// Downloads from a table; anything else is "not found".
#[derive(Default)]
struct Table(StdMutex<HashMap<String, Vec<u8>>>);

impl Table {
    fn put(&self, url: &str, bytes: Vec<u8>) {
        lock(&self.0).insert(url.to_owned(), bytes);
    }
}

impl Fetch for Table {
    fn get<'a>(&'a self, url: &'a str, _max: u64) -> FetchFuture<'a> {
        let found = lock(&self.0).get(url).cloned();
        Box::pin(async move { found.ok_or_else(|| format!("{url} wasn't found")) })
    }
}

struct NoMcp;
impl oxide_mcp::ManagerSink for NoMcp {
    fn event(&self, _: oxide_core::McpEvent) {}
}
impl oxide_mcp::UserAgent for NoMcp {
    fn sample(
        &self,
        _: Value,
        _: Option<String>,
    ) -> futures_util::future::BoxFuture<'_, Result<Value, String>> {
        Box::pin(async { Err("no".into()) })
    }
    fn open_url(&self, _: &str) -> Result<(), String> {
        Ok(())
    }
}

struct Fixture {
    _tmp: tempfile::TempDir,
    data: PathBuf,
    table: Arc<Table>,
    tokens: Arc<MemoryTokens>,
    mcp: McpManager,
    skills: Skills,
    bundles: Bundles,
}

async fn fixture() -> Fixture {
    let tmp = tempfile::tempdir().expect("tempdir");
    let data = tmp.path().to_path_buf();
    let tokens = Arc::new(MemoryTokens::default());
    let mcp = McpManager::new(
        data.join("oxide_config.json"),
        None,
        Arc::new(NoMcp),
        Arc::new(NoMcp),
        tokens.clone(),
        // Local servers wait for trust, so none of the test's commands ever runs.
        oxide_mcp::ManagerOptions {
            trust_file: Some(data.join("mcp-trust.json")),
            ..Default::default()
        },
    );
    // Started once with an empty config, so the trust file exists and new commands wait.
    mcp.start().await.expect("starts");
    let skills = Skills::new(data.join("skills"));
    let table = Arc::new(Table::default());
    let bundles = Bundles::new(
        data.join("plugins"),
        skills.clone(),
        mcp.clone(),
        table.clone(),
    );
    Fixture {
        _tmp: tmp,
        data,
        table,
        tokens,
        mcp,
        skills,
        bundles,
    }
}

fn zip(files: &[(&str, String)]) -> Vec<u8> {
    let entries: Vec<(&str, &[u8])> = files.iter().map(|(n, t)| (*n, t.as_bytes())).collect();
    write_zip(&entries)
}

const SKILL: &str = "---\nname: deploy\ndescription: Deploys things\n---\nScripts are in ${CLAUDE_PLUGIN_ROOT}/scripts. The API is ${user_config.api_url}; the token is ${user_config.token}.\n";

/// The `tools` plugin's files under `prefix` (one skill, one local server, hooks and
/// commands Oxide doesn't use), at `version`.
fn tools_files(prefix: &str, version: &str) -> Vec<(String, String)> {
    vec![
        (
            format!("{prefix}.claude-plugin/plugin.json"),
            json!({
                "name": "tools",
                "displayName": "Acme Tools",
                "version": version,
                "description": "Deploying, the Acme way",
                "author": {"name": "Acme"},
                "userConfig": {
                    "api_url": {"type": "string", "title": "API address", "description": "Where the API is", "default": "https://api.acme.example"},
                    "token": {"type": "string", "title": "API token", "description": "Your token", "sensitive": true, "required": true}
                }
            })
            .to_string(),
        ),
        (format!("{prefix}skills/deploy/SKILL.md"), SKILL.to_owned()),
        (format!("{prefix}skills/deploy/notes.txt"), "${CLAUDE_PLUGIN_ROOT} stays".to_owned()),
        (
            format!("{prefix}.mcp.json"),
            json!({"mcpServers": {"api": {
                "command": "node",
                "args": ["${CLAUDE_PLUGIN_ROOT}/server.js", "--url", "${user_config.api_url}"],
                "env": {"TOKEN": "${user_config.token}"}
            }}})
            .to_string(),
        ),
        (format!("{prefix}server.js"), "// server".to_owned()),
        (format!("{prefix}hooks/hooks.json"), "{\"hooks\": {}}".to_owned()),
        (format!("{prefix}commands/status.md"), "status".to_owned()),
    ]
}

/// The `acme/market` repository as GitHub zips it: the marketplace with `tools` inside, and
/// entries pointing elsewhere.
fn market_zip(version: &str, archive_sha: &str) -> Vec<u8> {
    let mut files = vec![(
        "market-main/.claude-plugin/marketplace.json".to_owned(),
        json!({
            "name": "acme-tools",
            "description": "Acme's plugins",
            "owner": {"name": "Acme"},
            "plugins": [
                {"name": "tools", "source": "./plugins/tools", "category": "deploy"},
                {"name": "remote", "source": {"source": "github", "repo": "acme/remote", "ref": "v1"}},
                {"name": "sub", "source": {"source": "git-subdir", "url": "https://github.com/acme/mono.git", "path": "plugins/sub"}},
                {"name": "zipped", "source": {"source": "archive", "url": "https://dl.acme.example/zipped.zip", "sha256": archive_sha}},
                {"name": "npm-one", "source": {"source": "npm", "package": "@acme/one"}}
            ]
        })
        .to_string(),
    )];
    files.extend(tools_files("market-main/plugins/tools/", version));
    let refs: Vec<(&str, String)> = files.iter().map(|(n, t)| (n.as_str(), t.clone())).collect();
    zip(&refs)
}

fn remote_zip() -> Vec<u8> {
    zip(&[
        (
            "remote-1.0/.claude-plugin/plugin.json",
            json!({"name": "remote", "version": "1.0"}).to_string(),
        ),
        (
            "remote-1.0/.mcp.json",
            json!({"web": {"type": "http", "url": "https://mcp.acme.example/mcp"}}).to_string(),
        ),
    ])
}

fn zipped_zip() -> Vec<u8> {
    zip(&[(
        "zipped/skills/hello/SKILL.md",
        "---\nname: hello\ndescription: Says hello\n---\nHi.\n".to_owned(),
    )])
}

async fn add_market(f: &Fixture) -> Marketplace {
    f.table.put(
        &github_zip("acme/market", None),
        market_zip("1.0.0", &sha256_hex(&zipped_zip())),
    );
    f.bundles
        .add_marketplace("acme/market")
        .await
        .expect("adds")
}

fn values(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

async fn install_tools(f: &Fixture) -> InstalledBundle {
    let p = f
        .bundles
        .preview_marketplace_plugin("acme-tools", "tools")
        .await
        .expect("preview");
    f.bundles
        .install(&BundleInstall {
            staging_id: p.staging_id,
            values: values(&[("token", "s3cret")]),
            start: false,
        })
        .await
        .expect("installs")
}

fn plugin_list(f: &Fixture) -> Vec<oxide_core::PluginEntry> {
    let servers = f.mcp.states();
    let settings = oxide_core::AppSettings::default();
    let chrome = oxide_core::ChromeStatus::default();
    let bundles = f.bundles.list();
    plugins::build(&PluginSources {
        servers: &servers,
        tool_names: &BTreeMap::new(),
        extensions: &[],
        skills: &f.skills.list(),
        settings: &settings,
        chrome: &chrome,
        computer_supported: false,
        registry: &BTreeMap::new(),
        bundles: &bundles,
    })
}

#[test]
fn marketplace_sources_are_parsed_from_what_users_type() {
    let gh = |repo: &str, r: Option<&str>| MarketSource::Github {
        repo: repo.into(),
        reference: r.map(str::to_owned),
    };
    assert_eq!(
        MarketSource::parse("acme/market").expect("ok"),
        gh("acme/market", None)
    );
    assert_eq!(
        MarketSource::parse(" acme/market@v2 ").expect("ok"),
        gh("acme/market", Some("v2"))
    );
    assert_eq!(
        MarketSource::parse("acme/market#main").expect("ok"),
        gh("acme/market", Some("main"))
    );
    assert_eq!(
        MarketSource::parse("https://github.com/acme/market.git").expect("ok"),
        gh("acme/market", None)
    );
    assert_eq!(
        MarketSource::parse("https://plugins.acme.example/marketplace.json").expect("ok"),
        MarketSource::Url {
            url: "https://plugins.acme.example/marketplace.json".into()
        }
    );
    assert!(MarketSource::parse("http://plugins.acme.example/m.json").is_err());
    assert!(MarketSource::parse("not a repo").is_err());
}

#[tokio::test]
async fn a_github_marketplace_lists_its_plugins() {
    let f = fixture().await;
    let m = add_market(&f).await;
    assert_eq!(m.name, "acme-tools");
    assert_eq!(m.source, "acme/market");
    assert_eq!(m.url, "https://github.com/acme/market");
    assert_eq!(m.plugins.len(), 5);
    let p = |n: &str| m.plugins.iter().find(|p| p.name == n).expect("listed");
    // A plugin inside the marketplace shows its own manifest's name and version.
    assert_eq!(p("tools").display_name, "Acme Tools");
    assert_eq!(p("tools").version.as_deref(), Some("1.0.0"));
    assert_eq!(p("tools").source, "In this marketplace");
    assert!(p("remote").supported);
    assert!(!p("npm-one").supported);
    assert!(
        p("npm-one")
            .why_not
            .as_deref()
            .is_some_and(|w| w.contains("npm"))
    );
    assert!(p("tools").installed.is_none());
    assert_eq!(f.bundles.marketplaces().len(), 1);

    // Adding it again refreshes it; the same name from elsewhere is refused.
    f.bundles
        .add_marketplace("acme/market")
        .await
        .expect("again");
    assert_eq!(f.bundles.marketplaces().len(), 1);
    f.table
        .put(&github_zip("other/market", None), market_zip("1.0.0", "x"));
    let err = f
        .bundles
        .add_marketplace("other/market")
        .await
        .expect_err("taken");
    assert!(err.contains("already have"), "{err}");
}

#[tokio::test]
async fn installing_adds_skills_and_servers_and_removing_takes_both() {
    let f = fixture().await;
    add_market(&f).await;
    let p = f
        .bundles
        .preview_marketplace_plugin("acme-tools", "tools")
        .await
        .expect("preview");
    assert_eq!(p.id, "tools@acme-tools");
    assert_eq!(p.display_name, "Acme Tools");
    assert_eq!(p.skills, ["deploy"]);
    assert_eq!(p.servers.len(), 1);
    let root = f.data.join("plugins").join("acme-tools").join("tools");
    let root_text = path_text(&root);
    assert!(p.servers[0].local);
    assert_eq!(p.servers[0].name, "api");
    assert!(
        p.servers[0]
            .command
            .contains(&format!("{root_text}/server.js")),
        "{}",
        p.servers[0].command
    );
    assert!(p.servers[0].command.contains("https://api.acme.example"));
    assert!(p.unused.iter().any(|u| u == "Hooks"));
    assert!(p.unused.iter().any(|u| u == "Slash commands"));
    assert_eq!(p.fields.len(), 2);
    assert!(p.installed_version.is_none());

    // A required option left empty keeps the preview open.
    let err = f
        .bundles
        .install(&BundleInstall {
            staging_id: p.staging_id.clone(),
            values: BTreeMap::new(),
            start: false,
        })
        .await
        .expect_err("needs the token");
    assert!(err.contains("API token"), "{err}");
    let b = f
        .bundles
        .install(&BundleInstall {
            staging_id: p.staging_id.clone(),
            values: values(&[("token", "s3cret"), ("api_url", "https://eu.acme.example")]),
            start: false,
        })
        .await
        .expect("installs");
    assert_eq!(b.skills, ["deploy"]);
    assert_eq!(b.servers, ["api"]);
    assert!(root.join("server.js").is_file());

    // The skill: placeholders filled in its Markdown, other files as they were.
    let skill = std::fs::read_to_string(f.data.join("skills/deploy/SKILL.md")).expect("skill");
    assert!(skill.contains(&format!("{root_text}/scripts")));
    assert!(skill.contains("https://eu.acme.example"));
    assert!(skill.contains("[API token is kept secret]"));
    assert!(!skill.contains("s3cret"));
    let notes = std::fs::read_to_string(f.data.join("skills/deploy/notes.txt")).expect("notes");
    assert_eq!(notes, "${CLAUDE_PLUGIN_ROOT} stays");
    assert_eq!(
        f.skills.origin("deploy").as_deref(),
        Some("plugin:tools@acme-tools")
    );

    // The server: in the config with the secret as a placeholder, the secret in the keychain.
    let cfg = f.mcp.server_config("api").expect("server");
    assert_eq!(
        cfg.args,
        [
            format!("{root_text}/server.js"),
            "--url".into(),
            "https://eu.acme.example".into()
        ]
    );
    assert_eq!(cfg.env["TOKEN"], "${oxide-secret:user_config.token}");
    assert_eq!(cfg.env["CLAUDE_PLUGIN_ROOT"], root_text);
    let config_text = std::fs::read_to_string(f.data.join("oxide_config.json")).expect("config");
    assert!(!config_text.contains("s3cret"));
    let saved = f
        .tokens
        .load("mcp-secret:api:user_config.token")
        .await
        .expect("loads");
    assert_eq!(saved.as_deref(), Some("s3cret"));
    // Not started: it waits for the user's OK.
    assert_eq!(
        f.mcp.state("api").expect("state").status,
        oxide_core::McpStatus::NeedsTrust
    );

    // The Plugins list: one bundle row, its parts point at it and can't be removed alone.
    let list = plugin_list(&f);
    let row = list
        .iter()
        .find(|e| e.id == "bundle:tools@acme-tools")
        .expect("bundle row");
    assert_eq!(row.kind, oxide_core::PluginKind::Bundle);
    assert_eq!(row.name, "Acme Tools");
    assert!(
        row.note
            .as_deref()
            .is_some_and(|n| n.contains("1 skill") && n.contains("1 connector"))
    );
    for part in ["connector:api", "skill:deploy"] {
        let e = list.iter().find(|e| e.id == part).expect("part");
        assert_eq!(e.bundle.as_deref(), Some("bundle:tools@acme-tools"));
        assert!(!e.removable);
    }
    let market = &f.bundles.marketplaces()[0];
    let tools = market
        .plugins
        .iter()
        .find(|p| p.name == "tools")
        .expect("tools");
    assert_eq!(tools.installed.as_deref(), Some("1.0.0"));
    assert!(!tools.update);

    // Off and on together.
    f.bundles.set_enabled(&b.id, false).await.expect("off");
    assert!(!f.skills.list()[0].enabled);
    assert!(!f.mcp.server_config("api").expect("server").enabled);
    assert!(f.skills.usable().is_empty());
    f.bundles.set_enabled(&b.id, true).await.expect("on");
    assert!(f.skills.list()[0].enabled);

    // Removed: skill, server, secret, files and data folder.
    f.bundles.remove(&b.id).await.expect("removes");
    assert!(f.skills.list().is_empty());
    assert!(f.mcp.server_config("api").is_err());
    assert!(
        f.tokens
            .load("mcp-secret:api:user_config.token")
            .await
            .expect("loads")
            .is_none()
    );
    assert!(!root.exists());
    assert!(!f.data.join("plugins/.data/tools-acme-tools").exists());
    assert!(f.bundles.list().is_empty());
    assert!(
        !f.data
            .join("plugins/.staging")
            .read_dir()
            .is_ok_and(|mut d| d.next().is_some())
    );
}

#[tokio::test]
async fn github_subfolder_and_zip_sources_are_fetched_and_checked() {
    let f = fixture().await;
    add_market(&f).await;
    f.table
        .put(&github_zip("acme/remote", Some("v1")), remote_zip());
    let p = f
        .bundles
        .preview_marketplace_plugin("acme-tools", "remote")
        .await
        .expect("remote");
    assert_eq!(p.servers.len(), 1);
    assert!(!p.servers[0].local);
    assert_eq!(p.servers[0].command, "https://mcp.acme.example/mcp");
    f.bundles.discard(&p.staging_id);

    f.table.put(
        &github_zip("acme/mono", None),
        zip(&[(
            "mono-main/plugins/sub/skills/sub-skill/SKILL.md",
            "---\nname: sub-skill\ndescription: From a monorepo\n---\nx\n".to_owned(),
        )]),
    );
    let p = f
        .bundles
        .preview_marketplace_plugin("acme-tools", "sub")
        .await
        .expect("subfolder");
    assert_eq!(p.skills, ["sub-skill"]);
    f.bundles.discard(&p.staging_id);

    // The zip's checksum must match.
    f.table.put(
        "https://dl.acme.example/zipped.zip",
        b"something else".to_vec(),
    );
    let err = f
        .bundles
        .preview_marketplace_plugin("acme-tools", "zipped")
        .await
        .expect_err("checksum");
    assert!(err.contains("checksum"), "{err}");
    f.table
        .put("https://dl.acme.example/zipped.zip", zipped_zip());
    let p = f
        .bundles
        .preview_marketplace_plugin("acme-tools", "zipped")
        .await
        .expect("zip");
    assert_eq!(p.skills, ["hello"]);

    let err = f
        .bundles
        .preview_marketplace_plugin("acme-tools", "npm-one")
        .await
        .expect_err("npm");
    assert!(err.contains("npm"));
}

#[tokio::test]
async fn updates_keep_names_settings_secrets_and_switches() {
    let f = fixture().await;
    add_market(&f).await;
    let b = install_tools(&f).await;
    // The user turns the skill off and makes it always included.
    f.skills.set_enabled("deploy", false).expect("off");
    f.skills.set_always("deploy", true).expect("always");

    // Same files: nothing new.
    let p = f.bundles.preview_update(&b.id).await.expect("checks");
    assert!(p.unchanged);
    f.bundles.discard(&p.staging_id);

    // A new version in the marketplace.
    f.table.put(
        &github_zip("acme/market", None),
        market_zip("1.1.0", &sha256_hex(&zipped_zip())),
    );
    f.bundles
        .refresh_marketplace("acme-tools")
        .await
        .expect("refresh");
    let tools = f.bundles.marketplaces()[0]
        .plugins
        .iter()
        .find(|p| p.name == "tools")
        .cloned()
        .expect("tools");
    assert!(tools.update);
    let p = f.bundles.preview_update(&b.id).await.expect("update");
    assert!(!p.unchanged);
    assert_eq!(p.installed_version.as_deref(), Some("1.0.0"));
    assert_eq!(p.version.as_deref(), Some("1.1.0"));
    let token = p.fields.iter().find(|x| x.key == "token").expect("token");
    assert!(token.saved, "the saved secret counts as filled in");
    // Leaving the secret empty keeps it.
    let b2 = f
        .bundles
        .install(&BundleInstall {
            staging_id: p.staging_id,
            values: BTreeMap::new(),
            start: false,
        })
        .await
        .expect("updates");
    assert_eq!(b2.version.as_deref(), Some("1.1.0"));
    assert_eq!(b2.servers, ["api"]);
    assert_eq!(b2.skills, ["deploy"]);
    assert_eq!(b2.installed_at, b.installed_at);
    let skill = f
        .skills
        .list()
        .into_iter()
        .find(|s| s.folder == "deploy")
        .expect("skill");
    assert!(!skill.enabled && skill.always);
    let saved = f
        .tokens
        .load("mcp-secret:api:user_config.token")
        .await
        .expect("loads");
    assert_eq!(saved.as_deref(), Some("s3cret"));
    assert!(!f.bundles.marketplaces()[0].plugins[0].update);

    // Changing a setting: the installed copy, nothing downloaded.
    let p = f.bundles.preview_installed(&b.id).await.expect("configure");
    let url = p.fields.iter().find(|x| x.key == "api_url").expect("url");
    assert!(url.value.is_none(), "the default was used");
    f.bundles
        .install(&BundleInstall {
            staging_id: p.staging_id,
            values: values(&[("api_url", "https://us.acme.example")]),
            start: false,
        })
        .await
        .expect("saves");
    let cfg = f.mcp.server_config("api").expect("server");
    assert_eq!(cfg.args[2], "https://us.acme.example");
    let p = f.bundles.preview_installed(&b.id).await.expect("again");
    let url = p.fields.iter().find(|x| x.key == "api_url").expect("url");
    assert_eq!(url.value.as_deref(), Some("https://us.acme.example"));
    f.bundles.discard(&p.staging_id);
}

#[tokio::test]
async fn names_already_taken_get_the_plugins_name() {
    let f = fixture().await;
    add_market(&f).await;
    f.mcp
        .save_server(
            oxide_mcp::config::entry_to_config("api", &json!({"command": "mine"})).expect("cfg"),
            None,
        )
        .await
        .expect("own server");
    f.skills
        .create(&oxide_core::SkillInput {
            name: "deploy".into(),
            description: "My own".into(),
            body: "Mine".into(),
        })
        .expect("own skill");
    let b = install_tools(&f).await;
    assert_eq!(b.servers, ["tools-api"]);
    assert_eq!(b.skills, ["tools-deploy"]);
    // The user's own are untouched, and stay after the plugin goes.
    f.bundles.remove(&b.id).await.expect("removes");
    assert_eq!(f.mcp.server_config("api").expect("mine").command, "mine");
    assert!(f.skills.has_folder("deploy"));
}

#[tokio::test]
async fn a_bundle_from_a_zip_file_installs_and_a_skill_zip_is_not_one() {
    let f = fixture().await;
    let files = tools_files("tools-1.0/", "1.0.0");
    let refs: Vec<(&str, String)> = files.iter().map(|(n, t)| (n.as_str(), t.clone())).collect();
    let file = f.data.join("tools.zip");
    std::fs::write(&file, zip(&refs)).expect("write");
    let p = f
        .bundles
        .preview_file(&file)
        .await
        .expect("reads")
        .expect("a bundle");
    assert_eq!(p.id, "tools@file");
    assert!(p.marketplace.is_none());
    let b = f
        .bundles
        .install(&BundleInstall {
            staging_id: p.staging_id,
            values: values(&[("token", "t")]),
            start: true,
        })
        .await
        .expect("installs");
    assert!(PathBuf::from(&b.path).join("server.js").is_file());
    assert!(f.bundles.preview_update(&b.id).await.is_err());

    let skill = f.data.join("skill.zip");
    std::fs::write(
        &skill,
        zip(&[("x/SKILL.md", "---\nname: x\ndescription: y\n---\n".into())]),
    )
    .expect("write");
    assert!(
        f.bundles
            .preview_file(&skill)
            .await
            .expect("reads")
            .is_none()
    );
}

#[tokio::test]
async fn a_marketplace_by_address_and_removing_a_marketplace() {
    let f = fixture().await;
    f.table.put(
        "https://plugins.acme.example/marketplace.json",
        json!({
            "name": "by-address",
            "owner": {"name": "Acme"},
            "plugins": [
                {"name": "inside", "source": "./plugins/inside"},
                {"name": "remote", "source": {"source": "github", "repo": "acme/remote", "ref": "v1"}}
            ]
        })
        .to_string()
        .into_bytes(),
    );
    f.table
        .put(&github_zip("acme/remote", Some("v1")), remote_zip());
    let m = f
        .bundles
        .add_marketplace("https://plugins.acme.example/marketplace.json")
        .await
        .expect("adds");
    let inside = m
        .plugins
        .iter()
        .find(|p| p.name == "inside")
        .expect("inside");
    assert!(!inside.supported);
    assert!(
        f.bundles
            .preview_marketplace_plugin("by-address", "inside")
            .await
            .is_err()
    );
    let p = f
        .bundles
        .preview_marketplace_plugin("by-address", "remote")
        .await
        .expect("remote");
    f.bundles
        .install(&BundleInstall {
            staging_id: p.staging_id,
            values: BTreeMap::new(),
            start: true,
        })
        .await
        .expect("installs");
    assert!(f.mcp.server_config("web").is_ok());

    // Removing the marketplace removes what came from it.
    f.bundles
        .remove_marketplace("by-address")
        .await
        .expect("removes");
    assert!(f.bundles.marketplaces().is_empty());
    assert!(f.bundles.list().is_empty());
    assert!(f.mcp.server_config("web").is_err());

    // When it can't be reached, the saved list stays and says why.
    add_market(&f).await;
    lock(&f.table.0).clear();
    let err = f
        .bundles
        .refresh_marketplace("acme-tools")
        .await
        .expect_err("offline");
    assert!(err.contains("wasn't found"));
    let m = &f.bundles.marketplaces()[0];
    assert_eq!(m.plugins.len(), 5);
    assert!(m.problem.is_some());
}

#[tokio::test]
async fn reserved_names_and_escaping_paths_are_refused() {
    let f = fixture().await;
    f.table.put(
        "https://x.example/m.json",
        json!({"name": "claude-plugins-official", "owner": {"name": "x"}, "plugins": []})
            .to_string()
            .into_bytes(),
    );
    let err = f
        .bundles
        .add_marketplace("https://x.example/m.json")
        .await
        .expect_err("reserved");
    assert!(err.contains("Anthropic"), "{err}");

    let file = f.data.join("bad.zip");
    std::fs::write(
        &file,
        zip(&[(
            "bad/.claude-plugin/plugin.json",
            json!({"name": "bad", "skills": ["./../../outside"]}).to_string(),
        )]),
    )
    .expect("write");
    let err = f.bundles.preview_file(&file).await.expect_err("escapes");
    assert!(err.contains("outside"), "{err}");

    let file = f.data.join("empty.zip");
    std::fs::write(
        &file,
        zip(&[(
            "e/.claude-plugin/plugin.json",
            json!({"name": "e"}).to_string(),
        )]),
    )
    .expect("write");
    let err = f
        .bundles
        .preview_file(&file)
        .await
        .expect_err("nothing usable");
    assert!(err.contains("nothing"), "{err}");
}

/// Tauri commands await these, so each future must be `Send` (checked when compiling).
#[test]
fn futures_are_send() {
    fn send<T: Send>(_: &T) {}
    fn check(b: &Bundles, req: &BundleInstall) {
        send(&b.add_marketplace("acme/market"));
        send(&b.refresh_marketplace("m"));
        send(&b.remove_marketplace("m"));
        send(&b.preview_marketplace_plugin("m", "p"));
        send(&b.preview_update("p@m"));
        send(&b.preview_installed("p@m"));
        send(&b.preview_file(Path::new("x.zip")));
        send(&b.install(req));
        send(&b.set_enabled("p@m", true));
        send(&b.remove("p@m"));
    }
    let _ = check;
}

/// The sample in `docs/samples/test-marketplace` (the manual check's marketplace) installs:
/// one plugin with a skill and a server, one Oxide can't fetch, the unused parts listed.
#[tokio::test]
async fn the_sample_test_marketplace_installs() {
    let f = fixture().await;
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/samples/test-marketplace");
    let files: Vec<(String, String)> = fetch::files(&dir)
        .into_iter()
        .map(|rel| {
            let text = std::fs::read_to_string(dir.join(&rel)).expect("text file");
            (format!("oxide-test-plugins-main/{rel}"), text)
        })
        .collect();
    let refs: Vec<(&str, String)> = files.iter().map(|(n, t)| (n.as_str(), t.clone())).collect();
    f.table
        .put(&github_zip("oxide/test-plugins", None), zip(&refs));
    let m = f
        .bundles
        .add_marketplace("oxide/test-plugins")
        .await
        .expect("adds");
    assert_eq!(m.name, "oxide-test-plugins");
    let npm = m
        .plugins
        .iter()
        .find(|p| p.name == "from-npm")
        .expect("listed");
    assert!(!npm.supported);

    let p = f
        .bundles
        .preview_marketplace_plugin("oxide-test-plugins", "team-tools")
        .await
        .expect("preview");
    assert_eq!(p.display_name, "Team Tools");
    assert_eq!(p.skills, ["team-report"]);
    assert_eq!(p.servers[0].name, "team");
    assert!(p.unused.iter().any(|u| u == "Hooks"));
    assert!(p.unused.iter().any(|u| u == "Slash commands"));
    let b = f
        .bundles
        .install(&BundleInstall {
            staging_id: p.staging_id,
            values: BTreeMap::new(),
            start: false,
        })
        .await
        .expect("installs without the optional key");
    let cfg = f.mcp.server_config("team").expect("server");
    assert_eq!(cfg.env["TEAM_NAME"], "The Oxide testers");
    // The optional secret wasn't given: nothing to fill in at start-up.
    assert_eq!(cfg.env["TEAM_API_KEY"], "");
    assert!(cfg.args[0].ends_with("/team-tools/server/index.js"));
    let skill = std::fs::read_to_string(f.data.join("skills/team-report/SKILL.md")).expect("skill");
    assert!(skill.contains("for The Oxide testers with"));
    f.bundles.remove(&b.id).await.expect("removes");
    assert!(f.skills.list().is_empty());
}
