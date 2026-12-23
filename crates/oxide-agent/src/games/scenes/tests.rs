use std::path::PathBuf;

use super::*;

struct Dir(tempfile::TempDir);

impl Dir {
    fn new(level: Option<&str>) -> Self {
        let d = Self(tempfile::tempdir().expect("tmp"));
        if let Some(level) = level {
            d.write("scenes/level.json", level);
        }
        d.write("assets/models/barrel.glb", "glb");
        d
    }

    fn write(&self, path: &str, text: &str) {
        let p = self.0.path().join(path);
        std::fs::create_dir_all(p.parent().expect("parent")).expect("dirs");
        std::fs::write(p, text).expect("writes");
    }

    fn read(&self, path: &str) -> String {
        std::fs::read_to_string(self.0.path().join(path)).expect("reads")
    }

    fn folder(&self) -> String {
        self.0.path().to_string_lossy().into_owned()
    }

    fn look(&self) -> GameScene {
        look(
            &sandbox(&self.folder()).expect("sandbox"),
            "scenes/level.json",
        )
    }

    fn edit(&self, input: Value) -> (String, bool) {
        let out = run_edit(&self.folder(), &input);
        (oxide_core::message::plain_text(&out.content), out.is_error)
    }
}

const LEVEL: &str = r##"{
  "version": 1,
  "entities": [
    { "id": "floor", "shape": "plane", "scale": [20, 1, 20], "props": { "color": "#556655" } },
    { "id": "barrel-1", "model": "assets/models/barrel.glb", "position": [1, 0, 2.5], "tags": ["prop"] },
    { "id": "start", "position": [0, 0, 0] }
  ]
}
"##;

fn template(name: &str) -> String {
    let at = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../game-templates")
        .join(name)
        .join("scenes/level.json");
    std::fs::read_to_string(at)
        .expect("reads")
        .replace("\r\n", "\n")
}

/// A model's first edit must not rewrite the whole file: Oxide writes as Prettier formats.
#[test]
fn the_templates_scenes_are_good_and_written_as_oxide_writes_them() {
    for name in ["empty", "top-down", "platformer"] {
        let text = template(name);
        let root = parse(&text).expect(name);
        assert_eq!(problems(&root, &|_| false), Vec::<String>::new(), "{name}");
        assert_eq!(write(&root), text, "{name}");
    }
}

#[test]
fn a_scene_is_read_with_what_is_wrong_in_it() {
    let d = Dir::new(Some(LEVEL));
    let s = d.look();
    assert!(s.problems.is_empty(), "{:?}", s.problems);
    let b = &s.entities[1];
    assert_eq!(
        (
            b.id.as_str(),
            b.model.as_deref(),
            b.position,
            b.scale,
            b.solid
        ),
        (
            "barrel-1",
            Some("assets/models/barrel.glb"),
            [1.0, 0.0, 2.5],
            [1.0; 3],
            false
        )
    );
    assert_eq!(s.entities[0].shape, Some(SceneShape::Plane));

    d.write(
        "scenes/level.json",
        r#"{ "version": 1, "entities": [
            { "id": "a", "shape": "box" }, { "id": "a" }, { "shape": "torus" },
            { "id": "b", "model": "assets/models/gone.glb" },
            { "id": "c", "model": "../barrel.glb" },
            { "id": "d", "position": [0, 1], "scale": [0, 1, 1], "color": "red" },
            { "id": "e f", "position": [1e9, 0, 0], "collider": "mesh", "tags": "x", "props": 3 },
            { "id": "g", "model": "assets/models/barrel.glb", "shape": "box" }, 7
        ] }"#,
    );
    let p = d.look().problems.join("\n");
    for part in [
        "“a” is the id of more than one entity",
        "Entity 3 has no id",
        "“shape” must be one of \"box\"",
        "“b”: the model “assets/models/gone.glb” isn't there",
        "“../barrel.glb” must be a .glb or .gltf file in the game's folder",
        "“d”: “position” must be three numbers",
        "“d”: each scale must be between",
        "“color” isn't a field of an entity; put the game's own values in “props”",
        "“e f”: an id has",
        "“e f”: its position is more than",
        "“collider” must be",
        "“tags” must be",
        "“props” must be",
        "“g”: it has a model and a shape",
        "Entity 9 isn't an object",
    ] {
        assert!(p.contains(part), "{part} in\n{p}");
    }
    for (text, why) in [
        ("{ \"version\": 1,\n \"entities\": [ }", "line 2"),
        ("[]", "one object"),
        (r#"{"entities": []}"#, "\"version\": 1 is missing"),
        (r#"{"version": 2, "entities": []}"#, "Version 2"),
        (r#"{"version": 1, "entities": {}}"#, "must be a list"),
    ] {
        d.write("scenes/level.json", text);
        let s = d.look();
        assert!(
            s.entities.is_empty() && s.problems[0].contains(why),
            "{:?}",
            s.problems
        );
    }
}

#[test]
fn every_operation_changes_the_file_and_leaves_the_rest() {
    let d = Dir::new(Some(LEVEL));
    let (t, failed) = d.edit(json!({ "operations": [
        { "op": "add", "id": "crate-1", "shape": "box", "position": { "x": 3, "y": 0.5 },
          "scale": 2, "collider": true, "props": { "hp": 3 } },
        { "op": "change", "id": "barrel-1", "position": [4, 0, 0], "props": { "loot": "coin" } },
        { "op": "duplicate", "id": "barrel-1", "new_id": "barrel-2", "position": [6, 0, 0] },
        { "op": "remove", "id": "start" }
    ] }));
    assert!(!failed, "{t}");
    assert!(
        t.starts_with(
            "Changed scenes/level.json: added crate-1, changed barrel-1, copied barrel-1 to \
             barrel-2, removed start. It has 4 entities now."
        ),
        "{t}"
    );
    let text = d.read("scenes/level.json");
    // The line nobody touched is as it was.
    assert!(
        text.contains(LEVEL.lines().nth(3).expect("floor")),
        "{text}"
    );
    assert!(
        text.contains(
            r#""position": [3, 0.5, 0], "scale": [2, 2, 2], "collider": "box", "props": { "hp": 3 } }"#
        ) || text.contains("\"position\": [3, 0.5, 0],\n      \"scale\": [2, 2, 2],"),
        "{text}"
    );
    let s = d.look();
    assert!(s.problems.is_empty(), "{:?}", s.problems);
    let ids: Vec<&str> = s.entities.iter().map(|e| e.id.as_str()).collect();
    // The copy stands beside what it was copied from, with its tags and model.
    assert_eq!(ids, ["floor", "barrel-1", "barrel-2", "crate-1"]);
    assert_eq!(s.entities[2].tags, ["prop"]);
    assert_eq!(s.entities[2].position, [6.0, 0.0, 0.0]);

    // Taking fields out, renaming, a model for a shape; props are merged.
    let (t, failed) = d.edit(json!({ "op": "change", "id": "crate-1", "new_id": "keg",
        "model": "./assets\\models\\barrel.glb", "collider": null,
        "props": { "hp": null, "a": 1 } }));
    assert!(!failed && t.contains("changed crate-1 (now keg)"), "{t}");
    let root = parse(&d.read("scenes/level.json")).expect("parses");
    assert_eq!(
        entities(&root)[3],
        json!({ "id": "keg", "model": "assets/models/barrel.glb", "position": [3, 0.5, 0],
                "scale": [2, 2, 2], "props": { "a": 1 } })
    );
}

#[test]
fn nothing_changes_when_one_operation_fails() {
    let d = Dir::new(Some(LEVEL));
    let good = json!({ "op": "remove", "id": "start" });
    for (bad, why) in [
        (
            json!({ "op": "change", "id": "barrel-9", "scale": 2 }),
            "There are: floor, barrel-1.",
        ),
        (
            json!({ "op": "add", "id": "floor" }),
            "one with this id already",
        ),
        (
            json!({ "op": "duplicate", "id": "floor" }),
            "needs a “new_id”",
        ),
        (
            json!({ "op": "duplicate", "id": "floor", "new_id": "barrel-1" }),
            "taken already",
        ),
        (
            json!({ "op": "change", "id": "floor", "new_id": "barrel-1" }),
            "taken already",
        ),
        (json!({ "op": "change", "id": "floor" }), "changes nothing"),
        (json!({ "op": "move", "id": "floor" }), "“op” must be"),
        (json!({ "op": "add" }), "needs an “id”"),
        (
            json!({ "op": "add", "id": "x", "model": "assets/no.glb" }),
            "isn't there",
        ),
        (
            json!({ "op": "add", "id": "x", "position": [0, "1", 0] }),
            "three numbers",
        ),
        (
            json!({ "op": "add", "id": "x", "colour": "red" }),
            "put the game's own values",
        ),
        (json!(7), "isn't an object"),
    ] {
        let (t, failed) = d.edit(json!({ "operations": [good, bad] }));
        assert!(failed && t.starts_with("Nothing was changed."), "{t}");
        assert!(t.contains(why), "{why} in {t}");
        assert_eq!(d.read("scenes/level.json"), LEVEL);
    }
    let (t, _) = d.edit(json!({ "operations": [] }));
    assert!(t.contains("is empty"), "{t}");
    let (t, _) = d.edit(json!({}));
    assert!(t.contains("is missing"), "{t}");
}

#[test]
fn problems_that_were_there_dont_stop_a_change() {
    let d = Dir::new(Some(
        r#"{"version":1,"note":"mine","entities":[{"id":"a","model":"assets/gone.glb"},{"id":"b"}]}"#,
    ));
    // The list as text, as some models send it.
    let (t, failed) = d.edit(json!({
        "operations": "[{\"op\":\"change\",\"id\":\"b\",\"position\":[1,2,3]}]"
    }));
    assert!(!failed, "{t}");
    assert!(
        t.contains("Problems in scenes/level.json:\n- “a”: the model"),
        "{t}"
    );
    assert_eq!(
        d.read("scenes/level.json"),
        "{\n  \"version\": 1,\n  \"note\": \"mine\",\n  \"entities\": [\n    { \"id\": \"a\", \
         \"model\": \"assets/gone.glb\" },\n    { \"id\": \"b\", \"position\": [1, 2, 3] }\n  ]\n}\n"
    );
    // One that can't be read is left alone.
    d.write("scenes/level.json", "{ oops");
    let (t, failed) = d.edit(json!({ "op": "add", "id": "x" }));
    assert!(failed && t.contains("isn't valid JSON"), "{t}");
    assert_eq!(d.read("scenes/level.json"), "{ oops");
}

#[test]
fn the_file_is_found_made_and_kept_in_the_scenes_folder() {
    let d = Dir::new(Some(&LEVEL.replace('\n', "\r\n")));
    let add = |file: &str| json!({ "file": file, "operations": [{ "op": "add", "id": "x" }] });
    // Windows line endings stay.
    assert!(!d.edit(add("scenes/level.json")).1);
    let text = d.read("scenes/level.json");
    assert_eq!(text.matches('\n').count(), text.matches("\r\n").count());
    // A new scene, by its full path too.
    let full = d.0.path().join("scenes/cave.json");
    let (t, failed) = d.edit(add(&full.to_string_lossy()));
    assert!(
        !failed && t.starts_with("Made scenes/cave.json: added x."),
        "{t}"
    );
    // Two of them now.
    let (t, failed) = d.edit(json!({ "op": "remove", "id": "x" }));
    assert!(
        failed && t.contains("Which file? There are scenes/cave.json, scenes/level.json."),
        "{t}"
    );
    for (file, why) in [
        ("src/config.json", "isn't a scene file"),
        ("scenes/level.txt", "isn't a scene file"),
        ("../scenes/level.json", "outside"),
        ("scenes/other.json", ""),
    ] {
        let input = json!({ "file": file, "operations": [{ "op": "remove", "id": "x" }] });
        let (t, failed) = d.edit(input);
        assert!(failed, "{file}: {t}");
        assert!(
            why.is_empty() || t.contains(why) || t.contains("folder"),
            "{file}: {t}"
        );
    }
    assert!(!d.0.path().join("scenes/other.json").exists());
}

#[test]
fn a_call_is_named_by_its_entities() {
    let ops = |ids: &[&str]| {
        let l: Vec<Value> = ids
            .iter()
            .map(|i| json!({ "op": "remove", "id": i }))
            .collect();
        label(&json!({ "operations": l }))
    };
    assert_eq!(ops(&["a", "b", "a"]).as_deref(), Some("a, b"));
    assert_eq!(
        ops(&["a", "b", "c", "d", "e"]).as_deref(),
        Some("a, b, c and 2 more")
    );
    assert_eq!(
        label(&json!({ "op": "duplicate", "id": "a", "new_id": "z" })).as_deref(),
        Some("z")
    );
    assert_eq!(label(&json!({})), None);
}
