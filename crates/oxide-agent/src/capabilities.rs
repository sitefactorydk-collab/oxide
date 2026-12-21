//! Capabilities as a reply sees them (Phase 49): which tools a chat is offered, the
//! `request_capability` tool for asking to turn one on, and the line the system prompt gets
//! about what is off.

use oxide_core::{Capability, CapabilityRequest, CapabilitySet, REQUEST_CAPABILITY};
use serde_json::{Value, json};

use crate::tools::{Builtin, ToolEntry, ToolKind};

/// The `request_capability` tool, for the capabilities that are off in the chat.
pub(crate) fn request_entry(off: &[Capability]) -> ToolEntry {
    let names: Vec<&str> = off.iter().map(|c| c.as_str()).collect();
    let list = off
        .iter()
        .map(|c| format!("`{}` ({})", c.as_str(), c.label()))
        .collect::<Vec<_>>()
        .join(", ");
    ToolEntry {
        api_name: REQUEST_CAPABILITY.into(),
        kind: ToolKind::Builtin(Builtin::RequestCapability),
        title: Some("Ask to turn something on".into()),
        description: format!(
            "Ask the user to turn on something that is off in this chat: {list}. The user sees \
             a card with your reason and turns it on for this chat or its project, or says no. \
             Use it only when the user's request really needs it and no tool you have can do \
             the job (the file tools read, search, copy and list files; prefer them over \
             commands). If the user says no, don't ask again in this reply."
        ),
        schema: json!({
            "type": "object",
            "properties": {
                "capability": {
                    "type": "string",
                    "enum": names,
                    "description": "What to turn on."
                },
                "reason": {
                    "type": "string",
                    "description": "One sentence for the user: what you need it for (e.g. \
                                    \"to run `node --check src/main.js`\")."
                }
            },
            "required": ["capability", "reason"]
        }),
        read_only: true,
        destructive: false,
    }
}

/// Reads a `request_capability` call: the capability must be off in the chat and not turned
/// down earlier in the reply.
pub(crate) fn parse_request(
    input: &Value,
    set: &CapabilitySet,
    declined: &[Capability],
    in_project: bool,
) -> Result<CapabilityRequest, String> {
    let name = input
        .get("capability")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let Some(capability) = Capability::parse(name) else {
        return Err(format!(
            "“{name}” isn't something that can be turned on. Use one of: {}.",
            set.off()
                .iter()
                .map(|c| c.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        ));
    };
    if set.is_on(capability) {
        return Err(format!(
            "{} is already on in this chat: use its tools.",
            first_upper(capability.label())
        ));
    }
    if declined.contains(&capability) {
        return Err(format!(
            "The user already said no to {} in this reply. Do the task without it, or explain \
             what you would need it for.",
            capability.label()
        ));
    }
    let reason: String = input
        .get("reason")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .chars()
        .take(300)
        .collect();
    if reason.is_empty() {
        return Err("Say in `reason` what you need it for.".into());
    }
    Ok(CapabilityRequest {
        capability,
        reason,
        level: capability.turned_on(),
        in_project,
    })
}

/// The system prompt's line about what is off (`None`: everything is on).
pub(crate) fn off_line(off: &[Capability], can_request: bool) -> Option<String> {
    if off.is_empty() {
        return None;
    }
    let list = off.iter().map(|c| c.label()).collect::<Vec<_>>().join(", ");
    let ask = if can_request {
        " If the user's request really needs one of them, call request_capability; the user \
         decides."
    } else {
        ""
    };
    Some(format!(
        "Turned off in this chat: {list}. Their tools aren't available, even if you used them \
         earlier in the conversation. Don't write commands or scripts for the user to run \
         instead.{ask}"
    ))
}

/// What the tool tells the model after the card.
pub(crate) fn granted_text(req: &CapabilityRequest, project: bool) -> String {
    format!(
        "The user turned on {} ({}) for this {}. Its tools are available from your next step.",
        req.capability.label(),
        req.level.as_str(),
        if project { "project" } else { "chat" }
    )
}

pub(crate) fn declined_text(req: &CapabilityRequest) -> String {
    format!(
        "The user said no to turning on {}. Don't ask again in this reply: do the task without \
         it, or tell the user what you would need it for.",
        req.capability.label()
    )
}

fn first_upper(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => String::new(),
    }
}

/// A benchmark run's tools (Phase 37): each capability is on exactly when one of its tools is
/// in `only`, whatever the chat or its project says.
pub(crate) fn restrict(chat: &mut oxide_core::ChatTools, only: &[String]) {
    use oxide_core::{
        browser::BROWSER_SWITCH, chrome::CHROME_SWITCH, computer::COMPUTER_SWITCH,
        sandbox::SANDBOX_SWITCH,
    };
    let has = |names: &[&str]| names.iter().any(|n| only.iter().any(|o| o == n));
    for cap in Capability::ALL {
        let on = match cap {
            Capability::Web => has(&[oxide_core::tools::WEB_SEARCH, oxide_core::tools::WEB_FETCH]),
            Capability::Browser => has(&[BROWSER_SWITCH]),
            Capability::Chrome => has(&[CHROME_SWITCH]),
            Capability::Computer => has(&[COMPUTER_SWITCH]),
            Capability::Sandbox => has(&[SANDBOX_SWITCH]),
            Capability::Shell => has(&[oxide_core::workspace::RUN_COMMAND]),
            Capability::Python => has(&[oxide_core::RUN_PYTHON]),
        };
        chat.set_capability(
            cap,
            Some(if on {
                cap.turned_on()
            } else {
                oxide_core::CapabilityLevel::Off
            }),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxide_core::CapabilityLevel;

    #[test]
    fn requests_name_something_off_with_a_reason() {
        let set = CapabilitySet::default();
        let ok = parse_request(
            &json!({"capability": "shell", "reason": "to run node --check"}),
            &set,
            &[],
            true,
        )
        .expect("ok");
        assert_eq!(ok.capability, Capability::Shell);
        assert_eq!(ok.level, CapabilityLevel::Limited);
        assert!(ok.in_project);
        assert!(
            parse_request(
                &json!({"capability": "web", "reason": "x"}),
                &set,
                &[],
                false
            )
            .is_err_and(|e| e.contains("already on"))
        );
        assert!(parse_request(&json!({"capability": "shell"}), &set, &[], false).is_err());
        assert!(
            parse_request(
                &json!({"capability": "root", "reason": "x"}),
                &set,
                &[],
                false
            )
            .is_err()
        );
        assert!(
            parse_request(
                &json!({"capability": "python", "reason": "x"}),
                &set,
                &[Capability::Python],
                false
            )
            .is_err_and(|e| e.contains("already said no"))
        );
        let entry = request_entry(&set.off());
        assert_eq!(
            entry.schema["properties"]["capability"]["enum"][0],
            "browser"
        );
        assert!(entry.description.contains("`shell` (shell commands)"));
    }

    #[test]
    fn the_prompt_names_what_is_off() {
        assert_eq!(off_line(&[], true), None);
        let line = off_line(&[Capability::Shell, Capability::Python], true).expect("line");
        assert!(line.contains("shell commands, Python"));
        assert!(line.contains("request_capability"));
        assert!(
            !off_line(&[Capability::Shell], false)
                .expect("line")
                .contains("request_capability")
        );
    }

    #[test]
    fn a_benchmark_turns_on_exactly_its_tools() {
        let mut t = oxide_core::ChatTools::default();
        restrict(&mut t, &["run_python".to_owned(), "web_fetch".to_owned()]);
        let m = t.capability_map();
        assert_eq!(m[&Capability::Python], CapabilityLevel::Limited);
        assert_eq!(m[&Capability::Web], CapabilityLevel::On);
        assert_eq!(m[&Capability::Shell], CapabilityLevel::Off);
        assert_eq!(m[&Capability::Chrome], CapabilityLevel::Off);
    }
}
