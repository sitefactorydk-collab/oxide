//! File tools confined to the folders the user granted a chat (Phase 11).
//!
//! Every path a model passes goes through [`Sandbox::resolve`]: the longest part of it that
//! exists is resolved by the OS (`..`, symbolic links, junctions, letter case), the rest is
//! appended without `..`, and the result must lie inside a granted folder (itself resolved
//! the same way). A link inside a granted folder that points outside it is refused like any
//! other path outside.
//!
//! The functions here do blocking I/O; callers run them in `spawn_blocking`.

use std::cmp::Reverse;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use oxide_core::workspace::{
    COPY_FILE, DELETE_FILE, EDIT_FILE, LIST_DIR, MOVE_FILE, READ_FILE, SEARCH_FILES, TO_DELETE_DIR,
    WRITE_FILE,
};
use oxide_core::{ChatFolder, ChatWorkspace};
use serde_json::{Value, json};

use super::{Builtin, ToolEntry, ToolKind};

/// Largest file `read_file` reads.
pub const MAX_READ_BYTES: u64 = 10 * 1024 * 1024;
/// Most characters `read_file` returns in one call.
pub const MAX_READ_CHARS: usize = 60_000;
/// Largest file `write_file` writes.
pub const MAX_WRITE_BYTES: usize = 5 * 1024 * 1024;
/// Most changed lines `edit_file` shows the model after an edit.
pub const EDIT_EXCERPT_LINES: usize = 40;
/// Most entries `list_dir` returns.
pub const MAX_LIST_ENTRIES: usize = 1_000;
/// Most files `search_files` looks at.
pub const MAX_SEARCH_FILES: usize = 20_000;
/// Most files one `copy_file` copies.
pub const MAX_COPY_FILES: usize = 10_000;
/// Most bytes one `copy_file` copies.
pub const MAX_COPY_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// Most matches `search_files` returns.
pub const MAX_SEARCH_MATCHES: usize = 200;
/// Names `read_file` takes for the first line: its own and the ones models use instead.
const START_LINE_NAMES: [&str; 6] = ["start_line", "start", "offset", "line", "from_line", "from"];

/// Largest image `read_file` shows (the attachment limit; it is scaled down for the model).
pub const MAX_READ_IMAGE_BYTES: u64 = oxide_core::ATTACHMENT_LIMITS.max_image_bytes as u64;
/// Largest file whose text `search_files` reads.
const MAX_SEARCH_BYTES: u64 = 2 * 1024 * 1024;

/// One file operation a model asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileOp {
    List,
    Read,
    Search,
    Write,
    Edit,
    Move,
    Copy,
    Delete,
}

impl FileOp {
    pub const ALL: [FileOp; 8] = [
        FileOp::List,
        FileOp::Read,
        FileOp::Search,
        FileOp::Write,
        FileOp::Edit,
        FileOp::Move,
        FileOp::Copy,
        FileOp::Delete,
    ];

    pub fn name(self) -> &'static str {
        match self {
            FileOp::List => LIST_DIR,
            FileOp::Read => READ_FILE,
            FileOp::Search => SEARCH_FILES,
            FileOp::Write => WRITE_FILE,
            FileOp::Edit => EDIT_FILE,
            FileOp::Move => MOVE_FILE,
            FileOp::Copy => COPY_FILE,
            FileOp::Delete => DELETE_FILE,
        }
    }

    /// Only looks: runs without asking (the user granted the folder).
    pub fn read_only(self) -> bool {
        matches!(self, FileOp::List | FileOp::Read | FileOp::Search)
    }
}

/// Removes Windows' `\\?\` prefix that `canonicalize` adds, for paths shown to people and
/// models. `\\?\UNC\server\share` becomes `\\server\share`.
pub fn display_path(p: &Path) -> String {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_owned()
    } else {
        s.into_owned()
    }
}

/// Resolves a folder the user picked, for granting: it must exist and be a folder.
pub fn resolve_grant(path: &str) -> Result<String, String> {
    let p = path.trim();
    if p.is_empty() {
        return Err("Pick a folder.".into());
    }
    let pb = PathBuf::from(p);
    if !pb.is_absolute() {
        return Err(format!("“{p}” isn't a full path."));
    }
    let real = fs::canonicalize(&pb).map_err(|e| format!("“{p}” can't be opened: {e}"))?;
    if !real.is_dir() {
        return Err(format!("“{p}” isn't a folder."));
    }
    Ok(display_path(&real))
}

/// The granted folders of one chat, resolved.
#[derive(Debug, Clone, Default)]
pub struct Sandbox {
    /// (resolved path, folder name as shown).
    roots: Vec<(PathBuf, String)>,
    allow_delete: bool,
}

impl Sandbox {
    /// Folders that no longer exist are left out.
    pub fn new(workspace: &ChatWorkspace) -> Self {
        Self::from_folders(&workspace.folders, workspace.allow_delete)
    }

    pub fn from_folders(folders: &[ChatFolder], allow_delete: bool) -> Self {
        let roots = folders
            .iter()
            .filter_map(|f| {
                let real = fs::canonicalize(&f.path).ok()?;
                real.is_dir().then(|| (real, f.name.clone()))
            })
            .collect();
        Self {
            roots,
            allow_delete,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.roots.is_empty()
    }

    /// `delete_file` deletes for good (else it moves things into `_to_delete`).
    pub fn allows_delete(&self) -> bool {
        self.allow_delete
    }

    /// The folders' paths as shown.
    pub fn root_paths(&self) -> Vec<String> {
        self.roots.iter().map(|(p, _)| display_path(p)).collect()
    }

    /// The shared folder `p` (a resolved path) lies in.
    pub fn root_for(&self, p: &Path) -> Option<PathBuf> {
        self.root_of(p).map(Path::to_path_buf)
    }

    fn root_of(&self, p: &Path) -> Option<&Path> {
        self.roots
            .iter()
            .map(|(r, _)| r.as_path())
            .filter(|r| p.starts_with(r))
            .max_by_key(|r| r.components().count())
    }

    /// Resolves a path a model passed. Relative paths are taken from the first folder, or
    /// from the folder whose name they start with. The result may not exist yet (for
    /// writes), but its existing part is resolved and it lies inside a granted folder.
    pub fn resolve(&self, raw: &str) -> Result<PathBuf, String> {
        let Some((first, _)) = self.roots.first() else {
            return Err("No folders are shared with this chat. Ask the user to add one.".into());
        };
        let raw = raw.trim();
        let raw = if raw.is_empty() { "." } else { raw };
        let given = PathBuf::from(raw);
        let joined = if given.is_absolute() {
            given
        } else {
            // "Photos/a.jpg" with a granted folder named Photos means that folder.
            let mut comps = given.components();
            let named = match comps.next() {
                Some(Component::Normal(c)) => self
                    .roots
                    .iter()
                    .find(|(r, name)| {
                        name.eq_ignore_ascii_case(&c.to_string_lossy()) && !r.join(&given).exists()
                    })
                    .map(|(r, _)| r.join(comps.as_path())),
                _ => None,
            };
            named.unwrap_or_else(|| first.join(&given))
        };
        let resolved = resolve_existing_prefix(&joined)?;
        if self.root_of(&resolved).is_none() {
            return Err(format!(
                "“{raw}” is outside the folders shared with this chat ({}). Only paths inside \
                 them can be used; the user can add another folder to the chat (+ → Add folder).",
                self.root_paths().join(", ")
            ));
        }
        Ok(resolved)
    }

    /// Like [`Sandbox::resolve`], but the path must exist.
    fn existing(&self, raw: &str) -> Result<PathBuf, String> {
        let p = self.resolve(raw)?;
        if fs::symlink_metadata(&p).is_err() {
            return Err(format!("“{}” doesn't exist.", display_path(&p)));
        }
        Ok(p)
    }

    /// Paths that may change (move, delete, write): not a granted folder itself.
    fn changeable(&self, p: &Path) -> Result<(), String> {
        if self.roots.iter().any(|(r, _)| r == p) {
            return Err(format!(
                "“{}” is a shared folder itself; it can't be moved, replaced or deleted.",
                display_path(p)
            ));
        }
        Ok(())
    }

    /// Runs one operation.
    pub fn run(&self, op: FileOp, input: &Value) -> Result<String, String> {
        match op {
            FileOp::List => self.list_dir(input),
            FileOp::Read => self.read_file(input),
            FileOp::Search => self.search(input),
            FileOp::Write => self.write_file(input),
            FileOp::Edit => self.edit_file(input),
            FileOp::Move => self.move_file(input),
            FileOp::Copy => self.copy_file(input),
            FileOp::Delete => self.delete(input),
        }
    }

    fn list_dir(&self, input: &Value) -> Result<String, String> {
        let dir = self.existing(&str_arg(input, "path").unwrap_or_default())?;
        if !dir.is_dir() {
            return Err(format!("“{}” is a file, not a folder.", display_path(&dir)));
        }
        let depth = input
            .get("depth")
            .and_then(Value::as_u64)
            .unwrap_or(1)
            .clamp(1, 3);
        let mut lines = Vec::new();
        let mut cut = false;
        self.list_into(&dir, "", depth, &mut lines, &mut cut)?;
        let mut out = format!("{}\n", display_path(&dir));
        if lines.is_empty() {
            out.push_str("(empty)");
        } else {
            out.push_str(&lines.join("\n"));
        }
        if cut {
            out.push_str(&format!(
                "\n[Only the first {MAX_LIST_ENTRIES} entries are shown.]"
            ));
        }
        Ok(out)
    }

    fn list_into(
        &self,
        dir: &Path,
        indent: &str,
        depth: u64,
        lines: &mut Vec<String>,
        cut: &mut bool,
    ) -> Result<(), String> {
        let mut entries: Vec<(bool, String, u64, PathBuf, Option<SystemTime>)> = fs::read_dir(dir)
            .map_err(|e| format!("“{}” can't be listed: {e}", display_path(dir)))?
            .filter_map(Result::ok)
            .map(|e| {
                let meta = fs::symlink_metadata(e.path()).ok();
                let is_dir = e.path().is_dir();
                let size = meta.as_ref().map(fs::Metadata::len).unwrap_or(0);
                let modified = meta.and_then(|m| m.modified().ok());
                (
                    is_dir,
                    e.file_name().to_string_lossy().into_owned(),
                    size,
                    e.path(),
                    modified,
                )
            })
            .collect();
        entries.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase()))
        });
        for (is_dir, name, size, path, modified) in entries {
            if lines.len() >= MAX_LIST_ENTRIES {
                *cut = true;
                return Ok(());
            }
            if is_dir {
                lines.push(format!("{indent}{name}/"));
                // Only descend into folders that stay inside the grant (not links out).
                let inside = fs::canonicalize(&path)
                    .ok()
                    .is_some_and(|real| self.root_of(&real).is_some());
                if depth > 1 && inside {
                    self.list_into(&path, &format!("{indent}  "), depth - 1, lines, cut)?;
                }
            } else {
                let when = modified
                    .map(|t| format!(", modified {}", utc_minute(t)))
                    .unwrap_or_default();
                lines.push(format!("{indent}{name}  ({}{when})", human_size(size)));
            }
        }
        Ok(())
    }

    /// An image `read_file` was asked for (by its extension), so the caller can show it to
    /// the model. `Ok(None)` for any other file.
    pub fn read_image(&self, input: &Value) -> Result<Option<ImageFile>, String> {
        let path = self.existing(&required(input, "path", READ_FILE)?)?;
        let Some(media_type) = image_media_type(&path) else {
            return Ok(None);
        };
        if path.is_dir() {
            return Ok(None);
        }
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if size > MAX_READ_IMAGE_BYTES {
            return Err(format!(
                "“{}” is {}, too large to show (at most {}).",
                display_path(&path),
                human_size(size),
                human_size(MAX_READ_IMAGE_BYTES)
            ));
        }
        let bytes = fs::read(&path).map_err(|e| format!("The file can't be read: {e}"))?;
        let shown = display_path(&path);
        let dims = image::ImageReader::new(std::io::Cursor::new(&bytes))
            .with_guessed_format()
            .ok()
            .and_then(|r| r.into_dimensions().ok());
        let region = input.get("region").filter(|v| !v.is_null());
        let scale = input.get("scale").filter(|v| !v.is_null());
        if region.is_none() && scale.is_none() {
            let note = dims.map(|(w, h)| format!("{w}×{h} px"));
            return Ok(Some(ImageFile {
                shown,
                media_type,
                bytes,
                note,
            }));
        }
        // A close-up (Phase 48): a region, enlarged by `scale`.
        let img = image::load_from_memory(&bytes)
            .map_err(|e| format!("“{shown}” can't be decoded as an image: {e}"))?;
        let (w, h) = (img.width(), img.height());
        let (x0, y0, x1, y1) = match region {
            Some(r) => parse_region(r, w, h)?,
            None => (0, 0, w, h),
        };
        let scale = match scale {
            None => 1.0,
            Some(v) => {
                let s = v
                    .as_f64()
                    .ok_or("\"scale\" must be a number from 1 to 4.")?;
                if !(1.0..=4.0).contains(&s) {
                    return Err("\"scale\" must be a number from 1 to 4.".into());
                }
                s
            }
        };
        let (cw, ch) = (x1 - x0, y1 - y0);
        let ow = ((f64::from(cw) * scale).round() as u32).max(1);
        let oh = ((f64::from(ch) * scale).round() as u32).max(1);
        if ow.max(oh) > MAX_CLOSE_UP_SIDE {
            return Err(format!(
                "The close-up would be {ow}×{oh} px; at most {MAX_CLOSE_UP_SIDE} px a side. Use a \
                 smaller region or scale."
            ));
        }
        let mut crop = img.crop_imm(x0, y0, cw, ch);
        if (ow, oh) != (cw, ch) {
            crop = crop.resize_exact(ow, oh, image::imageops::FilterType::Lanczos3);
        }
        let mut png = Vec::new();
        crop.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .map_err(|e| format!("The close-up can't be made: {e}"))?;
        Ok(Some(ImageFile {
            shown,
            media_type: "image/png",
            bytes: png,
            note: Some(format!(
                "region {x0},{y0}–{x1},{y1} of {w}×{h} px{}, shown at {ow}×{oh} px",
                if scale == 1.0 {
                    String::new()
                } else {
                    format!(", ×{}", super::gltf::trim(scale))
                }
            )),
        }))
    }

    fn read_file(&self, input: &Value) -> Result<String, String> {
        let path = self.existing(&required(input, "path", READ_FILE)?)?;
        if path.is_dir() {
            return Err(format!(
                "“{}” is a folder; use list_dir.",
                display_path(&path)
            ));
        }
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        // A glTF model: a summary of its JSON, or the JSON itself (Phase 48).
        if super::gltf::is_gltf(&path) {
            let json = super::gltf::gltf_json(&path)?;
            if input.get("raw").and_then(Value::as_bool).unwrap_or(false) {
                let text = super::gltf::pretty(&json)?;
                let head = format!(
                    "{} ({}), the model's JSON",
                    display_path(&path),
                    human_size(size)
                );
                return page_text(&head, &text, input);
            }
            return Ok(format!(
                "{} ({}), a glTF model.\n\n{}",
                display_path(&path),
                human_size(size),
                super::gltf::summary(&json)?
            ));
        }
        if size > MAX_READ_BYTES {
            return Err(format!(
                "“{}” is {}, too large to read (at most {}).",
                display_path(&path),
                human_size(size),
                human_size(MAX_READ_BYTES)
            ));
        }
        let bytes = fs::read(&path).map_err(|e| format!("The file can't be read: {e}"))?;
        let text = match String::from_utf8(bytes) {
            Ok(t) => t,
            Err(e) if looks_binary(e.as_bytes()) => {
                return Err(format!(
                    "“{}” ({}) isn't a text file; its contents can't be shown.",
                    display_path(&path),
                    human_size(size)
                ));
            }
            Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
        };
        let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
        let head = format!("{} ({})", display_path(&path), human_size(size));
        page_text(&head, text, input)
    }

    fn write_file(&self, input: &Value) -> Result<String, String> {
        let path = self.resolve(&required(input, "path", WRITE_FILE)?)?;
        self.changeable(&path)?;
        let content = input
            .get("content")
            .and_then(Value::as_str)
            .ok_or("write_file needs a \"content\" string.")?;
        if content.len() > MAX_WRITE_BYTES {
            return Err(format!(
                "The content is too large ({}; at most {}).",
                human_size(content.len() as u64),
                human_size(MAX_WRITE_BYTES as u64)
            ));
        }
        if path.is_dir() {
            return Err(format!("“{}” is a folder.", display_path(&path)));
        }
        let existed = path.exists();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("The folder can't be made: {e}"))?;
        }
        fs::write(&path, content).map_err(|e| format!("The file can't be written: {e}"))?;
        Ok(format!(
            "{} {} ({}).",
            if existed { "Replaced" } else { "Created" },
            display_path(&path),
            human_size(content.len() as u64)
        ))
    }

    fn edit_file(&self, input: &Value) -> Result<String, String> {
        let path = self.existing(&required(input, "path", EDIT_FILE)?)?;
        let edits = super::edits::parse_edits(input, "old_str", "new_str")?;
        if path.is_dir() {
            return Err(format!("“{}” is a folder.", display_path(&path)));
        }
        let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if size > MAX_WRITE_BYTES as u64 {
            return Err(format!("“{}” is too large to edit.", display_path(&path)));
        }
        let text = fs::read_to_string(&path)
            .map_err(|e| format!("The file can't be read as text: {e}"))?;
        let done = oxide_core::edit::apply_edits(&text, &edits).map_err(|e| {
            format!(
                "{} {} wasn't changed.",
                e.message("old_str"),
                display_path(&path)
            )
        })?;
        if done.text.len() > MAX_WRITE_BYTES {
            return Err(format!(
                "The edited file would be too large ({}; at most {}).",
                human_size(done.text.len() as u64),
                human_size(MAX_WRITE_BYTES as u64)
            ));
        }
        fs::write(&path, &done.text).map_err(|e| format!("The file can't be written: {e}"))?;
        Ok(format!(
            "Edited {}: {}\n\n{}",
            display_path(&path),
            done.summary(),
            done.excerpt(EDIT_EXCERPT_LINES)
        ))
    }

    fn move_file(&self, input: &Value) -> Result<String, String> {
        let from_raw = str_arg(input, "from")
            .or_else(|| str_arg(input, "source"))
            .or_else(|| str_arg(input, "path"))
            .ok_or("move_file needs \"from\" and \"to\" paths.")?;
        let to_raw = str_arg(input, "to")
            .or_else(|| str_arg(input, "destination"))
            .ok_or("move_file needs \"from\" and \"to\" paths.")?;
        let from = self.existing(&from_raw)?;
        self.changeable(&from)?;
        let mut to = self.resolve(&to_raw)?;
        // Moving into an existing folder keeps the name.
        if to.is_dir()
            && let Some(name) = from.file_name()
        {
            to = to.join(name);
        }
        self.changeable(&to)?;
        if to.starts_with(&from) {
            return Err("A folder can't be moved into itself.".into());
        }
        if fs::symlink_metadata(&to).is_ok() {
            return Err(format!(
                "“{}” already exists; pick another name.",
                display_path(&to)
            ));
        }
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("The folder can't be made: {e}"))?;
        }
        fs::rename(&from, &to).map_err(|e| format!("It couldn't be moved: {e}"))?;
        Ok(format!(
            "Moved {} → {}.",
            display_path(&from),
            display_path(&to)
        ))
    }

    fn copy_file(&self, input: &Value) -> Result<String, String> {
        let from_raw = str_arg(input, "from")
            .or_else(|| str_arg(input, "source"))
            .or_else(|| str_arg(input, "path"))
            .ok_or("copy_file needs \"from\" and \"to\" paths.")?;
        let to_raw = str_arg(input, "to")
            .or_else(|| str_arg(input, "destination"))
            .ok_or("copy_file needs \"from\" and \"to\" paths.")?;
        let from = self.existing(&from_raw)?;
        let mut to = self.resolve(&to_raw)?;
        // Copying into an existing folder keeps the name.
        if to.is_dir()
            && let Some(name) = from.file_name()
        {
            to = to.join(name);
        }
        self.changeable(&to)?;
        if to.starts_with(&from) {
            return Err("A folder can't be copied into itself.".into());
        }
        if fs::symlink_metadata(&to).is_ok() {
            return Err(format!(
                "“{}” already exists; pick another name.",
                display_path(&to)
            ));
        }
        // Count first, so a copy that is too large doesn't start.
        let mut plan = CopyPlan::default();
        self.plan_copy(&from, &to, &mut plan)?;
        if plan.files.len() > MAX_COPY_FILES || plan.bytes > MAX_COPY_BYTES {
            return Err(format!(
                "That's {} files, {}: too much to copy at once (at most {MAX_COPY_FILES} files, \
                 {}).",
                plan.files.len(),
                human_size(plan.bytes),
                human_size(MAX_COPY_BYTES)
            ));
        }
        for d in &plan.dirs {
            fs::create_dir_all(d).map_err(|e| format!("The folder can't be made: {e}"))?;
        }
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("The folder can't be made: {e}"))?;
        }
        for (src, dst) in &plan.files {
            fs::copy(src, dst)
                .map_err(|e| format!("“{}” couldn't be copied: {e}", display_path(src)))?;
        }
        let what = if from.is_dir() {
            format!(
                " ({} file{}, {})",
                plan.files.len(),
                if plan.files.len() == 1 { "" } else { "s" },
                human_size(plan.bytes)
            )
        } else {
            format!(" ({})", human_size(plan.bytes))
        };
        let skipped = if plan.skipped > 0 {
            format!(
                " {} link{} pointing outside the shared folders {} left out.",
                plan.skipped,
                if plan.skipped == 1 { "" } else { "s" },
                if plan.skipped == 1 { "was" } else { "were" }
            )
        } else {
            String::new()
        };
        Ok(format!(
            "Copied {} → {}{what}.{skipped}",
            display_path(&from),
            display_path(&to)
        ))
    }

    /// What copying `from` to `to` makes: folders and (source, target) files. Links whose
    /// target is outside the shared folders are left out.
    fn plan_copy(&self, from: &Path, to: &Path, plan: &mut CopyPlan) -> Result<(), String> {
        let inside = fs::canonicalize(from)
            .ok()
            .is_some_and(|real| self.root_of(&real).is_some());
        if !inside {
            plan.skipped += 1;
            return Ok(());
        }
        if from.is_dir() {
            plan.dirs.push(to.to_path_buf());
            let mut entries: Vec<_> = fs::read_dir(from)
                .map_err(|e| format!("“{}” can't be listed: {e}", display_path(from)))?
                .filter_map(Result::ok)
                .collect();
            entries.sort_by_key(|e| e.file_name());
            for e in entries {
                if plan.files.len() > MAX_COPY_FILES {
                    return Ok(());
                }
                self.plan_copy(&e.path(), &to.join(e.file_name()), plan)?;
            }
        } else {
            plan.bytes += fs::metadata(from).map(|m| m.len()).unwrap_or(0);
            plan.files.push((from.to_path_buf(), to.to_path_buf()));
        }
        Ok(())
    }

    fn delete(&self, input: &Value) -> Result<String, String> {
        let path = self.existing(&required(input, "path", DELETE_FILE)?)?;
        self.changeable(&path)?;
        let is_dir = path.is_dir();
        if self.allow_delete {
            if is_dir {
                fs::remove_dir_all(&path)
            } else {
                fs::remove_file(&path)
            }
            .map_err(|e| format!("It couldn't be deleted: {e}"))?;
            return Ok(format!("Deleted {} for good.", display_path(&path)));
        }
        let root = self
            .root_of(&path)
            .ok_or("The path is outside the shared folders.")?
            .to_path_buf();
        let bin = root.join(TO_DELETE_DIR);
        if path.starts_with(&bin) {
            return Err(format!(
                "“{}” is already in {TO_DELETE_DIR}. The user can empty that folder, or allow \
                 deleting for good in the chat's session panel.",
                display_path(&path)
            ));
        }
        let rel = path.strip_prefix(&root).unwrap_or(&path);
        let mut target = bin.join(rel);
        if fs::symlink_metadata(&target).is_ok() {
            target = unique_sibling(&target);
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("{TO_DELETE_DIR} can't be made: {e}"))?;
        }
        fs::rename(&path, &target).map_err(|e| format!("It couldn't be moved away: {e}"))?;
        Ok(format!(
            "Moved {} to {} (deleting for good isn't allowed in this chat; the user can empty \
             {TO_DELETE_DIR} later).",
            display_path(&path),
            display_path(&target)
        ))
    }

    fn search(&self, input: &Value) -> Result<String, String> {
        let base = self.existing(&str_arg(input, "path").unwrap_or_default())?;
        let patterns = name_patterns(input);
        let text = str_arg(input, "text").or_else(|| str_arg(input, "query"));
        if patterns.is_empty() && text.is_none() {
            return Err(
                "search_files needs a \"name\" pattern, a \"text\" to find, or both.".into(),
            );
        }
        let sort = SortBy::parse(input)?;
        let regex = input.get("regex").and_then(Value::as_bool).unwrap_or(false);
        let needle = text
            .as_deref()
            .map(|t| Matcher::new(t, regex))
            .transpose()?;
        let mut matches: Vec<String> = Vec::new();
        let mut found: Vec<FoundFile> = Vec::new();
        let mut cut = false;
        if fs::metadata(&base).is_ok_and(|m| m.is_file()) {
            // A file as "path": search just that file (it used to find nothing at all).
            let fname = base
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            cut = consider(
                &base,
                &fname,
                &patterns,
                needle.as_ref(),
                &mut matches,
                &mut found,
            );
        }
        let mut seen = 0usize;
        let mut too_many_files = false;
        let mut stack = if base.is_dir() {
            vec![base.clone()]
        } else {
            Vec::new()
        };
        while let Some(dir) = stack.pop() {
            let Ok(rd) = fs::read_dir(&dir) else { continue };
            let mut entries: Vec<_> = rd.filter_map(Result::ok).collect();
            entries.sort_by_key(|e| e.file_name());
            for e in entries {
                let p = e.path();
                let fname = e.file_name().to_string_lossy().into_owned();
                if p.is_dir() {
                    if fname == ".git" || fname == TO_DELETE_DIR {
                        continue;
                    }
                    if fs::canonicalize(&p)
                        .ok()
                        .is_some_and(|real| self.root_of(&real).is_some())
                    {
                        stack.push(p);
                    }
                    continue;
                }
                // A link to a file outside the grant isn't searched.
                if fs::symlink_metadata(&p).is_ok_and(|m| m.file_type().is_symlink())
                    && !fs::canonicalize(&p)
                        .ok()
                        .is_some_and(|real| self.root_of(&real).is_some())
                {
                    continue;
                }
                seen += 1;
                if seen > MAX_SEARCH_FILES {
                    too_many_files = true;
                    break;
                }
                if consider(
                    &p,
                    &fname,
                    &patterns,
                    needle.as_ref(),
                    &mut matches,
                    &mut found,
                ) {
                    cut = true;
                    break;
                }
            }
            if cut || too_many_files {
                break;
            }
        }
        // A name-only search lists files with their size and time, sorted as asked.
        let mut more_files = 0usize;
        if needle.is_none() {
            sort.apply(&mut found);
            if found.len() > MAX_SEARCH_MATCHES {
                more_files = found.len() - MAX_SEARCH_MATCHES;
                found.truncate(MAX_SEARCH_MATCHES);
            }
            matches = found.iter().map(FoundFile::line).collect();
        }
        let mut out = if matches.is_empty() {
            format!("Nothing found in {}.", display_path(&base))
        } else {
            format!(
                "{} match{} in {}:\n{}",
                matches.len(),
                if matches.len() == 1 { "" } else { "es" },
                display_path(&base),
                matches.join("\n")
            )
        };
        if cut {
            out.push_str(&format!(
                "\n[The search stopped early: there are more matches than the {MAX_SEARCH_MATCHES} \
                 shown. Narrow it with \"path\", \"name\" or a longer \"text\".]"
            ));
        }
        if more_files > 0 {
            out.push_str(&format!(
                "\n[{more_files} more matching file{} not shown: only {MAX_SEARCH_MATCHES} are \
                 listed{}. Narrow it with \"path\" or \"name\", or use \"sort\".]",
                if more_files == 1 { " is" } else { "s are" },
                sort.listed_note()
            ));
        }
        if too_many_files {
            out.push_str(&format!(
                "\n[The search stopped early after {MAX_SEARCH_FILES} files. Narrow it with \
                 \"path\" or \"name\".]"
            ));
        }
        Ok(out)
    }
}

/// One page of a text for `read_file`: from `start_line` (or the last `tail` lines), at most
/// `max_lines` lines and [`MAX_READ_CHARS`] characters. The first line always gives the
/// text's line count.
fn page_text(head: &str, text: &str, input: &Value) -> Result<String, String> {
    let lines: Vec<&str> = text.lines().collect();
    let total = lines.len();
    let num = |k: &str| {
        input
            .get(k)
            .and_then(Value::as_u64)
            .map(|n| usize::try_from(n).unwrap_or(usize::MAX))
    };
    let tail = num("tail").or_else(|| num("last_lines"));
    // Models often send the start under another name ("start", "offset", …); an
    // ignored start silently re-reads the top of the file.
    let start = match tail {
        Some(n) => total.saturating_sub(n.max(1)) + 1,
        None => START_LINE_NAMES
            .iter()
            .find_map(|k| num(k))
            .unwrap_or(1)
            .max(1),
    };
    let want = num("max_lines").unwrap_or(usize::MAX).max(1);
    if start > total.max(1) {
        return Err(format!("The file has only {total} lines."));
    }
    let mut out = String::new();
    let mut shown = 0usize;
    for line in lines.iter().skip(start - 1).take(want) {
        if out.chars().count() + line.chars().count() + 1 > MAX_READ_CHARS && shown > 0 {
            break;
        }
        out.push_str(line);
        out.push('\n');
        shown += 1;
    }
    let end = start - 1 + shown;
    let mut head = head.to_owned();
    if start > 1 || end < total {
        head.push_str(&format!(", lines {start}–{end} of {total}"));
    } else {
        // Inside the brackets: "a.txt (12 B, 2 lines)".
        let count = format!(", {total} line{})", if total == 1 { "" } else { "s" });
        if head.ends_with(')') {
            head.pop();
            head.push_str(&count);
        } else {
            head.push_str(&format!(" ({}", &count[2..]));
        }
    }
    let mut res = format!("{head}\n\n{out}");
    if end < total {
        res.push_str(&format!(
            "\n[{} more lines. Call read_file with start_line {} to read on.]",
            total - end,
            end + 1
        ));
    }
    Ok(res)
}

/// What a `copy_file` call copies.
#[derive(Default)]
struct CopyPlan {
    dirs: Vec<PathBuf>,
    files: Vec<(PathBuf, PathBuf)>,
    bytes: u64,
    /// Links out of the shared folders, left out.
    skipped: usize,
}

/// What a text search looks for: plain text or a regular expression, ignoring case.
enum Matcher {
    Plain(String),
    Regex(regex::Regex),
}

impl Matcher {
    fn new(text: &str, regex: bool) -> Result<Self, String> {
        if !regex {
            return Ok(Self::Plain(text.to_lowercase()));
        }
        regex::RegexBuilder::new(text)
            .case_insensitive(true)
            .size_limit(1 << 20)
            .build()
            .map(Self::Regex)
            .map_err(|e| format!("\"{text}\" isn't a regular expression that can be used: {e}"))
    }

    fn fits(&self, line: &str) -> bool {
        match self {
            Self::Plain(n) => line.to_lowercase().contains(n.as_str()),
            Self::Regex(r) => r.is_match(line),
        }
    }
}

/// A file a name-only `search_files` found.
struct FoundFile {
    path: PathBuf,
    size: u64,
    modified: Option<SystemTime>,
}

impl FoundFile {
    fn new(p: &Path) -> Self {
        let meta = fs::metadata(p).ok();
        Self {
            path: p.to_path_buf(),
            size: meta.as_ref().map(fs::Metadata::len).unwrap_or(0),
            modified: meta.and_then(|m| m.modified().ok()),
        }
    }

    fn line(&self) -> String {
        let when = self
            .modified
            .map(|t| format!(", modified {}", utc_minute(t)))
            .unwrap_or_default();
        let lines = line_count(&self.path, self.size)
            .map(|n| format!(", {n} line{}", if n == 1 { "" } else { "s" }))
            .unwrap_or_default();
        format!(
            "{}  ({}{lines}{when})",
            display_path(&self.path),
            human_size(self.size)
        )
    }
}

/// The order a name-only `search_files` lists files in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SortBy {
    /// Folder by folder, as found.
    Path,
    Newest,
    Oldest,
    Largest,
    Smallest,
}

impl SortBy {
    fn parse(input: &Value) -> Result<Self, String> {
        let Some(s) = str_arg(input, "sort") else {
            return Ok(Self::Path);
        };
        Ok(match s.to_ascii_lowercase().as_str() {
            "path" | "name" => Self::Path,
            "newest" | "modified" | "recent" | "latest" => Self::Newest,
            "oldest" => Self::Oldest,
            "largest" | "size" | "biggest" => Self::Largest,
            "smallest" => Self::Smallest,
            other => {
                return Err(format!(
                    "search_files can't sort by \"{other}\": use path, newest, oldest, \
                     largest or smallest."
                ));
            }
        })
    }

    fn apply(self, files: &mut [FoundFile]) {
        match self {
            Self::Path => {}
            Self::Newest => files.sort_by_key(|f| Reverse(f.modified)),
            Self::Oldest => files.sort_by_key(|f| f.modified),
            Self::Largest => files.sort_by_key(|f| Reverse(f.size)),
            Self::Smallest => files.sort_by_key(|f| f.size),
        }
    }

    fn listed_note(self) -> &'static str {
        match self {
            Self::Path => "",
            Self::Newest => ", the newest first",
            Self::Oldest => ", the oldest first",
            Self::Largest => ", the largest first",
            Self::Smallest => ", the smallest first",
        }
    }
}

/// The name patterns of a `search_files` call, lowercased: `name` as one pattern, several
/// separated by commas, semicolons or `|` (`*.blend, *.blend1`), or a list of them. A
/// pattern without wildcards matches names that contain it.
fn name_patterns(input: &Value) -> Vec<String> {
    let raw: Vec<String> = match input.get("name").or_else(|| input.get("names")) {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    };
    raw.iter()
        .flat_map(|s| s.split([',', ';', '|']))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|n| {
            let n = n.to_lowercase();
            if n.contains('*') || n.contains('?') {
                n
            } else {
                format!("*{n}*")
            }
        })
        .collect()
}

/// Whether a file name fits any of the patterns (all names do when there are none).
fn name_fits(patterns: &[String], fname: &str) -> bool {
    if patterns.is_empty() {
        return true;
    }
    let lower = fname.to_lowercase();
    patterns.iter().any(|p| wildcard(p, &lower))
}

/// Looks at one file: a name-only search notes it in `found`, a text search adds its
/// matching lines to `matches`. Returns true when the text matches no longer fit.
fn consider(
    p: &Path,
    fname: &str,
    patterns: &[String],
    needle: Option<&Matcher>,
    matches: &mut Vec<String>,
    found: &mut Vec<FoundFile>,
) -> bool {
    if !name_fits(patterns, fname) {
        return false;
    }
    match needle {
        Some(n) => search_one(p, n, matches),
        None => {
            found.push(FoundFile::new(p));
            false
        }
    }
}

/// A time as `YYYY-MM-DD HH:MM UTC`.
fn utc_minute(t: SystemTime) -> String {
    let secs = match t.duration_since(UNIX_EPOCH) {
        Ok(d) => i64::try_from(d.as_secs()).unwrap_or(i64::MAX),
        Err(e) => -i64::try_from(e.duration().as_secs()).unwrap_or(i64::MAX),
    };
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02} UTC",
        rem / 3_600,
        rem % 3_600 / 60
    )
}

/// An image file `read_file` shows as a picture.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageFile {
    /// Its path as shown to the model.
    pub shown: String,
    pub media_type: &'static str,
    pub bytes: Vec<u8>,
    /// Its size in pixels, or the close-up's region (Phase 48).
    pub note: Option<String>,
}

/// Largest side of a `read_file` close-up, in pixels.
pub const MAX_CLOSE_UP_SIDE: u32 = 4096;

/// A close-up's `region`: `[x0, y0, x1, y1]` in image pixels, inside a `w`×`h` picture.
fn parse_region(v: &Value, w: u32, h: u32) -> Result<(u32, u32, u32, u32), String> {
    let bad = || {
        format!(
            "\"region\" must be [x0, y0, x1, y1] in the picture's pixels, with x0 < x1 ≤ {w} and \
             y0 < y1 ≤ {h}."
        )
    };
    let xs: Vec<f64> = v
        .as_array()
        .ok_or_else(bad)?
        .iter()
        .map(Value::as_f64)
        .collect::<Option<Vec<_>>>()
        .ok_or_else(bad)?;
    let [x0, y0, x1, y1] = xs[..] else {
        return Err(bad());
    };
    if [x0, y0, x1, y1].iter().any(|x| *x < 0.0)
        || x0 >= x1
        || y0 >= y1
        || x1 > f64::from(w)
        || y1 > f64::from(h)
    {
        return Err(bad());
    }
    Ok((x0 as u32, y0 as u32, x1.ceil() as u32, y1.ceil() as u32))
}

/// The media type of an image file `read_file` shows, by extension (`None` for others).
pub fn image_media_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        _ => return None,
    })
}

/// Adds `p`'s lines that contain `needle` to `matches`. Returns true when a match didn't
/// fit because `matches` is full, so the search must say it stopped early. Reaching exactly
/// the limit isn't a cut.
fn search_one(p: &Path, needle: &Matcher, matches: &mut Vec<String>) -> bool {
    for (no, line) in text_lines(p) {
        if needle.fits(&line) {
            if matches.len() >= MAX_SEARCH_MATCHES {
                return true;
            }
            let shown: String = line.trim().chars().take(200).collect();
            matches.push(format!("{}:{no}: {shown}", display_path(p)));
        }
    }
    false
}

/// Resolves the longest existing part of `p` and appends the rest. `..` after the
/// existing part is refused (it could step out once the folders exist).
pub(crate) fn resolve_existing_prefix(p: &Path) -> Result<PathBuf, String> {
    let mut existing = p.to_path_buf();
    let mut rest: Vec<std::ffi::OsString> = Vec::new();
    loop {
        if fs::symlink_metadata(&existing).is_ok() {
            break;
        }
        match (existing.file_name(), existing.parent()) {
            (Some(name), Some(parent)) => {
                rest.push(name.to_owned());
                existing = parent.to_path_buf();
            }
            _ => {
                // `..` or a root: let canonicalize fail below with a clear error.
                if existing.ends_with("..") {
                    return Err(format!("“{}” can't be used (“..”).", p.display()));
                }
                break;
            }
        }
    }
    let mut real = fs::canonicalize(&existing)
        .map_err(|e| format!("“{}” can't be opened: {e}", p.display()))?;
    for part in rest.iter().rev() {
        let comp = Path::new(part);
        if comp.components().any(|c| c == Component::ParentDir) {
            return Err(format!("“{}” can't be used (“..”).", p.display()));
        }
        real.push(part);
    }
    Ok(real)
}

fn unique_sibling(p: &Path) -> PathBuf {
    let stem = p
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = p
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for n in 2.. {
        let candidate = p.with_file_name(format!("{stem} ({n}){ext}"));
        if fs::symlink_metadata(&candidate).is_err() {
            return candidate;
        }
    }
    p.to_path_buf()
}

/// The lines of a text file (1-based numbers); nothing for binary or large files.
fn text_lines(p: &Path) -> Vec<(usize, String)> {
    let Ok(meta) = fs::metadata(p) else {
        return Vec::new();
    };
    if meta.len() > MAX_SEARCH_BYTES {
        return Vec::new();
    }
    let mut buf = Vec::new();
    if fs::File::open(p)
        .and_then(|mut f| f.read_to_end(&mut buf))
        .is_err()
        || looks_binary(&buf)
    {
        return Vec::new();
    }
    String::from_utf8_lossy(&buf)
        .lines()
        .enumerate()
        .map(|(i, l)| (i + 1, l.to_owned()))
        .collect()
}

/// The line count of a text file up to [`MAX_SEARCH_BYTES`] (`None` for others; Phase 48).
fn line_count(p: &Path, size: u64) -> Option<usize> {
    if size > MAX_SEARCH_BYTES || image_media_type(p).is_some() || super::gltf::is_gltf(p) {
        return None;
    }
    let bytes = fs::read(p).ok()?;
    if looks_binary(&bytes) {
        return None;
    }
    let ends_open = bytes.last().is_some_and(|b| *b != b'\n');
    Some(bytes.iter().filter(|b| **b == b'\n').count() + usize::from(ends_open))
}

fn looks_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8_000).any(|b| *b == 0)
}

/// `*` and `?` wildcards (both lowercase already).
fn wildcard(pattern: &str, name: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let n: Vec<char> = name.chars().collect();
    let (mut pi, mut ni) = (0usize, 0usize);
    let (mut star, mut mark) = (None, 0usize);
    while ni < n.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == n[ni]) {
            pi += 1;
            ni += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ni;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ni = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

pub fn human_size(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    let b = bytes as f64;
    if b < KB {
        format!("{bytes} B")
    } else if b < KB * KB {
        format!("{:.1} KB", b / KB)
    } else if b < KB * KB * KB {
        format!("{:.1} MB", b / KB / KB)
    } else {
        format!("{:.1} GB", b / KB / KB / KB)
    }
}

fn str_arg(input: &Value, key: &str) -> Option<String> {
    input
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn required(input: &Value, key: &str, tool: &str) -> Result<String, String> {
    str_arg(input, key).ok_or_else(|| format!("{tool} needs a \"{key}\" string."))
}

/// The usage-log label of a file call: its path, or `from → to` for moves.
pub fn file_label(op: FileOp, input: &Value) -> Option<String> {
    match op {
        FileOp::Move | FileOp::Copy => {
            let from = str_arg(input, "from").or_else(|| str_arg(input, "source"))?;
            let to = str_arg(input, "to").or_else(|| str_arg(input, "destination"))?;
            Some(format!("{from} → {to}"))
        }
        FileOp::Search => str_arg(input, "text")
            .or_else(|| str_arg(input, "query"))
            .or_else(|| str_arg(input, "name")),
        _ => str_arg(input, "path").or_else(|| Some(".".into())),
    }
}

/// The tool as models see it.
pub fn file_entry(op: FileOp, delete_for_good: bool) -> ToolEntry {
    let path = json!({ "type": "string",
        "description": "A full path inside a shared folder, or a path relative to the first one." });
    let (title, description, schema) = match op {
        FileOp::List => (
            "List folder",
            "List the files and folders in a shared folder (folders end with /, files show \
             their size and when they last changed). `depth` 2 or 3 also lists subfolders.",
            json!({"type": "object", "properties": {
                "path": path,
                "depth": {"type": "integer", "minimum": 1, "maximum": 3,
                          "description": "How many levels to list (default 1)."}
            }}),
        ),
        FileOp::Read => (
            "Read file",
            "Read a text file in a shared folder. The first line gives the file's size and \
             line count (max_lines 1 is a cheap way to get them). Long files are cut; pass \
             start_line to read on, or tail for the last lines. An image (png, jpg, gif, webp, \
             bmp) comes back as the picture itself, with its size in pixels, so you can look at \
             it: also one a script or command of yours just wrote. For a close-up, pass region \
             [x0, y0, x1, y1] in the picture's pixels and scale (up to 4) to enlarge it. A glTF \
             model (.glb, .gltf) comes back as a summary: its size in world units (the whole \
             scene and each root), its scene tree with transforms, meshes with vertex counts and \
             bounds, skins with their joints, animations with their length, materials; raw: true gives its JSON. Use this, not a command or script, \
             for all of these: it needs no approval.",
            json!({"type": "object", "properties": {
                "path": path,
                "start_line": {"type": "integer", "minimum": 1},
                "max_lines": {"type": "integer", "minimum": 1},
                "tail": {"type": "integer", "minimum": 1,
                         "description": "Read the last this many lines."},
                "region": {"type": "array", "items": {"type": "number"}, "minItems": 4, "maxItems": 4,
                           "description": "Images: [x0, y0, x1, y1] in the picture's pixels, for a close-up."},
                "scale": {"type": "number", "minimum": 1, "maximum": 4,
                          "description": "Images: enlarge the picture or region this many times."},
                "raw": {"type": "boolean",
                        "description": "glTF models: the JSON itself instead of the summary."}
            }, "required": ["path"]}),
        ),
        FileOp::Search => (
            "Search files",
            "Find files in a shared folder and its subfolders by name (wildcards * and ?; \
             several patterns at once, e.g. \"*.blend, *.fbx, *.png\") and/or by text they \
             contain (case-insensitive). Finding by name alone lists each file with its size, its \
             line count (text files) and when it was last changed, and `sort` can put the newest \
             or largest first. Text matches come with line numbers. \"path\" may also be one \
             file, to search inside it. The text is matched as plain text, or as a regular \
             expression with regex: true (e.g. \"^## \" or \"attack|swing\"). At most 200 \
             matches are shown; the result says when there were more. Use this, not a command, \
             to find, list or count files and lines: it needs no approval.",
            json!({"type": "object", "properties": {
                "path": {"type": "string", "description": "Folder or file to search (default: the first shared folder)."},
                "name": {"type": "string", "description": "File name or pattern, e.g. *.pdf; several separated by commas, e.g. *.blend, *.blend1"},
                "text": {"type": "string", "description": "Text to find inside files."},
                "regex": {"type": "boolean", "description": "Match text as a regular expression (case-insensitive)."},
                "sort": {"type": "string", "enum": ["path", "newest", "oldest", "largest", "smallest"],
                         "description": "Order of files found by name (default: path)."}
            }}),
        ),
        FileOp::Write => (
            "Write file",
            "Create a text file in a shared folder, or replace one, with the given content \
             (the whole file). Missing folders are made. Use it for new files, or when most of \
             an existing file changes; for other changes to existing files use edit_file.",
            json!({"type": "object", "properties": {
                "path": path,
                "content": {"type": "string", "description": "The whole new content."}
            }, "required": ["path", "content"]}),
        ),
        FileOp::Edit => (
            "Edit file",
            "Change parts of an existing text file in a shared folder with edit blocks: each \
             replaces an exact passage (old_str, copied from the file with a few lines around \
             the change so it is found once) with new text (new_str). Several edits in one call \
             apply in order, all or nothing; the rest of the file stays byte for byte the same. \
             Read the file first. Prefer this to write_file for changes to existing files. If \
             an edit fails, the error quotes the closest lines: correct old_str and try again.",
            json!({"type": "object", "properties": {
                "path": path,
                "edits": super::edits::edits_schema("old_str", "new_str", "the file")
            }, "required": ["path", "edits"]}),
        ),
        FileOp::Move => (
            "Move file",
            "Move or rename a file or folder inside the shared folders. Moving into an \
             existing folder keeps the name; missing folders on the way are made. Existing \
             files are never overwritten.",
            json!({"type": "object", "properties": {
                "from": {"type": "string", "description": "What to move."},
                "to": {"type": "string", "description": "The new path, or a folder to move it into."}
            }, "required": ["from", "to"]}),
        ),
        FileOp::Copy => (
            "Copy file",
            "Copy a file or folder (with everything in it) inside the shared folders, e.g. a \
             backup before a big change. Copying into an existing folder keeps the name; \
             missing folders on the way are made. Existing files are never overwritten.",
            json!({"type": "object", "properties": {
                "from": {"type": "string", "description": "What to copy."},
                "to": {"type": "string", "description": "The new path, or a folder to copy it into."}
            }, "required": ["from", "to"]}),
        ),
        FileOp::Delete => (
            "Delete file",
            if delete_for_good {
                "Delete a file or folder in a shared folder for good. Only when the user asks."
            } else {
                "Delete a file or folder in a shared folder: it's moved into the shared \
                 folder's _to_delete folder, which the user can empty. Only when the user asks."
            },
            json!({"type": "object", "properties": { "path": path }, "required": ["path"]}),
        ),
    };
    ToolEntry {
        api_name: op.name().into(),
        kind: ToolKind::Builtin(Builtin::File(op)),
        title: Some(title.into()),
        description: description.into(),
        schema,
        read_only: op.read_only(),
        destructive: op == FileOp::Delete || op == FileOp::Write,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sandbox(dirs: &[&Path], allow_delete: bool) -> Sandbox {
        let folders: Vec<ChatFolder> = dirs
            .iter()
            .map(|d| ChatFolder {
                path: resolve_grant(&d.to_string_lossy()).expect("grant"),
                name: d
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                added_at: 0,
                from_project: false,
            })
            .collect();
        Sandbox::from_folders(&folders, allow_delete)
    }

    fn setup() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let tmp = tempfile::tempdir().expect("tmp");
        let root = tmp.path().join("work");
        let outside = tmp.path().join("secret");
        fs::create_dir_all(root.join("sub")).expect("mkdir");
        fs::create_dir_all(&outside).expect("mkdir");
        fs::write(root.join("a.txt"), "hello\nworld\n").expect("write");
        fs::write(root.join("sub").join("b.md"), "# Notes\nfind me here\n").expect("write");
        fs::write(outside.join("key.txt"), "top secret").expect("write");
        (tmp, root, outside)
    }

    fn run(s: &Sandbox, op: FileOp, v: Value) -> Result<String, String> {
        s.run(op, &v)
    }

    #[test]
    fn images_are_read_as_pictures_and_only_inside_the_grant() {
        let (_t, root, outside) = setup();
        fs::write(root.join("sub").join("Crop.PNG"), b"\x89PNG fake").expect("write");
        fs::write(outside.join("x.png"), b"\x89PNG").expect("write");
        let s = sandbox(&[&root], false);
        let img = s
            .read_image(&json!({"path": "sub/Crop.PNG"}))
            .expect("reads")
            .expect("an image");
        assert!(img.shown.ends_with("Crop.PNG"), "{}", img.shown);
        assert_eq!(img.media_type, "image/png");
        assert_eq!(img.bytes, b"\x89PNG fake");
        // Text files go the usual way.
        assert_eq!(s.read_image(&json!({"path": "a.txt"})).expect("ok"), None);
        // The grant still holds.
        let err = s
            .read_image(&json!({"path": outside.join("x.png").to_string_lossy()}))
            .expect_err("outside");
        assert!(err.contains("outside"), "{err}");
        assert_eq!(image_media_type(Path::new("a.jpeg")), Some("image/jpeg"));
        assert_eq!(image_media_type(Path::new("a.svg")), None);
    }

    #[test]
    fn paths_resolve_inside_the_grant() {
        let (_t, root, _) = setup();
        let s = sandbox(&[&root], false);
        let real = fs::canonicalize(&root).expect("real");
        assert_eq!(s.resolve("a.txt").expect("rel"), real.join("a.txt"));
        assert_eq!(
            s.resolve("work/a.txt").expect("by name"),
            real.join("a.txt")
        );
        assert_eq!(
            s.resolve(&root.join("sub/../a.txt").to_string_lossy())
                .expect("dots inside"),
            real.join("a.txt")
        );
        assert_eq!(
            s.resolve("new/deeper/c.txt").expect("new"),
            real.join("new/deeper/c.txt")
        );
        assert_eq!(s.resolve("").expect("root"), real);
    }

    #[test]
    fn escapes_are_refused() {
        let (_t, root, outside) = setup();
        let s = sandbox(&[&root], false);
        for bad in [
            "../secret/key.txt".to_owned(),
            "sub/../../secret/key.txt".to_owned(),
            outside.join("key.txt").to_string_lossy().into_owned(),
            root.join("..")
                .join("secret")
                .to_string_lossy()
                .into_owned(),
            "new/../../secret/x.txt".to_owned(),
            "missing/../../../x".to_owned(),
        ] {
            let err = s.resolve(&bad).expect_err(&bad);
            assert!(
                err.contains("outside") || err.contains(".."),
                "{bad}: {err}"
            );
        }
        // Nothing outside got read or written.
        assert!(run(&s, FileOp::Read, json!({"path": "../secret/key.txt"})).is_err());
        assert!(
            run(
                &s,
                FileOp::Write,
                json!({"path": "../secret/x.txt", "content": "x"})
            )
            .is_err()
        );
        assert!(!outside.join("x.txt").exists());
        assert!(
            run(
                &s,
                FileOp::Move,
                json!({"from": "a.txt", "to": "../secret/a.txt"})
            )
            .is_err()
        );
        assert!(root.join("a.txt").exists());
        // Prefix tricks: "work-evil" is not inside "work".
        let evil = root.with_file_name("work-evil");
        fs::create_dir_all(&evil).expect("mkdir");
        assert!(s.resolve(&evil.join("x").to_string_lossy()).is_err());
    }

    /// Thousands of generated paths (dots, separators, absolute paths, names of the grant and
    /// of a sibling, links, odd characters): whatever resolves lies inside the grant, and no
    /// write, move or delete through them touches anything outside (Phase 18 fuzzing).
    #[test]
    fn generated_paths_never_leave_the_grant() {
        let (_t, root, outside) = setup();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, root.join("link")).expect("link");
        let s = sandbox(&[&root], true);
        let real_root = fs::canonicalize(&root).expect("real");
        let real_outside = fs::canonicalize(&outside).expect("real");
        let parent = root
            .parent()
            .expect("parent")
            .to_string_lossy()
            .into_owned();
        let parts: Vec<String> = vec![
            "..".into(),
            ".".into(),
            "sub".into(),
            "a.txt".into(),
            "work".into(),
            "secret".into(),
            "key.txt".into(),
            "link".into(),
            "new".into(),
            "".into(),
            "...".into(),
            "~".into(),
            "%2e%2e".into(),
            "work-evil".into(),
            "æ ø".into(),
            "a\\..\\..".into(),
            "con".into(),
            " ".into(),
            root.to_string_lossy().into_owned(),
            outside.to_string_lossy().into_owned(),
            parent,
        ];
        // A small deterministic generator (no extra dependency).
        let mut seed: u64 = 0x9e37_79b9_7f4a_7c15;
        let mut next = |n: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % n as u64) as usize
        };
        for _ in 0..3_000 {
            let count = 1 + next(5);
            let mut path = String::new();
            for k in 0..count {
                if k > 0 {
                    path.push(if next(4) == 0 { '\\' } else { '/' });
                }
                path.push_str(&parts[next(parts.len())]);
            }
            if let Ok(p) = s.resolve(&path) {
                assert!(p.starts_with(&real_root), "{path} → {}", p.display());
                assert!(!p.starts_with(&real_outside), "{path} → {}", p.display());
                assert!(
                    !p.components().any(|c| c == Component::ParentDir),
                    "{path} → {}",
                    p.display()
                );
            }
            // Writes and deletes through generated paths stay inside too.
            match next(3) {
                0 => {
                    let _ = s.run(FileOp::Write, &json!({"path": path, "content": "x"}));
                }
                1 => {
                    let _ = s.run(FileOp::Move, &json!({"from": "new", "to": path}));
                }
                _ => {
                    let _ = s.run(FileOp::Delete, &json!({"path": path}));
                }
            }
        }
        // The folder outside is exactly as it was.
        let names: Vec<String> = fs::read_dir(&outside)
            .expect("outside")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["key.txt".to_owned()]);
        assert_eq!(
            fs::read_to_string(outside.join("key.txt")).expect("key"),
            "top secret"
        );
        assert!(root.exists(), "the grant itself is never removed");
    }

    #[cfg(unix)]
    #[test]
    fn links_out_of_the_grant_are_refused() {
        let (_t, root, outside) = setup();
        std::os::unix::fs::symlink(&outside, root.join("link")).expect("link");
        std::os::unix::fs::symlink(outside.join("key.txt"), root.join("key-link.txt"))
            .expect("link");
        let s = sandbox(&[&root], false);
        assert!(s.resolve("link/key.txt").is_err());
        assert!(s.resolve("key-link.txt").is_err());
        assert!(s.resolve("link/new.txt").is_err());
        assert!(run(&s, FileOp::Read, json!({"path": "key-link.txt"})).is_err());
        // Listing shows the link but doesn't walk into it.
        let listing = run(&s, FileOp::List, json!({"depth": 3})).expect("lists");
        assert!(!listing.contains("key.txt  ("), "{listing}");
        let found = run(&s, FileOp::Search, json!({"text": "secret"})).expect("search");
        assert!(found.starts_with("Nothing found"), "{found}");
    }

    #[test]
    fn no_folders_means_no_paths() {
        let s = Sandbox::default();
        assert!(s.is_empty());
        assert!(
            s.resolve("a")
                .expect_err("no folders")
                .contains("No folders")
        );
        let missing = Sandbox::from_folders(
            &[ChatFolder {
                path: "/definitely/not/here".into(),
                name: "here".into(),
                added_at: 0,
                from_project: false,
            }],
            false,
        );
        assert!(missing.is_empty());
        assert!(resolve_grant("relative/path").is_err());
        assert!(resolve_grant("").is_err());
    }

    #[test]
    fn list_read_and_search() {
        let (_t, root, _) = setup();
        let s = sandbox(&[&root], false);
        let l = run(&s, FileOp::List, json!({})).expect("list");
        assert!(l.contains("sub/\na.txt  (12 B, modified "), "{l}");
        assert!(l.contains(" UTC)"), "{l}");
        let l2 = run(&s, FileOp::List, json!({"path": "work", "depth": 2})).expect("list");
        assert!(l2.contains("  b.md"), "{l2}");
        let r = run(&s, FileOp::Read, json!({"path": "a.txt"})).expect("read");
        assert!(r.ends_with("hello\nworld\n"), "{r}");
        assert!(
            r.starts_with(&format!(
                "{} (12 B, 2 lines)\n",
                display_path(&fs::canonicalize(root.join("a.txt")).expect("real"))
            )),
            "{r}"
        );
        let r2 = run(&s, FileOp::Read, json!({"path": "a.txt", "start_line": 2})).expect("read");
        assert!(
            r2.contains("lines 2–2 of 2") && r2.ends_with("world\n"),
            "{r2}"
        );
        // Other names models use for the start work too (they re-read the top before).
        for key in ["start", "offset", "line", "from_line", "from"] {
            let r = run(&s, FileOp::Read, json!({"path": "a.txt", key: 2})).expect("read");
            assert_eq!(r, r2, "{key}");
        }
        let part = run(&s, FileOp::Read, json!({"path": "a.txt", "max_lines": 1})).expect("read");
        assert!(part.contains("start_line 2"), "{part}");
        assert!(run(&s, FileOp::Read, json!({"path": "sub"})).is_err());
        fs::write(root.join("bin.dat"), [0u8, 159, 146, 150]).expect("bin");
        assert!(
            run(&s, FileOp::Read, json!({"path": "bin.dat"}))
                .expect_err("binary")
                .contains("isn't a text file")
        );
        let f = run(&s, FileOp::Search, json!({"text": "FIND ME"})).expect("search");
        assert!(f.contains("b.md:2: find me here"), "{f}");
        let f2 = run(&s, FileOp::Search, json!({"name": "*.md"})).expect("search");
        assert!(f2.starts_with("1 match") && f2.contains("b.md"), "{f2}");
        assert!(run(&s, FileOp::Search, json!({})).is_err());
    }

    #[test]
    fn search_inside_one_file() {
        let (_t, root, _) = setup();
        fs::write(root.join("log.txt"), "ok\nERROR one\nok\nerror two\n").expect("log");
        let s = sandbox(&[&root], false);
        let f = run(
            &s,
            FileOp::Search,
            json!({"path": "log.txt", "text": "error"}),
        )
        .expect("search");
        assert!(f.starts_with("2 matches"), "{f}");
        assert!(
            f.contains("log.txt:2: ERROR one") && f.contains("log.txt:4: error two"),
            "{f}"
        );
        assert!(!f.contains("b.md"), "only that file: {f}");
        let none = run(
            &s,
            FileOp::Search,
            json!({"path": "log.txt", "text": "absent"}),
        )
        .expect("search");
        assert!(none.starts_with("Nothing found"), "{none}");
        // A name filter that doesn't fit the file finds nothing; one that fits finds it.
        let n = run(
            &s,
            FileOp::Search,
            json!({"path": "log.txt", "name": "*.md"}),
        )
        .expect("search");
        assert!(n.starts_with("Nothing found"), "{n}");
        let n2 = run(
            &s,
            FileOp::Search,
            json!({"path": "log.txt", "name": "*.txt"}),
        )
        .expect("search");
        assert!(n2.starts_with("1 match") && n2.contains("log.txt"), "{n2}");
    }

    #[test]
    fn search_by_several_names_with_sizes_dates_and_sorting() {
        let (_t, root, _) = setup();
        fs::create_dir_all(root.join("art/old")).expect("dir");
        fs::write(root.join("art/ship.blend"), vec![1u8; 3_000]).expect("write");
        fs::write(root.join("art/old/ship.blend1"), vec![1u8; 10]).expect("write");
        fs::write(root.join("art/tree.FBX"), vec![1u8; 500]).expect("write");
        fs::write(root.join("art/notes.txt"), "x").expect("write");
        let s = sandbox(&[&root], false);
        // Comma-separated patterns, any letter case, and the same as a list.
        let f = run(
            &s,
            FileOp::Search,
            json!({"path": "art", "name": "*.blend, *.blend1;*.fbx", "sort": "largest"}),
        )
        .expect("search");
        assert!(f.starts_with("3 matches"), "{f}");
        assert!(!f.contains("notes.txt"), "{f}");
        let order: Vec<&str> = f.lines().skip(1).collect();
        assert!(
            order[0].contains("ship.blend  (2.9 KB, 1 line, modified "),
            "{f}"
        );
        assert!(order[1].contains("tree.FBX  (500 B"), "{f}");
        assert!(order[2].contains("ship.blend1  (10 B"), "{f}");
        assert!(order[0].ends_with(" UTC)"), "{f}");
        let list = run(
            &s,
            FileOp::Search,
            json!({"path": "art", "name": ["*.blend", "*.blend1", "*.fbx"], "sort": "smallest"}),
        )
        .expect("search");
        assert!(
            list.lines()
                .nth(1)
                .is_some_and(|l| l.contains("ship.blend1")),
            "{list}"
        );
        let bad = run(
            &s,
            FileOp::Search,
            json!({"name": "*.blend", "sort": "colour"}),
        );
        assert!(bad.expect_err("sort").contains("can't sort"));
    }

    #[test]
    fn utc_minute_formats_dates() {
        assert_eq!(utc_minute(UNIX_EPOCH), "1970-01-01 00:00 UTC");
        let t = UNIX_EPOCH + std::time::Duration::from_secs(1_798_143_420);
        assert_eq!(utc_minute(t), "2026-12-24 20:17 UTC");
        let leap = UNIX_EPOCH + std::time::Duration::from_secs(951_782_400);
        assert_eq!(utc_minute(leap), "2000-02-29 00:00 UTC");
    }

    #[test]
    fn search_says_when_matches_were_left_out() {
        let (_t, root, _) = setup();
        let lines = |n: usize| (0..n).map(|i| format!("hit {i}\n")).collect::<String>();
        let s = sandbox(&[&root], false);
        // Exactly the limit, in the last (only) file searched: complete, so no note.
        fs::write(root.join("full.txt"), lines(MAX_SEARCH_MATCHES)).expect("write");
        let f = run(
            &s,
            FileOp::Search,
            json!({"path": "full.txt", "text": "hit"}),
        )
        .expect("search");
        assert!(
            f.starts_with(&format!("{MAX_SEARCH_MATCHES} matches")),
            "{f}"
        );
        assert!(!f.contains("stopped early"), "{f}");
        // One more than the limit in a single file: the note says some were left out.
        fs::write(root.join("full.txt"), lines(MAX_SEARCH_MATCHES + 1)).expect("write");
        let f = run(
            &s,
            FileOp::Search,
            json!({"path": "full.txt", "text": "hit"}),
        )
        .expect("search");
        assert!(
            f.starts_with(&format!("{MAX_SEARCH_MATCHES} matches")),
            "{f}"
        );
        assert!(f.contains("more matches than the 200 shown"), "{f}");
        // The same when the overflow is in the last file of a folder walk.
        let f = run(&s, FileOp::Search, json!({"text": "hit"})).expect("search");
        assert!(f.contains("stopped early"), "{f}");
        // Names: the limit exactly is complete, one more is cut.
        fs::create_dir(root.join("many")).expect("dir");
        for i in 0..MAX_SEARCH_MATCHES {
            fs::write(root.join(format!("many/f{i:03}.log")), "").expect("write");
        }
        let f = run(&s, FileOp::Search, json!({"path": "many", "name": "*.log"})).expect("search");
        assert!(!f.contains("not shown"), "{f}");
        fs::write(root.join("many/zz.log"), "").expect("write");
        let f = run(&s, FileOp::Search, json!({"path": "many", "name": "*.log"})).expect("search");
        assert!(f.contains("1 more matching file is not shown"), "{f}");
        // The tool description promises 200.
        assert_eq!(MAX_SEARCH_MATCHES, 200);
    }

    #[test]
    fn write_edit_and_move() {
        let (_t, root, _) = setup();
        let s = sandbox(&[&root], false);
        let w = run(
            &s,
            FileOp::Write,
            json!({"path": "out/summary.md", "content": "Hi"}),
        )
        .expect("write");
        assert!(w.starts_with("Created"), "{w}");
        assert_eq!(
            fs::read_to_string(root.join("out/summary.md")).expect("read"),
            "Hi"
        );
        let w2 = run(
            &s,
            FileOp::Write,
            json!({"path": "out/summary.md", "content": "Hej"}),
        )
        .expect("write");
        assert!(w2.starts_with("Replaced"));
        run(
            &s,
            FileOp::Edit,
            json!({"path": "a.txt", "old_str": "world", "new_str": "there"}),
        )
        .expect("edit");
        assert_eq!(
            fs::read_to_string(root.join("a.txt")).expect("read"),
            "hello\nthere\n"
        );
        assert!(
            run(
                &s,
                FileOp::Edit,
                json!({"path": "a.txt", "old_str": "nope", "new_str": "x"})
            )
            .is_err()
        );
        // Into a new folder, then into an existing folder (keeps the name).
        run(
            &s,
            FileOp::Move,
            json!({"from": "a.txt", "to": "Text/a.txt"}),
        )
        .expect("move");
        assert!(root.join("Text/a.txt").exists() && !root.join("a.txt").exists());
        run(&s, FileOp::Move, json!({"from": "sub/b.md", "to": "Text"})).expect("move");
        assert!(root.join("Text/b.md").exists());
        // Never overwrites, and never moves a folder into itself or the grant itself.
        fs::write(root.join("c.txt"), "c").expect("write");
        assert!(
            run(
                &s,
                FileOp::Move,
                json!({"from": "c.txt", "to": "Text/a.txt"})
            )
            .is_err()
        );
        assert!(
            run(
                &s,
                FileOp::Move,
                json!({"from": "Text", "to": "Text/inner"})
            )
            .is_err()
        );
        let whole = root.to_string_lossy().into_owned();
        assert!(run(&s, FileOp::Move, json!({"from": whole, "to": "x"})).is_err());
        assert!(run(&s, FileOp::Write, json!({"path": "", "content": "x"})).is_err());
    }

    #[test]
    fn delete_moves_to_to_delete_unless_allowed() {
        let (_t, root, _) = setup();
        let s = sandbox(&[&root], false);
        let d = run(&s, FileOp::Delete, json!({"path": "a.txt"})).expect("delete");
        assert!(d.contains(TO_DELETE_DIR), "{d}");
        assert!(!root.join("a.txt").exists());
        assert!(root.join(TO_DELETE_DIR).join("a.txt").exists());
        // A second file of the same name gets a new name in the bin.
        fs::write(root.join("a.txt"), "again").expect("write");
        run(&s, FileOp::Delete, json!({"path": "a.txt"})).expect("delete");
        assert!(root.join(TO_DELETE_DIR).join("a (2).txt").exists());
        run(&s, FileOp::Delete, json!({"path": "sub/b.md"})).expect("delete");
        assert!(root.join(TO_DELETE_DIR).join("sub/b.md").exists());
        assert!(run(&s, FileOp::Delete, json!({"path": "_to_delete/a.txt"})).is_err());
        assert!(
            run(&s, FileOp::Delete, json!({"path": ""})).is_err(),
            "not the grant itself"
        );

        let s = sandbox(&[&root], true);
        run(&s, FileOp::Delete, json!({"path": TO_DELETE_DIR})).expect("delete");
        assert!(!root.join(TO_DELETE_DIR).exists());
    }

    #[test]
    fn edit_file_applies_several_edits_and_leaves_the_rest_alone() {
        let (_t, root, _) = setup();
        let s = sandbox(&[&root], false);
        let css = ".title {\r\n  color: red;\r\n}\r\n.body {\r\n  margin: 0;  \r\n}\r\n";
        fs::write(root.join("style.css"), css).expect("write");
        // Edits quoted with LF and without the trailing spaces still match.
        let out = run(
            &s,
            FileOp::Edit,
            json!({"path": "style.css", "edits": [
                {"old_str": ".title {\n  color: red;", "new_str": ".title {\n  color: navy;"},
                {"old_str": "  margin: 0;\n}", "new_str": "  margin: 4px;\n}"}
            ]}),
        )
        .expect("edit");
        assert!(
            out.contains("2 edits applied: lines 1–2, lines 5–6."),
            "{out}"
        );
        assert!(out.contains("    2    color: navy;"), "{out}");
        assert_eq!(
            fs::read_to_string(root.join("style.css")).expect("read"),
            ".title {\r\n  color: navy;\r\n}\r\n.body {\r\n  margin: 4px;\r\n}\r\n"
        );
        // A misquoted edit changes nothing and quotes the closest line.
        let err = run(
            &s,
            FileOp::Edit,
            json!({"path": "style.css", "edits": [
                {"old_str": "color: navy;", "new_str": "color: teal;"},
                {"old_str": "  margn: 4px;", "new_str": "  margin: 8px;"}
            ]}),
        )
        .expect_err("misquoted");
        assert!(
            err.starts_with("Edit 2 of 2: old_str wasn't found."),
            "{err}"
        );
        assert!(err.contains("margin: 4px;"), "{err}");
        assert!(err.contains("wasn't changed"), "{err}");
        assert!(
            fs::read_to_string(root.join("style.css"))
                .expect("read")
                .contains("navy")
        );
        // The old single-edit form still works.
        run(
            &s,
            FileOp::Edit,
            json!({"path": "style.css", "old_str": "navy", "new_str": "teal"}),
        )
        .expect("single");
        assert!(
            fs::read_to_string(root.join("style.css"))
                .expect("read")
                .contains("teal")
        );
    }

    #[test]
    fn several_folders() {
        let (t, root, _) = setup();
        let other = t.path().join("Photos");
        fs::create_dir_all(&other).expect("mkdir");
        fs::write(other.join("p.jpg"), "jpg").expect("write");
        let s = sandbox(&[&root, &other], false);
        assert_eq!(s.root_paths().len(), 2);
        assert!(
            s.resolve("Photos/p.jpg")
                .expect("by name")
                .ends_with("p.jpg")
        );
        // Moving between shared folders works.
        run(
            &s,
            FileOp::Move,
            json!({"from": "Photos/p.jpg", "to": "sub"}),
        )
        .expect("move");
        assert!(root.join("sub/p.jpg").exists());
    }

    #[test]
    fn wildcards_and_sizes() {
        assert!(wildcard("*.pdf", "report.pdf"));
        assert!(!wildcard("*.pdf", "report.pdf.txt"));
        assert!(wildcard("img_??.png", "img_01.png"));
        assert!(wildcard("*", ""));
        assert_eq!(human_size(1536), "1.5 KB");
        assert_eq!(display_path(Path::new(r"\\?\C:\a")), r"C:\a");
        assert_eq!(
            display_path(Path::new(r"\\?\UNC\srv\share")),
            r"\\srv\share"
        );
    }

    #[test]
    fn labels_for_the_log() {
        assert_eq!(
            file_label(FileOp::Move, &json!({"from": "a", "to": "b"})).as_deref(),
            Some("a → b")
        );
        assert_eq!(file_label(FileOp::List, &json!({})).as_deref(), Some("."));
        assert_eq!(
            file_label(FileOp::Search, &json!({"name": "*.md"})).as_deref(),
            Some("*.md")
        );
    }

    #[test]
    fn line_counts_tails_and_regex() {
        let (_t, root, _) = setup();
        let s = sandbox(&[&root], false);
        let text: String = (1..=10)
            .map(|i| format!("## line {i}\nbody {i}\n"))
            .collect();
        fs::write(root.join("notes.md"), &text).expect("write");
        fs::write(root.join("one.txt"), "no newline at the end").expect("write");
        // The line count, also when the whole file fits; max_lines 1 is a cheap way to it.
        let one = run(&s, FileOp::Read, json!({"path": "one.txt"})).expect("read");
        assert!(one.contains("(21 B, 1 line)\n"), "{one}");
        let head = run(
            &s,
            FileOp::Read,
            json!({"path": "notes.md", "max_lines": 1}),
        )
        .expect("read");
        assert!(head.contains("lines 1–1 of 20"), "{head}");
        // tail: the last lines.
        let tail = run(&s, FileOp::Read, json!({"path": "notes.md", "tail": 3})).expect("read");
        assert!(tail.contains("lines 18–20 of 20"), "{tail}");
        assert!(tail.ends_with("body 9\n## line 10\nbody 10\n"), "{tail}");
        let all = run(&s, FileOp::Read, json!({"path": "notes.md", "tail": 99})).expect("read");
        assert!(
            all.contains("20 lines)") && all.ends_with("body 10\n"),
            "{all}"
        );
        // A regex search: anchors and alternatives, ignoring case.
        let f = run(
            &s,
            FileOp::Search,
            json!({"path": "notes.md", "text": "^## LINE (3|7)$", "regex": true}),
        )
        .expect("search");
        assert!(f.starts_with("2 matches"), "{f}");
        assert!(
            f.contains("notes.md:5: ## line 3") && f.contains("notes.md:13: ## line 7"),
            "{f}"
        );
        // Without regex the text is plain: nothing matches the pattern's characters.
        let plain = run(
            &s,
            FileOp::Search,
            json!({"path": "notes.md", "text": "^## line"}),
        )
        .expect("search");
        assert!(plain.starts_with("Nothing found"), "{plain}");
        let bad = run(&s, FileOp::Search, json!({"text": "(oops", "regex": true}));
        assert!(bad.expect_err("bad").contains("isn't a regular expression"));
        // A name search lists line counts for text files only.
        fs::write(root.join("bin.dat"), [0u8, 1, 2, 10]).expect("bin");
        let list = run(&s, FileOp::Search, json!({"name": "*.md, *.dat"})).expect("search");
        assert!(
            list.contains("notes.md  (") && list.contains(", 20 lines, modified "),
            "{list}"
        );
        let bin_line = list
            .lines()
            .find(|l| l.contains("bin.dat"))
            .expect("bin listed");
        assert!(!bin_line.contains("line"), "{bin_line}");
    }

    #[test]
    fn gltf_models_are_summed_up_by_read_file() {
        let (_t, root, _) = setup();
        fs::write(
            root.join("hero.glb"),
            super::super::gltf::tests::sample_glb(),
        )
        .expect("write");
        let s = sandbox(&[&root], false);
        assert_eq!(
            s.read_image(&json!({"path": "hero.glb"})).expect("ok"),
            None
        );
        let r = run(&s, FileOp::Read, json!({"path": "hero.glb"})).expect("read");
        assert!(
            r.contains("hero.glb (") && r.contains("), a glTF model.\n\nglTF 2.0"),
            "{r}"
        );
        assert!(r.contains("skin 0 “Rig”: 2 joints"), "{r}");
        let raw = run(
            &s,
            FileOp::Read,
            json!({"path": "hero.glb", "raw": true, "max_lines": 3}),
        )
        .expect("raw");
        assert!(raw.contains("the model's JSON, lines 1–3 of "), "{raw}");
        assert!(raw.contains("start_line 4"), "{raw}");
    }

    #[test]
    fn images_give_their_size_and_close_ups() {
        let (_t, root, _) = setup();
        let mut img = image::RgbImage::new(40, 20);
        for (x, _, px) in img.enumerate_pixels_mut() {
            *px = if x < 20 {
                image::Rgb([255, 0, 0])
            } else {
                image::Rgb([0, 0, 255])
            };
        }
        img.save(root.join("shot.png")).expect("png");
        let s = sandbox(&[&root], false);
        let whole = s
            .read_image(&json!({"path": "shot.png"}))
            .expect("ok")
            .expect("image");
        assert_eq!(whole.note.as_deref(), Some("40×20 px"));
        let close = s
            .read_image(&json!({"path": "shot.png", "region": [20, 0, 30, 10], "scale": 2}))
            .expect("ok")
            .expect("image");
        assert_eq!(close.media_type, "image/png");
        assert_eq!(
            close.note.as_deref(),
            Some("region 20,0–30,10 of 40×20 px, ×2, shown at 20×20 px")
        );
        let out = image::load_from_memory(&close.bytes)
            .expect("decodes")
            .to_rgb8();
        assert_eq!(out.dimensions(), (20, 20));
        assert_eq!(out.get_pixel(10, 10), &image::Rgb([0, 0, 255]));
        // Scale alone enlarges the whole picture.
        let big = s
            .read_image(&json!({"path": "shot.png", "scale": 1.5}))
            .expect("ok")
            .expect("image");
        assert!(
            big.note
                .as_deref()
                .is_some_and(|n| n.ends_with("shown at 60×30 px")),
            "{big:?}"
        );
        for (bad, why) in [
            (
                json!({"path": "shot.png", "region": [0, 0, 50, 10]}),
                "region",
            ),
            (
                json!({"path": "shot.png", "region": [10, 0, 5, 10]}),
                "region",
            ),
            (json!({"path": "shot.png", "region": [0, 0, 5]}), "region"),
            (json!({"path": "shot.png", "scale": 5}), "scale"),
            (json!({"path": "shot.png", "scale": 0.5}), "scale"),
        ] {
            let e = s.read_image(&bad).expect_err(why);
            assert!(e.contains(why), "{e}");
        }
    }

    #[test]
    fn copy_files_and_folders_without_overwriting() {
        let (_t, root, outside) = setup();
        let s = sandbox(&[&root], false);
        let real = fs::canonicalize(&root).expect("real");
        let c = run(
            &s,
            FileOp::Copy,
            json!({"from": "a.txt", "to": "backup/a.txt"}),
        )
        .expect("copy");
        assert!(c.starts_with("Copied ") && c.ends_with("(12 B)."), "{c}");
        assert_eq!(
            fs::read_to_string(real.join("backup/a.txt")).expect("copied"),
            "hello\nworld\n"
        );
        assert!(real.join("a.txt").exists(), "the original stays");
        // Into an existing folder keeps the name; never over an existing file.
        run(
            &s,
            FileOp::Copy,
            json!({"from": "sub/b.md", "to": "backup"}),
        )
        .expect("into");
        assert!(real.join("backup/b.md").exists());
        let again = run(
            &s,
            FileOp::Copy,
            json!({"from": "a.txt", "to": "backup/a.txt"}),
        );
        assert!(again.expect_err("exists").contains("already exists"));
        // A whole folder.
        let d = run(&s, FileOp::Copy, json!({"from": "sub", "to": "sub-copy"})).expect("folder");
        assert!(d.contains("(1 file, "), "{d}");
        assert!(real.join("sub-copy/b.md").exists());
        let into_itself = run(&s, FileOp::Copy, json!({"from": "sub", "to": "sub/inner"}));
        assert!(into_itself.expect_err("itself").contains("into itself"));
        // Nothing to or from outside the grant.
        let out_to = run(
            &s,
            FileOp::Copy,
            json!({"from": "a.txt", "to": outside.join("a.txt").to_string_lossy()}),
        );
        assert!(out_to.expect_err("outside").contains("outside"));
        assert!(!outside.join("a.txt").exists());
        let out_from = run(
            &s,
            FileOp::Copy,
            json!({"from": outside.join("key.txt").to_string_lossy(), "to": "key.txt"}),
        );
        assert!(out_from.expect_err("outside").contains("outside"));
        assert_eq!(
            file_label(FileOp::Copy, &json!({"from": "a", "to": "b"})).as_deref(),
            Some("a → b")
        );
        assert!(!FileOp::Copy.read_only());
        let e = file_entry(FileOp::Copy, false);
        assert_eq!(e.api_name, "copy_file");
        assert!(!e.destructive);
    }
}
