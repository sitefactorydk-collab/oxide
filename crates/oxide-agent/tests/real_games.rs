//! The game templates in a real Chrome (Phase 51): each starts without errors in the console and
//! answers real keys and mouse, served as Oxide serves games. And the Scene view's side of the
//! game bridge and the asset viewer (Phase 51b), on a template and on pages made for it.
//!
//! Ignored by default. Needs Chrome and Python with Playwright:
//!
//! ```text
//! OXIDE_TEST_CHROME=/usr/bin/google-chrome cargo test -p oxide-agent --test real_games -- --ignored --nocapture
//! ```

use std::path::Path;

use oxide_agent::Games;
use oxide_agent::preview::Previews;
use oxide_core::{CreateGame, GameTemplate};
use oxide_store::Store;

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs Chrome and Python Playwright"]
async fn every_template_starts_clean_and_answers_input() {
    let tmp = tempfile::tempdir().expect("tmp");
    let store = Store::open_in_memory().await.expect("store");
    let previews = Previews::new(&[], false, Vec::new());
    let games = Games::new(store, previews, tmp.path().join("oxide"));
    let chrome = std::env::var("OXIDE_TEST_CHROME").unwrap_or_else(|_| "google-chrome".into());
    let python = std::env::var("OXIDE_TEST_PYTHON").unwrap_or_else(|_| "python3".into());
    let driver = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/drive_games.py");
    for template in GameTemplate::ALL {
        let place = tmp.path().join(template.as_str());
        std::fs::create_dir_all(&place).expect("folder");
        let game = games
            .create(CreateGame {
                title: format!("Try {}", template.as_str()),
                place: place.to_string_lossy().into_owned(),
                template,
            })
            .await
            .expect("creates");
        let session = games.play(&game.id).await.expect("plays");
        let out = tokio::process::Command::new(&python)
            .arg(&driver)
            .args([&chrome, template.as_str(), &session.url])
            .output()
            .await
            .expect("runs the driver");
        println!("{}", String::from_utf8_lossy(&out.stdout));
        assert!(
            out.status.success(),
            "{}: {}",
            template.as_str(),
            String::from_utf8_lossy(&out.stderr)
        );
    }
}

/// A box of 1 m standing on y = 0, as a GLB: a cube and a smaller one inside it (24 triangles).
fn crate_glb(height: f32) -> Vec<u8> {
    let mut points: Vec<[f32; 3]> = Vec::new();
    for size in [0.5f32, 0.25] {
        for k in 0..8u8 {
            let side = |bit: u8| if k & bit == 0 { -size } else { size };
            let y = if k & 2 == 0 { 0.0 } else { size * 2.0 * height };
            points.push([side(1), y, side(4)]);
        }
    }
    let faces: [[u16; 4]; 6] = [
        [0, 4, 6, 2],
        [1, 3, 7, 5],
        [0, 1, 5, 4],
        [2, 6, 7, 3],
        [0, 2, 3, 1],
        [4, 5, 7, 6],
    ];
    let corners: Vec<u16> = faces
        .iter()
        .flat_map(|[a, b, c, d]| [*a, *b, *c, *a, *c, *d])
        .collect();
    let mut bin: Vec<u8> = points
        .iter()
        .flatten()
        .flat_map(|f| f.to_le_bytes())
        .collect();
    let at = bin.len();
    bin.extend(corners.iter().flat_map(|i| i.to_le_bytes()));
    let accessor = |i: usize, size: f32| {
        serde_json::json!({
            "bufferView": 0, "byteOffset": i * 96, "componentType": 5126, "count": 8,
            "type": "VEC3", "min": [-size, 0.0, -size], "max": [size, size * 2.0 * height, size]
        })
    };
    let mesh = |i: usize| serde_json::json!({ "primitives": [{ "attributes": { "POSITION": i }, "indices": 2 }] });
    let mut json = serde_json::to_vec(&serde_json::json!({
        "asset": { "version": "2.0" },
        "scene": 0,
        "scenes": [{ "name": "Scene", "nodes": [0] }],
        "nodes": [
            { "name": "Crate", "mesh": 0, "children": [1] },
            { "name": "Core", "mesh": 1 }
        ],
        "meshes": [mesh(0), mesh(1)],
        "buffers": [{ "byteLength": bin.len() }],
        "bufferViews": [
            { "buffer": 0, "byteLength": at },
            { "buffer": 0, "byteOffset": at, "byteLength": bin.len() - at }
        ],
        "accessors": [
            accessor(0, 0.5), accessor(1, 0.25),
            { "bufferView": 1, "componentType": 5123, "count": 36, "type": "SCALAR" }
        ]
    }))
    .expect("json");
    while !json.len().is_multiple_of(4) {
        json.push(b' ');
    }
    while !bin.len().is_multiple_of(4) {
        bin.push(0);
    }
    let total = 28 + json.len() + bin.len();
    let mut out = b"glTF".to_vec();
    for n in [2, total, json.len(), 0x4E4F_534A] {
        out.extend((n as u32).to_le_bytes());
    }
    out.extend(json);
    for n in [bin.len(), 0x004E_4942] {
        out.extend((n as u32).to_le_bytes());
    }
    out.extend(bin);
    out
}

/// A page with `script`, three.js and a loop drawing `scene` with `camera`.
fn test_page(script: &str) -> String {
    format!(
        r#"<!doctype html><title>Test</title><link rel="icon" href="data:," />
<style>body {{ margin: 0 }}</style>
<script type="importmap">{{ "imports": {{ "three": "./lib/three/three.module.js",
"three/addons/": "./lib/three/addons/" }} }}</script>
<script type="module">
import * as THREE from "three";
import {{ GLTFLoader }} from "three/addons/loaders/GLTFLoader.js";
const renderer = new THREE.WebGLRenderer();
renderer.setSize(640, 400);
document.body.append(renderer.domElement);
let scene, camera;
{script}
let frames = 0;
renderer.setAnimationLoop(() => {{
  renderer.render(scene, camera);
  if (++frames === 3) window.ready = true;
}});
</script>"#
    )
}

const MODELS: &str = r#"
scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight());
camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 100);
camera.position.set(0, 4, 14);
camera.lookAt(0, 2, 0);
const { scene: crate } = await new GLTFLoader().loadAsync("assets/models/crate.glb");
// The new games' own helper: as tall as asked, feet at 0, whatever size the file has.
const { loadFiles, character } = await import("./src/assets.js");
await loadFiles(["assets/models/crate.glb"]);
const { object: tall } = character("assets/models/crate.glb", 1.7);
const around = new THREE.Box3().setFromObject(tall);
window.tall = [around.min.y, around.max.y];
const crates = new THREE.Group();
crates.name = "crates";
scene.add(crates);
for (let i = 0; i < 6; i++) {
  const holder = new THREE.Group();
  holder.name = `holder-${i}`;
  holder.position.x = i;
  holder.add(crate.clone());
  crates.add(holder);
}
// One turned over beside them, by itself.
const other = crate.clone();
other.position.set(7, 0, -3);
scene.add(other);
// A box of 4 m on two bones; the upper one leans, and it moved since it was made.
const worm = new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 4, 1, 1, 8, 1).translate(0, 2, 0),
  new THREE.MeshStandardMaterial());
worm.name = "worm";
const { position } = worm.geometry.attributes;
const index = [], weight = [];
for (let i = 0; i < position.count; i++) {
  index.push(position.getY(i) > 2 ? 1 : 0, 0, 0, 0);
  weight.push(1, 0, 0, 0);
}
worm.geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(index, 4));
worm.geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weight, 4));
const low = new THREE.Bone(), high = new THREE.Bone();
high.position.y = 2;
low.add(high);
worm.add(low);
worm.bind(new THREE.Skeleton([low, high]));
high.rotation.z = 0.2;
worm.position.x = -4;
scene.add(worm);
window.worm = worm;
const bricks = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 5);
bricks.name = "bricks";
for (let i = 0; i < 5; i++) {
  bricks.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 2 - 4, 5, 0));
}
scene.add(bricks);
const ghost = new THREE.Mesh(new THREE.BoxGeometry(9, 9, 1), new THREE.MeshBasicMaterial());
ghost.position.set(0, 4, 5);
ghost.visible = false;
scene.add(ghost);
window.spot = (x, y, z) => {
  const p = new THREE.Vector3(x, y, z).project(camera);
  return [((p.x + 1) / 2) * 640, ((1 - p.y) / 2) * 400];
};
"#;

const MANY: &str = r#"
const first = new THREE.Scene();
first.name = "many";
let deep = first;
for (let i = 0; i < 60; i++) {
  const g = new THREE.Group();
  g.name = `deep${String.fromCharCode(97 + (i % 26))}`;
  for (let k = 0; k < 40; k++) g.add(Object.assign(new THREE.Group(), { name: `n${k}x` }));
  deep.add(g);
  deep = g;
}
first.add(Object.assign(new THREE.Group(), { name: "beside" }));
window.total = 0;
first.traverse(() => total++);
const second = new THREE.Scene();
second.name = "second";
const ball = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial());
ball.name = "ball";
second.add(ball);
camera = new THREE.OrthographicCamera(-4, 4, 2.5, -2.5, 0.1, 50);
camera.position.z = 10;
scene = first;
window.swap = () => (scene = scene === first ? second : first);
"#;

/// Walkers on a platform 4 m long: one that turns in time, one that doesn't, one in the ground;
/// a place without a model, and a camera that moves nothing.
const WALKERS: &str = r##"
scene = new THREE.Scene();
scene.background = new THREE.Color("#204060");
scene.add(new THREE.HemisphereLight(0xffffff, 0xffffff, 3));
camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 100);
camera.position.set(0, 2, 17);
const add = (id, size, x, y, color) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ color }));
  mesh.position.set(x, y, 0);
  mesh.userData.entity = { scene: "scenes/level.json", id };
  mesh.name = id;
  scene.add(mesh);
  return mesh;
};
add("platform", [4, 1, 3], 0, -0.5, "#446633");
const mark = new THREE.Group();
mark.userData.entity = { scene: "scenes/level.json", id: "nobody" };
scene.add(mark);
const good = add("good", [0.4, 0.4, 0.4], 0, 0.2, "#999999");
const over = add("over", [0.4, 0.4, 0.4], 0, 0.2, "#ff2010");
const deep = add("deep", [0.4, 0.4, 0.4], 0, 0, "#999999");
// Its code moves the mark, not the model.
const stuckMark = new THREE.Group();
stuckMark.userData.entity = { scene: "scenes/level.json", id: "stuck" };
scene.add(stuckMark);
add("stuck", [0.4, 0.4, 0.4], 1.7, 0.2, "#999999");
setInterval(() => {
  stuckMark.position.x = Math.sin(performance.now() / 300);
  const t = performance.now() / 300;
  good.position.x = Math.sin(t) * 1.5;
  deep.position.x = Math.cos(t) * 1.5;
  over.position.x = Math.sin(t) * 3.5;
}, 16);
"##;

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs Chrome and Python Playwright"]
async fn the_scene_view_and_the_asset_viewer_see_a_running_game() {
    const ORIGIN: &str = "http://oxide.test";
    let tmp = tempfile::tempdir().expect("tmp");
    let store = Store::open_in_memory().await.expect("store");
    let previews = Previews::new(&[], false, vec![ORIGIN.into()]);
    let games = Games::new(store, previews, tmp.path().join("oxide"));
    let game = games
        .create(CreateGame {
            title: "Seen".into(),
            place: tmp.path().to_string_lossy().into_owned(),
            template: GameTemplate::Platformer,
        })
        .await
        .expect("creates");
    let folder = Path::new(&game.folder);
    let write = |path: &str, content: &[u8]| {
        let file = folder.join(path);
        std::fs::create_dir_all(file.parent().expect("parent")).expect("dirs");
        std::fs::write(file, content).expect("writes");
    };
    write("test-models.html", test_page(MODELS).as_bytes());
    write("test-many.html", test_page(MANY).as_bytes());
    write("test-walkers.html", test_page(WALKERS).as_bytes());
    write(
        "test-plain.html",
        b"<canvas></canvas><script>window.ready = true</script>",
    );
    write("assets/models/crate.glb", &crate_glb(2.0));
    games
        .checkpoint(&game.id, "A tall crate")
        .await
        .expect("keeps");
    write("assets/models/crate.glb", &crate_glb(1.0));
    let old = games
        .asset_versions(&game.id, "assets/models/crate.glb")
        .await
        .expect("versions");
    assert_eq!(old.len(), 1, "{old:?}");
    let session = games.play(&game.id).await.expect("plays");
    let chrome = std::env::var("OXIDE_TEST_CHROME").unwrap_or_else(|_| "google-chrome".into());
    let python = std::env::var("OXIDE_TEST_PYTHON").unwrap_or_else(|_| "python3".into());
    let mut run = tokio::process::Command::new(&python);
    run.arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/drive_scene.py"))
        .args([&chrome, ORIGIN, &session.base_url, &old[0].hash]);
    // Where to keep a picture of the viewer, to look at it.
    run.args(std::env::var("OXIDE_TEST_PICTURE").ok());
    let out = run.output().await.expect("runs the driver");
    println!("{}", String::from_utf8_lossy(&out.stdout));
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// A game to test the runtime with: bodies pushed by chance, keys, the mouse, a wheel, a button,
/// a timer and a save. `?plant=…` puts in one fault for `check()` to find.
const RUNTIME_PAGE: &str = r##"<!doctype html><title>Test</title><link rel="icon" href="data:," />
<style>body { margin: 0 } canvas { display: block }</style>
<script type="importmap">{ "imports": { "oxide-game": "./lib/oxide-game/oxide-game.js" } }</script>
<canvas id="view" width="640" height="300"></canvas><div><button id="plus">+</button></div>
<script type="module" src="test-runtime.js"></script>"##;

const RUNTIME_GAME: &str = r##"import { createRuntime, note, after } from "oxide-game";
const ask = new URLSearchParams(location.search);
const plant = ask.get("plant");
const config = { push: 3 };
const game = (window.game = {
  config, steps: 0, bodies: [], dice: [], heard: 0, wheel: 0, plus: 0, late: 0, best: 0,
  clock: { last: 0, perSecond: 0 }, dts: new Set(), self: null,
});
game.self = game; // a loop
let keys = {}, drag = null, rolls = 0, drawn = 0;
const thing = (id, x, z) => ({ id, x, z, vx: 0, sight: Infinity });
const canvas = document.getElementById("view");
const standIn = { isObject3D: true, isMesh: true, userData: { placeholder: true }, traverse(f) { f(this); } };
const rt = createRuntime({
  state: game,
  init() {
    game.best = Number(localStorage.getItem("best") ?? 0);
    game.bodies.push(thing("ball", Math.random(), 1), thing("stone", 4, 2), thing("exit", 9, 9));
    if (plant === "off") game.bodies[1].x = 500;
    if (plant === "wall") game.bodies[1].x = 15.5;
    if (plant === "standin") game.bodies[1].mesh = standIn;
    addEventListener("keydown", (e) => { keys[e.code] = true; game.heard += Math.random(); });
    addEventListener("keyup", (e) => { keys[e.code] = false; });
    canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); drag = e.offsetX; });
    canvas.addEventListener("pointermove", (e) => {
      if (drag !== null) { game.bodies[1].z += (e.offsetX - drag) / 1000; drag = e.offsetX; }
    });
    canvas.addEventListener("pointerup", () => (drag = null));
    addEventListener("wheel", (e) => (game.wheel += e.deltaY));
    document.getElementById("plus").addEventListener("click", () => game.plus++);
  },
  update(dt) {
    game.steps++;
    game.dts.add(dt);
    const now = performance.now();
    if (game.clock.last) game.clock.perSecond = Math.round((now - game.clock.last) * 60);
    game.clock.last = now;
    const [ball] = game.bodies;
    ball.vx = Math.max(-1, Math.min(1, ball.vx + (Math.random() - 0.5) * dt * config.push));
    ball.x = Math.max(0, Math.min(10, ball.x + (ball.vx + (keys.KeyD ? 2 : 0)) * dt));
    if (rolls > 0) { rolls--; game.dice.push(Math.floor(Math.random() * 6)); }
    if (game.steps % 30 === 0) note("push", { by: config.push, x: ball.x });
    if (plant === "chance") ball.z = 1 + new Date().getMilliseconds() / 5000 + self.crypto.getRandomValues(new Uint8Array(1))[0] / 1e6;
    if (plant === "drawing") ball.z = 1 + (drawn > 0 ? 0.5 : 0);
    if (plant === "nan") game.bodies[1].x = NaN;
  },
  render() {
    drawn++;
    canvas.getContext("2d").fillRect(0, 0, 5, 5);
  },
  commands: {
    throwDice: (n) => void (rolls = n * 20),
    later: (ms) => void after(ms, () => game.late++),
    save: (n) => localStorage.setItem("best", n),
  },
  entities: () => game.bodies,
  walkable: (x, z) => x < 15 && !(plant === "closed" && z > 7 && z < 8),
  bounds: () => [-1, -1, 20, 12],
});
if (plant === "model") await fetch("assets/none.glb");
await rt.start({ dev: ask.get("dev") !== "false" });
"##;

/// The page the first example of GAME-RUNTIME.md runs in: what it takes for granted is here.
const DOC_PAGE: &str = r##"<!doctype html><title>Test</title><link rel="icon" href="data:," />
<script type="importmap">{ "imports": { "oxide-game": "./lib/oxide-game/oxide-game.js" } }</script>
<canvas></canvas>
<script>
  const game = { player: null, enemies: [] };
  const place = (g, x, z) => Object.assign(g.player, { x, z });
  const startLevel = (g) => {
    g.player = { id: "player", x: 0, z: 0, life: 100 };
    g.enemies = [1, 2].map((id) => ({ id, x: 4 * id, z: 5, life: 30 }));
  };
  const strike = (g, id) => (g.player.target = id);
  const moveEverything = (g) => {
    const e = g.enemies.find((x) => x.id === g.player.target);
    if (!e) return;
    const distance = Math.hypot(e.x - g.player.x, e.z - g.player.z);
    noteIt("attack", { target: e.id, result: distance < 2 ? "hit" : "missed", distance });
    if (distance < 2) e.life -= Math.random();
    if (e.life <= 0) g.enemies = g.enemies.filter((x) => x !== e);
  };
  const draw = () => document.querySelector("canvas").getContext("2d").fillRect(0, 0, 1, 1);
  const loadModels = async () => {};
  let noteIt = () => {};
  import("oxide-game").then((m) => (noteIt = m.note));
</script>
<script type="module" src="test-doc.js"></script>"##;

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs Chrome and Python Playwright"]
async fn the_game_runtime_repeats_runs_and_finds_faults() {
    let tmp = tempfile::tempdir().expect("tmp");
    let store = Store::open_in_memory().await.expect("store");
    let previews = Previews::new(&[], false, Vec::new());
    let games = Games::new(store, previews, tmp.path().join("oxide"));
    let game = games
        .create(CreateGame {
            title: "Exact".into(),
            place: tmp.path().to_string_lossy().into_owned(),
            template: GameTemplate::Empty,
        })
        .await
        .expect("creates");
    let folder = Path::new(&game.folder);
    for (path, text) in [
        ("test-runtime.html", RUNTIME_PAGE),
        ("test-runtime.js", RUNTIME_GAME),
        ("test-doc.html", DOC_PAGE),
    ] {
        std::fs::write(folder.join(path), text).expect("writes");
    }
    let session = games.play(&game.id).await.expect("plays");
    let chrome = std::env::var("OXIDE_TEST_CHROME").unwrap_or_else(|_| "google-chrome".into());
    let python = std::env::var("OXIDE_TEST_PYTHON").unwrap_or_else(|_| "python3".into());
    let out = tokio::process::Command::new(&python)
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/drive_runtime.py"))
        .args([&chrome, &session.base_url, &game.folder])
        .arg(folder.join("lib/oxide-game/GAME-RUNTIME.md"))
        .output()
        .await
        .expect("runs the driver");
    println!("{}", String::from_utf8_lossy(&out.stdout));
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}
