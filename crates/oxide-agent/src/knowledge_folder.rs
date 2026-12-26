//! Adding a whole folder to a project's knowledge (Phase 54b): what is in it that a chat could
//! read, and one of its files at a time.

use std::fs;
use std::path::{Path, PathBuf};

use oxide_core::knowledge_folder::knowledge_path;
use oxide_core::{
    AttachmentKind, AttachmentLimits, AttachmentSource, FolderFile, FolderScan, LeftOut,
    LeftOutReason, SortedPaths,
};
use oxide_store::NewKnowledgeFile;

use crate::AgentError;
use crate::attachments::{AttachmentStore, readable_kind};
use crate::knowledge::read_knowledge_file;
use crate::tools::files::resolve_grant;

/// Most files a folder may offer: more than a project holds, so there is a choice.
pub const MAX_FOLDER_FILES: usize = 5_000;
/// Most entries looked at, so a huge folder says so instead of taking minutes.
const MAX_ENTRIES: usize = 100_000;
/// Bytes of a file that tell whether it is text.
const SNIFF_BYTES: u64 = 8_192;
const MAX_EXAMPLES: usize = 3;

/// Folders with what tools make or fetch. Hidden folders (`.git`, `.venv`) are left out too.
const TOOL_FOLDERS: &[&str] = &[
    "node_modules",
    "bower_components",
    "target",
    "dist",
    "build",
    "out",
    "obj",
    "__pycache__",
    "venv",
    "vendor",
    "coverage",
];
const LOCK_FILES: &[&str] = &[
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "cargo.lock",
    "composer.lock",
    "poetry.lock",
    "uv.lock",
    "gemfile.lock",
    "go.sum",
];
const KEY_ENDINGS: &[&str] = &[
    ".pem",
    ".key",
    ".pfx",
    ".p12",
    ".jks",
    ".keystore",
    ".kdbx",
    ".ppk",
    ".env",
];
const KEY_NAMES: &[&str] = &["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "credentials"];

/// Why a file isn't offered, from its name alone.
fn refused_name(name: &str) -> Option<LeftOutReason> {
    let low = name.to_lowercase();
    if KEY_NAMES.contains(&low.as_str())
        || KEY_ENDINGS.iter().any(|e| low.ends_with(e))
        || low.starts_with(".env")
    {
        return Some(LeftOutReason::Keys);
    }
    if low.starts_with('.') {
        return Some(LeftOutReason::Hidden);
    }
    if LOCK_FILES.contains(&low.as_str())
        || [".min.js", ".min.css", ".js.map", ".css.map"]
            .iter()
            .any(|e| low.ends_with(e))
    {
        return Some(LeftOutReason::Generated);
    }
    None
}

#[derive(Default)]
struct Scan {
    files: Vec<FolderFile>,
    left_out: Vec<LeftOut>,
    entries: usize,
}

impl Scan {
    fn leave(&mut self, reason: LeftOutReason, path: &str) {
        let found = self.left_out.iter().position(|l| l.reason == reason);
        let at = found.unwrap_or_else(|| {
            self.left_out.push(LeftOut {
                reason,
                count: 0,
                examples: Vec::new(),
            });
            self.left_out.len() - 1
        });
        let l = &mut self.left_out[at];
        l.count += 1;
        if l.examples.len() < MAX_EXAMPLES {
            l.examples.push(path.to_owned());
        }
    }

    /// Looks through `dir`; `path` is its place in the folder ("" for the folder itself).
    fn walk(
        &mut self,
        dir: &Path,
        path: &str,
        root: &str,
        limits: &AttachmentLimits,
    ) -> Result<(), String> {
        let Ok(entries) = fs::read_dir(dir) else {
            self.leave(LeftOutReason::Unreadable, path);
            return Ok(());
        };
        let mut entries: Vec<fs::DirEntry> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
        for e in entries {
            self.entries += 1;
            if self.entries > MAX_ENTRIES || self.files.len() >= MAX_FOLDER_FILES {
                return Err(format!(
                    "“{root}” holds too much to look through (over {MAX_FOLDER_FILES} files that \
                     could be added). Pick a folder inside it."
                ));
            }
            let name = e.file_name().to_string_lossy().into_owned();
            let here = if path.is_empty() {
                name.clone()
            } else {
                format!("{path}/{name}")
            };
            let Ok(kind) = e.file_type() else {
                self.leave(LeftOutReason::Unreadable, &here);
                continue;
            };
            if kind.is_symlink() {
                self.leave(LeftOutReason::Links, &here);
            } else if kind.is_dir() {
                if name.starts_with('.') || TOOL_FOLDERS.contains(&name.to_lowercase().as_str()) {
                    self.leave(LeftOutReason::Folders, &here);
                } else {
                    self.walk(&e.path(), &here, root, limits)?;
                }
            } else if let Some(reason) = refused_name(&name) {
                self.leave(reason, &here);
            } else {
                match look(&e.path(), &name, limits) {
                    // The name has to survive as it is, or the file couldn't be found again.
                    Ok(size)
                        if knowledge_path(&format!("{root}/{here}")).as_deref()
                            == Some(format!("{root}/{here}").as_str()) =>
                    {
                        self.files.push(FolderFile { path: here, size });
                    }
                    Ok(_) => self.leave(LeftOutReason::Unreadable, &here),
                    Err(reason) => self.leave(reason, &here),
                }
            }
        }
        Ok(())
    }
}

/// The size of a file that can be added.
fn look(path: &Path, name: &str, limits: &AttachmentLimits) -> Result<u32, LeftOutReason> {
    use std::io::Read;
    let unreadable = |_| LeftOutReason::Unreadable;
    let file = fs::File::open(path).map_err(unreadable)?;
    let size = file.metadata().map_err(unreadable)?.len();
    let mut head = Vec::new();
    file.take(SNIFF_BYTES)
        .read_to_end(&mut head)
        .map_err(unreadable)?;
    if head.is_empty() {
        return Err(LeftOutReason::NoText);
    }
    let max = match readable_kind(&head, name) {
        Some(AttachmentKind::Text) => limits.max_text_bytes,
        Some(AttachmentKind::Pdf) => limits.max_pdf_bytes,
        _ => return Err(LeftOutReason::NoText),
    };
    u32::try_from(size)
        .ok()
        .filter(|s| *s <= max)
        .ok_or(LeftOutReason::TooLarge)
}

fn folder_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .and_then(|n| knowledge_path(&n))
        .unwrap_or_else(|| "folder".to_owned())
}

/// What `path` holds that can be added, and what is left out. Reads the disk: run it on a
/// blocking thread.
pub fn scan_folder(path: &str, limits: &AttachmentLimits) -> Result<FolderScan, AgentError> {
    let path = resolve_grant(path).map_err(AgentError::Invalid)?;
    let dir = PathBuf::from(&path);
    let name = folder_name(&dir);
    let mut scan = Scan::default();
    scan.walk(&dir, "", &name, limits)
        .map_err(AgentError::Invalid)?;
    scan.left_out.sort_by_key(|l| l.reason);
    Ok(FolderScan {
        path,
        name,
        files: scan.files,
        left_out: scan.left_out,
    })
}

/// Reads one file of a folder; its name is "<folder>/<path>".
pub async fn read_folder_file(
    attachments: &AttachmentStore,
    folder: &str,
    path: &str,
) -> Result<NewKnowledgeFile, AgentError> {
    let inside = knowledge_path(path);
    let (folder, wanted) = (folder.to_owned(), path.to_owned());
    let found = tokio::task::spawn_blocking(move || {
        let root = fs::canonicalize(&folder).ok()?;
        let file = fs::canonicalize(root.join(&wanted)).ok()?;
        // `..` and links can't lead out of the folder.
        (file.starts_with(&root) && file.is_file()).then(|| (folder_name(&root), file))
    })
    .await
    .map_err(|e| AgentError::Invalid(e.to_string()))?;
    let (Some(inside), Some((root, file))) = (inside, found) else {
        return Err(AgentError::Invalid(format!(
            "“{path}” isn't in the folder any more."
        )));
    };
    let name = knowledge_path(&format!("{root}/{inside}"))
        .ok_or_else(|| AgentError::Invalid(format!("The name of “{path}” is too long.")))?;
    let source = AttachmentSource::Path {
        path: file.to_string_lossy().into_owned(),
    };
    Ok(NewKnowledgeFile {
        name,
        ..read_knowledge_file(attachments, source).await?
    })
}

/// Tells dropped folders from files. What isn't there counts as a file: adding it says why.
pub fn sort_paths(paths: Vec<String>) -> SortedPaths {
    let (folders, files) = paths.into_iter().partition(|p| Path::new(p).is_dir());
    SortedPaths { files, folders }
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxide_core::ATTACHMENT_LIMITS;

    fn write(root: &Path, path: &str, bytes: &[u8]) {
        let p = root.join(path);
        fs::create_dir_all(p.parent().expect("has a parent")).expect("folder");
        fs::write(p, bytes).expect("file");
    }

    #[test]
    fn a_folder_offers_its_readable_files_and_says_what_it_leaves_out() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path().join("Garden");
        write(&root, "README.md", b"# Garden\n");
        write(&root, "src/Plan.rs", b"fn plan() {}\n");
        write(&root, "src/deep/a b.txt", "blåbær".as_bytes());
        write(&root, "book.pdf", b"%PDF-1.7 and so on");
        write(&root, "photo.png", b"\x89PNG\r\n\x1a\n0000");
        write(&root, "tool.exe", b"MZ\0\0\0");
        write(&root, "empty.md", b"");
        write(&root, "node_modules/x/index.js", b"x");
        write(&root, ".git/config", b"x");
        write(&root, "target/a.txt", b"x");
        write(&root, ".gitignore", b"target\n");
        write(&root, ".env", b"SECRET=1");
        write(&root, "server.PEM", b"-----BEGIN");
        write(&root, "package-lock.json", b"{}");
        write(&root, "big.log", &vec![b'x'; 1024 * 1024 + 1]);

        let s = scan_folder(&root.to_string_lossy(), &ATTACHMENT_LIMITS).expect("scans");
        assert_eq!(s.name, "Garden");
        let files: Vec<&str> = s.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            files,
            ["book.pdf", "README.md", "src/deep/a b.txt", "src/Plan.rs"]
        );
        assert_eq!(s.files[1].size, 9);
        let left: Vec<(LeftOutReason, u32)> =
            s.left_out.iter().map(|l| (l.reason, l.count)).collect();
        use LeftOutReason::*;
        assert_eq!(
            left,
            [
                (Folders, 3),
                (Hidden, 1),
                (NoText, 3),
                (Generated, 1),
                (Keys, 2),
                (TooLarge, 1)
            ]
        );
        assert_eq!(s.left_out[0].examples, [".git", "node_modules", "target"]);
        assert!(
            scan_folder(
                &root.join("README.md").to_string_lossy(),
                &ATTACHMENT_LIMITS
            )
            .is_err()
        );
    }

    #[tokio::test]
    async fn files_are_named_after_their_folder_and_stay_inside_it() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let store = AttachmentStore::new(tmp.path().join("attachments"));
        let root = tmp.path().join("Garden");
        write(&root, "docs/plan.md", b"What to sow");
        write(tmp.path(), "outside.md", b"not yours");
        let folder = root.to_string_lossy().into_owned();
        let f = read_folder_file(&store, &folder, "docs/plan.md")
            .await
            .expect("reads");
        assert_eq!(
            (f.name.as_str(), f.text.as_str()),
            ("Garden/docs/plan.md", "What to sow")
        );
        for bad in ["../outside.md", "docs", "gone.md", ""] {
            assert!(
                read_folder_file(&store, &folder, bad).await.is_err(),
                "{bad}"
            );
        }
        let sorted = sort_paths(vec![folder.clone(), "gone.md".into()]);
        assert_eq!(
            (sorted.folders, sorted.files),
            (vec![folder], vec!["gone.md".to_owned()])
        );
    }

    #[cfg(unix)]
    #[test]
    fn links_are_not_followed() {
        let tmp = tempfile::tempdir().expect("tempdir");
        write(tmp.path(), "real/a.md", b"a");
        write(tmp.path(), "folder/b.md", b"b");
        std::os::unix::fs::symlink(tmp.path().join("real"), tmp.path().join("folder/link"))
            .expect("link");
        let folder = tmp.path().join("folder");
        let s = scan_folder(&folder.to_string_lossy(), &ATTACHMENT_LIMITS).expect("scans");
        assert_eq!(s.files.len(), 1);
        assert_eq!(s.left_out[0].reason, LeftOutReason::Links);
    }
}
