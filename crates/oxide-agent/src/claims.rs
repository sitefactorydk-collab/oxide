//! Playtests that stay honest (Phase 47): checks on what a reply claims, and on whether it ran
//! the user's own steps.
//!
//! In six Emberfall milestone chats the game work mostly landed, but claims went into
//! MILESTONES.md that no tool result showed (a "fix" for a bug that didn't exist, re-picks that
//! never happened, a body click that no call held), and the user's exact `chrome__play` steps
//! were rewritten. So:
//!
//! - **The claim hint.** An `edit_file`/`write_file` on a Markdown file that adds a ticked box
//!   (`- [x]`) or a line with "proven", "proof", "verified" or "passes", in a reply that ran at
//!   least one `chrome__play`, gets [`CLAIM_HINT`] in its result. Only while a claim reviewer
//!   is set: checking claims is off by default.
//! - **The claim reviewer** (off by default, Settings → Models → Claim reviewer). When such a reply
//!   ends, another model gets the user's message, the text the reply added to those files and
//!   the reply's playtests (compacted, at most [`REVIEW_MAX_CHARS`]), and answers with a short
//!   JSON list of claims it can't find support for, and user steps no call carried out. The
//!   findings show under the reply (a `ClaimCheck` block); when there are any, the chat model
//!   reads them as a note from Oxide and gets one more turn. At most one review per reply.
//! - **The exact call.** When the user's message holds a fenced JSON block with a `"steps"`
//!   array, the first `chrome__play` whose steps don't contain those steps in that order gets
//!   a hint naming what's missing (once per reply).
//! - **A short window.** When the first playtest of a reply ran in a page shorter than
//!   [`SHORT_VIEWPORT`] page pixels and no playtest viewport was set, its result says so once.
//!
//! Everything here is pure; `chat.rs` calls it.

use oxide_core::{ClaimFinding, ClaimKind};
use serde_json::Value;

/// The hint a tool result gets when it wrote a result into a Markdown file after a playtest.
pub const CLAIM_HINT: &str = "You just wrote a result. Before you finish, list each claim with \
     the playtest line that shows it (call number and timeline line or watched value). Mark any \
     claim without one as Not tested, and fix the file.";

/// Pages shorter than this (page pixels) get the short-viewport note.
pub const SHORT_VIEWPORT: u32 = 640;

/// The most text the reviewer gets (about 30K tokens).
pub const REVIEW_MAX_CHARS: usize = 120_000;

/// Whether a path is a Markdown file.
pub fn is_markdown(path: &str) -> bool {
    let p = path.trim().to_ascii_lowercase();
    p.ends_with(".md") || p.ends_with(".markdown")
}

/// The lines of `new` that weren't in `old` (by their trimmed text), in order.
pub fn added_lines(old: &str, new: &str) -> String {
    let before: std::collections::HashSet<&str> = old.lines().map(str::trim).collect();
    new.lines()
        .filter(|l| !l.trim().is_empty() && !before.contains(l.trim()))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Whether added Markdown text claims a result: a ticked box, or "proven", "proof",
/// "verified" or "passes" as a word (any case).
pub fn claims_a_result(added: &str) -> bool {
    added.lines().any(|line| {
        let t = line.trim_start();
        let ticked = ["- [x]", "* [x]", "+ [x]", "- [X]", "* [X]", "+ [X]"]
            .iter()
            .any(|p| t.starts_with(p));
        ticked || has_claim_word(line)
    })
}

fn has_claim_word(line: &str) -> bool {
    line.split(|c: char| !c.is_alphanumeric()).any(|w| {
        matches!(
            w.to_ascii_lowercase().as_str(),
            "proven" | "proof" | "verified" | "passes"
        )
    })
}

// ---- The user's exact call --------------------------------------------------------------------

/// The first fenced code block in a message that holds JSON with a `"steps"` array (the
/// object's own, or the array itself when the block is the array). Each step as a key
/// ([`step_key`]).
pub fn user_steps(message: &str) -> Option<Vec<String>> {
    let mut rest = message;
    while let Some(start) = rest.find("```") {
        let after = &rest[start + 3..];
        let body_start = after.find('\n').map_or(0, |i| i + 1);
        let Some(end) = after[body_start..].find("```") else {
            break;
        };
        let body = after[body_start..body_start + end].trim();
        rest = &after[body_start + end + 3..];
        let Ok(v) = serde_json::from_str::<Value>(body) else {
            continue;
        };
        let steps = v.get("steps").and_then(Value::as_array).cloned();
        if let Some(steps) = steps
            && !steps.is_empty()
        {
            return Some(steps.iter().filter_map(step_key).collect());
        }
    }
    None
}

/// The step keys `chrome__play` knows, by the key that names the step.
const STEP_KINDS: &[&str] = &[
    "down",
    "up",
    "press",
    "wait",
    "until",
    "eval",
    "move",
    "click",
    "mouse_down",
    "mouse_up",
    "drag",
    "wheel",
    "type",
    "frame",
];

/// A step as compared between the user's call and the model's: its kind and its main value
/// (the key, expression or point), whitespace removed; other keys (timeout, ms, on…) ignored.
pub fn step_key(step: &Value) -> Option<String> {
    let o = step.as_object()?;
    let kind = STEP_KINDS.iter().find(|k| o.contains_key(**k))?;
    let v = &o[*kind];
    let text = match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    let squashed: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    Some(format!("{kind} {squashed}"))
}

/// The user's steps that a call's steps don't carry out in their order (extra steps are fine).
pub fn missing_steps(user: &[String], call: &[String]) -> Vec<String> {
    let mut missing = Vec::new();
    let mut at = 0;
    for u in user {
        match call[at..].iter().position(|c| c == u) {
            Some(i) => at += i + 1,
            None => missing.push(u.clone()),
        }
    }
    missing
}

/// A step key as the hint shows it: `click “pt(54, 12)”`.
fn show_step(key: &str) -> String {
    let (kind, value) = key.split_once(' ').unwrap_or((key, ""));
    let value: String = value.chars().take(60).collect();
    format!("{kind} “{value}”")
}

/// The hint for a playtest that isn't the user's exact call, or `None` when it carries out
/// the user's steps in order.
pub fn exact_call_hint(user: &[String], input: &Value) -> Option<String> {
    let call: Vec<String> = input
        .get("steps")
        .and_then(Value::as_array)
        .map(|s| s.iter().filter_map(step_key).collect())
        .unwrap_or_default();
    let missing = missing_steps(user, &call);
    if missing.is_empty() {
        return None;
    }
    let shown: Vec<String> = missing.iter().take(5).map(|k| show_step(k)).collect();
    Some(format!(
        "The user gave an exact chrome__play call; this one differs (missing or out of order: \
         {}{}). Run theirs as written unless it fails.",
        shown.join(", "),
        if missing.len() > 5 { ", …" } else { "" }
    ))
}

// ---- A short window ---------------------------------------------------------------------------

/// The page size a playtest result's first line reports ("= 1280×529 page pixels").
pub fn page_size(result: &str) -> Option<(u32, u32)> {
    let line = result.lines().next()?;
    let end = line.find(" page pixels")?;
    let head = &line[..end];
    let start = head.rfind("= ")? + 2;
    let (w, h) = head[start..].split_once('×')?;
    Some((w.trim().parse().ok()?, h.trim().parse().ok()?))
}

/// The note for a playtest page shorter than [`SHORT_VIEWPORT`].
pub fn short_viewport_note(height: u32) -> String {
    format!(
        "The page is only {height} px tall: fixed UI covers more of it, and things near the \
         bottom edge go off screen. viewport: {{\"width\": 1280, \"height\": 800}} gives a \
         taller page for the playtest (or set Settings → Chrome → Playtest viewport)."
    )
}

// ---- The reviewer ------------------------------------------------------------------------------

/// The reviewer's system prompt.
pub const REVIEW_SYSTEM: &str = "You check an AI agent's written results against the evidence \
     it collected. You are strict and brief. You answer with JSON only.";

/// What the reviewer looks at.
pub struct ReviewInput<'a> {
    /// The user's message the reply answered.
    pub user_message: &'a str,
    /// The text the reply added to Markdown files: (path, added lines).
    pub added: &'a [(String, String)],
    /// The reply's playtests in order: (steps JSON, result text).
    pub playtests: &'a [(String, String)],
}

/// Cuts text to `max` characters, keeping its start and end.
fn squeeze(text: &str, max: usize) -> String {
    let n = text.chars().count();
    if n <= max {
        return text.to_owned();
    }
    let head: String = text.chars().take(max * 2 / 3).collect();
    let tail: String = text.chars().skip(n - max / 3).collect();
    format!("{head}\n[… {} characters left out …]\n{tail}", n - max)
}

/// The reviewer's prompt: the user's message, what was written, the playtests (each cut so all
/// of it fits [`REVIEW_MAX_CHARS`]), and what to answer.
pub fn review_prompt(input: &ReviewInput<'_>) -> String {
    let user = squeeze(input.user_message, 12_000);
    let mut written = String::new();
    for (path, text) in input.added {
        written.push_str(&format!("--- {path} ---\n{}\n", squeeze(text, 8_000)));
    }
    let fixed = user.len() + written.len() + 2_500;
    let budget = REVIEW_MAX_CHARS.saturating_sub(fixed);
    let per = (budget / input.playtests.len().max(1)).max(1_500);
    let mut calls = String::new();
    for (i, (steps, result)) in input.playtests.iter().enumerate() {
        calls.push_str(&format!(
            "### Playtest call {}\nArguments: {}\nResult:\n{}\n\n",
            i + 1,
            squeeze(steps, per / 3),
            squeeze(result, per - per / 3)
        ));
    }
    let calls = squeeze(&calls, budget.max(3_000));
    format!(
        "An agent was asked by a user to do something in a game or page, playtested it with \
         chrome__play, and then wrote results into Markdown files. Check each claim it wrote \
         against the playtests below. A claim is supported only when a playtest's timeline \
         line, watched value or frame shows it in this reply. Values set by the agent's own \
         eval steps don't prove gameplay; an `until` that was \"already true when the step \
         began\" waited for nothing.\n\n\
         Also check the user's own steps: if the user's message gives numbered steps or an \
         exact chrome__play call (a JSON block with \"steps\"), list each step that no call \
         carried out, or carried out in another order.\n\n\
         Answer with JSON only, in this form (an empty list when everything is supported):\n\
         {{\"findings\": [{{\"claim\": \"the claim as written, or the user's step\", \"why\": \
         \"why no playtest shows it (one sentence)\", \"kind\": \"claim\" or \"step\"}}]}}\n\n\
         ## The user's message\n{user}\n\n## What the agent wrote\n{written}\n## The \
         playtests\n{calls}"
    )
}

/// The reviewer's answer as findings: JSON (maybe in a code fence, maybe with words around it)
/// with `findings`, or a bare list.
pub fn parse_findings(answer: &str) -> Result<Vec<ClaimFinding>, String> {
    let text = answer.trim();
    let from = text.find(['{', '[']).ok_or("the reviewer gave no JSON")?;
    let to = text.rfind(['}', ']']).ok_or("the reviewer gave no JSON")?;
    if to < from {
        return Err("the reviewer gave no JSON".into());
    }
    let v: Value = serde_json::from_str(&text[from..=to])
        .map_err(|e| format!("the reviewer's JSON couldn't be read: {e}"))?;
    let list = match &v {
        Value::Array(a) => a.clone(),
        Value::Object(o) => o
            .get("findings")
            .and_then(Value::as_array)
            .cloned()
            .ok_or("the reviewer's JSON has no findings")?,
        _ => return Err("the reviewer's JSON has no findings".into()),
    };
    let str_of = |f: &Value, k: &str| {
        f.get(k)
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_owned()
    };
    Ok(list
        .iter()
        .filter_map(|f| {
            let claim = str_of(f, "claim");
            if claim.is_empty() {
                return None;
            }
            let why = str_of(f, "why");
            let kind = if str_of(f, "kind").eq_ignore_ascii_case("step") {
                ClaimKind::Step
            } else {
                ClaimKind::Claim
            };
            Some(ClaimFinding {
                claim: claim.chars().take(400).collect(),
                why: why.chars().take(400).collect(),
                kind,
            })
        })
        .take(20)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_ticked_box_or_a_proof_word_in_added_markdown_is_a_claim() {
        assert!(is_markdown("docs/MILESTONES.md") && is_markdown("A.MARKDOWN"));
        assert!(!is_markdown("src/combat.js"));
        let old = "# M11\n- [ ] Click a skeleton\n- [x] Walk";
        let new = "# M11\n- [x] Click a skeleton\n- [x] Walk";
        let added = added_lines(old, new);
        assert_eq!(added, "- [x] Click a skeleton");
        assert!(claims_a_result(&added));
        assert!(claims_a_result("Fight PROVEN in call 3"));
        assert!(claims_a_result("The pause test passes."));
        assert!(claims_a_result("verified: the hero stops"));
        // Words that only contain them, and unticked boxes, don't count.
        assert!(!claims_a_result("- [ ] todo\nproverbial passersby"));
        // Old lines that were already ticked aren't added.
        assert!(!claims_a_result(&added_lines(old, old)));
    }

    #[test]
    fn the_users_exact_call_is_found_and_compared_in_order() {
        let msg = "Run exactly this:\n```json\n{\"steps\": [{\"click\": \"floor(54, 12)\"}, \
                   {\"until\": \"skel.visible\", \"timeout\": 4000}, {\"click\": \"skel.screen()\"}, \
                   {\"until\": \"!game.fighting\"}]}\n```\nThanks";
        let user = user_steps(msg).expect("steps");
        assert_eq!(user.len(), 4);
        assert_eq!(user[0], "click floor(54,12)");
        // Theirs with an extra setup step and other timeouts: fine.
        let same = json!({"steps": [{"eval": "god = true"}, {"click": "floor(54,12)"},
            {"until": "skel.visible", "timeout": 9000}, {"click": "skel.screen( )"},
            {"until": "!game.fighting"}]});
        assert_eq!(exact_call_hint(&user, &same), None);
        // Stopped after "until visible", as in M11f.
        let cut = json!({"steps": [{"click": "floor(54, 12)"}, {"until": "skel.visible"}]});
        let hint = exact_call_hint(&user, &cut).expect("hint");
        assert!(
            hint.contains("click “skel.screen()”, until “!game.fighting”"),
            "{hint}"
        );
        assert!(hint.contains("Run theirs as written unless it fails."));
        // Reordered: the step that comes too early counts as missing.
        let reordered = json!({"steps": [{"until": "skel.visible"}, {"click": "floor(54,12)"},
            {"click": "skel.screen()"}, {"until": "!game.fighting"}]});
        assert!(exact_call_hint(&user, &reordered).is_some());
        // No fenced JSON with steps: nothing to compare.
        assert_eq!(user_steps("```js\nconst a = 1;\n```"), None);
        assert_eq!(user_steps("click the skeleton"), None);
    }

    #[test]
    fn a_short_page_is_read_from_the_first_line() {
        let r = "Played 3 steps on “Emberfall” (http://127.0.0.1:5173/) in 2.10s. Viewport: \
                 1920×794 screenshot pixels = 1280×529 page pixels × 1.5 ([x, y] in steps…\nTimeline:";
        assert_eq!(page_size(r), Some((1280, 529)));
        assert_eq!(page_size("nothing here"), None);
        assert!(short_viewport_note(529).starts_with("The page is only 529 px tall"));
    }

    #[test]
    fn the_review_prompt_holds_everything_within_the_cap_and_findings_are_read() {
        let added = vec![("MILESTONES.md".to_owned(), "- [x] Fight proven".to_owned())];
        let big = "x".repeat(400_000);
        let calls = vec![
            ("{\"steps\":[{\"click\":\"a\"}]}".to_owned(), big.clone()),
            (
                "{\"steps\":[{\"wait\":1}]}".to_owned(),
                "Timeline:\n  0.00s wait".to_owned(),
            ),
        ];
        let p = review_prompt(&ReviewInput {
            user_message: "1. click floor\n2. click body",
            added: &added,
            playtests: &calls,
        });
        assert!(p.len() <= REVIEW_MAX_CHARS + 4_000, "{}", p.len());
        assert!(p.contains("- [x] Fight proven") && p.contains("### Playtest call 2"));
        assert!(p.contains("1. click floor") && p.contains("characters left out"));

        let f = parse_findings(
            "Here you go:\n```json\n{\"findings\": [{\"claim\": \"Fight proven\", \"why\": \
             \"No call clicked the body.\", \"kind\": \"claim\"}, {\"claim\": \"2. click body\", \
             \"why\": \"never run\", \"kind\": \"step\"}, {\"why\": \"no claim\"}]}\n```",
        )
        .expect("parsed");
        assert_eq!(f.len(), 2);
        assert_eq!(f[1].kind, ClaimKind::Step);
        assert_eq!(parse_findings("{\"findings\": []}").expect("empty"), vec![]);
        assert!(parse_findings("I can't tell.").is_err());
    }
}
