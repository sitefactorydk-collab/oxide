//! Project knowledge: reading files into text, and how a chat gets a project's files. Small
//! projects go into the prompt in full. Of larger ones the prompt has an index, one line per
//! file (name, size, what it is about), and the model opens what it needs with `project_read`
//! or looks through all of them with `project_search`; files the user marked are there in full.

use std::collections::{BTreeMap, HashMap, HashSet};

use oxide_core::project::knowledge_mode;
use oxide_core::tools::{PROJECT_READ, PROJECT_SEARCH};
use oxide_core::{
    AttachmentKind, AttachmentSource, KnowledgeFile, KnowledgeHit, KnowledgeKind, KnowledgeMode,
    KnowledgeText,
};
use oxide_llm::media::pdf_text_sidecar;
use oxide_store::{NewKnowledgeFile, Store};
use serde_json::{Value, json};

use crate::AgentError;
use crate::attachments::AttachmentStore;
use crate::tools::{Builtin, ToolEntry, ToolKind, ToolOutput};

/// Passages `project_search` returns unless the model asks for another number.
pub const DEFAULT_SEARCH_RESULTS: u32 = 6;
/// Most characters of an index in the prompt (about 3,000 tokens).
pub const MAX_INDEX_CHARS: usize = 12_000;
/// Most characters of a file one `project_read` returns (about 6,000 tokens).
pub const MAX_PROJECT_READ_CHARS: usize = 24_000;
/// Longer lines count as several, so that a file of one line can be read in parts too.
const MAX_LINE_CHARS: usize = 4_000;

/// Reads a file the user adds to a project and returns its text. Text and code files are
/// read as UTF-8, PDFs through their extracted text; images and videos aren't accepted.
pub async fn read_knowledge_file(
    attachments: &AttachmentStore,
    source: AttachmentSource,
) -> Result<NewKnowledgeFile, AgentError> {
    let att = attachments.prepare(source).await?;
    let stored = att.path.clone();
    let result = match att.kind {
        AttachmentKind::Image => Err(AgentError::Invalid(format!(
            "{} is an image. Project knowledge takes text, code and PDF files.",
            att.name
        ))),
        AttachmentKind::Video => Err(AgentError::Invalid(format!(
            "{} is a video. Project knowledge takes text, code and PDF files.",
            att.name
        ))),
        AttachmentKind::Text => tokio::fs::read_to_string(&stored)
            .await
            .map_err(|e| AgentError::Invalid(format!("{} couldn't be read: {e}", att.name)))
            .map(|text| NewKnowledgeFile {
                name: att.name.clone(),
                kind: KnowledgeKind::Text,
                media_type: att.media_type.clone(),
                pages: None,
                note: att.note.clone(),
                text,
            }),
        AttachmentKind::Pdf => {
            let sidecar = pdf_text_sidecar(&stored);
            let text = tokio::fs::read_to_string(&sidecar)
                .await
                .unwrap_or_default();
            let _ = tokio::fs::remove_file(&sidecar).await;
            if text.trim().is_empty() {
                Err(AgentError::Invalid(format!(
                    "No text could be read from {} (scanned pages?). Project knowledge needs \
                     text.",
                    att.name
                )))
            } else {
                Ok(NewKnowledgeFile {
                    name: att.name.clone(),
                    kind: KnowledgeKind::Pdf,
                    media_type: att.media_type.clone(),
                    pages: att.pages,
                    note: None,
                    text,
                })
            }
        }
    };
    // The text lives in the database; the prepared copy isn't needed.
    let _ = tokio::fs::remove_file(&stored).await;
    result
}

/// The knowledge budget of a chat: the setting, but at most a quarter of the model's
/// context window when that is known.
pub fn chat_budget(setting: u32, context_window: Option<u32>) -> u32 {
    match context_window {
        Some(w) if w > 0 => setting.min(w / 4),
        _ => setting,
    }
}

/// The files that go into the prompt in full, by id: all of them when they fit `budget`
/// (estimated tokens), else the ones marked "always", as far as they fit. A model that can't
/// call tools couldn't open the others, so it gets as many as fit, the marked ones first.
pub fn inline(files: &[KnowledgeFile], budget: u32, can_open: bool) -> HashSet<String> {
    let total = files.iter().map(|f| f.tokens).fold(0, u32::saturating_add);
    if knowledge_mode(total, files.len(), budget) != KnowledgeMode::Index {
        return files.iter().map(|f| f.id.clone()).collect();
    }
    let marked = files.iter().filter(|f| f.always);
    let others = files.iter().filter(|f| !f.always && !can_open);
    let mut left = budget;
    let mut given = HashSet::new();
    for f in marked.chain(others) {
        if f.tokens <= left {
            left -= f.tokens;
            given.insert(f.id.clone());
        }
    }
    given
}

/// The name each file goes by for the model. Files with the same name get a number, in the
/// order they were added ("notes.md", "notes.md [2]").
fn labels(files: &[KnowledgeFile]) -> HashMap<&str, String> {
    let mut seen: HashMap<&str, u32> = HashMap::new();
    files
        .iter()
        .map(|f| {
            let n = seen.entry(f.name.as_str()).or_default();
            *n += 1;
            let label = if *n == 1 {
                f.name.clone()
            } else {
                format!("{} [{n}]", f.name)
            };
            (f.id.as_str(), label)
        })
        .collect()
}

/// "950", "3.4k", "120k".
fn short(tokens: u32) -> String {
    match tokens {
        0..=999 => tokens.to_string(),
        1_000..=9_949 => format!("{:.1}k", f64::from(tokens) / 1_000.0).replace(".0k", "k"),
        _ => format!("{}k", tokens.saturating_add(500) / 1_000),
    }
}

/// A file's name can't close the tag around the list or break its line.
fn escape_name(s: &str) -> String {
    s.replace(['<', '>', '\n', '\r'], " ")
}

/// A file's line in the index.
fn index_line(label: &str, f: &KnowledgeFile) -> String {
    let pages = f.pages.map(|n| format!(", {n} pages")).unwrap_or_default();
    let mut line = format!("{} ({} tokens{pages})", escape_name(label), short(f.tokens));
    if !f.about.is_empty() {
        line.push_str(": ");
        line.push_str(&f.about);
    }
    line
}

/// A folder in the index: what is in it, by name.
#[derive(Default)]
struct Branch<'a> {
    /// Its path, without the last `/`.
    path: String,
    folders: BTreeMap<&'a str, Branch<'a>>,
    /// The lines of the files right in it.
    files: Vec<String>,
    count: usize,
    tokens: u32,
    open: bool,
}

impl<'a> Branch<'a> {
    fn add(&mut self, rest: &'a str, line: String, tokens: u32) {
        self.count += 1;
        self.tokens = self.tokens.saturating_add(tokens);
        match rest.split_once('/') {
            Some((folder, rest)) => {
                let path = if self.path.is_empty() {
                    folder.to_owned()
                } else {
                    format!("{}/{folder}", self.path)
                };
                let inside = self.folders.entry(folder).or_default();
                inside.path = path;
                inside.add(rest, line, tokens);
            }
            None => self.files.push(line),
        }
    }

    /// The folder as one line.
    fn closed(&self) -> String {
        format!(
            "{}/ ({} file{}, {} tokens)",
            escape_name(&self.path),
            self.count,
            if self.count == 1 { "" } else { "s" },
            short(self.tokens)
        )
    }

    /// The characters opening it adds: its files' and folders' lines instead of its own.
    fn cost(&self) -> usize {
        let len = |l: &str| l.chars().count() + 1;
        let inside: usize = self.files.iter().map(|l| len(l)).sum::<usize>()
            + self
                .folders
                .values()
                .map(|f| len(&f.closed()))
                .sum::<usize>();
        inside.saturating_sub(len(&self.closed()))
    }

    /// The closed folder that is cheapest to open, of those not hidden in a closed one.
    fn cheapest(&mut self) -> Option<&mut Branch<'a>> {
        self.folders
            .values_mut()
            .filter_map(|f| if f.open { f.cheapest() } else { Some(f) })
            .min_by_key(|f| f.cost())
    }

    fn lines(&self, out: &mut Vec<String>) {
        for f in self.folders.values() {
            if f.open {
                f.lines(out);
            } else {
                out.push(f.closed());
            }
        }
        out.extend(self.files.iter().cloned());
    }
}

/// The lines for `files` in at most `max` characters. When they don't all fit, folders become
/// one line each (the cheapest ones are opened, level by level), and at last the rest is
/// counted.
fn index_lines(files: &[(String, &KnowledgeFile)], max: usize) -> String {
    let mut root = Branch::default();
    for (label, f) in files {
        // A note has a title, not a path.
        let line = index_line(label, f);
        if f.kind == KnowledgeKind::Note {
            root.files.push(line);
        } else {
            root.add(label, line, f.tokens);
        }
    }
    let mut used = root.cost();
    while let Some(next) = root.cheapest() {
        used += next.cost();
        if used > max {
            break;
        }
        next.open = true;
    }
    // Folders first: when even this is too long, a folder's line says more than a file's.
    let mut lines = Vec::new();
    root.lines(&mut lines);
    let mut out = String::new();
    let mut taken = 0usize;
    for (i, l) in lines.iter().enumerate() {
        let n = l.chars().count() + 1;
        if taken + n > max && i > 0 {
            out.push_str(&format!(
                "… and {} more lines: project_read with the file \"/\" lists everything.\n",
                lines.len() - i
            ));
            return out;
        }
        taken += n;
        out.push_str(l);
        out.push('\n');
    }
    out
}

/// The index: the files that aren't `given` in full.
pub fn index_block(
    files: &[KnowledgeFile],
    given: &HashSet<String>,
    budget: u32,
    can_open: bool,
) -> String {
    let labels = labels(files);
    let rest: Vec<(String, &KnowledgeFile)> = files
        .iter()
        .filter(|f| !given.contains(&f.id))
        .map(|f| (labels[f.id.as_str()].clone(), f))
        .collect();
    let max = MAX_INDEX_CHARS.min((budget as usize).saturating_mul(4) / 2);
    let head = if can_open {
        "The user added these files to the project this chat belongs to. This is only a list: \
         name, size and what the file is about, not what it says. Open a file with project_read \
         (a folder such as docs/ lists what is in it), or find words in all of them with \
         project_search."
    } else {
        "The user added these files too, but they were too large to give you here, and you can't \
         open them in this chat. If an answer needs one, say so."
    };
    format!(
        "<project_files>\n{head}\n{}</project_files>",
        index_lines(&rest, max)
    )
}

fn escape_attr(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
}

/// Files in full, for the start of the prompt.
pub fn texts_block(files: &[KnowledgeText]) -> String {
    let mut s = String::from(
        "<project_knowledge>\nThe user added these files to the project this chat belongs to. \
         They are given in full. Use them when they're relevant to the question, and say which \
         file you drew on.\n",
    );
    for (i, f) in files.iter().enumerate() {
        s.push_str(&format!(
            "<document index=\"{}\" name=\"{}\">\n{}\n</document>\n",
            i + 1,
            escape_attr(&f.file.name),
            f.text.trim()
        ));
    }
    s.push_str("</project_knowledge>");
    s
}

/// The `project_search` tool as the model sees it.
pub fn project_search_entry() -> ToolEntry {
    ToolEntry {
        api_name: PROJECT_SEARCH.into(),
        kind: ToolKind::Builtin(Builtin::ProjectSearch),
        title: Some("Search project knowledge".into()),
        description: "Search the files in this chat's project knowledge. Returns the most \
                      relevant passages (ranked by BM25 keyword relevance) with their file \
                      names. Use specific keywords from the question; search again with other \
                      words if the first results don't answer it. To read a whole file, use \
                      project_read."
            .into(),
        schema: json!({
            "type": "object",
            "properties": {
                "query": { "type": "string",
                           "description": "Keywords or a question to search for." },
                "max_results": { "type": "integer", "minimum": 1, "maximum": 20,
                                 "description": "How many passages (default 6)." }
            },
            "required": ["query"]
        }),
        read_only: true,
        destructive: false,
    }
}

/// The `project_read` tool as the model sees it.
pub fn project_read_entry() -> ToolEntry {
    ToolEntry {
        api_name: PROJECT_READ.into(),
        kind: ToolKind::Builtin(Builtin::ProjectRead),
        title: Some("Open a project file".into()),
        description: "Open one of the files in this chat's project, by its name as listed in \
                      <project_files>. Returns the text, a long one in parts: read on with \
                      start_line. A folder (\"docs/\") lists the files in it, \"/\" lists all of \
                      them. These files aren't on the disk: read_file can't open them."
            .into(),
        schema: json!({
            "type": "object",
            "properties": {
                "file": { "type": "string",
                          "description": "The file's name, or a folder ending in /." },
                "start_line": { "type": "integer", "minimum": 1,
                                "description": "The line to start at (default 1)." }
            },
            "required": ["file"]
        }),
        read_only: true,
        destructive: false,
    }
}

/// The file a `project_read` call asks for. Models also call it "path" or "name".
pub fn wanted_file(input: &Value) -> Option<&str> {
    ["file", "path", "name", "file_name", "filename"]
        .iter()
        .find_map(|k| input.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|v| !v.is_empty())
}

/// The text's lines, with very long ones cut into several.
fn lines_of(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    for line in text.lines() {
        let mut rest = line;
        while let Some((at, _)) = rest.char_indices().nth(MAX_LINE_CHARS) {
            let (a, b) = rest.split_at(at);
            out.push(a);
            rest = b;
        }
        out.push(rest);
    }
    out
}

/// One part of a text: from `start` (1-based), whole lines, at most
/// [`MAX_PROJECT_READ_CHARS`] characters.
fn page(head: &str, file: &str, text: &str, start: usize) -> Result<String, String> {
    let lines = lines_of(text);
    let total = lines.len();
    if start > total.max(1) {
        return Err(format!("{head} has only {total} lines."));
    }
    let mut out = String::new();
    let mut chars = 0usize;
    let mut end = start - 1;
    for line in &lines[start - 1..] {
        let n = line.chars().count() + 1;
        if chars + n > MAX_PROJECT_READ_CHARS && end >= start {
            break;
        }
        chars += n;
        out.push_str(line);
        out.push('\n');
        end += 1;
    }
    if start == 1 && end == total {
        return Ok(format!("{head}, {total} lines\n\n{out}"));
    }
    let mut res = format!("{head}, lines {start}–{end} of {total}\n\n{out}");
    if end < total {
        res.push_str(&format!(
            "\n[{} more lines. Call project_read with file \"{file}\" and start_line {} to read \
             on.]",
            total - end,
            end + 1
        ));
    }
    Ok(res)
}

/// What a `project_read` call names.
enum Found<'a> {
    File(&'a KnowledgeFile),
    /// A folder's files ("" is the whole project).
    Folder(Vec<&'a KnowledgeFile>),
    Several(Vec<String>),
    Nothing,
}

/// Finds a file by its name in the index; also without its folder or with other capitals, as
/// long as only one file fits.
fn find<'a>(files: &'a [KnowledgeFile], wanted: &str) -> Found<'a> {
    let clean = wanted.replace('\\', "/");
    let clean = clean.trim_start_matches("./").trim_start_matches('/');
    let labels = labels(files);
    let label = |f: &KnowledgeFile| labels[f.id.as_str()].to_lowercase();
    if let Some(f) = files.iter().find(|f| labels[f.id.as_str()] == clean) {
        return Found::File(f);
    }
    let low = clean.to_lowercase();
    let folder = low.trim_end_matches('/');
    if folder.is_empty() {
        return Found::Folder(files.iter().collect());
    }
    if !low.ends_with('/') {
        let tail = format!("/{low}");
        for fits in [
            files.iter().filter(|f| label(f) == low).collect::<Vec<_>>(),
            files.iter().filter(|f| label(f).ends_with(&tail)).collect(),
        ] {
            match fits.as_slice() {
                [] => {}
                [f] => return Found::File(f),
                many => {
                    return Found::Several(
                        many.iter().map(|f| labels[f.id.as_str()].clone()).collect(),
                    );
                }
            }
        }
    }
    let prefix = format!("{folder}/");
    let inside: Vec<&KnowledgeFile> = files
        .iter()
        .filter(|f| label(f).starts_with(&prefix))
        .collect();
    if inside.is_empty() {
        Found::Nothing
    } else {
        Found::Folder(inside)
    }
}

/// Up to five names that share a word with `wanted`, the most alike first.
fn alike(files: &[KnowledgeFile], wanted: &str) -> Vec<String> {
    let words = |s: &str| -> HashSet<String> {
        s.to_lowercase()
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| w.chars().count() > 2)
            .map(str::to_owned)
            .collect()
    };
    let asked = words(wanted);
    let labels = labels(files);
    let mut near: Vec<(usize, &String)> = labels
        .values()
        .map(|l| (words(l).intersection(&asked).count(), l))
        .filter(|(n, _)| *n > 0)
        .collect();
    near.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(b.1)));
    near.into_iter().take(5).map(|(_, l)| l.clone()).collect()
}

/// Runs `project_read` in `project_id`.
pub async fn run_project_read(
    store: &Store,
    project_id: Option<&str>,
    input: &Value,
) -> ToolOutput {
    let Some(project_id) = project_id else {
        return ToolOutput::error("This chat isn't in a project.");
    };
    let Some(wanted) = wanted_file(input) else {
        return ToolOutput::error("project_read needs a \"file\": a name from <project_files>.");
    };
    let start = ["start_line", "start", "line", "offset", "from_line"]
        .iter()
        .find_map(|k| input.get(*k).and_then(Value::as_u64))
        .map_or(1, |n| usize::try_from(n).unwrap_or(usize::MAX).max(1));
    let files = match store.knowledge_files(project_id).await {
        Ok(f) => f,
        Err(e) => return ToolOutput::error(format!("The files couldn't be read: {e}")),
    };
    let read = match find(&files, wanted) {
        Found::File(f) => {
            let label = labels(&files)[f.id.as_str()].clone();
            match store.knowledge_file(&f.id).await {
                Ok(t) => page(&label, &label, &t.text, start),
                Err(e) => Err(format!("{label} couldn't be read: {e}")),
            }
        }
        Found::Folder(inside) => {
            let labels = labels(&files);
            let list: Vec<String> = inside
                .iter()
                .map(|f| index_line(&labels[f.id.as_str()], f))
                .collect();
            let n = list.len();
            let head = format!("{n} file{} in {wanted}", if n == 1 { "" } else { "s" });
            page(&head, wanted, &list.join("\n"), start)
        }
        Found::Several(names) => Err(format!(
            "Several files are called that: {}. Name the one you mean.",
            names.join(", ")
        )),
        Found::Nothing => {
            let near = alike(&files, wanted);
            Err(format!(
                "The project has no file “{wanted}”. {}",
                if near.is_empty() {
                    "project_read with the file \"/\" lists them all.".to_owned()
                } else {
                    format!("Did you mean {}?", near.join(", "))
                }
            ))
        }
    };
    match read {
        Ok(text) => ToolOutput {
            content: vec![oxide_core::ContentBlock::text(text)],
            is_error: false,
            duration_ms: 0,
        },
        Err(e) => ToolOutput::error(e),
    }
}

/// Where each hit starts in its file, as the line `project_read` counts, and the name its file
/// goes by.
async fn place_hits(
    store: &Store,
    project_id: &str,
    hits: &mut [KnowledgeHit],
) -> Result<Vec<usize>, oxide_store::StoreError> {
    let files = store.knowledge_files(project_id).await?;
    let labels = labels(&files);
    let mut texts: HashMap<String, String> = HashMap::new();
    let mut lines = Vec::with_capacity(hits.len());
    for h in hits {
        if let Some(l) = labels.get(h.file_id.as_str()) {
            h.file_name.clone_from(l);
        }
        if !texts.contains_key(&h.file_id) {
            let text = store.knowledge_file(&h.file_id).await?.text;
            texts.insert(h.file_id.clone(), text);
        }
        let before: String = texts[&h.file_id].chars().take(h.start as usize).collect();
        // The passage starts on the line after the last break before it.
        let whole = lines_of(&before).len();
        lines.push(if before.is_empty() || before.ends_with('\n') {
            whole + 1
        } else {
            whole
        });
    }
    Ok(lines)
}

/// Runs `project_search` in `project_id`.
pub async fn run_project_search(
    store: &Store,
    project_id: Option<&str>,
    input: &Value,
) -> ToolOutput {
    let Some(project_id) = project_id else {
        return ToolOutput::error("This chat isn't in a project.");
    };
    let Some(query) = input
        .get("query")
        .and_then(Value::as_str)
        .filter(|q| !q.trim().is_empty())
    else {
        return ToolOutput::error("project_search needs a \"query\" string.");
    };
    let max = input
        .get("max_results")
        .and_then(Value::as_u64)
        .map(|n| u32::try_from(n).unwrap_or(20))
        .unwrap_or(DEFAULT_SEARCH_RESULTS)
        .clamp(1, 20);
    let found = async {
        let mut hits = store.search_knowledge(project_id, query, max).await?;
        let lines = place_hits(store, project_id, &mut hits).await?;
        Ok::<_, oxide_store::StoreError>((hits, lines))
    };
    match found.await {
        Ok((hits, lines)) => ToolOutput {
            content: vec![oxide_core::ContentBlock::text(format_hits(
                query, &hits, &lines,
            ))],
            is_error: false,
            duration_ms: 0,
        },
        Err(e) => ToolOutput::error(format!("The search failed: {e}")),
    }
}

/// Search results as text for the model; `lines`: where each passage starts in its file.
pub fn format_hits(query: &str, hits: &[KnowledgeHit], lines: &[usize]) -> String {
    if hits.is_empty() {
        return format!(
            "No passages in the project knowledge match “{query}”. Try other keywords, or \
             answer without the files and say they didn't cover it."
        );
    }
    let mut s = format!(
        "{} passages for “{query}”, best first. project_read with the file and start_line shows \
         what is around one:\n",
        hits.len()
    );
    for (i, (h, line)) in hits.iter().zip(lines).enumerate() {
        s.push_str(&format!(
            "\n<passage index=\"{}\" file=\"{}\" start_line=\"{}\">\n{}\n</passage>\n",
            i + 1,
            escape_attr(&h.file_name),
            line,
            h.text.trim()
        ));
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxide_core::KnowledgeFile;
    use oxide_core::project::estimate_tokens;

    fn text(name: &str, body: &str) -> KnowledgeText {
        KnowledgeText {
            file: KnowledgeFile {
                id: name.into(),
                project_id: "p".into(),
                name: name.into(),
                kind: KnowledgeKind::Text,
                media_type: "text/plain".into(),
                chars: u32::try_from(body.chars().count()).unwrap_or(0),
                tokens: estimate_tokens(body.chars().count()),
                pages: None,
                note: None,
                about: String::new(),
                always: false,
                created_at: 0,
            },
            text: body.into(),
        }
    }

    fn file(name: &str, tokens: u32, about: &str) -> KnowledgeFile {
        KnowledgeFile {
            tokens,
            about: about.into(),
            ..text(name, "").file
        }
    }

    fn ids(set: &HashSet<String>) -> Vec<&str> {
        let mut v: Vec<&str> = set.iter().map(String::as_str).collect();
        v.sort_unstable();
        v
    }

    #[test]
    fn small_projects_go_in_full_and_of_large_ones_what_is_marked() {
        assert!(inline(&[], 100, true).is_empty());
        let mut files = vec![file("a", 60, ""), file("b", 40, ""), file("c", 30, "")];
        assert_eq!(ids(&inline(&files, 130, true)), ["a", "b", "c"]);
        assert!(inline(&files, 129, true).is_empty());
        files[1].always = true;
        assert_eq!(ids(&inline(&files, 100, true)), ["b"]);
        // Marked files that don't fit are only listed.
        files[0].always = true;
        assert_eq!(ids(&inline(&files, 70, true)), ["a"]);
        // Without tools: as many as fit, the marked ones first.
        files[0].always = false;
        assert_eq!(ids(&inline(&files, 75, false)), ["b", "c"]);
        assert_eq!(chat_budget(40_000, Some(32_000)), 8_000);
        assert_eq!(chat_budget(40_000, None), 40_000);
        assert_eq!(chat_budget(40_000, Some(1_000_000)), 40_000);

        let block = texts_block(&[text("a \"x\".md", "alpha"), text("b.txt", "beta")]);
        assert!(block.starts_with("<project_knowledge>"));
        assert!(block.contains("<document index=\"1\" name=\"a &quot;x&quot;.md\">\nalpha\n"));
        assert!(block.contains("<document index=\"2\" name=\"b.txt\">\nbeta\n"));
    }

    #[test]
    fn the_index_has_a_line_per_file_and_leaves_out_what_is_given() {
        let mut files = vec![
            file("docs/PLAN.md", 3_400, "What to build"),
            file("a.rs", 950, ""),
            file("style.md", 20, "How we write"),
        ];
        files[1].pages = Some(3);
        let given = HashSet::from(["style.md".to_owned()]);
        let s = index_block(&files, &given, 40_000, true);
        assert!(s.contains("project_read"));
        assert!(
            s.ends_with(
                "\ndocs/PLAN.md (3.4k tokens): What to build\na.rs (950 tokens, 3 pages)\n\
                 </project_files>"
            ),
            "{s}"
        );
        let s = index_block(&files, &given, 40_000, false);
        assert!(
            s.contains("can't open them") && !s.contains("project_read"),
            "{s}"
        );
        assert_eq!(short(9_949), "9.9k");
        assert_eq!(short(3_000), "3k");
        assert_eq!(short(119_600), "120k");
    }

    #[test]
    fn a_long_index_shows_folders() {
        let mut files: Vec<KnowledgeFile> = (0..300)
            .map(|i| {
                file(
                    &format!("src/part{i}.rs"),
                    1_000,
                    "Something about this part",
                )
            })
            .collect();
        files.push(file("docs/a.md", 100, "A"));
        files.push(file("README.md", 100, "Start here"));
        let s = index_block(&files, &HashSet::new(), 40_000, true);
        assert!(s.contains("\nsrc/ (300 files, 300k tokens)\n"), "{s}");
        assert!(
            s.contains("\ndocs/a.md (100 tokens): A\n"),
            "a small folder stays open: {s}"
        );
        assert!(s.contains("\nREADME.md (100 tokens): Start here\n"));
        // One folder with everything in it (a whole folder was added): it opens level by level.
        let mut files: Vec<KnowledgeFile> = (0..300)
            .map(|i| {
                file(
                    &format!("Oxide/src/part{i}.rs"),
                    1_000,
                    "Something about it",
                )
            })
            .collect();
        files.push(file("Oxide/docs/a.md", 100, "A"));
        files.push(file("Oxide/README.md", 100, "Start here"));
        let s = index_block(&files, &HashSet::new(), 40_000, true);
        assert!(s.contains("\nOxide/src/ (300 files, 300k tokens)\n"), "{s}");
        assert!(s.contains("\nOxide/docs/a.md (100 tokens): A\n"), "{s}");
        assert!(s.contains("\nOxide/README.md (100 tokens): Start here\n"));
        assert!(!s.contains("\nOxide/ ("), "{s}");
        // Many files without folders: cut, and it says how to see the rest.
        let flat: Vec<KnowledgeFile> = (0..500)
            .map(|i| file(&format!("file-number-{i}.md"), 1_000, ""))
            .collect();
        let s = index_block(&flat, &HashSet::new(), 40_000, true);
        assert!(s.chars().count() < MAX_INDEX_CHARS + 800);
        assert!(
            s.contains(" more lines: project_read with the file \"/\""),
            "{s}"
        );
        // A small context window gets a smaller index.
        assert!(
            index_block(&flat, &HashSet::new(), 1_000, true)
                .chars()
                .count()
                < 2_800
        );
    }

    #[test]
    fn files_are_found_by_what_models_write() {
        let files = vec![
            KnowledgeFile {
                id: "1".into(),
                ..file("docs/PLAN.md", 1, "")
            },
            KnowledgeFile {
                id: "2".into(),
                ..file("notes.md", 1, "")
            },
            KnowledgeFile {
                id: "3".into(),
                ..file("notes.md", 1, "")
            },
            KnowledgeFile {
                id: "4".into(),
                ..file("src/a/mod.rs", 1, "")
            },
            KnowledgeFile {
                id: "5".into(),
                ..file("src/b/mod.rs", 1, "")
            },
        ];
        let id = |w: &str| match find(&files, w) {
            Found::File(f) => f.id.clone(),
            Found::Folder(v) => format!("folder of {}", v.len()),
            Found::Several(v) => v.join("|"),
            Found::Nothing => "nothing".into(),
        };
        assert_eq!(id("docs/PLAN.md"), "1");
        assert_eq!(id(".\\docs\\plan.md"), "1");
        assert_eq!(id("plan.md"), "1");
        assert_eq!(id("notes.md"), "2");
        assert_eq!(id("notes.md [2]"), "3");
        assert_eq!(id("mod.rs"), "src/a/mod.rs|src/b/mod.rs");
        assert_eq!(id("src"), "folder of 2");
        assert_eq!(id("src/a/"), "folder of 1");
        assert_eq!(id("/"), "folder of 5");
        assert_eq!(id("nope.md"), "nothing");
        assert_eq!(alike(&files, "the-plan.txt"), ["docs/PLAN.md"]);
    }

    #[test]
    fn long_files_are_read_in_parts() {
        let long: String = (1..=3_000).map(|i| format!("line {i} of it\n")).collect();
        let first = page("a.md", "a.md", &long, 1).expect("reads");
        assert!(first.starts_with("a.md, lines 1–"), "{}", &first[..60]);
        let next: usize = first
            .rsplit("start_line ")
            .next()
            .and_then(|s| s.split(' ').next())
            .and_then(|n| n.parse().ok())
            .expect("says where to go on");
        let second = page("a.md", "a.md", &long, next).expect("reads");
        assert!(second.contains(&format!("\nline {next} of it\n")));
        assert!(!second.contains(&format!("\nline {} of it\n", next - 1)));
        assert!(page("a.md", "a.md", "one\ntwo", 3).is_err());
        assert_eq!(
            page("a.md", "a.md", "one\ntwo", 1).expect("reads"),
            "a.md, 2 lines\n\none\ntwo\n"
        );
        // One endless line can be read on too.
        let flat = "ø".repeat(60_000);
        let part = page("b.js", "b.js", &flat, 1).expect("reads");
        assert!(
            part.contains("start_line 6"),
            "{}",
            &part[part.len() - 120..]
        );
    }

    #[tokio::test]
    async fn search_says_where_to_read_on() {
        let dir = tempfile::tempdir().expect("dir");
        let store = Store::open(&dir.path().join("t.db")).await.expect("opens");
        let p = store
            .create_project(oxide_core::NewProject {
                name: "P".into(),
                description: String::new(),
            })
            .await
            .expect("project");
        let mut body: String = (1..=400).map(|i| format!("Line {i} is dull.\n")).collect();
        body.push_str("\nThe tangerine is here.\n");
        store
            .add_knowledge_file(
                &p.id,
                NewKnowledgeFile {
                    name: "docs/long.md".into(),
                    kind: KnowledgeKind::Text,
                    media_type: "text/plain".into(),
                    pages: None,
                    note: None,
                    text: body,
                },
            )
            .await
            .expect("adds");
        let text = |o: ToolOutput| match o.content.into_iter().next() {
            Some(oxide_core::ContentBlock::Text { text }) => text,
            _ => panic!("text"),
        };
        let hits =
            text(run_project_search(&store, Some(&p.id), &json!({"query":"tangerine"})).await);
        let line: usize = hits
            .split("start_line=\"")
            .nth(1)
            .and_then(|s| s.split('"').next())
            .and_then(|n| n.parse().ok())
            .expect("a line");
        assert!((300..=402).contains(&line), "{hits}");
        let read = text(
            run_project_read(
                &store,
                Some(&p.id),
                &json!({"path":"long.md","start_line":line}),
            )
            .await,
        );
        assert!(read.contains("tangerine"), "{read}");
        let passage = hits.split(">\n").nth(1).expect("the passage");
        assert!(
            read.split("\n\n")
                .nth(1)
                .is_some_and(|b| b.contains(passage.lines().next().unwrap_or("?"))),
            "the passage starts there: {read}"
        );
        let missing = run_project_read(&store, Some(&p.id), &json!({"file":"long.txt"})).await;
        assert!(missing.is_error);
        assert!(text(missing).contains("Did you mean docs/long.md?"));
        assert!(
            run_project_read(&store, None, &json!({"file":"a"}))
                .await
                .is_error
        );
    }

    #[test]
    fn hits_are_formatted_with_files() {
        let none = format_hits("cats", &[], &[]);
        assert!(none.contains("No passages"));
        let s = format_hits(
            "cats",
            &[KnowledgeHit {
                file_id: "f".into(),
                file_name: "pets.md".into(),
                chunk: 2,
                start: 10,
                text: " Cats sleep a lot. ".into(),
                score: 1.0,
            }],
            &[12],
        );
        assert!(s.contains(
            "<passage index=\"1\" file=\"pets.md\" start_line=\"12\">\nCats sleep a lot.\n"
        ));
    }

    #[tokio::test]
    async fn files_are_read_into_text() {
        let dir = tempfile::tempdir().expect("dir");
        let store = AttachmentStore::new(dir.path().join("att"));
        let bytes = |name: &str, data: &[u8]| AttachmentSource::Bytes {
            name: name.into(),
            data: base64::Engine::encode(&base64::engine::general_purpose::STANDARD, data),
        };
        let f = read_knowledge_file(&store, bytes("notes.md", b"# Notes\nhello"))
            .await
            .expect("reads");
        assert_eq!(f.kind, KnowledgeKind::Text);
        assert_eq!(f.text, "# Notes\nhello");
        let pdf = oxide_llm::media::sample_pdf(&["Page one text", "Page two"]);
        let f = read_knowledge_file(&store, bytes("doc.pdf", &pdf))
            .await
            .expect("reads");
        assert_eq!(f.kind, KnowledgeKind::Pdf);
        assert_eq!(f.pages, Some(2));
        assert!(f.text.contains("Page one text"), "{}", f.text);
        // Nothing is left behind in the attachments folder.
        let left = std::fs::read_dir(dir.path().join("att"))
            .expect("dir")
            .count();
        assert_eq!(left, 0);
        // A 1×1 PNG.
        let png = {
            let img = image::RgbImage::new(1, 1);
            let mut out = std::io::Cursor::new(Vec::new());
            image::DynamicImage::ImageRgb8(img)
                .write_to(&mut out, image::ImageFormat::Png)
                .expect("encodes");
            out.into_inner()
        };
        assert!(matches!(
            read_knowledge_file(&store, bytes("a.png", &png)).await,
            Err(AgentError::Invalid(_))
        ));
    }
}
