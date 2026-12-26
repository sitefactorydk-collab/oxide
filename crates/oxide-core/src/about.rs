//! What a project's file is about, in one line, taken from the file itself: the line the index
//! of a project's files shows for it (Phase 54b). No model is asked, so it costs nothing and is
//! never out of date.

use crate::project::KnowledgeKind;

/// How much of a file's start [`about_text`] needs, in characters.
pub const ABOUT_HEAD_CHARS: usize = 4_000;
/// Longest line it gives, in characters.
pub const ABOUT_CHARS: usize = 140;

/// Names a code file defines that are worth listing.
const MAX_NAMES: usize = 6;

/// One line about a file from its name and first [`ABOUT_HEAD_CHARS`] characters: a document's
/// title and first sentence, a code file's opening comment or the names it defines, a table's
/// columns. Empty when nothing useful is found.
pub fn about_text(name: &str, kind: KnowledgeKind, head: &str) -> String {
    let head = head.trim_start_matches('\u{feff}');
    let ext = match kind {
        KnowledgeKind::Text => name
            .rsplit_once('.')
            .map(|(_, e)| e.to_lowercase())
            .unwrap_or_default(),
        // A PDF's text and a note read like a document whatever they are called.
        KnowledgeKind::Pdf | KnowledgeKind::Note => String::new(),
    };
    let line = match ext.as_str() {
        "csv" | "tsv" => columns(head),
        "json" | "jsonc" => json_line(head),
        "" | "md" | "markdown" | "mdx" | "txt" | "rst" | "log" | "adoc" => document(head),
        _ => code(head),
    };
    let stem = name.rsplit('/').next().unwrap_or(name);
    let stem = stem.rsplit_once('.').map_or(stem, |(s, _)| s);
    let line = tidy(&line);
    if line.eq_ignore_ascii_case(stem) || line.eq_ignore_ascii_case(name) {
        String::new()
    } else {
        line
    }
}

/// One line, single spaces, no angle brackets (it stands inside a tag), at most
/// [`ABOUT_CHARS`] characters.
fn tidy(s: &str) -> String {
    let flat: String = s
        .chars()
        .map(|c| match c {
            '<' | '>' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= ABOUT_CHARS {
        return flat;
    }
    let cut: String = flat.chars().take(ABOUT_CHARS - 1).collect();
    let cut = cut.rsplit_once(' ').map_or(cut.as_str(), |(a, _)| a);
    format!("{}…", cut.trim_end_matches([',', ';', ':', '.', ' ']))
}

fn has_words(s: &str) -> bool {
    s.chars().filter(|c| c.is_alphabetic()).count() >= 3
}

/// The value of `key:` in the block between `---` lines at the start, and the text after it.
fn front_matter(head: &str) -> (Option<String>, &str) {
    let Some(rest) = head
        .strip_prefix("---\n")
        .or_else(|| head.strip_prefix("---\r\n"))
    else {
        return (None, head);
    };
    let Some(end) = rest.find("\n---") else {
        return (None, head);
    };
    let (block, after) = rest.split_at(end);
    let value = |key: &str| {
        block.lines().find_map(|l| {
            let v = l.strip_prefix(key)?.strip_prefix(':')?;
            let v = v.trim().trim_matches(['"', '\'']);
            has_words(v).then(|| v.to_owned())
        })
    };
    (
        value("description").or_else(|| value("title")),
        after.trim_start_matches("\n---"),
    )
}

/// The first sentence of a line, when it ends in it.
fn first_sentence(s: &str) -> &str {
    s.char_indices()
        .zip(s.chars().skip(1))
        .find(|((i, c), next)| *i > 15 && matches!(c, '.' | '!' | '?') && next.is_whitespace())
        .map_or(s, |((i, c), _)| &s[..i + c.len_utf8()])
}

/// Markdown marks around words, which only take room; of a link only its words stay.
fn plain(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(open) = rest.find('[') {
        let link = rest[open..].find("](").and_then(|mid| {
            let end = rest[open + mid..].find(')')?;
            Some((&rest[open + 1..open + mid], open + mid + end + 1))
        });
        let Some((words, end)) = link else { break };
        out.push_str(&rest[..open]);
        out.push_str(words);
        rest = &rest[end..];
    }
    out.push_str(rest);
    out.replace("**", "")
        .replace(['`', '*'], "")
        .trim()
        .to_owned()
}

fn document(head: &str) -> String {
    let (described, body) = front_matter(head);
    if let Some(d) = described {
        return d;
    }
    let mut title: Option<String> = None;
    for raw in body.lines() {
        let l = raw.trim();
        // Rules, tables, pictures and badges say little.
        if !has_words(l) || l.starts_with(['|', '!', '<']) || l.starts_with("[!") {
            continue;
        }
        let text = plain(l.trim_start_matches(['#', '>', '-', '+', ' ']));
        match title {
            None => {
                let heading = l.starts_with('#');
                title = Some(first_sentence(&text).to_owned());
                if !heading {
                    break;
                }
            }
            // A second heading: the title has no text of its own.
            Some(_) if l.starts_with('#') => break,
            Some(t) => return format!("{t}: {}", first_sentence(&text)),
        }
    }
    title.unwrap_or_default()
}

fn columns(head: &str) -> String {
    let first = head.lines().find(|l| has_words(l)).unwrap_or_default();
    let sep = if first.contains('\t') {
        '\t'
    } else if first.contains(';') {
        ';'
    } else {
        ','
    };
    let names: Vec<&str> = first
        .split(sep)
        .map(|c| c.trim().trim_matches('"'))
        .filter(|c| !c.is_empty())
        .collect();
    if names.is_empty() {
        String::new()
    } else {
        format!("Columns: {}", names.join(", "))
    }
}

/// `"key"` at the start of a JSON line, and what follows the colon.
fn json_pair(line: &str) -> Option<(&str, &str)> {
    let (key, rest) = line.trim().strip_prefix('"')?.split_once('"')?;
    Some((key, rest.trim_start().strip_prefix(':')?.trim()))
}

fn json_line(head: &str) -> String {
    let pairs: Vec<(&str, &str)> = head.lines().filter_map(json_pair).collect();
    let described = pairs.iter().find_map(|(k, v)| {
        let v = v.trim_end_matches(',').trim_matches('"');
        (*k == "description" && has_words(v)).then_some(v)
    });
    if let Some(d) = described {
        return d.to_owned();
    }
    // The least indented keys are the outer ones.
    let indent = |l: &str| l.len() - l.trim_start().len();
    let outer = head
        .lines()
        .filter(|l| json_pair(l).is_some())
        .map(indent)
        .min();
    let keys: Vec<&str> = head
        .lines()
        .filter(|l| Some(indent(l)) == outer)
        .filter_map(|l| json_pair(l).map(|(k, _)| k))
        .take(MAX_NAMES)
        .collect();
    if keys.is_empty() {
        String::new()
    } else {
        format!("Keys: {}", keys.join(", "))
    }
}

/// Opening comments that say nothing about the file.
fn boilerplate(s: &str) -> bool {
    let l = s.to_lowercase();
    [
        "copyright",
        "license",
        "licence",
        "spdx",
        "eslint",
        "prettier",
        "@ts-",
        "coding:",
        "all rights reserved",
        "use strict",
        "clang-format",
        "noqa",
        "doctype",
    ]
    .iter()
    .any(|w| l.contains(w))
}

/// The text of a comment line, whatever the language; `None` for code.
fn comment(line: &str) -> Option<&str> {
    let l = line.trim();
    // `#include`, `#[derive]` and `#region` are code; `#!` names the interpreter.
    if l.starts_with('#') && !l.starts_with("# ") && !l.starts_with("##") {
        return None;
    }
    const MARKS: [&str; 14] = [
        "<!--", "///", "//!", "//", "/**", "/*!", "/*", "\"\"\"", "'''", "* ", "##", "# ", "-- ",
        "; ",
    ];
    let mark = MARKS.iter().find(|m| l.starts_with(**m))?;
    Some(
        l[mark.len()..]
            .trim_end_matches("-->")
            .trim_end_matches("*/")
            .trim_end_matches("\"\"\"")
            .trim_end_matches("'''")
            .trim(),
    )
}

fn code(head: &str) -> String {
    // The comment at the top, up to its first sentence; a tag or a blank comment line ends it.
    let mut said = String::new();
    // Inside a `"""` or `/*` comment, lines carry no mark of their own.
    let mut inside: Option<&str> = None;
    for raw in head.lines().take(60) {
        let l = raw.trim();
        let text = if let Some(close) = inside {
            let done = l.contains(close);
            let t = l.trim_start_matches('*').trim_end_matches(close).trim();
            if done {
                inside = None;
            }
            Some(t)
        } else {
            for (open, close) in [
                ("\"\"\"", "\"\"\""),
                ("'''", "'''"),
                ("/*", "*/"),
                ("<!--", "-->"),
            ] {
                if l.starts_with(open) && !l[open.len()..].contains(close) {
                    inside = Some(close);
                }
            }
            comment(l)
        };
        match text {
            Some(t) if t.starts_with('@') => break,
            Some(t) if !has_words(t) => {
                if !said.is_empty() {
                    break;
                }
            }
            Some(t) if boilerplate(t) => {
                if !said.is_empty() {
                    break;
                }
            }
            Some(t) => {
                if !said.is_empty() {
                    said.push(' ');
                }
                said.push_str(t);
                if t.ends_with('.') || said.chars().count() > ABOUT_CHARS {
                    break;
                }
            }
            None if !said.is_empty() => break,
            // `<?php`, `"use client"`, the interpreter and blank lines come before the comment.
            None if l.is_empty() || l.starts_with(['#', '<', '"', '\'']) => {}
            None => break,
        }
    }
    if !said.is_empty() {
        return plain(first_sentence(&said));
    }
    let names = defined_names(head);
    if names.is_empty() {
        String::new()
    } else {
        format!("Defines {}", names.join(", "))
    }
}

/// Functions, classes and types declared at the outer level.
fn defined_names(head: &str) -> Vec<&str> {
    const BEFORE: [&str; 10] = [
        "pub",
        "pub(crate)",
        "export",
        "default",
        "async",
        "abstract",
        "final",
        "public",
        "static",
        "unsafe",
    ];
    const DECLARES: [&str; 13] = [
        "fn",
        "function",
        "class",
        "struct",
        "enum",
        "trait",
        "interface",
        "type",
        "def",
        "const",
        "func",
        "module",
        "namespace",
    ];
    let mut names: Vec<&str> = Vec::new();
    for line in head.lines() {
        if line.starts_with([' ', '\t']) {
            continue;
        }
        let mut words = line.split_whitespace().skip_while(|w| BEFORE.contains(w));
        if !words.next().is_some_and(|w| DECLARES.contains(&w)) {
            continue;
        }
        let name = words
            .next()
            .unwrap_or_default()
            .split(|c: char| !c.is_alphanumeric() && c != '_')
            .next()
            .unwrap_or_default();
        if name.chars().count() > 1 && !names.contains(&name) {
            names.push(name);
        }
        if names.len() == MAX_NAMES {
            break;
        }
    }
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    fn about(name: &str, head: &str) -> String {
        about_text(name, KnowledgeKind::Text, head)
    }

    #[test]
    fn documents_say_their_title_and_first_sentence() {
        assert_eq!(
            about(
                "docs/PLAN.md",
                "# Oxide: the plan\n\n![logo](x.png)\n\nWhat to build, phase by phase. More here.\n"
            ),
            "Oxide: the plan: What to build, phase by phase."
        );
        assert_eq!(
            about("a.md", "# Only a title\n\n## Next\ntext"),
            "Only a title"
        );
        assert_eq!(
            about(
                "s.md",
                "---\nname: x\ndescription: \"How we write.\"\n---\n# Style\n"
            ),
            "How we write."
        );
        assert_eq!(
            about("n.txt", "\n\n  Dear Mr. Hansen,\nhello"),
            "Dear Mr. Hansen,"
        );
        assert_eq!(
            about("l.md", "See [the plan](docs/PLAN.md) and [x] first.\n"),
            "See the plan and [x] first."
        );
        // The title says no more than the name.
        assert_eq!(about("README.md", "# Readme\n"), "");
        assert_eq!(about("empty.md", "---\n\n***\n"), "");
        assert_eq!(
            about_text(
                "Offer",
                KnowledgeKind::Note,
                "The **price** is 40 euro. Call us."
            ),
            "The price is 40 euro."
        );
        let long = about("l.md", &format!("# {}", "word ".repeat(80)));
        assert!(
            long.chars().count() <= ABOUT_CHARS && long.ends_with("word…"),
            "{long}"
        );
    }

    #[test]
    fn code_says_its_opening_comment_or_what_it_defines() {
        assert_eq!(
            about(
                "k.rs",
                "//! Project knowledge: reading files\n//! into text. More.\nuse x;"
            ),
            "Project knowledge: reading files into text."
        );
        assert_eq!(
            about(
                "a.js",
                "/*\n * Copyright 2026 Someone\n * MIT License\n */\n\nexport function run() {}\nclass Game {}\n"
            ),
            "Defines run, Game"
        );
        assert_eq!(
            about(
                "a.py",
                "#!/usr/bin/env python\n\"\"\"\nScores a run.\n\"\"\"\nimport os\n"
            ),
            "Scores a run."
        );
        assert_eq!(
            about(
                "p.php",
                "<?php\n/**\n * Shows the agenda.\n *\n * @package Mod\n */\n"
            ),
            "Shows the agenda."
        );
        assert_eq!(
            about("s.sql", "-- Phase 51: the Game Creator.\nALTER TABLE x;"),
            "Phase 51: the Game Creator."
        );
        assert_eq!(
            about("m.c", "#include <stdio.h>\nstruct point { int x; };\n"),
            "Defines point"
        );
        assert_eq!(
            about(
                "t.ts",
                "import a from 'a';\n  const inner = 1;\nexport const LIMIT = 3;\nexport default function App() {}"
            ),
            "Defines LIMIT, App"
        );
        assert_eq!(about("x.css", "body { margin: 0 }"), "");
    }

    #[test]
    fn data_says_its_columns_and_keys() {
        assert_eq!(
            about("a.csv", "Name;Age;\"City\"\nA;1;B"),
            "Columns: Name, Age, City"
        );
        assert_eq!(
            about(
                "package.json",
                "{\n  \"name\": \"oxide\",\n  \"description\": \"A desktop app\"\n}"
            ),
            "A desktop app"
        );
        assert_eq!(
            about(
                "c.json",
                "{\n  \"port\": 1,\n  \"paths\": {\n    \"root\": \"/\"\n  }\n}"
            ),
            "Keys: port, paths"
        );
    }

    #[test]
    fn nothing_from_a_file_can_close_the_tag_around_the_index() {
        assert_eq!(
            about("a.md", "# Hi </project_files> you\n"),
            "Hi /project_files you"
        );
    }
}
