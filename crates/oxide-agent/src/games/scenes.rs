//! Scenes as data (Phase 51b): `scenes/<name>.json` in a game's folder, what is wrong with
//! one, and changing it by entity id. The game's own code loads the file (the templates do in
//! `src/scene.js`); `scene_edit` and Creative Studio's Scene view change it here.
//!
//! A change is worked out on the whole file and written only when every part of it worked.

use std::collections::HashSet;
use std::path::Path;

use oxide_core::{GameScene, SCENE_EDIT, SceneChange, SceneEntity, SceneShape};
use serde_json::{Map, Value, json};

use super::files::{like, relative, sandbox, scan, shown};
use super::{Games, blocking, invalid};
use crate::error::AgentError;
use crate::tools::files::Sandbox;
use crate::tools::gltf::is_gltf;
use crate::tools::{Builtin, ToolEntry, ToolKind, ToolOutput};

/// Where scene files are.
pub const FOLDER: &str = "scenes/";
const VERSION: u64 = 1;
/// The largest scene file read.
const MAX_BYTES: u64 = 4 * 1024 * 1024;
const MAX_ENTITIES: usize = 5_000;
const MAX_ID: usize = 80;
/// Positions further out are a mistake (metres).
const FAR: f64 = 100_000.0;
const MAX_SCALE: f64 = 10_000.0;
const MIN_SCALE: f64 = 0.0001;
/// The most operations one call may have.
const MAX_OPERATIONS: usize = 200;
/// How many problems, ids or changed entities a model is told about.
const NAMED: usize = 40;
/// Lines longer than this are broken up, as Prettier does it.
const WIDTH: usize = 100;

const FIELDS: [&str; 9] = [
    "id", "model", "shape", "position", "rotation", "scale", "collider", "tags", "props",
];

/// Whether `path` (relative to the game) is a scene file.
pub fn is_scene(path: &str) -> bool {
    path.starts_with(FOLDER) && path.to_ascii_lowercase().ends_with(".json")
}

// ----- Reading -----

fn parse(text: &str) -> Result<Map<String, Value>, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("It isn't valid JSON: {e}"))?;
    let Value::Object(root) = v else {
        return Err("The file must hold one object with \"version\" and \"entities\".".into());
    };
    match root.get("version") {
        Some(v) if v.as_u64() == Some(VERSION) => {}
        Some(v) => {
            return Err(format!(
                "Version {v} isn't known; this Oxide reads version 1."
            ));
        }
        None => return Err("\"version\": 1 is missing.".into()),
    }
    if !root.get("entities").is_some_and(Value::is_array) {
        return Err("\"entities\" must be a list.".into());
    }
    Ok(root)
}

fn entities(root: &Map<String, Value>) -> &[Value] {
    root.get("entities")
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn id_of(e: &Value) -> Option<&str> {
    e.get("id").and_then(Value::as_str)
}

/// Three finite numbers.
fn three(v: &Value) -> Option<[f64; 3]> {
    let xs = v.as_array()?;
    let [x, y, z] = xs.as_slice() else {
        return None;
    };
    let out = [x.as_f64()?, y.as_f64()?, z.as_f64()?];
    out.iter().all(|n| n.is_finite()).then_some(out)
}

/// What is wrong with a parsed scene, one line each. `exists`: whether a model is there.
fn problems(root: &Map<String, Value>, exists: &dyn Fn(&str) -> bool) -> Vec<String> {
    let list = entities(root);
    let mut out = Vec::new();
    if list.len() > MAX_ENTITIES {
        out.push(format!(
            "There are {} entities; more than {MAX_ENTITIES} are too many.",
            list.len()
        ));
    }
    let mut ids: HashSet<&str> = HashSet::new();
    for (i, e) in list.iter().enumerate() {
        let Some(e) = e.as_object() else {
            out.push(format!("Entity {} isn't an object.", i + 1));
            continue;
        };
        let name = match e.get("id").and_then(Value::as_str) {
            Some(id) => {
                if !valid_id(id) {
                    out.push(format!(
                        "“{id}”: an id has 1 to {MAX_ID} letters, digits, “-”, “_” or “.”."
                    ));
                }
                if !ids.insert(id) {
                    out.push(format!("“{id}” is the id of more than one entity."));
                }
                format!("“{id}”")
            }
            None => {
                out.push(format!("Entity {} has no id.", i + 1));
                format!("Entity {}", i + 1)
            }
        };
        let mut say = |what: String| out.push(format!("{name}: {what}"));
        for k in e.keys().filter(|k| !FIELDS.contains(&k.as_str())) {
            say(format!(
                "“{k}” isn't a field of an entity; put the game's own values in “props”."
            ));
        }
        match e.get("model") {
            None => {}
            Some(Value::String(m)) => {
                if relative(m).is_err() || !is_gltf(Path::new(m)) {
                    say(format!(
                        "the model “{m}” must be a .glb or .gltf file in the game's folder, like \
                         “assets/models/barrel.glb”."
                    ));
                } else if !exists(m) {
                    say(format!("the model “{m}” isn't there."));
                }
            }
            Some(_) => say("“model” must be a file name.".into()),
        }
        if let Some(s) = e.get("shape") {
            if !s.as_str().is_some_and(|s| SceneShape::parse(s).is_some()) {
                say(format!("“shape” must be one of {}.", shape_names()));
            }
            if e.contains_key("model") {
                say("it has a model and a shape; keep one.".into());
            }
        }
        for k in ["position", "rotation", "scale"] {
            let Some(v) = e.get(k) else { continue };
            let Some(n) = three(v) else {
                say(format!("“{k}” must be three numbers, like [0, 1, 0]."));
                continue;
            };
            if k == "position" && n.iter().any(|x| x.abs() > FAR) {
                say(format!("its position is more than {FAR} m away."));
            }
            if k == "scale"
                && n.iter()
                    .any(|x| !(MIN_SCALE..=MAX_SCALE).contains(&x.abs()))
            {
                say(format!(
                    "each scale must be between {MIN_SCALE} and {MAX_SCALE} (1 is the size as made)."
                ));
            }
        }
        if let Some(c) = e.get("collider")
            && !matches!(c.as_str(), Some("box" | "none"))
        {
            say("“collider” must be \"box\" or \"none\".".into());
        }
        if let Some(t) = e.get("tags")
            && !t
                .as_array()
                .is_some_and(|t| t.iter().all(|x| x.as_str().is_some_and(|x| !x.is_empty())))
        {
            say("“tags” must be a list of words.".into());
        }
        if let Some(p) = e.get("props")
            && !p.is_object()
        {
            say("“props” must be an object.".into());
        }
    }
    out
}

fn valid_id(id: &str) -> bool {
    let n = id.chars().count();
    (1..=MAX_ID).contains(&n)
        && id
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn shape_names() -> String {
    SceneShape::ALL
        .map(|s| format!("\"{}\"", s.as_str()))
        .join(", ")
}

/// An entity for the window; fields that are wrong count as left out.
fn entity(e: &Value) -> Option<SceneEntity> {
    let text = |k: &str| e.get(k).and_then(Value::as_str);
    let nums = |k: &str, other: f64| e.get(k).and_then(three).unwrap_or([other; 3]);
    Some(SceneEntity {
        id: text("id")?.to_owned(),
        model: text("model").map(str::to_owned),
        shape: text("shape").and_then(SceneShape::parse),
        position: nums("position", 0.0),
        rotation: nums("rotation", 0.0),
        scale: nums("scale", 1.0),
        solid: text("collider") == Some("box"),
        tags: e
            .get("tags")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
    })
}

/// The names of the scene files under `root`.
pub fn scene_files(root: &Path) -> Vec<String> {
    // Only the scenes folder is read: this runs at the start of every reply.
    scan(&root.join("scenes"))
        .unwrap_or_default()
        .into_iter()
        .map(|f| format!("{FOLDER}{}", f.path))
        .filter(|p| is_scene(p))
        .collect()
}

fn read_text(files: &Sandbox, path: &str) -> Result<String, String> {
    let file = files.resolve(path)?;
    let size = std::fs::metadata(&file)
        .map_err(|_| format!("{path} isn't there."))?
        .len();
    if size > MAX_BYTES {
        return Err(format!("{path} is too large."));
    }
    std::fs::read_to_string(&file).map_err(|e| format!("{path} can't be read: {e}"))
}

/// Whether a model is in the game's folder.
fn has_model<'a>(files: &'a Sandbox) -> impl Fn(&str) -> bool + 'a {
    |m: &str| files.resolve(m).is_ok_and(|p| p.is_file())
}

fn look(files: &Sandbox, path: &str) -> GameScene {
    let read = read_text(files, path).and_then(|t| parse(&shown(&t)));
    let (entities, problems) = match read {
        Ok(root) => (
            entities(&root).iter().filter_map(entity).collect(),
            problems(&root, &has_model(files)),
        ),
        Err(e) => (Vec::new(), vec![e]),
    };
    GameScene {
        path: path.to_owned(),
        entities,
        problems,
    }
}

// ----- Writing -----

/// A value on one line, with spaces as people write JSON.
fn on_one_line(v: &Value) -> String {
    match v {
        Value::Array(a) => {
            let parts: Vec<String> = a.iter().map(on_one_line).collect();
            format!("[{}]", parts.join(", "))
        }
        Value::Object(o) if o.is_empty() => "{}".into(),
        Value::Object(o) => {
            let parts: Vec<String> = o.iter().map(|(k, v)| pair(k, v)).collect();
            format!("{{ {} }}", parts.join(", "))
        }
        // 2.0 is written 2.
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e15 => format!("{}", f as i64),
            _ => n.to_string(),
        },
        v => v.to_string(),
    }
}

fn pair(k: &str, v: &Value) -> String {
    format!("{}: {}", Value::String(k.to_owned()), on_one_line(v))
}

/// The file's text: one entity per line, or one field per line where that is too long.
fn write(root: &Map<String, Value>) -> String {
    let mut out = format!("{{\n  \"version\": {VERSION},\n");
    for (k, v) in root {
        if k != "version" && k != "entities" {
            out.push_str(&format!("  {},\n", pair(k, v)));
        }
    }
    let lines: Vec<String> = entities(root)
        .iter()
        .map(|e| {
            let Some(o) = e.as_object() else {
                return format!("    {}", on_one_line(e));
            };
            let known = FIELDS.iter().filter_map(|k| o.get(*k).map(|v| pair(k, v)));
            let others = o
                .iter()
                .filter(|(k, _)| !FIELDS.contains(&k.as_str()))
                .map(|(k, v)| pair(k, v));
            let parts: Vec<String> = known.chain(others).collect();
            let line = format!("    {{ {} }}", parts.join(", "));
            // The comma after it counts.
            if line.chars().count() < WIDTH {
                line
            } else {
                format!("    {{\n      {}\n    }}", parts.join(",\n      "))
            }
        })
        .collect();
    if lines.is_empty() {
        out.push_str("  \"entities\": []\n}\n");
    } else {
        out.push_str(&format!(
            "  \"entities\": [\n{}\n  ]\n}}\n",
            lines.join(",\n")
        ));
    }
    out
}

// ----- Changing -----

/// Numbers as models write them (`2`, `{"x": 1, "y": 0, "z": 0}`) as the file has them.
fn tidy(field: &str, v: &Value) -> Value {
    match (field, v) {
        ("scale", Value::Number(_)) => json!([v, v, v]),
        ("position" | "rotation" | "scale", Value::Object(o)) => {
            let or = if field == "scale" { json!(1) } else { json!(0) };
            let at = |k: &str| o.get(k).cloned().unwrap_or_else(|| or.clone());
            json!([at("x"), at("y"), at("z")])
        }
        ("model", Value::String(m)) => json!(m.trim().trim_start_matches("./").replace('\\', "/")),
        ("collider", Value::Bool(b)) => json!(if *b { "box" } else { "none" }),
        _ => v.clone(),
    }
}

/// Puts an operation's fields into an entity: `null` takes one out, `props` are merged.
fn set_fields(e: &mut Map<String, Value>, op: &Map<String, Value>) {
    for (k, v) in op {
        if matches!(k.as_str(), "op" | "id" | "new_id") {
            continue;
        }
        match (k.as_str(), v) {
            (_, Value::Null) => {
                e.remove(k);
            }
            ("props", Value::Object(more)) => {
                let props = e.entry("props").or_insert_with(|| json!({}));
                if let Some(props) = props.as_object_mut() {
                    for (k, v) in more {
                        if v.is_null() {
                            props.remove(k);
                        } else {
                            props.insert(k.clone(), v.clone());
                        }
                    }
                } else {
                    *props = v.clone();
                }
            }
            _ => {
                // One or the other: a model takes the place of a shape.
                if k == "model" {
                    e.remove("shape");
                } else if k == "shape" {
                    e.remove("model");
                }
                e.insert(k.clone(), tidy(k, v));
            }
        }
    }
}

/// What the operations did.
#[derive(Debug, Default, PartialEq, Eq)]
struct Done {
    /// "added barrel-1", one per operation.
    what: Vec<String>,
    /// The entities that are new or different.
    touched: Vec<String>,
}

/// Applies the operations in order; the error names the one that failed.
fn apply(root: &mut Map<String, Value>, ops: &[Map<String, Value>]) -> Result<Done, String> {
    let list = root
        .get_mut("entities")
        .and_then(Value::as_array_mut)
        .ok_or("\"entities\" must be a list.")?;
    let mut done = Done::default();
    for (i, op) in ops.iter().enumerate() {
        let text = |k: &str| {
            op.get(k)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        };
        let kind = text("op").unwrap_or("");
        let id = text("id").unwrap_or("");
        let failed = |why: String| format!("Operation {} ({kind} “{id}”): {why}", i + 1);
        if id.is_empty() {
            return Err(failed("it needs an “id”.".into()));
        }
        let at = list.iter().position(|e| id_of(e) == Some(id));
        let taken = |list: &[Value], id: &str| list.iter().any(|e| id_of(e) == Some(id));
        let missing = |list: &[Value]| {
            let ids: Vec<&str> = list.iter().filter_map(id_of).take(NAMED).collect();
            let more = list.len().saturating_sub(ids.len());
            let more = if more > 0 {
                format!(" and {more} more")
            } else {
                String::new()
            };
            failed(format!(
                "there is no entity with this id. There are: {}{more}.",
                if ids.is_empty() {
                    "none".into()
                } else {
                    ids.join(", ")
                }
            ))
        };
        match kind {
            "add" => {
                if at.is_some() {
                    return Err(failed(
                        "there is one with this id already. Pick another id, or use “change”."
                            .into(),
                    ));
                }
                let mut e = Map::new();
                e.insert("id".into(), json!(id));
                set_fields(&mut e, op);
                list.push(Value::Object(e));
                done.what.push(format!("added {id}"));
                done.touched.push(id.to_owned());
            }
            "change" => {
                let Some(at) = at else {
                    return Err(missing(list));
                };
                let mut now = id.to_owned();
                if let Some(new) = text("new_id").filter(|n| *n != id) {
                    if taken(list, new) {
                        return Err(failed(format!("“{new}” is taken already.")));
                    }
                    now = new.to_owned();
                }
                let Some(e) = list.get_mut(at).and_then(Value::as_object_mut) else {
                    return Err(failed("it isn't an object.".into()));
                };
                let before = e.clone();
                set_fields(e, op);
                e.insert("id".into(), json!(now));
                if *e == before {
                    return Err(failed("this changes nothing.".into()));
                }
                done.what.push(if now == id {
                    format!("changed {id}")
                } else {
                    format!("changed {id} (now {now})")
                });
                done.touched.push(now);
            }
            "remove" => {
                let Some(at) = at else {
                    return Err(missing(list));
                };
                list.remove(at);
                done.what.push(format!("removed {id}"));
                done.touched.retain(|t| t != id);
            }
            "duplicate" => {
                let Some(at) = at else {
                    return Err(missing(list));
                };
                let Some(new) = text("new_id") else {
                    return Err(failed("it needs a “new_id” for the copy.".into()));
                };
                if taken(list, new) {
                    return Err(failed(format!("“{new}” is taken already.")));
                }
                let Some(mut e) = list.get(at).and_then(Value::as_object).cloned() else {
                    return Err(failed("it isn't an object.".into()));
                };
                set_fields(&mut e, op);
                e.insert("id".into(), json!(new));
                list.insert(at + 1, Value::Object(e));
                done.what.push(format!("copied {id} to {new}"));
                done.touched.push(new.to_owned());
            }
            _ => {
                return Err(failed(
                    "“op” must be \"add\", \"change\", \"remove\" or \"duplicate\".".into(),
                ));
            }
        }
    }
    Ok(done)
}

/// A changed scene file.
struct Changed {
    path: String,
    made: bool,
    done: Done,
    root: Map<String, Value>,
    /// What was wrong with it before too.
    left: Vec<String>,
}

/// Changes a scene file, or nothing at all: also when it would have problems it didn't have.
fn change(files: &Sandbox, path: &str, ops: &[Map<String, Value>]) -> Result<Changed, String> {
    let file = files.resolve(path)?;
    let old = match std::fs::metadata(&file) {
        Ok(_) => Some(read_text(files, path)?),
        Err(_) => None,
    };
    let mut root = match &old {
        Some(t) => parse(&shown(t)).map_err(|e| format!("{path} can't be changed: {e}"))?,
        // A new scene.
        None if ops.iter().all(|o| o.get("op") == Some(&json!("add"))) => Map::from_iter([
            ("version".into(), json!(VERSION)),
            ("entities".into(), json!([])),
        ]),
        None => return Err(format!("{path} isn't there.")),
    };
    let exists = has_model(files);
    let before = problems(&root, &exists);
    let done = apply(&mut root, ops)?;
    let (left, new): (Vec<String>, Vec<String>) = problems(&root, &exists)
        .into_iter()
        .partition(|p| before.contains(p));
    if !new.is_empty() {
        let more = new.len().saturating_sub(NAMED);
        let new = new.into_iter().take(NAMED).collect::<Vec<_>>().join("\n");
        return Err(if more > 0 {
            format!("{new}\n({more} more)")
        } else {
            new
        });
    }
    let text = like(old.as_deref().unwrap_or(""), &write(&root));
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{path}: {e}"))?;
    }
    std::fs::write(&file, text).map_err(|e| format!("{path} couldn't be saved: {e}"))?;
    Ok(Changed {
        path: path.to_owned(),
        made: old.is_none(),
        done,
        root,
        left,
    })
}

// ----- The tool -----

pub fn scene_edit_entry() -> ToolEntry {
    let three = |what: &str| {
        json!({
            "type": "array",
            "items": { "type": "number" },
            "description": what
        })
    };
    ToolEntry {
        api_name: SCENE_EDIT.into(),
        kind: ToolKind::Builtin(Builtin::SceneEdit),
        title: Some("Change the scene".into()),
        description: "Changes what stands where in this chat's game: adds, changes, removes or \
             duplicates entities of a scene file (scenes/<name>.json) by id. Use it to place, \
             move, turn or scale things instead of writing positions in code. All operations of \
             a call are applied, or none when one fails. A change keeps the fields you leave \
             out; null takes a field out; props are merged. Oxide checks ids, models and \
             numbers."
            .into(),
        schema: json!({
            "type": "object",
            "properties": {
                "file": {
                    "type": "string",
                    "description": "The scene file, like scenes/level.json. Not needed when the \
                        game has only one."
                },
                "operations": {
                    "type": "array",
                    "description": "Applied in order.",
                    "items": {
                        "type": "object",
                        "properties": {
                            "op": {
                                "type": "string",
                                "enum": ["add", "change", "remove", "duplicate"]
                            },
                            "id": {
                                "type": "string",
                                "description": "The entity's id: a new one for add, else one in \
                                    the file."
                            },
                            "new_id": {
                                "type": "string",
                                "description": "duplicate: the copy's id. change: renames it."
                            },
                            "model": {
                                "type": "string",
                                "description": "A .glb file in the game's folder, like \
                                    assets/models/barrel.glb."
                            },
                            "shape": {
                                "type": "string",
                                "enum": SceneShape::ALL.map(SceneShape::as_str),
                                "description": "Instead of a model: 1 m large with its middle at \
                                    the position; scale gives its size. With neither, the entity \
                                    only marks a place."
                            },
                            "position": three("[x, y, z] in metres; y is up."),
                            "rotation": three("[x, y, z] in degrees."),
                            "scale": three("[x, y, z]; 1 is the size as made."),
                            "collider": {
                                "type": "string",
                                "enum": ["box", "none"],
                                "description": "box: bodies stop at the box around it."
                            },
                            "tags": { "type": "array", "items": { "type": "string" } },
                            "props": {
                                "type": "object",
                                "description": "The game's own values, like {\"color\": \"#7d8790\"}."
                            }
                        },
                        "required": ["op", "id"]
                    }
                }
            },
            "required": ["operations"]
        }),
        read_only: false,
        destructive: false,
    }
}

/// The operations of a call; some models send the list as text, or one operation by itself.
fn operations(input: &Value) -> Result<Vec<Map<String, Value>>, String> {
    let given = ["operations", "edits", "ops"]
        .iter()
        .find_map(|k| input.get(*k))
        .cloned();
    let list = match given {
        Some(Value::String(s)) => serde_json::from_str(&s)
            .map_err(|e| format!("“operations” isn't a list Oxide can read: {e}"))?,
        Some(v) => v,
        None if input.get("op").is_some() => {
            let mut one = input.as_object().cloned().unwrap_or_default();
            one.remove("file");
            Value::Object(one)
        }
        None => return Err("“operations” is missing.".into()),
    };
    let list = match list {
        Value::Array(a) => a,
        one @ Value::Object(_) => vec![one],
        _ => return Err("“operations” must be a list.".into()),
    };
    if list.is_empty() {
        return Err("“operations” is empty.".into());
    }
    if list.len() > MAX_OPERATIONS {
        return Err(format!(
            "At most {MAX_OPERATIONS} operations fit in one call."
        ));
    }
    list.into_iter()
        .enumerate()
        .map(|(i, o)| match o {
            Value::Object(o) => Ok(o),
            _ => Err(format!("Operation {} isn't an object.", i + 1)),
        })
        .collect()
}

/// What a call is about, for the transcript: the ids it names.
pub fn label(input: &Value) -> Option<String> {
    let ops = operations(input).ok()?;
    let mut ids: Vec<&str> = Vec::new();
    for id in ops.iter().filter_map(|o| {
        let copy = o.get("op") == Some(&json!("duplicate"));
        o.get(if copy { "new_id" } else { "id" })?.as_str()
    }) {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let more = ids.len().saturating_sub(3);
    ids.truncate(3);
    let more = if more > 0 {
        format!(" and {more} more")
    } else {
        String::new()
    };
    (!ids.is_empty()).then(|| format!("{}{more}", ids.join(", ")))
}

/// The scene file a call means, relative to the game's folder.
fn wanted(root: &Path, files: &Sandbox, input: &Value) -> Result<String, String> {
    let there = scene_files(root);
    let named = ["file", "path", "scene"]
        .iter()
        .find_map(|k| input.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let Some(name) = named else {
        return match there.as_slice() {
            [one] => Ok(one.clone()),
            [] => Err("The game has no scene file. Name the one to make, like \
                       scenes/level.json."
                .into()),
            many => Err(format!("Which file? There are {}.", many.join(", "))),
        };
    };
    let full = files.resolve(name)?;
    let base = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
    let rel = full
        .strip_prefix(&base)
        .map(|r| {
            r.components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/")
        })
        .map_err(|_| format!("{name} isn't in the game's folder."))?;
    if !is_scene(&rel) {
        return Err(format!(
            "{name} isn't a scene file: they are JSON files in scenes/, like scenes/level.json."
        ));
    }
    Ok(rel)
}

/// Runs `scene_edit` in a game's folder. Blocking.
pub(super) fn run_edit(folder: &str, input: &Value) -> ToolOutput {
    let run = || -> Result<Changed, String> {
        let files = sandbox(folder).map_err(|e| e.to_string())?;
        let ops = operations(input)?;
        let path = wanted(Path::new(folder), &files, input)?;
        change(&files, &path, &ops)
    };
    match run() {
        Err(e) => ToolOutput::error(format!("Nothing was changed. {e}")),
        Ok(c) => {
            let n = entities(&c.root).len();
            let mut t = format!(
                "{} {}: {}. It has {n} {} now.",
                if c.made { "Made" } else { "Changed" },
                c.path,
                c.done.what.join(", "),
                if n == 1 { "entity" } else { "entities" }
            );
            let touched: Vec<String> = entities(&c.root)
                .iter()
                .filter(|e| id_of(e).is_some_and(|id| c.done.touched.iter().any(|t| t == id)))
                .take(NAMED)
                .map(on_one_line)
                .collect();
            if !touched.is_empty() {
                t.push_str(&format!("\n\n{}", touched.join("\n")));
            }
            if !c.left.is_empty() {
                t.push_str(&format!("\n\n{}", trouble(&c.path, &c.left)));
            }
            super::chat::text_output(t)
        }
    }
}

fn trouble(path: &str, problems: &[String]) -> String {
    let mut t = format!("Problems in {path}:");
    for p in problems.iter().take(NAMED) {
        t.push_str(&format!("\n- {p}"));
    }
    if problems.len() > NAMED {
        t.push_str(&format!("\n({} more)", problems.len() - NAMED));
    }
    t
}

/// What a model is told after it wrote a scene file by hand (`None`: nothing is wrong).
pub(super) fn note_after_write(folder: &str, path: &str) -> Option<String> {
    let files = sandbox(folder).ok()?;
    let found = look(&files, path).problems;
    (!found.is_empty()).then(|| trouble(path, &found))
}

impl Games {
    /// The game's scene files with what is in them and what is wrong.
    pub async fn scenes(&self, id: &str) -> Result<Vec<GameScene>, AgentError> {
        let folder = self.folder(id).await?;
        blocking(move || {
            let files = sandbox(&folder)?;
            Ok(scene_files(Path::new(&folder))
                .iter()
                .map(|p| look(&files, p))
                .collect())
        })
        .await
    }

    /// A change made in Creative Studio: saved to the file, and a checkpoint of its own. What
    /// the user changed elsewhere since the last checkpoint is kept in one before it.
    pub async fn change_scene(
        &self,
        id: &str,
        path: &str,
        change_to: SceneChange,
    ) -> Result<(), AgentError> {
        let folder = self.folder(id).await?;
        let path = relative(path)?.to_owned();
        if !is_scene(&path) {
            return Err(invalid(format!("{path} isn't a scene file.")));
        }
        let (op, label) = match change_to {
            SceneChange::Transform {
                id,
                position,
                rotation,
                scale,
            } => (
                // What is as it would be anyway stays out of the file.
                json!({
                    "op": "change", "id": id, "position": round(position),
                    "rotation": unless(rotation, 0.0), "scale": unless(scale, 1.0),
                }),
                format!("Moved {id}"),
            ),
            SceneChange::Place {
                id,
                model,
                position,
                solid,
            } => (
                json!({
                    "op": "add", "id": id, "model": model, "position": round(position),
                    "collider": if solid { json!("box") } else { Value::Null },
                }),
                format!("Placed {id}"),
            ),
        };
        let ops: Vec<Map<String, Value>> = op.as_object().cloned().into_iter().collect();
        let _one = self.0.scene_editing.lock().await;
        if let Err(e) = self.checkpoint(id, "Your own changes").await {
            tracing::warn!("couldn't make a game checkpoint: {e}");
        }
        blocking(move || {
            change(&sandbox(&folder)?, &path, &ops)
                .map(|_| ())
                .map_err(AgentError::Invalid)
        })
        .await?;
        if let Err(e) = self.checkpoint(id, &label).await {
            tracing::warn!("couldn't make a game checkpoint: {e}");
        }
        Ok(())
    }
}

/// Typed and dragged numbers to a tenth of a millimetre.
fn round(v: [f64; 3]) -> [f64; 3] {
    v.map(|x| {
        let r = (x * 10_000.0).round() / 10_000.0;
        if r == 0.0 { 0.0 } else { r }
    })
}

/// `null` when all three are `usual`.
fn unless(v: [f64; 3], usual: f64) -> Value {
    let v = round(v);
    if v == [usual; 3] {
        Value::Null
    } else {
        json!(v)
    }
}

#[cfg(test)]
mod tests;
