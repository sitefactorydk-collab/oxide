//! Reading the registry's `server.json` (schema 2025-12-11) and turning one of its remotes or
//! packages into an `oxide_config.json` entry.
//!
//! Inputs follow the registry's rules: a remote's `{variables}` come from its `variables`;
//! an argument's or a key-value input's `{variables}` from its own `variables`; a value with
//! no fixed `value` is asked for as a whole. A value that uses a secret becomes a secret as a
//! whole (`"Bearer {token}"` with a secret `token` is kept in the keychain resolved).

use std::collections::BTreeMap;

use oxide_core::{
    McpServerConfig, McpTransport, RegistryField, RegistryFieldTarget, RegistryOption,
    RegistryOptionKind, RegistryPlan, RegistryServer,
};
use serde::Deserialize;
use serde_json::Value;

use crate::McpError;

const OFFICIAL_META: &str = "io.modelcontextprotocol.registry/official";

/// Shown instead of a secret in command lines.
pub const MASK: &str = "••••";

/// Stands for a secret kept in the keychain (`${oxide-secret:<field key>}`) inside an
/// argument, an environment value, a header or the URL; the manager puts the value in when
/// the server starts, so `oxide_config.json` never holds it.
pub fn secret_placeholder(key: &str) -> String {
    format!("${{oxide-secret:{key}}}")
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawInput {
    description: String,
    is_required: bool,
    is_secret: bool,
    default: Option<Value>,
    choices: Vec<Value>,
    format: Option<String>,
    value: Option<String>,
    variables: BTreeMap<String, RawInput>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawKeyValue {
    name: String,
    #[serde(flatten)]
    input: RawInput,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawArgument {
    #[serde(rename = "type")]
    kind: String,
    name: Option<String>,
    value_hint: Option<String>,
    #[serde(flatten)]
    input: RawInput,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawTransport {
    #[serde(rename = "type")]
    kind: String,
    url: Option<String>,
    headers: Vec<RawKeyValue>,
    variables: BTreeMap<String, RawInput>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawPackage {
    registry_type: String,
    identifier: String,
    version: Option<String>,
    transport: RawTransport,
    runtime_arguments: Vec<RawArgument>,
    package_arguments: Vec<RawArgument>,
    environment_variables: Vec<RawKeyValue>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawRepository {
    url: Option<String>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawIcon {
    src: String,
    mime_type: Option<String>,
}

/// A `server.json` as far as Oxide reads it.
#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RawServer {
    name: String,
    title: Option<String>,
    description: String,
    version: String,
    website_url: Option<String>,
    repository: Option<RawRepository>,
    icons: Vec<RawIcon>,
    remotes: Vec<RawTransport>,
    packages: Vec<RawPackage>,
}

/// A server from a list entry (`{"server": …, "_meta": …}`) or a bare `server.json`.
pub fn parse_entry(entry: &Value) -> Result<(RawServer, RegistryServer), McpError> {
    let server = entry.get("server").unwrap_or(entry);
    let raw: RawServer = serde_json::from_value(server.clone())
        .map_err(|e| McpError::Protocol(format!("the MCP Registry sent an odd server: {e}")))?;
    if raw.name.trim().is_empty() {
        return Err(McpError::Protocol(
            "the MCP Registry sent a server without a name".into(),
        ));
    }
    let official = entry.get("_meta").and_then(|m| m.get(OFFICIAL_META));
    let meta = |k: &str| {
        official
            .and_then(|o| o.get(k))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    let view = RegistryServer {
        name: raw.name.clone(),
        title: raw.title.clone().filter(|t| !t.trim().is_empty()),
        description: raw.description.trim().to_owned(),
        version: raw.version.clone(),
        website_url: raw
            .website_url
            .clone()
            .filter(|u| u.starts_with("https://")),
        repository_url: raw
            .repository
            .as_ref()
            .and_then(|r| r.url.clone())
            .filter(|u| u.starts_with("https://")),
        icon: raw
            .icons
            .iter()
            .find(|i| {
                i.src.starts_with("https://")
                    && i.mime_type
                        .as_deref()
                        .is_none_or(|m| m.starts_with("image/"))
            })
            .map(|i| i.src.clone()),
        status: meta("status").unwrap_or_else(|| "active".into()),
        published_at: meta("publishedAt"),
        updated_at: meta("updatedAt"),
        options: options(&raw),
    };
    Ok((raw, view))
}

fn str_of(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

/// `{name}` placeholders in a value, in order, each once.
fn placeholders(value: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut rest = value;
    while let Some(start) = rest.find('{') {
        let after = &rest[start + 1..];
        let Some(end) = after.find('}') else { break };
        let name = &after[..end];
        if !name.is_empty() && !name.contains('{') && !out.iter().any(|n| n == name) {
            out.push(name.to_owned());
        }
        rest = &after[end + 1..];
    }
    out
}

fn field(
    key: String,
    target: RegistryFieldTarget,
    label: &str,
    input: &RawInput,
    secret: bool,
) -> RegistryField {
    RegistryField {
        key,
        target,
        label: label.to_owned(),
        description: input.description.trim().to_owned(),
        required: input.is_required,
        secret: secret || input.is_secret,
        default: input.default.as_ref().and_then(str_of),
        choices: input.choices.iter().filter_map(str_of).collect(),
        format: input.format.clone(),
    }
}

/// The fields of a value with its own `variables` (or none: a whole value to ask for).
fn value_fields(
    prefix: &str,
    target: RegistryFieldTarget,
    label: &str,
    input: &RawInput,
    out: &mut Vec<RegistryField>,
) {
    match &input.value {
        None => out.push(field(prefix.to_owned(), target, label, input, false)),
        Some(v) => {
            for name in placeholders(v) {
                if let Some(var) = input.variables.get(&name) {
                    out.push(field(
                        format!("{prefix}:{name}"),
                        target,
                        &name,
                        var,
                        input.is_secret,
                    ));
                }
            }
        }
    }
}

fn arg_label(a: &RawArgument, index: usize) -> String {
    a.name
        .clone()
        .or_else(|| a.value_hint.clone())
        .unwrap_or_else(|| format!("argument {}", index + 1))
}

fn remote_option(i: usize, r: &RawTransport) -> RegistryOption {
    let url = r.url.clone().unwrap_or_default();
    let host = url::Url::parse(&url.replace(['{', '}'], ""))
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_else(|| url.clone());
    let mut fields = Vec::new();
    for name in placeholders(&url) {
        let var = r.variables.get(&name).cloned().unwrap_or(RawInput {
            is_required: true,
            ..RawInput::default()
        });
        fields.push(field(
            format!("url:{name}"),
            RegistryFieldTarget::UrlVariable,
            &name,
            &var,
            false,
        ));
    }
    for h in &r.headers {
        value_fields(
            &format!("header:{}", h.name),
            RegistryFieldTarget::Header,
            &h.name,
            &h.input,
            &mut fields,
        );
    }
    let (kind, why_not) = match r.kind.as_str() {
        "streamable-http" | "http" => (RegistryOptionKind::Remote, None),
        "sse" => (
            RegistryOptionKind::Unsupported,
            Some(
                "It uses the older SSE transport, which Oxide doesn't speak. Use another way \
                 listed here, or ask its maker for a Streamable HTTP address."
                    .to_owned(),
            ),
        ),
        other => (
            RegistryOptionKind::Unsupported,
            Some(format!("Oxide doesn't know the transport \"{other}\".")),
        ),
    };
    RegistryOption {
        id: format!("remote:{i}"),
        kind,
        label: format!("Hosted · {host}"),
        identifier: url,
        why_not,
        fields,
    }
}

fn package_option(i: usize, p: &RawPackage) -> RegistryOption {
    let version = p
        .version
        .as_deref()
        .filter(|v| !v.is_empty() && *v != "latest");
    let (kind, why_not) = match p.registry_type.as_str() {
        _ if !matches!(p.transport.kind.as_str(), "stdio" | "") => (
            RegistryOptionKind::Unsupported,
            Some(
                "This package runs as a web server on your computer; Oxide only starts \
                 packages that talk over standard input and output."
                    .to_owned(),
            ),
        ),
        "npm" => (RegistryOptionKind::Npm, None),
        "pypi" => (RegistryOptionKind::Pypi, None),
        "oci" => (RegistryOptionKind::Oci, None),
        "mcpb" => (
            RegistryOptionKind::Unsupported,
            Some(format!(
                "A desktop extension (.mcpb). Download it from {} and add it with Add → Upload \
                 a file.",
                p.identifier
            )),
        ),
        other => (
            RegistryOptionKind::Unsupported,
            Some(format!("Oxide can't run {other} packages yet.")),
        ),
    };
    let what = match p.registry_type.as_str() {
        "npm" => "npm",
        "pypi" => "PyPI",
        "oci" => "Docker",
        "mcpb" => "Extension",
        other => other,
    };
    let label = match version {
        Some(v) if p.registry_type != "oci" => format!("{what} · {} {v}", p.identifier),
        _ => format!("{what} · {}", p.identifier),
    };
    let mut fields = Vec::new();
    if kind != RegistryOptionKind::Unsupported {
        for (group, list) in [
            ("runtime", &p.runtime_arguments),
            ("package", &p.package_arguments),
        ] {
            for (j, a) in list.iter().enumerate() {
                let label = arg_label(a, j);
                value_fields(
                    &format!("arg:{group}:{j}"),
                    RegistryFieldTarget::Argument,
                    &label,
                    &a.input,
                    &mut fields,
                );
            }
        }
        for e in &p.environment_variables {
            value_fields(
                &format!("env:{}", e.name),
                RegistryFieldTarget::Env,
                &e.name,
                &e.input,
                &mut fields,
            );
        }
    }
    RegistryOption {
        id: format!("package:{i}"),
        kind,
        label,
        identifier: p.identifier.clone(),
        why_not,
        fields,
    }
}

fn options(raw: &RawServer) -> Vec<RegistryOption> {
    raw.remotes
        .iter()
        .enumerate()
        .map(|(i, r)| remote_option(i, r))
        .chain(
            raw.packages
                .iter()
                .enumerate()
                .map(|(i, p)| package_option(i, p)),
        )
        .collect()
}

/// A connector name from a registry server: lower-case letters, digits and dashes.
pub fn suggested_name(server: &RegistryServer) -> String {
    let base = server.display_name();
    let mut out = String::new();
    for c in base.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out = out.trim_matches('-').chars().take(40).collect::<String>();
    if out.is_empty() {
        "connector".into()
    } else {
        out.trim_end_matches('-').to_owned()
    }
}

/// A connector built from the form.
#[derive(Debug, Clone, PartialEq)]
pub struct Built {
    pub config: McpServerConfig,
    /// Secret field key → value, for the keychain (only those typed in this time).
    pub secrets: BTreeMap<String, String>,
    /// The form's values that aren't secret, to remember for updates.
    pub values: BTreeMap<String, String>,
    pub plan: RegistryPlan,
}

/// Every `${oxide-secret:<key>}` in a text, in order.
pub fn secret_keys_in(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(i) = rest.find("${oxide-secret:") {
        let after = &rest[i + "${oxide-secret:".len()..];
        let Some(end) = after.find('}') else { break };
        out.push(after[..end].to_owned());
        rest = &after[end + 1..];
    }
    out
}

/// Every secret a config entry refers to (arguments, environment, headers, URL).
pub fn secret_keys(config: &McpServerConfig) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let texts = config
        .args
        .iter()
        .chain(config.env.values())
        .chain(config.headers.values())
        .chain(std::iter::once(&config.url));
    for t in texts {
        for k in secret_keys_in(t) {
            if !out.contains(&k) {
                out.push(k);
            }
        }
    }
    out
}

/// Shows a text with its secrets as [`MASK`].
pub fn mask_secrets(text: &str) -> String {
    let mut out = text.to_owned();
    for k in secret_keys_in(text) {
        out = out.replace(&secret_placeholder(&k), MASK);
    }
    out
}

/// Resolves a value with `{variables}` (or a whole value) from the form. Secret fields
/// become `${oxide-secret:<key>}` placeholders; their values go to `secrets`.
struct Resolver<'a> {
    fields: &'a [RegistryField],
    values: &'a BTreeMap<String, String>,
    /// Secret fields with a saved value already (an update may leave them empty).
    saved: &'a [String],
    secrets: BTreeMap<String, String>,
    missing: Vec<String>,
}

impl Resolver<'_> {
    /// The field's text (a placeholder for a secret), or `None` when it has no value.
    fn get(&mut self, key: &str) -> Option<String> {
        let f = self.fields.iter().find(|f| f.key == key)?;
        let typed = self
            .values
            .get(key)
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty());
        if f.secret {
            if let Some(v) = typed {
                self.secrets.insert(key.to_owned(), v);
                return Some(secret_placeholder(key));
            }
            if self.saved.iter().any(|k| k == key) {
                return Some(secret_placeholder(key));
            }
            return f.default.clone().filter(|d| !d.is_empty()).map(|d| {
                self.secrets.insert(key.to_owned(), d);
                secret_placeholder(key)
            });
        }
        typed.or_else(|| f.default.clone().filter(|d| !d.is_empty()))
    }

    /// A value's text, or `None` to leave it out (missing required ones are noted).
    fn resolve(&mut self, prefix: &str, label: &str, input: &RawInput) -> Option<String> {
        match &input.value {
            None => {
                let v = self.get(prefix);
                if v.is_none() && input.is_required {
                    self.missing.push(label.to_owned());
                }
                v
            }
            Some(template) => {
                let mut text = template.clone();
                let mut complete = true;
                for name in placeholders(template) {
                    let Some(var) = input.variables.get(&name) else {
                        // Not one of ours (e.g. `{--port}`, a reference to another
                        // argument): left as it is.
                        continue;
                    };
                    match self.get(&format!("{prefix}:{name}")) {
                        Some(v) => text = text.replace(&format!("{{{name}}}"), &v),
                        None => {
                            complete = false;
                            if var.is_required || input.is_required {
                                self.missing.push(name.clone());
                            }
                        }
                    }
                }
                complete.then_some(text)
            }
        }
    }
}

fn quote(arg: &str) -> String {
    if !arg.is_empty()
        && arg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_./:=@,+%•".contains(c))
    {
        arg.to_owned()
    } else {
        format!("\"{}\"", arg.replace('"', "\\\""))
    }
}

/// Builds the config entry for one option. `saved` lists secret field keys that already have
/// a value in the keychain (an update can leave those empty).
pub fn build(
    raw: &RawServer,
    view: &RegistryServer,
    option_id: &str,
    name: &str,
    values: &BTreeMap<String, String>,
    saved: &[String],
) -> Result<Built, McpError> {
    let option = view
        .options
        .iter()
        .find(|o| o.id == option_id)
        .ok_or_else(|| {
            McpError::Config("that way of adding the server isn't listed anymore".into())
        })?;
    if let Some(why) = &option.why_not {
        return Err(McpError::Config(why.clone()));
    }
    let mut r = Resolver {
        fields: &option.fields,
        values,
        saved,
        secrets: BTreeMap::new(),
        missing: Vec::new(),
    };
    let mut config = McpServerConfig {
        name: name.trim().to_owned(),
        transport: McpTransport::Stdio,
        command: String::new(),
        args: Vec::new(),
        env: BTreeMap::new(),
        url: String::new(),
        headers: BTreeMap::new(),
        enabled: true,
    };
    let mut plan = RegistryPlan {
        name: config.name.clone(),
        kind: option.kind,
        command_line: None,
        env: Vec::new(),
        url: None,
        headers: Vec::new(),
        secrets: option
            .fields
            .iter()
            .filter(|f| f.secret)
            .map(|f| f.label.clone())
            .collect(),
        needs_consent: false,
        missing: Vec::new(),
    };

    let (what, index) = option_id.split_once(':').unwrap_or(("", ""));
    let index: usize = index.parse().unwrap_or(usize::MAX);
    if what == "remote" {
        let remote = raw
            .remotes
            .get(index)
            .ok_or_else(|| McpError::Config("the server's remote is missing".into()))?;
        let mut url = remote.url.clone().unwrap_or_default();
        for var in placeholders(&url) {
            match r.get(&format!("url:{var}")) {
                Some(v) if v.starts_with("${oxide-secret:") => {
                    url = url.replace(&format!("{{{var}}}"), &v);
                }
                Some(v) => url = url.replace(&format!("{{{var}}}"), &url_part(&v)),
                None => r.missing.push(var.clone()),
            }
        }
        config.transport = McpTransport::Http;
        config.url = url.clone();
        for h in &remote.headers {
            if let Some(text) = r.resolve(&format!("header:{}", h.name), &h.name, &h.input) {
                config.headers.insert(h.name.clone(), text);
                plan.headers.push(h.name.clone());
            }
        }
        plan.url = Some(mask_secrets(&url));
    } else {
        let p = raw
            .packages
            .get(index)
            .ok_or_else(|| McpError::Config("the server's package is missing".into()))?;
        let mut arg_lists: [Vec<String>; 2] = [Vec::new(), Vec::new()];
        for (slot, (group, list)) in [
            ("runtime", &p.runtime_arguments),
            ("package", &p.package_arguments),
        ]
        .into_iter()
        .enumerate()
        {
            for (j, a) in list.iter().enumerate() {
                let prefix = format!("arg:{group}:{j}");
                let label = arg_label(a, j);
                let Some(text) = r.resolve(&prefix, &label, &a.input) else {
                    continue;
                };
                let out = &mut arg_lists[slot];
                let flag_only = a.kind == "named"
                    && a.input.format.as_deref() == Some("boolean")
                    && a.input.value.is_none();
                if flag_only {
                    if text == "true"
                        && let Some(n) = &a.name
                    {
                        out.push(n.clone());
                    }
                    continue;
                }
                if a.kind == "named"
                    && let Some(n) = &a.name
                {
                    out.push(n.clone());
                }
                out.push(text);
            }
        }
        let mut env_names = Vec::new();
        for e in &p.environment_variables {
            if let Some(text) = r.resolve(&format!("env:{}", e.name), &e.name, &e.input) {
                config.env.insert(e.name.clone(), text);
                env_names.push(e.name.clone());
            }
        }
        let version = p
            .version
            .as_deref()
            .filter(|v| !v.is_empty() && *v != "latest");
        let [runtime, package] = arg_lists;
        let mut args: Vec<String> = Vec::new();
        match option.kind {
            RegistryOptionKind::Npm | RegistryOptionKind::Pypi => {
                let npm = option.kind == RegistryOptionKind::Npm;
                config.command = if npm { "npx" } else { "uvx" }.into();
                if npm {
                    args.push("-y".into());
                }
                args.extend(runtime);
                args.push(match version {
                    Some(v) => format!("{}@{v}", p.identifier),
                    None => p.identifier.clone(),
                });
            }
            _ => {
                config.command = "docker".into();
                args.extend(["run".into(), "-i".into(), "--rm".into()]);
                args.extend(runtime);
                // The values come from the process's environment, not the command line.
                for n in &env_names {
                    args.extend(["-e".into(), n.clone()]);
                }
                let last = p.identifier.rsplit('/').next().unwrap_or("");
                args.push(match version {
                    Some(v) if !last.contains(':') && !p.identifier.contains('@') => {
                        format!("{}:{v}", p.identifier)
                    }
                    _ => p.identifier.clone(),
                });
            }
        }
        args.extend(package);
        config.args = args;
        let line = std::iter::once(config.command.as_str())
            .chain(config.args.iter().map(String::as_str))
            .map(|a| quote(&mask_secrets(a)))
            .collect::<Vec<_>>()
            .join(" ");
        plan.command_line = Some(line);
        plan.env = env_names;
        plan.needs_consent = true;
    }
    plan.missing = std::mem::take(&mut r.missing);
    let values = values
        .iter()
        .filter(|(k, v)| {
            !v.trim().is_empty() && option.fields.iter().any(|f| &f.key == *k && !f.secret)
        })
        .map(|(k, v)| (k.clone(), v.trim().to_owned()))
        .collect();
    Ok(Built {
        config,
        secrets: r.secrets,
        values,
        plan,
    })
}

/// Percent-encodes what would break a URL path segment or query.
fn url_part(v: &str) -> String {
    url::form_urlencoded::byte_serialize(v.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}

#[cfg(test)]
#[path = "server_json_tests.rs"]
mod tests;
