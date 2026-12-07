//! Bug reports and feature requests (Phase 31): what a report holds, how it becomes a GitHub
//! issue on Oxide's public repository, and the cleaning that runs over everything attached.
//!
//! Nothing here talks to GitHub: `oxide-agent`'s `reports` module does, with these types.
//! The issue's text is built in one place ([`issue_body`]) so what the user sees before
//! sending is exactly what is sent.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::Timestamp;

/// Where reports go: Oxide's public repository. A fork's build sets `OXIDE_ISSUES_REPO`.
pub const ISSUES_REPO: &str = match option_env!("OXIDE_ISSUES_REPO") {
    Some(r) => r,
    None => "sitefactorydk-collab/oxide",
};
/// The chat tool that files a report (always asks first).
pub const REPORT_ISSUE: &str = "report_issue";
/// The scope a sign-in from the report dialog asks for: issues on public repositories only.
/// (Settings → Accounts → GitHub asks for more, for Utility Apps' repositories.)
pub const REPORT_SCOPES: &str = "public_repo";
/// The label every report gets beside `bug` / `enhancement`.
pub const LABEL_FROM_OXIDE: &str = "from-oxide";
/// Most lines of `oxide.log` attached.
pub const MAX_LOG_LINES: usize = 200;
/// Most bytes of `oxide.log` attached.
pub const MAX_LOG_BYTES: usize = 20_000;
/// Longest pre-filled `issues/new` address Oxide opens (browsers and GitHub cope with this).
pub const ISSUE_URL_MAX: usize = 7_500;
/// Longest title GitHub keeps comfortably.
pub const MAX_TITLE_CHARS: usize = 200;
/// Longest report text.
pub const MAX_BODY_CHARS: usize = 30_000;
/// Most similar issues shown.
pub const MAX_DUPLICATES: usize = 3;

/// A bug or a feature request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ReportKind {
    Bug,
    Feature,
}

impl ReportKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ReportKind::Bug => "bug",
            ReportKind::Feature => "feature",
        }
    }

    pub fn parse(s: &str) -> Option<ReportKind> {
        match s.trim().to_ascii_lowercase().as_str() {
            "bug" | "bug_report" | "bug report" => Some(ReportKind::Bug),
            "feature" | "feature_request" | "feature request" | "enhancement" | "request" => {
                Some(ReportKind::Feature)
            }
            _ => None,
        }
    }

    /// GitHub's label for the kind.
    pub fn label(self) -> &'static str {
        match self {
            ReportKind::Bug => "bug",
            ReportKind::Feature => "enhancement",
        }
    }

    /// The kind in words (the issue's footer, so it's known even when labels are dropped).
    pub fn words(self) -> &'static str {
        match self {
            ReportKind::Bug => "Bug report",
            ReportKind::Feature => "Feature request",
        }
    }
}

/// A report as the user (or a model) wrote it, and what to attach.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReportDraft {
    pub kind: ReportKind,
    pub title: String,
    pub body: String,
    /// Attach version and system info.
    pub include_system: bool,
    /// Attach the recent lines of `oxide.log`.
    pub include_logs: bool,
}

/// What can be attached, built by Oxide and shown to the user as it is.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReportContext {
    /// Oxide's version.
    pub version: String,
    /// The operating system and its version ("Windows 11 (10.0.26100)").
    pub os: String,
    /// The processor architecture ("x86_64").
    pub arch: String,
    /// The chat's provider kind ("lmstudio"), when reported from a chat.
    pub provider_kind: Option<String>,
    /// The chat's model, when reported from a chat.
    pub model: Option<String>,
    /// The last lines of `oxide.log`, already cleaned ([`scrub`]).
    pub log_tail: String,
    /// How many lines `log_tail` has.
    pub log_lines: u32,
}

impl ReportContext {
    /// The “System” section's text.
    pub fn system_text(&self) -> String {
        let mut s = format!(
            "Oxide: {}\nOS: {}\nArchitecture: {}",
            self.version, self.os, self.arch
        );
        if let Some(k) = self.provider_kind.as_deref().filter(|k| !k.is_empty()) {
            s.push_str(&format!("\nProvider: {k}"));
        }
        if let Some(m) = self.model.as_deref().filter(|m| !m.is_empty()) {
            s.push_str(&format!("\nModel: {m}"));
        }
        s
    }
}

/// A report written up by a model from the user's rough description.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReportWriteUp {
    pub title: String,
    pub body: String,
    /// The model that wrote it.
    pub model: String,
    /// `false`: the model's answer wasn't the requested JSON and was used as plain text.
    pub structured: bool,
}

/// An existing issue that looks like the same thing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReportDuplicate {
    pub number: u32,
    pub title: String,
    pub url: String,
    /// "open" or "closed".
    pub state: String,
    pub comments: u32,
    /// 👍 reactions.
    pub thumbs_up: u32,
    /// Why it looks similar, in a few words (from the model), if known.
    pub similarity_note: Option<String>,
}

/// The similar issues found, or why none could be looked up.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReportDuplicates {
    pub items: Vec<ReportDuplicate>,
    /// The search failed (offline, rate limited): in plain words. Sending still works.
    pub problem: Option<String>,
}

/// A report sent from this Oxide (kept for My reports).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SentReport {
    pub number: u32,
    pub url: String,
    pub kind: ReportKind,
    pub title: String,
    /// The GitHub account it was sent as.
    pub account: String,
    pub created_at: Timestamp,
}

/// How a sent report is doing on GitHub.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReportStatus {
    pub number: u32,
    /// "open" or "closed".
    pub state: String,
    pub comments: u32,
    pub updated_at: Option<Timestamp>,
}

/// The approval card of `report_issue`: the whole issue as it will appear, where it goes,
/// the account, and similar issues.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReportCard {
    pub draft: ReportDraft,
    pub context: ReportContext,
    /// The issue's text exactly as it will be sent ([`issue_body`]).
    pub body: String,
    /// `owner/repo`.
    pub repo: String,
    /// The account it will be sent as; `None`: no GitHub account is signed in.
    pub account: Option<String>,
    pub duplicates: ReportDuplicates,
}

/// What the user did on a `report_issue` card instead of sending it there, told to the model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ReportCardOutcome {
    /// Opened the report dialog to change it and send it from there.
    Edited,
    /// Opened a pre-filled new-issue page on github.com in the browser.
    OpenedOnGitHub,
    /// Added a 👍 to an existing issue instead.
    Upvoted { number: u32 },
    /// Commented on an existing issue instead.
    Commented { number: u32 },
}

impl ReportCardOutcome {
    /// The tool result the model gets.
    pub fn note(self, repo: &str) -> String {
        match self {
            ReportCardOutcome::Edited => {
                "The report wasn't sent from the chat: the user opened it \
                 in Oxide's report dialog to change it and send it themselves. Don't file it \
                 again."
                    .to_owned()
            }
            ReportCardOutcome::OpenedOnGitHub => "The user opened a pre-filled new issue on \
                 github.com in their browser instead (not signed in to GitHub in Oxide). It's \
                 filed only if they submit it there. Don't file it again."
                .to_owned(),
            ReportCardOutcome::Upvoted { number } => format!(
                "Not filed: the user added a 👍 to the existing issue #{number} \
                 (https://github.com/{repo}/issues/{number}) instead, which looks like the same \
                 thing."
            ),
            ReportCardOutcome::Commented { number } => format!(
                "Not filed: the user commented on the existing issue #{number} \
                 (https://github.com/{repo}/issues/{number}) instead, which looks like the same \
                 thing."
            ),
        }
    }
}

/// The labels a new issue asks for (GitHub drops them silently for people who can't set
/// labels; the footer says the kind anyway).
pub fn issue_labels(kind: ReportKind) -> Vec<String> {
    vec![kind.label().to_owned(), LABEL_FROM_OXIDE.to_owned()]
}

/// The title, cleaned: one line, trimmed, at most [`MAX_TITLE_CHARS`].
pub fn issue_title(title: &str) -> String {
    let one: String = title.split_whitespace().collect::<Vec<_>>().join(" ");
    cut_chars(&one, MAX_TITLE_CHARS)
}

/// A code fence longer than any run of backticks in `text`.
fn fence_for(text: &str) -> String {
    let mut longest = 0;
    let mut run = 0;
    for c in text.chars() {
        if c == '`' {
            run += 1;
            longest = longest.max(run);
        } else {
            run = 0;
        }
    }
    "`".repeat((longest + 1).max(3))
}

fn details(summary: &str, text: &str) -> String {
    let fence = fence_for(text);
    format!(
        "<details><summary>{summary}</summary>\n\n{fence}text\n{}\n{fence}\n\n</details>",
        text.trim_end()
    )
}

/// The “Recent log” section's text as attached (empty when there is no log).
pub fn log_section(ctx: &ReportContext) -> Option<String> {
    let log = ctx.log_tail.trim_end();
    if log.trim().is_empty() {
        return None;
    }
    let n = ctx.log_lines.max(1);
    Some(details(
        &format!(
            "Recent log (last {n} line{})",
            if n == 1 { "" } else { "s" }
        ),
        log,
    ))
}

/// The issue's Markdown: the text, then collapsible “System” and “Recent log” sections, then
/// a footer with the kind and Oxide's version. The draft and context are expected to be
/// cleaned already ([`scrub`]).
pub fn issue_body(draft: &ReportDraft, ctx: &ReportContext) -> String {
    issue_body_parts(draft, ctx, draft.include_logs, None)
}

fn issue_body_parts(
    draft: &ReportDraft,
    ctx: &ReportContext,
    with_logs: bool,
    note: Option<&str>,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    let text = draft.body.trim();
    parts.push(if text.is_empty() {
        "_No description given._".to_owned()
    } else {
        text.to_owned()
    });
    if draft.include_system {
        parts.push(details("System", &ctx.system_text()));
    }
    if with_logs && let Some(log) = log_section(ctx) {
        parts.push(log);
    }
    if let Some(n) = note {
        parts.push(n.to_owned());
    }
    let version = if ctx.version.is_empty() {
        crate::version()
    } else {
        ctx.version.as_str()
    };
    parts.push(format!(
        "---\n{} · sent from Oxide v{version}",
        draft.kind.words()
    ));
    parts.join("\n\n")
}

/// Percent-encodes a query value (everything but unreserved characters).
fn enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3 / 2);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The note left in a browser report whose log didn't fit in the address.
pub const LOG_DIDNT_FIT: &str = "_The recent log lines didn't fit in the link. In Oxide, use \
     **Copy details** in the report dialog and paste them here if they help._";

/// A pre-filled `issues/new` address for people not signed in to GitHub in Oxide: title,
/// body and labels as query parameters, at most `max_len` characters. When the log makes it
/// too long it's left out with a note; if it's still too long, the text is cut (at a
/// character boundary) with a mark.
pub fn issue_url(repo: &str, draft: &ReportDraft, ctx: &ReportContext, max_len: usize) -> String {
    let base = format!(
        "https://github.com/{repo}/issues/new?labels={}&title={}&body=",
        enc(&issue_labels(draft.kind).join(",")),
        enc(&issue_title(&draft.title))
    );
    let full = issue_body(draft, ctx);
    if base.len() + enc(&full).len() <= max_len {
        return format!("{base}{}", enc(&full));
    }
    let note = (draft.include_logs && log_section(ctx).is_some()).then_some(LOG_DIDNT_FIT);
    let without = issue_body_parts(draft, ctx, false, note);
    if base.len() + enc(&without).len() <= max_len {
        return format!("{base}{}", enc(&without));
    }
    // Still too long: cut the user's text until it fits.
    let chars: Vec<char> = draft.body.trim().chars().collect();
    let (mut lo, mut hi) = (0usize, chars.len());
    let make = |n: usize| {
        let mut d = draft.clone();
        let cut: String = chars[..n].iter().collect();
        d.body = format!("{}\n\n_(cut to fit in the link)_", cut.trim_end());
        issue_body_parts(&d, ctx, false, note)
    };
    while lo < hi {
        let mid = (lo + hi).div_ceil(2);
        if base.len() + enc(&make(mid)).len() <= max_len {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    format!("{base}{}", enc(&make(lo)))
}

/// Cuts `s` to at most `max` characters, at a character boundary, with “…” when cut.
pub fn cut_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_owned();
    }
    let cut: String = s.chars().take(max.saturating_sub(1)).collect();
    format!("{}…", cut.trim_end())
}

/// User names too common to replace on their own (they'd also hit ordinary words in logs,
/// like the `INFO` level); their home folder is still replaced.
const COMMON_NAMES: &[&str] = &[
    "admin",
    "administrator",
    "default",
    "dev",
    "guest",
    "home",
    "info",
    "owner",
    "public",
    "root",
    "test",
    "user",
    "users",
];

/// Cleans text before it's attached to a public issue: secrets ([`crate::redact`]), the
/// user's home folder (→ `~`), their user name (→ `[user]`) and e-mail addresses
/// (→ `[email]`). Reads the home folder and user name from the environment.
pub fn scrub(text: &str) -> String {
    let home = std::env::var("USERPROFILE")
        .ok()
        .or_else(|| std::env::var("HOME").ok());
    let user = std::env::var("USERNAME")
        .ok()
        .or_else(|| std::env::var("USER").ok());
    scrub_with(text, home.as_deref(), user.as_deref())
}

/// [`scrub`] with the home folder and user name given.
pub fn scrub_with(text: &str, home: Option<&str>, user: Option<&str>) -> String {
    // E-mail addresses first: a user name inside one would break it up.
    let mut s = mask_emails(&crate::redact::redact_secrets(text));
    if let Some(home) = home
        .map(|h| h.trim_end_matches(['/', '\\']))
        .filter(|h| h.len() > 1)
    {
        let mut forms = vec![home.to_owned()];
        if home.contains('\\') {
            forms.push(home.replace('\\', "/"));
            forms.push(home.replace('\\', "\\\\"));
        }
        // Longest first, so `C:\\Users\\x` isn't half-replaced by `C:\Users\x`.
        forms.sort_by_key(|f| std::cmp::Reverse(f.len()));
        for f in forms {
            // Windows paths aren't case-sensitive.
            s = replace_ci(&s, &f, "~", home.contains(':') || home.contains('\\'));
        }
    }
    if let Some(user) = user.map(str::trim).filter(|u| {
        u.chars().count() >= 3 && !COMMON_NAMES.contains(&u.to_ascii_lowercase().as_str())
    }) {
        s = replace_word(&s, user, "[user]");
    }
    s
}

/// Replaces every `from` in `s` (ASCII case-insensitively when `ci`).
fn replace_ci(s: &str, from: &str, to: &str, ci: bool) -> String {
    if from.is_empty() {
        return s.to_owned();
    }
    if !ci {
        return s.replace(from, to);
    }
    let lower = s.to_ascii_lowercase();
    let needle = from.to_ascii_lowercase();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while let Some(p) = lower[i..].find(&needle) {
        let at = i + p;
        out.push_str(&s[i..at]);
        out.push_str(to);
        i = at + needle.len();
    }
    out.push_str(&s[i..]);
    out
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Replaces `word` where it stands as a whole word (case-insensitively).
fn replace_word(s: &str, word: &str, to: &str) -> String {
    let lower = s.to_lowercase();
    let needle = word.to_lowercase();
    if lower.len() != s.len() || needle.is_empty() {
        // Lower-casing changed byte lengths (rare scripts): match exactly instead.
        return replace_word_exact(s, word, to);
    }
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while let Some(p) = lower[i..].find(&needle) {
        let at = i + p;
        let end = at + needle.len();
        let before = s[..at].chars().next_back();
        let after = s[end..].chars().next();
        out.push_str(&s[i..at]);
        if before.is_some_and(is_word_char) || after.is_some_and(is_word_char) {
            out.push_str(&s[at..end]);
        } else {
            out.push_str(to);
        }
        i = end;
    }
    out.push_str(&s[i..]);
    out
}

fn replace_word_exact(s: &str, word: &str, to: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while let Some(p) = s[i..].find(word) {
        let at = i + p;
        let end = at + word.len();
        let before = s[..at].chars().next_back();
        let after = s[end..].chars().next();
        out.push_str(&s[i..at]);
        if before.is_some_and(is_word_char) || after.is_some_and(is_word_char) {
            out.push_str(word);
        } else {
            out.push_str(to);
        }
        i = end;
    }
    out.push_str(&s[i..]);
    out
}

/// Replaces e-mail addresses with `[email]`.
pub fn mask_emails(s: &str) -> String {
    let local = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '%' | '+' | '-');
    let domain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-');
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    let mut out = String::with_capacity(s.len());
    let mut copied = 0usize;
    let mut k = 0usize;
    while k < chars.len() {
        let (at, c) = chars[k];
        if c != '@' {
            k += 1;
            continue;
        }
        // Left: the local part.
        let mut l = k;
        while l > 0 && local(chars[l - 1].1) {
            l -= 1;
        }
        // Right: the domain, which needs a dot and a two-letter ending.
        let mut r = k + 1;
        while r < chars.len() && domain(chars[r].1) {
            r += 1;
        }
        let start = chars.get(l).map_or(at, |x| x.0);
        let end = chars.get(r).map_or(s.len(), |x| x.0);
        let dom = s[at + 1..end].trim_end_matches(['.', '-']);
        let ok_local = l < k && start >= copied;
        let ok_domain = dom.rsplit_once('.').is_some_and(|(name, tld)| {
            !name.is_empty() && tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic())
        });
        if ok_local && ok_domain {
            out.push_str(&s[copied..start]);
            out.push_str("[email]");
            copied = at + 1 + dom.len();
            while k < chars.len() && chars[k].0 < copied {
                k += 1;
            }
        } else {
            k += 1;
        }
    }
    out.push_str(&s[copied..]);
    out
}

/// The last `max_lines` lines of a log, at most `max_bytes` (whole lines only).
pub fn log_tail(text: &str, max_lines: usize, max_bytes: usize) -> (String, u32) {
    let mut lines: Vec<&str> = Vec::new();
    let mut bytes = 0usize;
    for line in text.lines().rev() {
        if line.trim().is_empty() {
            continue;
        }
        if lines.len() >= max_lines || bytes + line.len() + 1 > max_bytes {
            break;
        }
        bytes += line.len() + 1;
        lines.push(line);
    }
    lines.reverse();
    let n = u32::try_from(lines.len()).unwrap_or(u32::MAX);
    (lines.join("\n"), n)
}

/// Words too common to search for.
const STOP_WORDS: &[&str] = &[
    "a", "about", "after", "all", "also", "an", "and", "any", "are", "as", "at", "be", "been",
    "but", "by", "can", "cannot", "could", "do", "does", "doesn", "don", "for", "from", "get",
    "gets", "has", "have", "how", "i", "if", "in", "into", "is", "it", "its", "like", "make", "me",
    "more", "my", "no", "not", "of", "on", "or", "oxide", "please", "should", "so", "some", "that",
    "the", "their", "then", "there", "this", "to", "too", "up", "use", "was", "we", "when",
    "where", "which", "while", "with", "would", "you", "your",
];

/// The words of a text worth matching on: lower-case, without stop words and very short
/// words, each once, in order.
pub fn key_words(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for w in text
        .split(|c: char| !(c.is_alphanumeric() || c == '_' || c == '-'))
        .map(|w| w.trim_matches('-').to_lowercase())
    {
        if w.chars().count() < 3 || STOP_WORDS.contains(&w.as_str()) {
            continue;
        }
        if !out.contains(&w) {
            out.push(w);
        }
    }
    out
}

/// GitHub's search query for issues like `title` in `repo`: its key words, any of them
/// (`OR`; GitHub allows at most five operators, so six words).
pub fn search_query(repo: &str, title: &str) -> Option<String> {
    let mut words = key_words(title);
    // Longer words say more.
    words.sort_by_key(|w| std::cmp::Reverse(w.chars().count()));
    words.truncate(6);
    if words.is_empty() {
        return None;
    }
    Some(format!("repo:{repo} is:issue {}", words.join(" OR ")))
}

/// How alike two titles are, 0–1 (shared key words over all of them).
pub fn similarity(a: &str, b: &str) -> f32 {
    let wa = key_words(a);
    let wb = key_words(b);
    if wa.is_empty() || wb.is_empty() {
        return 0.0;
    }
    let shared = wa.iter().filter(|w| wb.contains(w)).count();
    let all = wa.len() + wb.len() - shared;
    shared as f32 / all as f32
}

/// Milliseconds since 1970 for GitHub's times (`2026-12-07T10:49:00Z`).
pub fn parse_github_time(s: &str) -> Option<Timestamp> {
    let s = s.trim();
    let (date, rest) = s.split_once('T')?;
    let mut d = date.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let time = rest.trim_end_matches('Z');
    let time = time.split(['+', '.']).next()?;
    let mut t = time.split(':').map(|p| p.parse::<i64>().ok());
    let (hh, mm, ss) = (t.next()??, t.next()??, t.next().flatten().unwrap_or(0));
    if !(1..=12).contains(&m) || !(1..=31).contains(&day) {
        return None;
    }
    // Days from the civil date (Howard Hinnant's algorithm).
    let y = if m <= 2 { y - 1 } else { y };
    let era = (if y >= 0 { y } else { y - 399 }) / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 86_400) + hh * 3_600 + mm * 60 + ss) * 1_000)
}

#[cfg(test)]
#[path = "report_tests.rs"]
mod tests;
