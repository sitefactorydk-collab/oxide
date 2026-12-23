use serde_json::json;

use super::*;

/// A model with one box from `low` to `high`.
fn model(triangles: u64, low: [f64; 3], high: [f64; 3]) -> String {
    json!({
        "asset": { "version": "2.0" },
        "scenes": [{ "nodes": [0] }],
        "nodes": [{ "mesh": 0 }],
        "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0 }, "indices": 1 }] }],
        "animations": [{ "name": "Open" }],
        "accessors": [{ "count": 8, "min": low, "max": high }, { "count": triangles * 3 }]
    })
    .to_string()
}

struct Dir(tempfile::TempDir);

impl Dir {
    fn new(files: &[(&str, &str)]) -> Self {
        let d = Self(tempfile::tempdir().expect("tmp"));
        for (p, t) in files {
            d.write(p, t);
        }
        d
    }

    fn write(&self, path: &str, text: &str) {
        let p = self.0.path().join(path);
        std::fs::create_dir_all(p.parent().expect("parent")).expect("dirs");
        std::fs::write(p, text).expect("writes");
    }

    fn list(&self) -> GameAssets {
        list(&self.0.path().to_string_lossy(), &mut HashMap::new()).expect("lists")
    }
}

fn kinds(a: &GameAssets, path: &str) -> Vec<GameAssetWarningKind> {
    let found = a.assets.iter().find(|x| x.path == path);
    let found = found.unwrap_or_else(|| panic!("{path} in {a:?}"));
    found.warnings.iter().map(|w| w.kind).collect()
}

#[test]
fn a_model_is_measured_and_warned_about() {
    use GameAssetWarningKind::{Broken, Heavy, Origin, Size, Unused};
    let d = Dir::new(&[
        (
            "a/good.gltf",
            &model(400, [-0.4, 0.0, -0.4], [0.4, 1.2, 0.4]),
        ),
        (
            "a/heavy.gltf",
            &model(60_000, [-1.0, 0.0, -1.0], [1.0, 2.0, 1.0]),
        ),
        (
            "a/sunk.gltf",
            &model(12, [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]),
        ),
        (
            "a/floats.gltf",
            &model(12, [-0.5, 1.0, -0.5], [0.5, 2.0, 0.5]),
        ),
        (
            "a/huge.gltf",
            &model(12, [0.0, 0.0, 0.0], [180.0, 10.0, 5.0]),
        ),
        (
            "a/tiny.gltf",
            &model(12, [0.0, 0.0, 0.0], [0.01, 0.01, 0.01]),
        ),
        ("a/broken.glb", "glTF"),
        (
            "a/lonely.gltf",
            &model(12, [0.0, 0.0, 0.0], [1.0, 1.0, 1.0]),
        ),
        (
            "src/main.js",
            "const all = ['a/good.gltf', \"./a/heavy.gltf\", `a/sunk.gltf`, 'floats.gltf',\n\
             '../a/huge.gltf?v=2', 'a/tiny.gltf', 'a/broken.glb'];\n// 'a/lonely.gltf'",
        ),
    ]);
    let a = d.list();
    let good = a
        .assets
        .iter()
        .find(|x| x.path == "a/good.gltf")
        .expect("good");
    assert_eq!((good.triangles, good.low), (400, Some([-0.4, 0.0, -0.4])));
    assert_eq!(good.dimensions, Some([0.8, 1.2, 0.8]));
    assert_eq!(good.animations, ["Open"]);
    assert!(good.warnings.is_empty(), "{good:?}");
    assert_eq!(kinds(&a, "a/heavy.gltf"), [Heavy]);
    assert_eq!(kinds(&a, "a/sunk.gltf"), [Origin]);
    assert_eq!(kinds(&a, "a/floats.gltf"), [Origin]);
    assert_eq!(kinds(&a, "a/huge.gltf"), [Size]);
    assert_eq!(kinds(&a, "a/tiny.gltf"), [Size]);
    assert_eq!(kinds(&a, "a/broken.glb"), [Broken]);
    // Named in a comment only.
    assert_eq!(kinds(&a, "a/lonely.gltf"), [Unused]);
    let sunk = a
        .assets
        .iter()
        .find(|x| x.path == "a/sunk.gltf")
        .expect("sunk");
    assert!(
        sunk.warnings[0]
            .text
            .contains("0.5 m above its lowest point"),
        "{sunk:?}"
    );
    assert!(a.missing.is_empty(), "{:?}", a.missing);
}

#[test]
fn names_without_a_file_are_reported_once() {
    let d = Dir::new(&[
        ("assets/hero.glb", "x"),
        (
            "scenes/level.json",
            r#"{"version":1,"entities":[{"id":"t","model":"assets/tree.glb"}]}"#,
        ),
        (
            "src/a.js",
            "load('assets/tree.glb'); load('assets/Hero.glb');\n\
             load('https://x.example/far.glb');\n\
             say('Pick a .glb'); if (name.endsWith('.glb')) {}\n",
        ),
        ("src/b.js", "load(\"rock.gltf\")"),
        // Libraries name files in their examples.
        ("lib/loader.js", "load('example.glb')"),
    ]);
    let a = d.list();
    let missing: Vec<_> = a
        .missing
        .iter()
        .map(|m| (m.name.as_str(), m.used_in.as_str()))
        .collect();
    assert_eq!(
        missing,
        [
            ("assets/tree.glb", "scenes/level.json"),
            ("rock.gltf", "src/b.js")
        ]
    );
    assert!(!kinds(&a, "assets/hero.glb").contains(&GameAssetWarningKind::Unused));
}

#[test]
fn names_put_together_in_code_count_by_the_models_name() {
    let good = model(12, [0.0, 0.0, 0.0], [1.0, 1.0, 1.0]);
    let d = Dir::new(&[
        ("assets/skeleton.gltf", &good),
        ("assets/ghost.gltf", &good),
        (
            "src/assets.js",
            "const names = ['skeleton'];\nfor (const n of names) load(`assets/${n}.gltf`);",
        ),
    ]);
    let a = d.list();
    assert_eq!(kinds(&a, "assets/skeleton.gltf"), []);
    assert_eq!(
        kinds(&a, "assets/ghost.gltf"),
        [GameAssetWarningKind::Unused]
    );
    assert!(a.missing.is_empty(), "{:?}", a.missing);
}

#[test]
fn a_file_is_read_again_only_when_it_changed() {
    let small = model(12, [0.0, 0.0, 0.0], [1.0, 1.0, 1.0]);
    let d = Dir::new(&[("a.gltf", &small)]);
    let folder = d.0.path().to_string_lossy().into_owned();
    let mut seen = HashMap::new();
    list(&folder, &mut seen).expect("lists");
    // What is remembered is used while size and time are the same…
    if let Some(Seen {
        what: What::Model(Ok(f)),
        ..
    }) = seen.get_mut("a.gltf")
    {
        f.triangles = 99;
    }
    assert_eq!(
        list(&folder, &mut seen).expect("lists").assets[0].triangles,
        99
    );
    // …and not after a change.
    d.write("a.gltf", &model(1234, [0.0, 0.0, 0.0], [1.0, 1.0, 1.0]));
    assert_eq!(
        list(&folder, &mut seen).expect("lists").assets[0].triangles,
        1234
    );
    std::fs::remove_file(d.0.path().join("a.gltf")).expect("removes");
    assert!(list(&folder, &mut seen).expect("lists").assets.is_empty() && seen.is_empty());
}
