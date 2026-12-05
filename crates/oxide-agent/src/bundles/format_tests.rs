use std::collections::BTreeMap;

use serde_json::json;

use super::*;

fn write(root: &Path, rel: &str, text: &str) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().expect("has a parent")).expect("mkdir");
    std::fs::write(p, text).expect("write");
}

fn skill_md(name: &str) -> String {
    format!("---\nname: {name}\ndescription: Does {name} things\n---\nUse it.\n")
}

#[test]
fn names_follow_the_shared_rule() {
    assert!(valid_name("deploy-tools"));
    assert!(valid_name("a.b_c-1"));
    assert!(!valid_name("-x"));
    assert!(!valid_name("a..b"));
    assert!(!valid_name("a b"));
    assert!(!valid_name("a/b"));
    assert!(!valid_name(""));
}

#[test]
fn component_paths_start_with_dot_slash_and_stay_inside() {
    assert_eq!(
        component_path("./skills/x", false).expect("ok"),
        PathBuf::from("skills/x")
    );
    assert_eq!(component_path(".", true).expect("ok"), PathBuf::new());
    assert!(component_path(".", false).is_err());
    assert!(component_path("skills/x", false).is_err());
    assert!(component_path("./../x", false).is_err());
    assert!(component_path("./a/../../x", false).is_err());
    assert!(component_path("./a\\b", false).is_err());
    assert!(component_path("./C:/x", false).is_err());
}

#[test]
fn the_manifest_and_its_options_are_read() {
    let m = Manifest::read(
        &json!({
            "name": "deploy-tools",
            "displayName": "Deploy Tools",
            "version": "1.2.0",
            "author": {"name": "Example Team", "email": "x@y"},
            "skills": ["./extra/"],
            "userConfig": {
                "api_token": {"type": "string", "title": "API token", "description": "Token", "sensitive": true, "required": true},
                "tone": {"type": "string", "title": "Tone", "description": "", "options": ["neutral", "warm"], "default": "neutral"},
                "retries": {"type": "number", "title": "Retries", "description": "", "min": 0, "max": 5},
                "paths": {"type": "string", "title": "Paths", "description": "", "multiple": true, "default": ["a", "b"]}
            }
        }),
        "fallback",
    )
    .expect("reads");
    assert_eq!(m.name, "deploy-tools");
    assert_eq!(m.display_name.as_deref(), Some("Deploy Tools"));
    assert_eq!(m.author.as_deref(), Some("Example Team"));
    assert_eq!(m.skills, vec!["./extra/".to_owned()]);
    let token = m
        .user_config
        .iter()
        .find(|f| f.key == "api_token")
        .expect("token");
    assert!(token.sensitive && token.required);
    let tone = m
        .user_config
        .iter()
        .find(|f| f.key == "tone")
        .expect("tone");
    assert_eq!(tone.options, vec!["neutral", "warm"]);
    assert_eq!(tone.default.as_deref(), Some("neutral"));
    let retries = m
        .user_config
        .iter()
        .find(|f| f.key == "retries")
        .expect("retries");
    assert_eq!(retries.kind, BundleFieldKind::Number);
    assert_eq!(retries.max, Some(5.0));
    let paths = m
        .user_config
        .iter()
        .find(|f| f.key == "paths")
        .expect("paths");
    assert_eq!(paths.default.as_deref(), Some("a\nb"));

    let bad = Manifest::read(&json!({"userConfig": {"x": {"type": "colour"}}}), "p");
    assert!(bad.expect_err("unknown type").contains("colour"));
    let bad = Manifest::read(&json!({"userConfig": {"1x": {"type": "string"}}}), "p");
    assert!(bad.is_err());
    assert_eq!(
        Manifest::read(&json!({}), "dir").expect("reads").name,
        "dir"
    );
}

#[test]
fn entries_and_manifests_merge_as_the_reference_says() {
    let own = json!({"name": "tools", "version": "2.0.0", "description": "Own", "skills": ["./a"]});
    let entry = json!({"name": "tools", "source": "./p", "description": "Listed", "version": "1.0.0", "skills": ["./b"]});
    let m = Manifest::merged(Some(&own), Some(&entry), "p").expect("merges");
    assert_eq!(m.description.as_deref(), Some("Listed"));
    assert_eq!(m.version.as_deref(), Some("2.0.0"));
    assert_eq!(m.skills, vec!["./a".to_owned(), "./b".to_owned()]);

    let strict_off = json!({"name": "tools", "source": "./p", "strict": false, "skills": ["./b"]});
    let err = Manifest::merged(Some(&own), Some(&strict_off), "p").expect_err("conflict");
    assert!(err.contains("conflicting"));

    // No plugin.json: the entry is the manifest.
    let entry = json!({"name": "solo", "source": "./p", "mcpServers": {"x": {"command": "node"}},
                       "userConfig": {"k": {"type": "string", "title": "K", "description": ""}}});
    let m = Manifest::merged(None, Some(&entry), "p").expect("entry");
    assert_eq!(m.name, "solo");
    assert!(m.mcp_servers.is_some());
    assert_eq!(m.user_config.len(), 1);
}

#[test]
fn components_are_found_in_the_standard_layout() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let root = tmp.path();
    write(root, "skills/deploy/SKILL.md", &skill_md("deploy"));
    write(root, "skills/review/SKILL.md", &skill_md("review"));
    write(root, "skills/notes.txt", "not a skill");
    write(root, "extra/one/SKILL.md", &skill_md("one"));
    write(
        root,
        ".mcp.json",
        r#"{"mcpServers": {"api": {"command": "node", "args": ["a.js"]}, "web": {"type": "http", "url": "https://x.example/mcp"}}}"#,
    );
    write(
        root,
        "more.json",
        r#"{"api": {"command": "python", "args": ["b.py"]}}"#,
    );
    write(root, "hooks/hooks.json", "{}");
    write(root, "commands/status.md", "x");
    write(root, "agents/reviewer.md", "x");
    write(root, "bin/tool", "x");
    let m = Manifest::read(
        &json!({"name": "p", "skills": ["./extra/"], "mcpServers": ["./more.json", "./b.mcpb"],
                "dependencies": ["helper"], "lspServers": {}}),
        "p",
    )
    .expect("reads");
    let c = Components::read(root, &m).expect("components");
    let names: Vec<&str> = c.skills.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["deploy", "review", "one"]);
    assert_eq!(c.servers.len(), 2);
    // A later declaration replaces an earlier one.
    assert_eq!(c.servers["api"]["command"], "python");
    for what in [
        "Slash commands",
        "Agents",
        "Hooks",
        "Language servers (LSP)",
        "Programs in bin/",
    ] {
        assert!(
            c.unused.iter().any(|u| u.starts_with(what)),
            "{what} in {:?}",
            c.unused
        );
    }
    assert!(c.unused.iter().any(|u| u.contains("b.mcpb")));
    assert!(c.warnings.iter().any(|w| w.contains("helper")));
}

#[test]
fn a_plugin_can_be_one_skill_and_paths_cannot_escape() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let root = tmp.path();
    write(root, "SKILL.md", &skill_md("single"));
    let c = Components::read(root, &Manifest::default()).expect("reads");
    assert_eq!(c.skills.len(), 1);
    assert_eq!(c.skills[0].dir, PathBuf::new());

    let m = Manifest::read(&json!({"skills": ["./../elsewhere"]}), "p").expect("reads");
    assert!(
        Components::read(root, &m)
            .expect_err("escapes")
            .contains("outside")
    );
    let m = Manifest::read(&json!({"mcpServers": "./../servers.json"}), "p").expect("reads");
    assert!(Components::read(root, &m).is_err());
}

fn fields() -> Vec<BundleField> {
    let m = Manifest::read(
        &json!({"userConfig": {
            "url": {"type": "string", "title": "URL", "description": "", "default": "https://d.example"},
            "token": {"type": "string", "title": "Token", "description": "", "sensitive": true},
            "unset": {"type": "string", "title": "Other key", "description": "", "sensitive": true},
            "hosts": {"type": "string", "title": "Hosts", "description": "", "multiple": true}
        }}),
        "p",
    )
    .expect("reads");
    let mut fields = m.user_config;
    for f in &mut fields {
        f.saved = f.key == "token";
    }
    fields
}

#[test]
fn placeholders_are_filled_for_servers_and_skills() {
    let fields = fields();
    let mut values = BTreeMap::new();
    values.insert("hosts".to_owned(), "a\nb\n".to_owned());
    let s = Subst {
        root: "C:/data/plugins/m/p".into(),
        data: "C:/data/plugins/.data/p-m".into(),
        fields: &fields,
        values: &values,
    };
    assert_eq!(
        s.fill(
            "${CLAUDE_PLUGIN_ROOT}/x.js ${CLAUDE_PLUGIN_DATA}",
            Fill::Server
        ),
        "C:/data/plugins/m/p/x.js C:/data/plugins/.data/p-m"
    );
    assert_eq!(
        s.fill("${user_config.url}", Fill::Server),
        "https://d.example"
    );
    assert_eq!(s.fill("${user_config.hosts}", Fill::Server), "a,b");
    assert_eq!(
        s.fill("Bearer ${user_config.token}", Fill::Server),
        "Bearer ${oxide-secret:user_config.token}"
    );
    assert_eq!(
        s.fill("key: ${user_config.token}", Fill::Skill),
        "key: [Token is kept secret]"
    );
    // A secret never given is left out.
    assert_eq!(s.fill("k=${user_config.unset}", Fill::Server), "k=");
    assert_eq!(
        s.fill("${user_config.unset}", Fill::Skill),
        "[Other key isn't set]"
    );
    // Unknown names and other variables are left as written.
    assert_eq!(
        s.fill("${user_config.nope} ${HOME} ${", Fill::Server),
        "${user_config.nope} ${HOME} ${"
    );
}

#[test]
fn server_entries_become_oxide_configs() {
    let fields = fields();
    let values = BTreeMap::new();
    let s = Subst {
        root: "/p".into(),
        data: "/d".into(),
        fields: &fields,
        values: &values,
    };
    let (cfg, warnings) = server_config(
        "api",
        &json!({"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/s.js", "${CLAUDE_PROJECT_DIR}"],
                "env": {"TOKEN": "${user_config.token}", "KEY": "${API_KEY}"}}),
        &s,
    )
    .expect("config");
    assert_eq!(cfg.command, "node");
    assert_eq!(cfg.args[0], "/p/s.js");
    assert_eq!(cfg.env["TOKEN"], "${oxide-secret:user_config.token}");
    assert_eq!(cfg.env["CLAUDE_PLUGIN_ROOT"], "/p");
    assert_eq!(cfg.env["CLAUDE_PLUGIN_DATA"], "/d");
    assert!(warnings.iter().any(|w| w.contains("CLAUDE_PROJECT_DIR")));
    assert!(warnings.iter().any(|w| w.contains("API_KEY")));

    let (cfg, _) = server_config(
        "web",
        &json!({"type": "http", "url": "https://x.example/mcp", "headers": {"Authorization": "Bearer ${user_config.token}"}}),
        &s,
    )
    .expect("remote");
    assert_eq!(cfg.transport, McpTransport::Http);
    assert!(cfg.env.is_empty());
    assert_eq!(
        cfg.headers["Authorization"],
        "Bearer ${oxide-secret:user_config.token}"
    );
    assert!(server_config("ws", &json!({"type": "ws", "url": "wss://x"}), &s).is_err());
}

#[test]
fn marketplace_sources_are_read() {
    let file = MarketFile::read(&json!({
        "name": "acme-tools",
        "owner": {"name": "Acme"},
        "metadata": {"pluginRoot": "./plugins", "description": "Acme's plugins"},
        "plugins": [
            {"name": "inside", "source": "./plugins/inside"},
            {"name": "bare", "source": "bare"},
            {"name": "gh", "source": {"source": "github", "repo": "acme/gh", "ref": "v2"}},
            {"name": "pinned", "source": {"source": "github", "repo": "acme/gh", "ref": "v2", "sha": "a1b2"}},
            {"name": "giturl", "source": {"source": "url", "url": "https://github.com/acme/giturl.git"}},
            {"name": "gitlab", "source": {"source": "url", "url": "https://gitlab.example/acme/x.git"}},
            {"name": "sub", "source": {"source": "git-subdir", "url": "acme/mono", "path": "tools/sub"}},
            {"name": "zip", "source": {"source": "archive", "url": "https://dl.example/z.zip", "sha256": "ABC"}},
            {"name": "npm", "source": {"source": "npm", "package": "@acme/x"}},
            {"name": "cmd", "source": {"source": "command", "command": "x"}},
            {"name": "escape", "source": "./../x"},
            {"name": "inside", "source": "./again"},
            {"name": "bad name!", "source": "./x"}
        ]
    }))
    .expect("reads");
    assert_eq!(file.name, "acme-tools");
    assert_eq!(file.owner, "Acme");
    assert_eq!(file.description, "Acme's plugins");
    let src = |n: &str| {
        file.plugins
            .iter()
            .find(|e| e.name == n)
            .map(|e| e.source.clone())
            .expect("listed")
    };
    assert_eq!(
        src("inside"),
        Source::Relative(PathBuf::from("plugins/inside"))
    );
    assert_eq!(src("bare"), Source::Relative(PathBuf::from("plugins/bare")));
    assert_eq!(
        src("gh"),
        Source::Github {
            repo: "acme/gh".into(),
            reference: Some("v2".into()),
            path: None
        }
    );
    assert!(matches!(src("pinned"), Source::Github { reference: Some(r), .. } if r == "a1b2"));
    assert!(matches!(src("giturl"), Source::Github { repo, .. } if repo == "acme/giturl"));
    assert!(matches!(src("gitlab"), Source::Unsupported(_)));
    assert!(
        matches!(src("sub"), Source::Github { path: Some(p), .. } if p == Path::new("tools/sub"))
    );
    assert!(matches!(src("zip"), Source::Archive { sha256: Some(s), .. } if s == "abc"));
    assert!(matches!(src("npm"), Source::Unsupported(w) if w.contains("npm")));
    assert!(matches!(src("cmd"), Source::Unsupported(_)));
    assert!(matches!(src("escape"), Source::Unsupported(w) if w.contains("outside")));
    assert_eq!(file.skipped.len(), 2, "{:?}", file.skipped);

    assert!(MarketFile::read(&json!({"name": "x y", "plugins": []})).is_err());
    assert!(MarketFile::read(&json!({"name": "x"})).is_err());
}

#[test]
fn github_addresses_and_reserved_names() {
    assert_eq!(github_repo("acme/tools").as_deref(), Some("acme/tools"));
    assert_eq!(github_repo("acme/tools.git").as_deref(), Some("acme/tools"));
    assert!(github_repo("acme").is_none());
    assert!(github_repo("acme/../x").is_none());
    assert_eq!(
        github_url("https://github.com/acme/tools/tree/release/2"),
        Some(("acme/tools".into(), Some("release/2".into())))
    );
    assert!(github_url("https://gitlab.com/acme/tools").is_none());
    assert!(github_url("http://github.com/acme/tools").is_none());
    assert!(reserved("claude-plugins-official"));
    assert!(reserved("claude.code.plugins"));
    assert!(!reserved("acme-tools"));
}
