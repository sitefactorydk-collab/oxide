use std::collections::BTreeMap;

use oxide_core::{McpTransport, RegistryFieldTarget, RegistryOptionKind};
use serde_json::json;

use super::*;

fn values(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

/// Like the registry's entry for Context7 (a remote with an optional key header, an npm
/// package with a secret env var, and an .mcpb).
fn context7() -> serde_json::Value {
    json!({
        "server": {
            "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
            "name": "io.github.upstash/context7",
            "title": "Context7",
            "description": "Up-to-date docs for libraries",
            "version": "4.9.2",
            "websiteUrl": "https://context7.com",
            "repository": {"url": "https://github.com/upstash/context7", "source": "github"},
            "icons": [{"src": "https://context7.com/icon.png", "mimeType": "image/png"}],
            "remotes": [{
                "type": "streamable-http",
                "url": "https://mcp.context7.com/mcp",
                "headers": [{"name": "Authorization", "description": "Bearer key",
                             "value": "Bearer {key}",
                             "variables": {"key": {"description": "API key", "isSecret": true}}}]
            }],
            "packages": [
                {"registryType": "npm", "identifier": "@upstash/context7-mcp", "version": "4.9.2",
                 "transport": {"type": "stdio"},
                 "environmentVariables": [{"name": "CONTEXT7_API_KEY", "isSecret": true}]},
                {"registryType": "mcpb",
                 "identifier": "https://github.com/upstash/context7/releases/download/mcpb-v4.9.2/context7.mcpb",
                 "transport": {"type": "stdio"}}
            ]
        },
        "_meta": {"io.modelcontextprotocol.registry/official": {
            "status": "active", "publishedAt": "2026-11-30T10:00:00Z", "isLatest": true}}
    })
}

#[test]
fn reads_a_registry_entry() {
    let (_, s) = parse_entry(&context7()).expect("parses");
    assert_eq!(s.name, "io.github.upstash/context7");
    assert_eq!(s.display_name(), "Context7");
    assert_eq!(s.icon.as_deref(), Some("https://context7.com/icon.png"));
    assert_eq!(
        s.repository_url.as_deref(),
        Some("https://github.com/upstash/context7")
    );
    assert_eq!(s.status, "active");
    let kinds: Vec<_> = s.options.iter().map(|o| o.kind).collect();
    assert_eq!(
        kinds,
        [
            RegistryOptionKind::Remote,
            RegistryOptionKind::Npm,
            RegistryOptionKind::Unsupported
        ]
    );
    assert_eq!(s.options[0].label, "Hosted · mcp.context7.com");
    assert_eq!(s.options[1].label, "npm · @upstash/context7-mcp 4.9.2");
    assert!(
        s.options[2]
            .why_not
            .as_deref()
            .is_some_and(|w| w.contains("Upload a file"))
    );
    let f = &s.options[0].fields[0];
    assert_eq!(f.key, "header:Authorization:key");
    assert_eq!(f.target, RegistryFieldTarget::Header);
    assert!(f.secret && !f.required);
    let f = &s.options[1].fields[0];
    assert_eq!(
        (f.key.as_str(), f.target, f.secret),
        ("env:CONTEXT7_API_KEY", RegistryFieldTarget::Env, true)
    );
}

#[test]
fn a_bare_server_json_reads_too_and_names_are_required() {
    let entry = context7();
    let (_, s) = parse_entry(&entry["server"]).expect("bare");
    assert_eq!(s.status, "active");
    assert!(parse_entry(&json!({"server": {"description": "x"}})).is_err());
}

#[test]
fn a_remote_keeps_its_secret_header_in_the_keychain() {
    let (raw, view) = parse_entry(&context7()).expect("parses");
    let b = build(
        &raw,
        &view,
        "remote:0",
        "context7",
        &values(&[("header:Authorization:key", "sk-123")]),
        &[],
    )
    .expect("builds");
    assert_eq!(b.config.transport, McpTransport::Http);
    assert_eq!(b.config.url, "https://mcp.context7.com/mcp");
    assert_eq!(
        b.config.headers["Authorization"],
        "Bearer ${oxide-secret:header:Authorization:key}"
    );
    assert_eq!(b.secrets["header:Authorization:key"], "sk-123");
    assert!(b.values.is_empty(), "secrets aren't remembered as values");
    assert!(!b.plan.needs_consent);
    assert_eq!(b.plan.headers, ["Authorization"]);
    assert_eq!(secret_keys(&b.config), ["header:Authorization:key"]);

    // Optional and left empty: no header at all.
    let b = build(&raw, &view, "remote:0", "c", &BTreeMap::new(), &[]).expect("builds");
    assert!(b.config.headers.is_empty() && b.plan.missing.is_empty());
    // An update that leaves the saved secret empty keeps it.
    let b = build(
        &raw,
        &view,
        "remote:0",
        "c",
        &BTreeMap::new(),
        &["header:Authorization:key".into()],
    )
    .expect("builds");
    assert!(b.config.headers.contains_key("Authorization"));
    assert!(b.secrets.is_empty());
}

#[test]
fn an_npm_package_runs_with_npx_and_asks_before_starting() {
    let (raw, view) = parse_entry(&context7()).expect("parses");
    let b = build(
        &raw,
        &view,
        "package:0",
        "context7",
        &values(&[("env:CONTEXT7_API_KEY", "k")]),
        &[],
    )
    .expect("builds");
    assert_eq!(b.config.command, "npx");
    assert_eq!(b.config.args, ["-y", "@upstash/context7-mcp@4.9.2"]);
    assert_eq!(
        b.config.env["CONTEXT7_API_KEY"],
        "${oxide-secret:env:CONTEXT7_API_KEY}"
    );
    assert!(b.plan.needs_consent);
    assert_eq!(
        b.plan.command_line.as_deref(),
        Some("npx -y @upstash/context7-mcp@4.9.2")
    );
    assert_eq!(b.plan.env, ["CONTEXT7_API_KEY"]);
    assert!(build(&raw, &view, "package:1", "x", &BTreeMap::new(), &[]).is_err());
    assert!(build(&raw, &view, "package:9", "x", &BTreeMap::new(), &[]).is_err());
}

/// Like the reference filesystem server, as an OCI image with a templated mount, a
/// positional argument and a required env var.
fn filesystem_oci() -> serde_json::Value {
    json!({
        "name": "io.github.modelcontextprotocol/filesystem",
        "description": "Files",
        "version": "1.0.2",
        "packages": [{
            "registryType": "oci",
            "identifier": "docker.io/mcp/filesystem",
            "version": "1.0.2",
            "transport": {"type": "stdio"},
            "runtimeArguments": [{
                "type": "named", "name": "--mount",
                "value": "type=bind,src={source_path},dst={target_path}",
                "isRequired": true, "isRepeated": true,
                "variables": {
                    "source_path": {"description": "Host folder", "format": "filepath", "isRequired": true},
                    "target_path": {"description": "In the container", "isRequired": true, "default": "/project"}
                }
            }],
            "packageArguments": [
                {"type": "positional", "valueHint": "target_dir", "value": "/project"},
                {"type": "named", "name": "--read-only", "format": "boolean"}
            ],
            "environmentVariables": [
                {"name": "LOG_LEVEL", "default": "info", "choices": ["debug", "info"]},
                {"name": "TOKEN", "isRequired": true, "isSecret": true}
            ]
        }]
    })
}

#[test]
fn an_oci_image_runs_with_docker_and_fills_its_variables() {
    let (raw, view) = parse_entry(&filesystem_oci()).expect("parses");
    let o = &view.options[0];
    assert_eq!(o.kind, RegistryOptionKind::Oci);
    let keys: Vec<_> = o.fields.iter().map(|f| f.key.as_str()).collect();
    assert_eq!(
        keys,
        [
            "arg:runtime:0:source_path",
            "arg:runtime:0:target_path",
            "arg:package:1",
            "env:LOG_LEVEL",
            "env:TOKEN"
        ]
    );
    assert_eq!(o.fields[3].choices, ["debug", "info"]);

    let missing = build(&raw, &view, "package:0", "files", &BTreeMap::new(), &[]).expect("plan");
    assert_eq!(missing.plan.missing, ["source_path", "TOKEN"]);

    let b = build(
        &raw,
        &view,
        "package:0",
        "files",
        &values(&[
            ("arg:runtime:0:source_path", "C:\\Users\\me\\Docs"),
            ("arg:package:1", "true"),
            ("env:TOKEN", "t0p"),
        ]),
        &[],
    )
    .expect("builds");
    assert!(b.plan.missing.is_empty());
    assert_eq!(b.config.command, "docker");
    assert_eq!(
        b.config.args,
        [
            "run",
            "-i",
            "--rm",
            "--mount",
            "type=bind,src=C:\\Users\\me\\Docs,dst=/project",
            "-e",
            "LOG_LEVEL",
            "-e",
            "TOKEN",
            "docker.io/mcp/filesystem:1.0.2",
            "/project",
            "--read-only"
        ]
    );
    assert_eq!(b.config.env["LOG_LEVEL"], "info");
    assert_eq!(b.config.env["TOKEN"], "${oxide-secret:env:TOKEN}");
    assert_eq!(b.secrets["env:TOKEN"], "t0p");
    assert_eq!(
        b.values,
        values(&[
            ("arg:package:1", "true"),
            ("arg:runtime:0:source_path", "C:\\Users\\me\\Docs")
        ])
    );
    let line = b.plan.command_line.expect("line");
    assert!(line.starts_with("docker run -i --rm --mount \"type=bind,src=C:\\Users\\me\\Docs"));
    assert!(!line.contains("t0p"));
}

#[test]
fn a_secret_argument_is_a_placeholder_on_the_command_line() {
    let entry = json!({
        "name": "io.github.x/py", "description": "", "version": "2.0.0",
        "packages": [{"registryType": "pypi", "identifier": "py-mcp", "version": "2.0.0",
            "transport": {"type": "stdio"},
            "packageArguments": [{"type": "named", "name": "--api-key", "isRequired": true, "isSecret": true}]}]
    });
    let (raw, view) = parse_entry(&entry).expect("parses");
    let b = build(
        &raw,
        &view,
        "package:0",
        "py",
        &values(&[("arg:package:0", "s3cret")]),
        &[],
    )
    .expect("builds");
    assert_eq!(b.config.command, "uvx");
    assert_eq!(
        b.config.args,
        ["py-mcp@2.0.0", "--api-key", "${oxide-secret:arg:package:0}"]
    );
    assert_eq!(
        b.plan.command_line.as_deref(),
        Some("uvx py-mcp@2.0.0 --api-key ••••")
    );
    assert_eq!(mask_secrets("a ${oxide-secret:x} b"), "a •••• b");
}

#[test]
fn url_variables_are_filled_and_unsupported_ways_explain_themselves() {
    let entry = json!({
        "name": "com.microsoft/playwright-cloud-browsers", "description": "", "version": "1.0.1",
        "remotes": [
            {"type": "streamable-http",
             "url": "https://{region}.mcp.playwright.microsoft.com/w/{workspaceId}/mcp",
             "variables": {"region": {"isRequired": true, "choices": ["eastus", "westeurope"]},
                           "workspaceId": {"isRequired": true}}},
            {"type": "sse", "url": "https://x.example/sse"}
        ],
        "packages": [
            {"registryType": "npm", "identifier": "web-mcp", "transport": {"type": "streamable-http", "url": "http://localhost:{--port}/mcp"}},
            {"registryType": "nuget", "identifier": "X.Mcp", "transport": {"type": "stdio"}}
        ]
    });
    let (raw, view) = parse_entry(&entry).expect("parses");
    assert_eq!(view.options[0].fields[0].choices, ["eastus", "westeurope"]);
    for o in &view.options[1..4] {
        assert_eq!(o.kind, RegistryOptionKind::Unsupported);
        assert!(o.why_not.is_some());
    }
    let b = build(
        &raw,
        &view,
        "remote:0",
        "pw",
        &values(&[("url:region", "westeurope"), ("url:workspaceId", "a b/c")]),
        &[],
    )
    .expect("builds");
    assert_eq!(
        b.config.url,
        "https://westeurope.mcp.playwright.microsoft.com/w/a%20b%2Fc/mcp"
    );
    assert_eq!(
        b.values,
        values(&[("url:region", "westeurope"), ("url:workspaceId", "a b/c")])
    );
}

#[test]
fn names_come_from_the_title() {
    let (_, view) = parse_entry(&context7()).expect("parses");
    assert_eq!(suggested_name(&view), "context7");
    let (_, view) = parse_entry(&filesystem_oci()).expect("parses");
    assert_eq!(suggested_name(&view), "filesystem");
    let mut v = view;
    v.title = Some("Microsoft Learn — Docs!".into());
    assert_eq!(suggested_name(&v), "microsoft-learn-docs");
}
