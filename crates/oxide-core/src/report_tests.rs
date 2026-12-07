use super::*;

fn ctx() -> ReportContext {
    ReportContext {
        version: "1.0.14".into(),
        os: "Windows 11 (10.0.26100)".into(),
        arch: "x86_64".into(),
        provider_kind: Some("lmstudio".into()),
        model: Some("google/gemma-4-12b".into()),
        log_tail: "2026-12-07 INFO started\n2026-12-07 WARN something odd".into(),
        log_lines: 2,
    }
}

fn draft(kind: ReportKind) -> ReportDraft {
    ReportDraft {
        kind,
        title: "  The composer\n loses text  ".into(),
        body: "## What happened\nIt lost my text.".into(),
        include_system: true,
        include_logs: true,
    }
}

#[test]
fn the_body_has_the_text_the_sections_and_a_footer() {
    let b = issue_body(&draft(ReportKind::Bug), &ctx());
    assert!(b.starts_with("## What happened\nIt lost my text."));
    assert!(b.contains("<details><summary>System</summary>"));
    assert!(b.contains("Oxide: 1.0.14\nOS: Windows 11 (10.0.26100)\nArchitecture: x86_64"));
    assert!(b.contains("Provider: lmstudio\nModel: google/gemma-4-12b"));
    assert!(b.contains("<details><summary>Recent log (last 2 lines)</summary>"));
    assert!(b.contains("```text\n2026-12-07 INFO started"));
    assert!(b.ends_with("---\nBug report · sent from Oxide v1.0.14"));
    // Order: text, system, log, footer.
    let sys = b.find("System").expect("system");
    let log = b.find("Recent log").expect("log");
    assert!(sys < log);
}

#[test]
fn unticked_sections_are_left_out() {
    let mut d = draft(ReportKind::Feature);
    d.include_system = false;
    d.include_logs = false;
    let b = issue_body(&d, &ctx());
    assert!(!b.contains("<details>"));
    assert!(!b.contains("gemma"));
    assert!(b.ends_with("Feature request · sent from Oxide v1.0.14"));
    // No log at all: no empty section either.
    let mut c = ctx();
    c.log_tail = "  ".into();
    d.include_logs = true;
    assert!(!issue_body(&d, &c).contains("Recent log"));
}

#[test]
fn a_log_with_backticks_gets_a_longer_fence() {
    let mut c = ctx();
    c.log_tail = "error: ```weird``` and ````more````".into();
    let b = issue_body(&draft(ReportKind::Bug), &c);
    assert!(b.contains("`````text\nerror:"));
}

#[test]
fn titles_and_labels() {
    assert_eq!(
        issue_title("  The composer\n loses text  "),
        "The composer loses text"
    );
    assert_eq!(
        issue_title(&"x".repeat(300)).chars().count(),
        MAX_TITLE_CHARS
    );
    assert_eq!(issue_labels(ReportKind::Bug), vec!["bug", "from-oxide"]);
    assert_eq!(
        issue_labels(ReportKind::Feature),
        vec!["enhancement", "from-oxide"]
    );
    assert_eq!(
        ReportKind::parse("Feature request"),
        Some(ReportKind::Feature)
    );
    assert_eq!(ReportKind::parse("bug"), Some(ReportKind::Bug));
    assert_eq!(ReportKind::parse("question"), None);
}

#[test]
fn the_browser_address_is_prefilled_and_cut_to_fit() {
    let d = draft(ReportKind::Bug);
    let url = issue_url("o/r", &d, &ctx(), ISSUE_URL_MAX);
    assert!(url.starts_with("https://github.com/o/r/issues/new?labels=bug%2Cfrom-oxide&title=The%20composer%20loses%20text&body="));
    assert!(url.contains("Recent%20log"));

    // A long log is left out with a note.
    let mut c = ctx();
    c.log_tail = "line with some words in it\n".repeat(400);
    c.log_lines = 400;
    let url = issue_url("o/r", &d, &c, 2_000);
    assert!(url.len() <= 2_000, "{}", url.len());
    assert!(!url.contains("Recent%20log"));
    assert!(url.contains("Copy%20details"));

    // Long text too: cut at a character boundary, still under the limit.
    let mut long = d.clone();
    long.body = "æøå 🙂 ".repeat(2_000);
    let url = issue_url("o/r", &long, &c, 2_000);
    assert!(url.len() <= 2_000, "{}", url.len());
    assert!(url.contains("cut%20to%20fit"));
    assert!(url.is_ascii());
}

#[test]
fn scrub_removes_home_user_mail_and_keys() {
    let text = "Opened C:\\Users\\Rasmus\\AppData\\Roaming\\dev.oxide.app\\oxide.db\n\
                json: \"C:\\\\Users\\\\rasmus\\\\x\"\n\
                git bash: C:/Users/Rasmus/x\n\
                hello Rasmus, mail rasmus.k@example.dk\n\
                key sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456\n\
                Rasmussen stays";
    let s = scrub_with(text, Some("C:\\Users\\Rasmus"), Some("Rasmus"));
    assert!(s.contains("Opened ~\\AppData\\Roaming"), "{s}");
    assert!(s.contains("\"~\\\\x\""), "{s}");
    assert!(s.contains("git bash: ~/x"), "{s}");
    assert!(s.contains("hello [user], mail [email]"), "{s}");
    assert!(!s.contains("sk-ant-api03"), "{s}");
    assert!(s.contains("Rasmussen stays"), "{s}");
    assert!(!s.to_lowercase().contains("users\\rasmus"));
}

#[test]
fn common_user_names_only_lose_their_home_folder() {
    let text = "2026 INFO opened C:\\Users\\info\\AppData; some info here";
    let s = scrub_with(text, Some("C:\\Users\\info"), Some("info"));
    assert_eq!(s, "2026 INFO opened ~\\AppData; some info here");
    // Unix homes are case-sensitive (the name on its own is still replaced).
    let s = scrub_with("/home/kim/x /HOME/KIM/y", Some("/home/kim"), Some("kim"));
    assert_eq!(s, "~/x /HOME/[user]/y");
    let s = scrub_with("/home/kim/x /HOME/KIM/y", Some("/home/kim"), None);
    assert_eq!(s, "~/x /HOME/KIM/y");
}

#[test]
fn emails_are_masked_but_mentions_are_not() {
    assert_eq!(
        mask_emails("write a.b+c@mail.example.com."),
        "write [email]."
    );
    assert_eq!(mask_emails("thanks @octo and x@y"), "thanks @octo and x@y");
    assert_eq!(mask_emails("two: a@b.io, c@d.org"), "two: [email], [email]");
    assert_eq!(mask_emails("ünï a@b.io ü"), "ünï [email] ü");
}

#[test]
fn the_log_tail_keeps_whole_lines_within_limits() {
    let log = (1..=500)
        .map(|i| format!("line {i}"))
        .collect::<Vec<_>>()
        .join("\n");
    let (tail, n) = log_tail(&log, 200, 20_000);
    assert_eq!(n, 200);
    assert!(tail.starts_with("line 301\n"));
    assert!(tail.ends_with("line 500"));
    let (tail, n) = log_tail(&log, 200, 30);
    assert!(tail.len() <= 30);
    assert_eq!(tail, "line 498\nline 499\nline 500");
    assert_eq!(n, 3);
}

#[test]
fn key_words_and_the_search_query() {
    assert_eq!(
        key_words("The composer loses my text when I switch chats"),
        vec!["composer", "loses", "text", "switch", "chats"]
    );
    let q = search_query("o/r", "Dark mode for the sidebar").expect("query");
    assert!(q.starts_with("repo:o/r is:issue "));
    assert!(q.contains("sidebar OR"));
    assert!(search_query("o/r", "it is the").is_none());
    let q = search_query(
        "o/r",
        "one two three four five six seven eight nine ten words",
    )
    .expect("query");
    assert_eq!(q.matches(" OR ").count(), 5);
}

#[test]
fn similarity_counts_shared_words() {
    assert!(similarity("Dark mode for the sidebar", "Sidebar dark mode") > 0.6);
    assert!(similarity("Dark mode for the sidebar", "Crash when exporting PDF") < 0.01);
    assert_eq!(similarity("", "x"), 0.0);
}

#[test]
fn github_times_parse() {
    assert_eq!(parse_github_time("1970-01-01T00:00:00Z"), Some(0));
    assert_eq!(
        parse_github_time("2026-12-07T10:49:00Z"),
        Some(1_796_640_540_000)
    );
    assert_eq!(parse_github_time("nonsense"), None);
}

#[test]
fn card_outcomes_tell_the_model_what_happened() {
    assert!(
        ReportCardOutcome::Upvoted { number: 12 }
            .note("o/r")
            .contains("#12")
    );
    assert!(
        ReportCardOutcome::Edited
            .note("o/r")
            .contains("report dialog")
    );
    let json = serde_json::to_string(&ReportCardOutcome::Commented { number: 3 }).expect("json");
    assert_eq!(json, r#"{"kind":"commented","number":3}"#);
}
