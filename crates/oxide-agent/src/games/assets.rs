//! The 3D models of a game (Phase 51b): what is in each `.glb` and `.gltf`, what looks wrong
//! about it, which ones the game names but doesn't have, and earlier versions of one from the
//! checkpoints.
//!
//! The Assets view asks again every few seconds, so what was read from a file is remembered
//! until its size or time changes.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use oxide_core::{
    GameAsset, GameAssetVersion, GameAssetWarning, GameAssetWarningKind, GameAssets, GameFile,
    GameMissingAsset,
};

use super::files::{relative, sandbox, scan};
use super::{Games, blocking, invalid};
use crate::error::AgentError;
use crate::tools::gltf::{self, Facts, is_gltf, trim};

/// The most models listed.
const MAX_ASSETS: usize = 500;
/// The largest code file read for the models it names.
const MAX_CODE: u64 = 2 * 1024 * 1024;
/// From here a model is called heavy.
const HEAVY_TRIANGLES: u64 = 50_000;
const HEAVY_BYTES: u64 = 10 * 1024 * 1024;
/// Models with a longest side outside this are probably not in metres.
const LARGEST: f64 = 100.0;
const SMALLEST: f64 = 0.02;
/// An origin this far from the lowest point counts as wrong: part of the height, and metres.
const ORIGIN_PART: f64 = 0.05;
const ORIGIN_METRES: f64 = 0.02;

/// What was read from one file, with the size and time it had.
#[derive(Clone)]
pub(super) struct Seen {
    size: u64,
    modified_at: i64,
    what: What,
}

#[derive(Clone)]
enum What {
    Model(Result<Facts, String>),
    Code(Code),
}

/// What a code file says about models.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Code {
    /// Names ending in `.glb` or `.gltf`, as written in quotes. One put together at run time
    /// (`${name}.glb`, `dir + ".glb"`) is left out and sets `built`.
    names: Vec<String>,
    built: bool,
    /// Every word in the file, only when `built`: a model's name may be anywhere.
    words: HashSet<String>,
}

fn is_code(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    !lower.starts_with("lib/")
        && [
            ".js", ".mjs", ".cjs", ".ts", ".jsx", ".tsx", ".html", ".htm", ".json",
        ]
        .iter()
        .any(|e| lower.ends_with(e))
}

/// The model names in a file's text. Lines that are only a comment don't count.
fn read_code(text: &str) -> Code {
    let mut out = Code::default();
    for line in text.lines() {
        let start = line.trim_start();
        if start.starts_with("//") || start.starts_with('*') || start.starts_with("/*") {
            continue;
        }
        let lower = line.to_ascii_lowercase();
        for ext in [".glb", ".gltf"] {
            let mut from = 0;
            while let Some(at) = lower.get(from..).and_then(|l| l.find(ext)) {
                let dot = from + at;
                let end = dot + ext.len();
                from = end;
                // Only at the end of a quoted name (`a.glb?v=2` too).
                if !lower[end..].starts_with(['"', '\'', '`', '?', '#']) {
                    continue;
                }
                let Some(open) = line[..dot].rfind(['"', '\'', '`']) else {
                    continue;
                };
                let name = &line[open + 1..end];
                let stem = name[..name.len() - ext.len()].rsplit('/').next();
                if name.contains("${") || stem.is_none_or(str::is_empty) {
                    out.built = true;
                } else if stem.is_some_and(|s| s.ends_with(char::is_whitespace)) {
                    // A sentence about .glb files.
                } else if !out.names.iter().any(|n| n == name) {
                    out.names.push(name.to_owned());
                }
            }
        }
    }
    if out.built {
        out.words = text
            .split(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '-')))
            .filter(|w| !w.is_empty())
            .map(str::to_ascii_lowercase)
            .collect();
    }
    out
}

/// Whether a name in the code can mean this file: pages, modules and loaders each start from
/// another folder, so the end of the path decides.
fn means(name: &str, path: &str) -> bool {
    let name = name.replace("%20", " ");
    let name = name.split(['?', '#']).next().unwrap_or("");
    let parts: Vec<&str> = name
        .split('/')
        .filter(|p| !p.is_empty() && *p != "." && *p != "..")
        .collect();
    let name = parts.join("/").to_lowercase();
    let path = path.to_lowercase();
    path == name || path.ends_with(&format!("/{name}"))
}

fn stem(path: &str) -> String {
    let file = path.rsplit('/').next().unwrap_or(path);
    file.rsplit_once('.')
        .map_or(file, |(s, _)| s)
        .to_ascii_lowercase()
}

/// What looks wrong about a model by itself.
fn warnings(facts: &Facts, size: u64) -> Vec<GameAssetWarning> {
    let mut out = Vec::new();
    let mut say = |kind, text: String| out.push(GameAssetWarning { kind, text });
    if facts.triangles > HEAVY_TRIANGLES || size > HEAVY_BYTES {
        say(
            GameAssetWarningKind::Heavy,
            format!(
                "Heavy: {} triangles, {}. Props usually need 100 to 1,000 triangles, characters \
                 1,000 to 5,000.",
                facts.triangles,
                crate::attachments::format_bytes(size)
            ),
        );
    }
    let Some((low, high)) = facts.bounds else {
        return out;
    };
    let dims: Vec<f64> = (0..3).map(|i| high[i] - low[i]).collect();
    let longest = dims.iter().copied().fold(0.0, f64::max);
    if !(SMALLEST..=LARGEST).contains(&longest) {
        say(
            GameAssetWarningKind::Size,
            format!(
                "It is {} m at its longest. One unit is one metre: check its scale in Blender.",
                trim(longest)
            ),
        );
    }
    let off = low[1];
    if off.abs() > ORIGIN_METRES && off.abs() > dims[1] * ORIGIN_PART {
        say(
            GameAssetWarningKind::Origin,
            if off < 0.0 {
                format!(
                    "Its origin is {} m above its lowest point, so it sinks into the ground it is \
                     placed on.",
                    trim(-off)
                )
            } else {
                format!(
                    "Its origin is {} m below its lowest point, so it floats above the ground it \
                     is placed on.",
                    trim(off)
                )
            },
        );
    }
    out
}

/// Reads a file again only when it changed.
fn read(root: &Path, f: &GameFile, seen: &mut HashMap<String, Seen>) -> What {
    if let Some(s) = seen.get(&f.path)
        && s.size == f.size
        && s.modified_at == f.modified_at
    {
        return s.what.clone();
    }
    let full = root.join(&f.path);
    let what = if is_gltf(Path::new(&f.path)) {
        What::Model(gltf::gltf_json(&full).and_then(|j| gltf::facts(&j)))
    } else {
        What::Code(
            std::fs::read(&full)
                .map(|b| read_code(&String::from_utf8_lossy(&b)))
                .unwrap_or_default(),
        )
    };
    seen.insert(
        f.path.clone(),
        Seen {
            size: f.size,
            modified_at: f.modified_at,
            what: what.clone(),
        },
    );
    what
}

fn list(folder: &str, seen: &mut HashMap<String, Seen>) -> Result<GameAssets, String> {
    let root = Path::new(folder);
    let files = scan(root)?;
    let there: HashSet<&str> = files.iter().map(|f| f.path.as_str()).collect();
    seen.retain(|p, _| there.contains(p.as_str()));

    // What the game names, and where.
    let mut named: Vec<(String, String)> = Vec::new();
    let mut words: HashSet<String> = HashSet::new();
    let mut built = false;
    for f in files
        .iter()
        .filter(|f| is_code(&f.path) && f.size <= MAX_CODE)
    {
        if let What::Code(c) = read(root, f, seen) {
            named.extend(c.names.into_iter().map(|n| (n, f.path.clone())));
            if c.built {
                built = true;
            }
            words.extend(c.words);
        }
    }
    let models: Vec<&GameFile> = files
        .iter()
        .filter(|f| is_gltf(Path::new(&f.path)))
        .collect();
    let mut missing: Vec<GameMissingAsset> = Vec::new();
    for (name, used_in) in &named {
        let outside = name.contains("://") || name.starts_with("data:") || name.starts_with("//");
        if outside
            || models.iter().any(|m| means(name, &m.path))
            || missing.iter().any(|m| m.name == *name)
        {
            continue;
        }
        missing.push(GameMissingAsset {
            name: name.clone(),
            used_in: used_in.clone(),
        });
    }
    let more = models.len() > MAX_ASSETS;
    let assets = models
        .into_iter()
        .take(MAX_ASSETS)
        .map(|f| {
            let facts = match read(root, f, seen) {
                What::Model(m) => m,
                What::Code(_) => Err("It can't be read.".into()),
            };
            let mut asset = GameAsset {
                path: f.path.clone(),
                size: f.size,
                modified_at: f.modified_at,
                triangles: 0,
                low: None,
                dimensions: None,
                animations: Vec::new(),
                warnings: Vec::new(),
            };
            match facts {
                Ok(facts) => {
                    asset.triangles = u32::try_from(facts.triangles).unwrap_or(u32::MAX);
                    asset.low = facts.bounds.map(|(lo, _)| lo);
                    asset.dimensions = facts
                        .bounds
                        .map(|(lo, hi)| [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]);
                    asset.warnings = warnings(&facts, f.size);
                    asset.animations = facts.animations;
                }
                Err(e) => asset.warnings.push(GameAssetWarning {
                    kind: GameAssetWarningKind::Broken,
                    text: e,
                }),
            }
            let used = named.iter().any(|(n, _)| means(n, &f.path))
                || (built && words.contains(&stem(&f.path)));
            if !used {
                asset.warnings.push(GameAssetWarning {
                    kind: GameAssetWarningKind::Unused,
                    text: "Not used: nothing in the game's code or scenes names it.".into(),
                });
            }
            asset
        })
        .collect();
    Ok(GameAssets {
        assets,
        missing,
        more,
    })
}

impl Games {
    /// The game's models with what looks wrong about them, and the ones it names in vain.
    pub async fn assets(&self, id: &str) -> Result<GameAssets, AgentError> {
        let folder = self.folder(id).await?;
        let (games, id) = (self.clone(), id.to_owned());
        blocking(move || {
            let mut seen = games.seen_assets().remove(&id).unwrap_or_default();
            let found = list(&folder, &mut seen);
            games.seen_assets().insert(id, seen);
            found.map_err(AgentError::Invalid)
        })
        .await
    }

    pub(super) fn seen_assets(
        &self,
    ) -> std::sync::MutexGuard<'_, HashMap<String, HashMap<String, Seen>>> {
        self.0.seen_assets.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Earlier contents of a model in the game's checkpoints, newest first. The content it has
    /// now isn't one of them.
    pub async fn asset_versions(
        &self,
        id: &str,
        path: &str,
    ) -> Result<Vec<GameAssetVersion>, AgentError> {
        let folder = self.folder(id).await?;
        let path = relative(path)?.to_owned();
        if !is_gltf(Path::new(&path)) {
            return Err(invalid(format!("{path} isn't a model.")));
        }
        let p = path.clone();
        let now = blocking(move || {
            let file = sandbox(&folder)?.resolve(&p).map_err(invalid)?;
            Ok(super::checkpoints::hash_of(&file).ok())
        })
        .await?;
        self.versions_of(id, &path, now.as_deref()).await
    }
}

#[cfg(test)]
mod tests;
