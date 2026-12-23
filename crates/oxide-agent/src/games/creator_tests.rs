//! New games, the Code view and checkpoints against real folders (Phase 51).

use std::time::Duration;

use oxide_core::{
    CreateGame, FileChangeKind, GameConsoleLine, GameLeftOutReason, GamePreviewReport,
    GameTemplate, SceneChange,
};

use super::super::chat::{GameSink, skills_besides};
use super::super::checkpoints::Limits;
use super::*;

/// The game folder's files as text.
fn read(folder: &str, path: &str) -> String {
    std::fs::read_to_string(Path::new(folder).join(path)).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn write(folder: &str, path: &str, text: &str) {
    let p = Path::new(folder).join(path);
    std::fs::create_dir_all(p.parent().expect("parent")).expect("dirs");
    std::fs::write(p, text).expect("writes");
}

fn there(folder: &str, path: &str) -> bool {
    Path::new(folder).join(path).exists()
}

async fn added(f: &Fixture, files: &[(&str, &str)]) -> (String, String) {
    let folder = f.game("ember", files);
    let g = f
        .games
        .add(new(&folder, "Ember", None))
        .await
        .expect("adds");
    (g.id, folder)
}

fn stored(f: &Fixture, id: &str) -> usize {
    let mut n = 0;
    let mut open = vec![f.tmp.path().join("oxide/games").join(id).join("files")];
    while let Some(d) = open.pop() {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            if e.path().is_dir() {
                open.push(e.path());
            } else {
                n += 1;
            }
        }
    }
    n
}

#[tokio::test]
async fn each_template_makes_a_whole_game() {
    let f = Fixture::new().await;
    let place = f.tmp.path().join("made");
    for t in GameTemplate::ALL {
        let at = place.join(t.as_str());
        std::fs::create_dir_all(&at).expect("dirs");
        let g = f
            .games
            .create(CreateGame {
                title: "  Fire & <Ice> ".into(),
                place: at.to_string_lossy().into_owned(),
                template: t,
            })
            .await
            .expect("creates");
        assert_eq!((g.title.as_str(), g.template), ("Fire & <Ice>", Some(t)));
        assert_eq!(g.problem, None);
        let page = read(&g.folder, "index.html");
        assert!(page.contains(r#""oxide-game": "./lib/oxide-game/oxide-game.js""#));
        assert!(page.contains("<title>Fire &amp; &lt;Ice&gt;</title>"));
        assert!(read(&g.folder, "MILESTONES.md").starts_with("# Fire & <Ice>: milestones"));
        // Everything the page and the modules name is there.
        for file in [
            "style.css",
            "lib/three/three.module.js",
            "lib/three/three.core.js",
            "lib/oxide-game/oxide-game.js",
            "lib/oxide-game/GAME-RUNTIME.md",
            "lib/oxide-game/LICENSE",
        ] {
            assert!(there(&g.folder, file), "{file}");
        }
        let mut modules = vec!["src/main.js".to_owned()];
        let mut seen = Vec::new();
        while let Some(m) = modules.pop() {
            if seen.contains(&m) {
                continue;
            }
            let text = read(&g.folder, &m);
            assert!(!text.contains("{{"), "{m}: a placeholder is left");
            for part in text.split("from \"").skip(1) {
                let name = part.split('"').next().expect("quoted");
                if let Some(addon) = name.strip_prefix("three/addons/") {
                    assert!(
                        there(&g.folder, &format!("lib/three/addons/{addon}")),
                        "{name}"
                    );
                } else if name.starts_with('.') {
                    let mut at: Vec<&str> = m.split('/').collect();
                    at.pop();
                    for p in name.split('/') {
                        match p {
                            "." => {}
                            ".." => {
                                at.pop();
                            }
                            p => at.push(p),
                        }
                    }
                    modules.push(at.join("/"));
                }
            }
            seen.push(m);
        }
        assert!(seen.len() >= 6, "{seen:?}");
        assert_eq!(
            there(&g.folder, "lib/rapier/rapier.mjs"),
            t == GameTemplate::Platformer
        );
        assert!(there(&g.folder, "lib/three/LICENSE"));
        // Its project has the folder, and it can be undone to the start.
        let linked = f.store.project_folders(&g.project_id).await.expect("lists");
        assert_eq!(linked[0].path, g.folder);
        let c = f.games.checkpoints(&g.id).await.expect("lists");
        assert_eq!(c.list[0].label, "The new game");
    }
}

#[tokio::test]
async fn a_new_game_needs_an_empty_or_new_folder() {
    let f = Fixture::new().await;
    let place = f.tmp.path().join("games");
    std::fs::create_dir_all(&place).expect("dirs");
    let at = place.to_string_lossy().into_owned();
    let place_for = async |title: &str| {
        let n = f.games.new_folder(&at, title).await.expect("looks");
        let name = Path::new(&n.folder)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned());
        (name.unwrap_or_default(), n.problem.is_some())
    };
    // An empty folder is the game's; files systems leave behind don't count.
    std::fs::write(place.join("desktop.ini"), "").expect("writes");
    assert_eq!(place_for("Swamp").await, ("games".into(), false));
    // One with files gets a folder named after the game.
    std::fs::write(place.join("notes.txt"), "mine").expect("writes");
    assert_eq!(
        place_for("Tårn i sumpen!").await,
        ("tårn-i-sumpen".into(), false)
    );
    assert_eq!(place_for("???").await, ("game".into(), false));
    assert_eq!(place_for("CON").await, ("game-con".into(), false));
    std::fs::create_dir_all(place.join("swamp")).expect("dirs");
    assert_eq!(place_for("Swamp").await, ("swamp".into(), false));
    std::fs::write(place.join("swamp/save.txt"), "mine").expect("writes");
    assert_eq!(place_for("Swamp").await, ("swamp".into(), true));
    let create = async |title: &str, place: &Path| {
        f.games
            .create(CreateGame {
                title: title.into(),
                place: place.to_string_lossy().into_owned(),
                template: GameTemplate::Empty,
            })
            .await
    };
    let e = create("Swamp", &place).await.expect_err("refused");
    assert!(e.to_string().contains("something in this folder"), "{e}");
    assert!(create(" ", &place).await.is_err());
    assert!(create("X", &f.tmp.path().join("oxide")).await.is_err());
    assert!(!f.tmp.path().join("oxide/x").exists());
    // Nothing was written, and no project is left behind.
    assert_eq!(
        std::fs::read_dir(place.join("swamp"))
            .expect("reads")
            .count(),
        1
    );
    assert!(f.store.list_projects().await.expect("lists").is_empty());
}

#[tokio::test]
async fn the_code_view_reads_and_saves_only_the_games_files() {
    let f = Fixture::new().await;
    let (id, folder) = added(
        &f,
        &[
            ("index.html", "<p>"),
            ("src/main.js", "\u{feff}a\r\nb\r\n"),
            ("node_modules/x.js", ""),
            ("_to_delete/old.js", ""),
        ],
    )
    .await;
    std::fs::write(Path::new(&folder).join("pic.png"), [0u8, 159, 146, 150]).expect("writes");
    let list = f.games.files(&id).await.expect("lists");
    let paths: Vec<_> = list.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(paths, ["index.html", "pic.png", "src/main.js"]);
    assert!(!list.more);

    let main = f.games.read_file(&id, "src/main.js").await.expect("reads");
    assert_eq!(main.text.as_deref(), Some("a\nb\n"));
    let pic = f.games.read_file(&id, "pic.png").await.expect("reads");
    assert!(pic.text.is_none() && pic.problem.is_some());

    // The file keeps its line endings and byte order mark.
    let save = async |path: &str, text: &str, base: Option<&str>| {
        f.games.save_file(&id, path, text, base).await
    };
    save("src/main.js", "a\nc\n", Some("a\nb\n"))
        .await
        .expect("saves");
    assert_eq!(read(&folder, "src/main.js"), "\u{feff}a\r\nc\r\n");
    // It changed meanwhile: nothing is lost.
    let e = save("src/main.js", "mine", Some("a\nb\n")).await;
    assert!(
        e.expect_err("refused")
            .to_string()
            .contains("changed on disk")
    );
    assert!(save("src/main.js", "mine", None).await.is_err());
    save("src/new/x.js", "x\n", None).await.expect("saves");
    assert_eq!(read(&folder, "src/new/x.js"), "x\n");

    f.games
        .rename_file(&id, "src/new/x.js", "src/y.js")
        .await
        .expect("renames");
    assert!(there(&folder, "src/y.js") && !there(&folder, "src/new/x.js"));
    f.games.delete_file(&id, "src/y.js").await.expect("deletes");
    assert!(there(&folder, "_to_delete/src/y.js"));

    let outside = f.tmp.path().join("code/secret.txt");
    std::fs::write(&outside, "secret").expect("writes");
    for bad in [
        "../secret.txt",
        "src/../../secret.txt",
        "/etc/passwd",
        "C:/x",
        "..\\secret.txt",
        "",
        "_to_delete/old.js",
    ] {
        assert!(f.games.read_file(&id, bad).await.is_err(), "{bad}");
        assert!(save(bad, "x", None).await.is_err(), "{bad}");
        assert!(f.games.delete_file(&id, bad).await.is_err(), "{bad}");
        assert!(f.games.rename_file(&id, "index.html", bad).await.is_err());
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, Path::new(&folder).join("link.txt")).expect("links");
        assert!(f.games.read_file(&id, "link.txt").await.is_err());
        assert!(save("link.txt", "x", Some("secret")).await.is_err());
        let list = f.games.files(&id).await.expect("lists");
        assert!(list.files.iter().all(|f| f.path != "link.txt"));
    }
    assert_eq!(std::fs::read_to_string(&outside).expect("reads"), "secret");
}

#[tokio::test]
async fn checkpoints_keep_each_content_once_and_leave_out_what_they_should() {
    let f = Fixture::with(Limits {
        max_file: 1_000,
        max_store: 100_000,
    })
    .await;
    let big = "x".repeat(2_000);
    let (id, folder) = added(
        &f,
        &[
            ("index.html", "page"),
            ("a.txt", "same"),
            ("b.txt", "same"),
            ("big.bin", &big),
            ("node_modules/m.js", "m"),
            (".git/HEAD", "h"),
            ("_to_delete/old.txt", "o"),
        ],
    )
    .await;
    let c = f.games.checkpoint(&id, "One").await.expect("makes");
    let c = c.expect("a first one");
    assert_eq!((c.summary.files, c.summary.change_count), (3, 0));
    assert_eq!(c.summary.left_out.len(), 1);
    assert_eq!(c.summary.left_out[0].path, "big.bin");
    assert_eq!(c.summary.left_out[0].reason, GameLeftOutReason::TooLarge);
    assert_eq!(stored(&f, &id), 2, "two different contents");
    // Nothing changed: no new one.
    assert_eq!(f.games.checkpoint(&id, "Two").await.expect("looks"), None);
    // Same size and right after the last one: noticed all the same.
    write(&folder, "a.txt", "SAME");
    std::fs::remove_file(Path::new(&folder).join("b.txt")).expect("removes");
    write(&folder, "src/new.js", "n");
    let c = f.games.checkpoint(&id, "Two").await.expect("makes");
    let c = c.expect("changed");
    let changes: Vec<_> = c
        .summary
        .changes
        .iter()
        .map(|c| (c.path.as_str(), c.kind))
        .collect();
    assert_eq!(
        changes,
        [
            ("a.txt", FileChangeKind::Changed),
            ("src/new.js", FileChangeKind::Added),
            ("b.txt", FileChangeKind::Deleted),
        ]
    );
    assert_eq!(stored(&f, &id), 4);
    let list = f.games.checkpoints(&id).await.expect("lists");
    let labels: Vec<_> = list.list.iter().map(|c| c.label.as_str()).collect();
    assert_eq!(labels, ["Two", "One"]);
    assert_eq!(list.problem, None);
    // They go with the game.
    f.games.remove(&id).await.expect("removes");
    assert_eq!(stored(&f, &id), 0);
}

#[tokio::test]
async fn a_restore_shows_its_plan_and_can_be_undone() {
    let f = Fixture::new().await;
    let (id, folder) = added(
        &f,
        &[("index.html", "v1"), ("gone.js", "g"), ("keep.js", "k")],
    )
    .await;
    let bin = Path::new(&folder).join("model.glb");
    std::fs::write(&bin, [0u8, 255, 1, 254]).expect("writes");
    let one = f.games.checkpoint(&id, "One").await.expect("makes");
    let one = one.expect("made").id;

    write(&folder, "index.html", "broken");
    std::fs::write(&bin, [9u8, 9, 9]).expect("writes");
    std::fs::remove_file(Path::new(&folder).join("gone.js")).expect("removes");
    write(&folder, "made/a.js", "a");
    write(&folder, "made/b.js", "b");

    let plan = f.games.restore_plan(&id, &one).await.expect("plans");
    assert_eq!(plan.replaced, ["index.html", "model.glb"]);
    assert_eq!(plan.returned, ["gone.js"]);
    let newer: Vec<_> = plan.newer.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(newer, ["made/a.js", "made/b.js"]);
    assert_eq!(
        read(&folder, "index.html"),
        "broken",
        "a plan changes nothing"
    );

    // Only a file made since can be ticked; anything else in the list is ignored.
    let failed = f
        .games
        .restore(
            &id,
            &one,
            vec!["made/a.js".into(), "keep.js".into(), "../code".into()],
        )
        .await
        .expect("restores");
    assert!(failed.is_empty(), "{failed:?}");
    assert_eq!(read(&folder, "index.html"), "v1");
    assert_eq!(std::fs::read(&bin).expect("reads"), [0u8, 255, 1, 254]);
    assert_eq!(read(&folder, "gone.js"), "g");
    assert_eq!(read(&folder, "keep.js"), "k");
    assert!(!there(&folder, "made/a.js") && there(&folder, "made/b.js"));

    let list = f.games.checkpoints(&id).await.expect("lists").list;
    let labels: Vec<_> = list.iter().map(|c| c.label.as_str()).collect();
    assert_eq!(labels, ["Restored “One”", "Before restoring “One”", "One"]);
    // Undo: back to how it was before.
    let failed = f.games.restore(&id, &list[1].id, vec!["gone.js".into()]);
    assert!(failed.await.expect("restores").is_empty());
    assert_eq!(read(&folder, "index.html"), "broken");
    assert_eq!(std::fs::read(&bin).expect("reads"), [9u8, 9, 9]);
    assert!(there(&folder, "made/a.js") && !there(&folder, "gone.js"));
}

#[tokio::test]
async fn a_restore_never_loses_what_isnt_in_a_checkpoint() {
    let f = Fixture::with(Limits {
        max_file: 1_000,
        max_store: 100_000,
    })
    .await;
    let (id, folder) = added(&f, &[("index.html", "page"), ("level.dat", "small")]).await;
    let one = f.games.checkpoint(&id, "One").await.expect("makes");
    let one = one.expect("made").id;
    // It grew past the limit, so its present content is nowhere else.
    let grown = "y".repeat(5_000);
    write(&folder, "level.dat", &grown);
    write(&folder, "index.html", "other");
    write(&folder, "huge.bin", &grown);
    let plan = f.games.restore_plan(&id, &one).await.expect("plans");
    assert!(
        plan.newer.is_empty(),
        "a file Oxide can't keep isn't offered"
    );
    let failed = f
        .games
        .restore(&id, &one, vec!["huge.bin".into()])
        .await
        .expect("restores");
    assert_eq!(failed.len(), 1);
    assert!(
        failed[0].starts_with("level.dat: left as it is"),
        "{failed:?}"
    );
    assert_eq!(read(&folder, "level.dat"), grown);
    assert!(there(&folder, "huge.bin"));
    assert_eq!(read(&folder, "index.html"), "page");

    // A content that disappeared from Oxide's folder: nothing changes at all.
    write(&folder, "index.html", "newest");
    let kept = f.tmp.path().join("oxide/games").join(&id).join("files");
    std::fs::remove_dir_all(kept).expect("removes");
    let e = f.games.restore(&id, &one, Vec::new()).await;
    assert!(
        e.expect_err("refused")
            .to_string()
            .contains("no longer has")
    );
    assert_eq!(read(&folder, "index.html"), "newest");
}

#[tokio::test]
async fn the_oldest_checkpoints_make_room() {
    let f = Fixture::with(Limits {
        max_file: 1_000,
        max_store: 2_500,
    })
    .await;
    let (id, folder) = added(&f, &[("index.html", "p")]).await;
    let mut last = String::new();
    for i in 0..5 {
        last = format!("{i}").repeat(900);
        write(&folder, "level.dat", &last);
        f.games
            .checkpoint(&id, &format!("C{i}"))
            .await
            .expect("makes");
    }
    let list = f.games.checkpoints(&id).await.expect("lists").list;
    let labels: Vec<_> = list.iter().map(|c| c.label.as_str()).collect();
    assert_eq!(labels, ["C4", "C3"]);
    assert_eq!(stored(&f, &id), 3, "the page and two levels");
    f.games
        .restore(&id, &list[1].id, Vec::new())
        .await
        .expect("still whole");
    assert_eq!(read(&folder, "level.dat"), "3".repeat(900));
    write(&folder, "level.dat", &last);

    // A folder that is too large says so, and keeps the checkpoints it has.
    for i in 0..4 {
        write(&folder, &format!("big{i}.dat"), &"z".repeat(990));
    }
    assert!(f.games.checkpoint(&id, "Too much").await.is_err());
    let c = f.games.checkpoints(&id).await.expect("lists");
    assert!(c.problem.is_some_and(|p| p.contains("larger than")));
    assert!(!c.list.is_empty());
}

/// Answers `game_preview` like the window would.
struct Window {
    games: Games,
    report: Option<GamePreviewReport>,
}

impl GameSink for Window {
    fn files_changed(&self, _: &str, _: &str, _: bool) {}
    fn preview_request(&self, request_id: &str, _: &str, wait_ms: u32, look_at: Option<&str>) {
        assert_eq!((wait_ms, look_at), (200, Some("troll")));
        if let Some(r) = self.report.clone() {
            assert!(!self.games.answer_preview("someone else's", r.clone()));
            assert!(self.games.answer_preview(request_id, r));
        }
    }
    fn model_request(&self, _: &str, _: &str, _: &str, _: i64) {}
}

/// Makes pictures of models like the window would, and keeps what it was asked for.
struct Painter {
    games: Games,
    asked: std::sync::Mutex<Vec<String>>,
}

impl GameSink for Painter {
    fn files_changed(&self, _: &str, _: &str, _: bool) {}
    fn preview_request(&self, _: &str, _: &str, _: u32, _: Option<&str>) {}
    fn model_request(&self, request_id: &str, _: &str, path: &str, modified_at: i64) {
        assert!(modified_at > 0);
        self.asked.lock().expect("asked").push(path.to_owned());
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new(&mut jpeg)
            .encode_image(&image::RgbImage::new(20, 10))
            .expect("a picture");
        use base64::Engine as _;
        let data = base64::engine::general_purpose::STANDARD.encode(jpeg);
        let url = format!("data:image/jpeg;base64,{data}");
        assert!(!self.games.answer_look("someone else's", None));
        // The second model's picture can't be made.
        let url = (!path.contains("two")).then_some(url);
        assert!(self.games.answer_look(request_id, url));
    }
}

#[tokio::test]
async fn a_model_the_ai_wrote_is_measured_and_shown_from_its_front() {
    use oxide_core::ContentBlock;
    let glb = crate::tools::gltf::tests::sample_glb();
    let f = Fixture::new().await;
    let (id, folder) = added(&f, &[("index.html", "x")]).await;
    let put = |path: &str, bytes: &[u8]| {
        let file = std::path::Path::new(&folder).join(path);
        std::fs::create_dir_all(file.parent().expect("parent")).expect("dirs");
        std::fs::write(file, bytes).expect("writes");
    };
    put("mine.glb", &glb);
    let chat = f
        .store
        .start_conversation(oxide_core::StartConversation {
            text: "hi".into(),
            model: "p/m".into(),
            project_id: Some(f.store.get_game(&id).await.expect("reads").project_id),
            attachments: Vec::new(),
            folders: Vec::new(),
            tools: None,
            game_id: None,
        })
        .await
        .expect("starts")
        .0;
    let turn = f.games.turn(&chat.id, false).await.expect("a game's chat");
    turn.before_change().await;
    // What was there before isn't the AI's; nothing new, nothing said.
    assert!(turn.new_models(true).await.is_empty());

    // The game isn't open: the numbers, and how to check the front in Blender.
    put("assets/troll.glb", &glb);
    let said = turn.new_models(true).await;
    let [ContentBlock::Text { text }] = &said[..] else {
        panic!("{said:?}")
    };
    assert!(
        text.contains("assets/troll.glb is 1 × 1.8 × 0.5 m (width × height × depth)")
            && text.contains("lowest point is at y = 0")
            && text.contains("view from −Y"),
        "{text}"
    );
    assert!(turn.new_models(true).await.is_empty(), "told once");

    // Open: a picture with each, as far as one can be made.
    let painter = std::sync::Arc::new(Painter {
        games: f.games.clone(),
        asked: Default::default(),
    });
    f.games.set_sink(painter.clone());
    f.games.play(&id).await.expect("plays");
    let mut left = crate::tools::gltf::tests::sample_json();
    left["nodes"][1] = serde_json::json!({"mesh": 0, "scale": [0.5, 0.5, 0.5]});
    put("assets/one.gltf", left.to_string().as_bytes());
    put("assets/two.glb", &glb);
    let said = turn.new_models(true).await;
    let kinds: Vec<_> = said
        .iter()
        .map(|b| match b {
            ContentBlock::Text { text } => text.clone(),
            ContentBlock::Image { .. } => "picture".into(),
            other => panic!("{other:?}"),
        })
        .collect();
    assert_eq!(kinds.len(), 3, "{kinds:?}");
    assert!(
        kinds[0].contains("0.5 × 0.9 × 0.25 m")
            && kinds[0].contains("still carries a scale of 0.5")
            && kinds[0].contains("Don't set obj.scale")
            && kinds[0].contains("turn the model 180° around Z"),
        "{}",
        kinds[0]
    );
    assert_eq!(kinds[1], "picture");
    assert!(kinds[2].contains("no picture"), "{}", kinds[2]);
    assert_eq!(
        *painter.asked.lock().expect("asked"),
        ["assets/one.gltf", "assets/two.glb"]
    );
    // A script that wrote none: said once, until the next export.
    let unexported = || match turn.unexported() {
        Some(ContentBlock::Text { text }) => text,
        _ => String::new(),
    };
    assert!(unexported().contains("assets/two.glb is still as Oxide last saw it"));
    assert_eq!(unexported(), "");
    // Another size than last time is pointed out.
    left["nodes"][1] = serde_json::json!({"mesh": 0});
    put("assets/one.gltf", left.to_string().as_bytes());
    let said = turn.new_models(true).await;
    let Some(ContentBlock::Text { text }) = said.first() else {
        panic!("{said:?}")
    };
    assert!(
        text.contains("Before this call it was 0.9 m high"),
        "{text}"
    );
    assert!(!text.contains("carries a scale"), "{text}");
    // A file tool's change is only remembered.
    put("assets/three.glb", &glb);
    assert!(turn.new_models(false).await.is_empty());
    assert!(turn.new_models(true).await.is_empty());
}

#[tokio::test]
async fn a_model_is_turned_in_its_file_with_a_checkpoint() {
    let glb = crate::tools::gltf::tests::sample_glb();
    let f = Fixture::new().await;
    let (id, folder) = added(&f, &[("index.html", "x")]).await;
    let file = std::path::Path::new(&folder).join("hero.glb");
    std::fs::write(&file, &glb).expect("writes");
    f.games.turn_model(&id, "hero.glb").await.expect("turns");
    assert_ne!(std::fs::read(&file).expect("reads"), glb);
    assert_eq!(
        labels(&f, &id).await,
        ["Turned hero.glb around", "Your own changes"]
    );
    assert_eq!(
        f.games
            .asset_versions(&id, "hero.glb")
            .await
            .expect("v")
            .len(),
        1
    );
    std::fs::write(&file, "broken").expect("writes");
    for path in ["hero.glb", "index.html", "../hero.glb"] {
        assert!(f.games.turn_model(&id, path).await.is_err(), "{path}");
    }
    assert_eq!(std::fs::read(&file).expect("reads"), b"broken");
}

#[tokio::test]
async fn game_preview_reports_a_good_page_a_broken_one_and_no_window() {
    let f = Fixture::new().await;
    let (id, _) = added(&f, &[("index.html", "p")]).await;
    let chat = f
        .store
        .start_conversation(oxide_core::StartConversation {
            text: "hi".into(),
            model: "p/m".into(),
            project_id: Some(f.store.get_game(&id).await.expect("reads").project_id),
            attachments: Vec::new(),
            folders: Vec::new(),
            tools: None,
            game_id: None,
        })
        .await
        .expect("starts")
        .0;
    let turn = f.games.turn(&chat.id, false).await.expect("a game's chat");
    let look = async |report: Option<GamePreviewReport>| {
        f.games.set_sink(std::sync::Arc::new(Window {
            games: f.games.clone(),
            report,
        }));
        let out = turn
            .preview(&serde_json::json!({"wait_ms": 200, "look_at": " troll "}))
            .await;
        let text = match &out.content[0] {
            oxide_core::ContentBlock::Text { text } => text.clone(),
            other => panic!("{other:?}"),
        };
        (text, out.content.len(), out.is_error)
    };
    // Not open anywhere: said at once.
    let (text, _, failed) = look(None).await;
    assert!(failed && text.contains("isn't open"), "{text}");

    f.games.play(&id).await.expect("plays");
    let mut jpg = Vec::new();
    image::RgbImage::from_pixel(64, 36, image::Rgb([200, 80, 20]))
        .write_with_encoder(image::codecs::jpeg::JpegEncoder::new(&mut jpg))
        .expect("encodes");
    let good = GamePreviewReport {
        started: true,
        drawn: true,
        console: vec![GameConsoleLine {
            level: "log".into(),
            text: "ready".into(),
            at: None,
            count: 1,
        }],
        picture: Some(format!("data:image/jpeg;base64,{}", STANDARD.encode(jpg))),
        ..GamePreviewReport::default()
    };
    let near = GamePreviewReport {
        seen: vec!["troll stands on bridge".into()],
        close_up: good.picture.clone(),
        ..good.clone()
    };
    let (text, blocks, _) = look(Some(near)).await;
    assert!(
        blocks == 3
            && text.contains("Seen while it ran:\n- troll stands on bridge")
            && text.contains("second picture is the close-up"),
        "{text}"
    );
    let (text, blocks, failed) = look(Some(good.clone())).await;
    assert!(!failed && blocks == 2 && !text.contains("Seen"), "{text}");
    assert!(text.contains("loaded and draws. No errors."), "{text}");
    assert!(text.contains("[log] ready"), "{text}");
    assert!(text.contains("HUD"), "{text}");

    let broken = GamePreviewReport {
        started: true,
        console: vec![GameConsoleLine {
            level: "error".into(),
            text: "Unexpected token".into(),
            at: Some("src/main.js:3:1".into()),
            count: 2,
        }],
        picture: Some("data:text/html;base64,AAAA".into()),
        ..GamePreviewReport::default()
    };
    let (text, blocks, failed) = look(Some(broken)).await;
    assert!(!failed && blocks == 1, "{text}");
    assert!(text.contains("has drawn nothing. 2 errors."), "{text}");
    assert!(
        text.contains("[error] Unexpected token (src/main.js:3:1) ×2"),
        "{text}"
    );
    assert!(text.contains("There is no picture"), "{text}");

    // The window went away while it was asked.
    f.games.set_preview_timeout(Duration::from_millis(50));
    let (text, _, failed) = look(None).await;
    assert!(failed && text.contains("isn't open"), "{text}");
}

#[test]
fn the_users_own_skills_win() {
    let names = |taken: &[&str]| -> Vec<String> {
        let taken: Vec<String> = taken.iter().map(|t| (*t).to_owned()).collect();
        skills_besides(&taken).into_iter().map(|(n, _)| n).collect()
    };
    assert_eq!(names(&[]), ["game-assets", "playtest"]);
    assert_eq!(names(&["Playtest", "other"]), ["game-assets"]);
    assert!(skills_besides(&[]).iter().all(|(_, d)| d.len() > 40));
}

// ----- Scenes and models (Phase 51b) -----

const LEVEL: &str = r#"{ "version": 1, "entities": [
    { "id": "tree", "shape": "cone", "rotation": [0, 45, 0], "scale": [2, 2, 2] }
] }"#;

async fn labels(f: &Fixture, id: &str) -> Vec<String> {
    let c = f.games.checkpoints(id).await.expect("lists");
    c.list.into_iter().map(|c| c.label).collect()
}

#[tokio::test]
async fn numbers_typed_in_the_scene_view_reach_the_file_and_can_be_undone() {
    let f = Fixture::new().await;
    let (id, folder) = added(
        &f,
        &[
            ("index.html", "x"),
            ("scenes/level.json", LEVEL),
            ("a/barrel.glb", "glb"),
        ],
    )
    .await;
    let scenes = f.games.scenes(&id).await.expect("lists");
    assert_eq!(
        (scenes.len(), scenes[0].path.as_str()),
        (1, "scenes/level.json")
    );
    let to = |position, rotation, scale| SceneChange::Transform {
        id: "tree".into(),
        position,
        rotation,
        scale,
    };
    let change = async |c| f.games.change_scene(&id, "scenes/level.json", c).await;
    change(to([1.00004, -0.0, 3.5], [0.0; 3], [1.0; 3]))
        .await
        .expect("moves");
    // Usual values aren't written out.
    assert_eq!(
        read(&folder, "scenes/level.json"),
        "{\n  \"version\": 1,\n  \"entities\": [\n    { \"id\": \"tree\", \"shape\": \"cone\", \
         \"position\": [1, 0, 3.5] }\n  ]\n}\n"
    );
    write(&folder, "mine.txt", "by hand");
    change(SceneChange::Place {
        id: "barrel-1".into(),
        model: "a/barrel.glb".into(),
        position: [2.0, 0.5, 0.0],
        solid: true,
    })
    .await
    .expect("places");
    let now = &f.games.scenes(&id).await.expect("lists")[0];
    assert_eq!(now.entities[1].model.as_deref(), Some("a/barrel.glb"));
    assert!(now.entities[1].solid);
    assert_eq!(
        labels(&f, &id).await,
        [
            "Placed barrel-1",
            "Your own changes",
            "Moved tree",
            "Your own changes"
        ]
    );
    // A checkpoint brings the numbers back.
    let first = f
        .games
        .checkpoints(&id)
        .await
        .expect("lists")
        .list
        .pop()
        .expect("one");
    f.games
        .restore(&id, &first.id, vec![])
        .await
        .expect("restores");
    assert_eq!(read(&folder, "scenes/level.json"), LEVEL);

    // Refused, with nothing written and no checkpoint.
    let before = labels(&f, &id).await;
    let far = change(to([0.0; 3], [0.0; 3], [0.0; 3]))
        .await
        .expect_err("no size");
    assert!(far.to_string().contains("each scale"), "{far}");
    let same = change(to([0.0; 3], [0.0, 45.0, 0.0], [2.0; 3])).await;
    // The position is written out now, so it isn't the same text.
    assert!(same.is_ok());
    for path in ["index.html", "../scenes/level.json", "scenes/../index.json"] {
        let c = to([0.0; 3], [0.0; 3], [1.0; 3]);
        assert!(f.games.change_scene(&id, path, c).await.is_err(), "{path}");
    }
    assert_eq!(labels(&f, &id).await.len(), before.len() + 1);
}

#[tokio::test]
async fn a_models_earlier_versions_come_from_the_checkpoints() {
    let f = Fixture::new().await;
    let (id, folder) = added(&f, &[("index.html", "x"), ("a/b.glb", "one")]).await;
    let keep = async |label: &str| {
        f.games.checkpoint(&id, label).await.expect("keeps");
    };
    let versions = async || {
        let v = f.games.asset_versions(&id, "a/b.glb").await.expect("lists");
        v.into_iter()
            .map(|v| (v.checkpoint, v.size))
            .collect::<Vec<_>>()
    };
    assert!(versions().await.is_empty());
    keep("first").await;
    // What it has now isn't an earlier version.
    assert!(versions().await.is_empty());
    write(&folder, "a/b.glb", "second");
    keep("second").await;
    write(&folder, "c.txt", "x");
    keep("something else").await;
    write(&folder, "a/b.glb", "3");
    assert_eq!(
        versions().await,
        [("something else".to_owned(), 6), ("first".to_owned(), 3)]
    );
    // Back at the first content: only the other one differs.
    write(&folder, "a/b.glb", "one");
    assert_eq!(versions().await, [("something else".to_owned(), 6)]);
    assert!(f.games.asset_versions(&id, "c.txt").await.is_err());
    assert!(f.games.asset_versions(&id, "../x.glb").await.is_err());

    // The viewer of the open game shows it, and nothing else of Oxide's.
    let old = f.games.asset_versions(&id, "a/b.glb").await.expect("lists");
    let session = f.games.play(&id).await.expect("plays");
    let get = async |path: &str| {
        let url = format!("{}{path}", session.base_url);
        let (host, rest) = url
            .strip_prefix("http://")
            .and_then(|u| u.split_once('/'))
            .expect("an address");
        let port: u16 = host
            .rsplit_once(':')
            .expect("port")
            .1
            .parse()
            .expect("port");
        crate::preview::tests::fetch(port, host, &format!("/{rest}")).await
    };
    assert_eq!(
        get(&format!("__oxide/old/{}.glb", old[0].hash)).await,
        (200, "second".into())
    );
    let (status, page) = get("__oxide/viewer.html").await;
    // Its page isn't the game's: no bridge in it.
    assert!(status == 200 && page.contains("viewer.js") && !page.contains("oxide-host"));
    assert_eq!(get("__oxide/three/three.module.js").await.0, 200);
    for path in [
        "__oxide/old/index.html",
        "__oxide/old/..%2f..%2findex.html",
        &format!("__oxide/old/{}", "0".repeat(64)),
        "__oxide/rapier/rapier.mjs",
        "__oxide/",
        "__oxide/../index.json",
    ] {
        assert_eq!(get(path).await.0, 404, "{path}");
    }
}
