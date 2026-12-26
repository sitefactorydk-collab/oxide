//! The Utility Apps that ship with Oxide (`utility-apps/<id>/` in the repository, compiled
//! into the binary). They are read-only; Clone makes an editable copy.
//!
//! What several apps share is kept once, in `utility-apps/_shared/`, and is part of each app that
//! uses it, beside its own files: an app is complete in the frame, as a clone and as an export.

use oxide_core::{APP_MANIFEST, AppFile, AppManifest, UtilityApp};

/// Files as `(path in the app, text)`.
type Files = &'static [(&'static str, &'static str)];

/// One built-in app: its id and files.
pub struct Builtin {
    pub id: &'static str,
    own: Files,
    shared: Files,
}

/// Files of `utility-apps/<folder>/`.
macro_rules! files {
    ($folder:literal: $($file:literal),+ $(,)?) => {
        &[$(($file, include_str!(concat!("../../../../utility-apps/", $folder, "/", $file)))),+]
    };
}

/// An app with files of its own, and maybe shared ones (`"id" + SHARED: …`).
macro_rules! app {
    ($id:literal: $($file:literal),+ $(,)?) => {
        Builtin { id: $id, own: files!($id: $($file),+), shared: &[] }
    };
    ($id:literal + $shared:ident: $($file:literal),+ $(,)?) => {
        Builtin { id: $id, own: files!($id: $($file),+), shared: $shared }
    };
}

/// Finds characters of a language that a text shouldn't have.
const SCRIPTS: Files = files!("_shared": "scripts.ts");

/// The workbench of the apps that make plugins.
const WORKBENCH: Files = files!("_shared":
    "workbench/AiPanel.tsx",
    "workbench/Browser.tsx",
    "workbench/Compare.tsx",
    "workbench/Dialogs.tsx",
    "workbench/FileTree.tsx",
    "workbench/Shots.tsx",
    "workbench/Steps.tsx",
    "workbench/Workbench.tsx",
    "workbench/checkpoints.ts",
    "workbench/diff.ts",
    "workbench/disk.ts",
    "workbench/index.ts",
    "workbench/log.ts",
    "workbench/php.ts",
    "workbench/plan.ts",
    "workbench/sha256.ts",
    "workbench/text.ts",
    "workbench/types.ts",
    "workbench/undo.ts",
    "workbench/versions.ts",
);

static APPS: &[Builtin] = &[
    app!("ai-meta-tag-generator": "oxide-app.json", "App.tsx", "Preview.tsx", "page.ts", "tags.ts"),
    app!("readability-tone-analyzer":
        "oxide-app.json", "App.tsx", "Marked.tsx", "pieces.ts", "report.ts", "source.ts", "text.ts"),
    app!("ai-html-table-from-image": "oxide-app.json", "App.tsx", "Grid.tsx", "Picture.tsx", "table.ts"),
    app!("ai-svg-creator": "oxide-app.json", "App.tsx", "prompts.ts", "svg.ts"),
    app!("multi-purpose-ai-translator" + SCRIPTS:
        "oxide-app.json", "App.tsx", "Dialogs.tsx", "Passages.tsx", "doc.ts", "engine.ts",
        "languages.ts", "rtf.ts", "styles.ts"),
    app!("ai-plugin-creator" + WORKBENCH:
        "oxide-app.json", "App.tsx", "common.ts", "drupal-classes.ts", "drupal.ts",
        "joomla-classes.ts", "joomla.ts", "known.ts", "wordpress.ts"),
    app!("llms-txt-generator" + SCRIPTS: "oxide-app.json", "App.tsx", "Review.tsx", "site.ts", "sort.ts"),
    app!("sp-page-builder-addon-creator" + WORKBENCH: "oxide-app.json", "App.tsx"),
    app!("elementor-widget-creator" + WORKBENCH: "oxide-app.json", "App.tsx"),
];

pub fn all() -> &'static [Builtin] {
    APPS
}

pub fn find(id: &str) -> Option<&'static Builtin> {
    APPS.iter().find(|b| b.id == id)
}

impl Builtin {
    /// Every file of the app, the shared ones included.
    pub fn files(&self) -> impl Iterator<Item = (&'static str, &'static str)> {
        self.own.iter().chain(self.shared).copied()
    }

    pub fn manifest(&self) -> Result<AppManifest, String> {
        let raw = self
            .files()
            .find(|(p, _)| *p == APP_MANIFEST)
            .map(|(_, t)| t)
            .ok_or_else(|| format!("{APP_MANIFEST} is missing"))?;
        let m: AppManifest =
            serde_json::from_str(raw).map_err(|e| format!("{APP_MANIFEST} isn't valid: {e}"))?;
        m.validate()?;
        Ok(m)
    }

    pub fn app(&self) -> Result<UtilityApp, String> {
        Ok(UtilityApp {
            manifest: self.manifest()?,
            builtin: true,
            folder: None,
            problem: None,
        })
    }

    pub fn text_files(&self) -> Vec<AppFile> {
        self.files()
            .map(|(p, t)| AppFile {
                path: p.to_owned(),
                content: t.to_owned(),
            })
            .collect()
    }

    pub fn raw_files(&self) -> Vec<(String, Vec<u8>)> {
        self.files()
            .map(|(p, t)| (p.to_owned(), t.as_bytes().to_vec()))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    /// The files under a folder, as `a/b.ts`.
    fn on_disk(root: &Path, at: &str, out: &mut Vec<String>) {
        for e in std::fs::read_dir(root.join(at)).expect("the folder is there") {
            let e = e.expect("an entry");
            let name = e.file_name().into_string().expect("a name");
            let path = if at.is_empty() {
                name
            } else {
                format!("{at}/{name}")
            };
            if e.path().is_dir() {
                on_disk(root, &path, out);
            } else {
                out.push(path);
            }
        }
    }

    /// A new file that isn't listed above would be missing from the app in Oxide only.
    #[test]
    fn every_file_is_listed_and_every_import_is_there() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../utility-apps");
        let mut shared = Vec::new();
        on_disk(&root.join("_shared"), "", &mut shared);
        shared.sort();
        let mut listed: Vec<_> = [SCRIPTS, WORKBENCH]
            .concat()
            .iter()
            .map(|(p, _)| (*p).to_owned())
            .collect();
        listed.sort();
        assert_eq!(listed, shared);

        for b in all() {
            let mut own = Vec::new();
            on_disk(&root.join(b.id), "", &mut own);
            own.sort();
            let mut listed: Vec<_> = b.own.iter().map(|(p, _)| (*p).to_owned()).collect();
            listed.sort();
            assert_eq!(listed, own, "{}", b.id);

            // No name twice, also where upper and lower case are the same.
            let mut names: Vec<_> = b.files().map(|(p, _)| p.to_lowercase()).collect();
            let all = names.len();
            names.sort();
            names.dedup();
            assert_eq!(names.len(), all, "{}", b.id);

            for (path, text) in b.files() {
                let dir = path.rsplit_once('/').map_or("", |(d, _)| d);
                for spec in text
                    .split("from \"./")
                    .skip(1)
                    .filter_map(|x| x.split('"').next())
                {
                    let target = if dir.is_empty() {
                        spec.to_owned()
                    } else {
                        format!("{dir}/{spec}")
                    };
                    let found = ["", ".ts", ".tsx", "/index.ts"]
                        .iter()
                        .any(|end| b.files().any(|(p, _)| p == format!("{target}{end}")));
                    assert!(found, "{}/{path} imports ./{spec}", b.id);
                }
            }
        }
    }

    #[test]
    fn built_in_apps_are_valid() {
        assert_eq!(all().len(), 9);
        for b in all() {
            let m = b.manifest().unwrap_or_else(|e| panic!("{}: {e}", b.id));
            assert_eq!(m.id, b.id);
            assert!(
                b.files().any(|(p, _)| p == m.entry),
                "{}: entry {} missing",
                b.id,
                m.entry
            );
            assert!(!m.capabilities.is_empty(), "{}", b.id);
            assert!(!m.description.is_empty(), "{}", b.id);
            // Apps import only what the frame provides.
            for (path, text) in b.files() {
                for part in text
                    .split(" from ")
                    .skip(1)
                    .chain(text.split("\nimport ").skip(1))
                {
                    let quoted = part.trim_start();
                    let Some(q) = quoted.chars().next().filter(|c| *c == '"' || *c == '\'') else {
                        continue;
                    };
                    let from = quoted[1..].split(q).next().unwrap_or("");
                    assert!(
                        from.starts_with('.')
                            || [
                                "react",
                                "oxide",
                                "oxide/ui",
                                "lucide-react",
                                "react-markdown",
                                "remark-gfm",
                                "jszip"
                            ]
                            .contains(&from),
                        "{}/{path}: imports {from}",
                        b.id
                    );
                }
            }
        }
    }
}
