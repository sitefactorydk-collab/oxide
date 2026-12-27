//! Creative Studio's games on the fake GitHub, with real folders.

use std::path::Path;

use oxide_core::{CreateGame, GameTemplate, ImportGitHubGame, NewGame, github_id_of_game};

use super::*;
use crate::preview::Previews;

struct Game {
    f: Fixture,
    games: Games,
    gh: GitHub,
    /// `game:<id>`.
    id: String,
    game: String,
    folder: std::path::PathBuf,
}

const PAGE: &str = "<!doctype html><title>Ember</title>";

fn write(folder: &Path, path: &str, bytes: &[u8]) {
    let p = folder.join(path);
    std::fs::create_dir_all(p.parent().expect("parent")).expect("dirs");
    std::fs::write(p, bytes).expect("writes");
}

/// A game "Ember" with these files, signed in as `octo`.
async fn game(files: &[(&str, &[u8])]) -> Game {
    let f = fixture().await;
    f.sign_in().await;
    let root = f._dir.path().join("code/ember");
    write(&root, "index.html", PAGE.as_bytes());
    for (p, b) in files {
        write(&root, p, b);
    }
    let data = f._dir.path().join("oxide");
    std::fs::create_dir_all(&data).expect("dirs");
    let previews = Previews::new(std::slice::from_ref(&data), false, Vec::new());
    let games = Games::new(f.store.clone(), previews, data.join("games"));
    let g = games
        .add(NewGame {
            folder: root.to_string_lossy().into_owned(),
            entry: "index.html".into(),
            title: "Ember".into(),
            project_id: None,
        })
        .await
        .expect("adds");
    let gh = f.gh.clone().with_games(games.clone());
    Game {
        id: github_id_of_game(&g.id),
        game: g.id,
        folder: root,
        f,
        games,
        gh,
    }
}

impl Game {
    async fn link_new(&self) -> GitHubStatus {
        self.gh
            .link_new(
                &self.id,
                &GitHubNewRepo {
                    account: "octo".into(),
                    owner: "octo".into(),
                    name: "ember".into(),
                    description: String::new(),
                    private: true,
                },
            )
            .await
            .expect("links")
    }

    async fn push(&self) -> GitHubPushOutcome {
        self.gh
            .push(&self.id, &push_req("Update", false, false))
            .await
            .expect("pushes")
    }

    async fn status(&self) -> GitHubStatus {
        self.gh.status(&self.id, true).await.expect("status")
    }

    fn remote(&self) -> BTreeMap<String, Vec<u8>> {
        self.f.fake.files("octo/ember", "main")
    }

    fn edit(&self, changes: &[(&str, Option<&[u8]>)]) {
        self.f.fake.s().edit("octo/ember", "main", changes);
    }

    fn read(&self, path: &str) -> Option<String> {
        std::fs::read(self.folder.join(path))
            .ok()
            .map(|b| String::from_utf8_lossy(&b).into_owned())
    }

    async fn labels(&self) -> Vec<String> {
        let c = self.games.checkpoints(&self.game).await.expect("lists");
        c.list.into_iter().map(|c| c.label).collect()
    }
}

#[tokio::test]
async fn a_game_goes_to_github_without_what_doesnt_belong_there() {
    let g = game(&[
        ("src/main.js", b"start();\n"),
        ("assets/hero.glb", b"glTF\xff\x00\x01"),
        (".env", b"KEY=1"),
        (".gitignore", b"*.log\n/notes/\n"),
        ("debug.log", b"x"),
        ("notes/todo.md", b"x"),
        ("node_modules/a/index.js", b"x"),
        ("_to_delete/old.js", b"x"),
    ])
    .await;
    let big = std::fs::File::create(g.folder.join("world.bin")).expect("creates");
    big.set_len(oxide_core::MAX_GITHUB_GAME_FILE + 1)
        .expect("grows");
    let s = g.gh.status(&g.id, true).await.expect("status");
    assert_eq!(s.state, GitHubSyncState::NotLinked);
    let s = g.link_new().await;
    assert_eq!(s.state, GitHubSyncState::Ahead);
    assert_eq!(s.message, "Add Ember");
    assert_eq!(s.left_out, ["world.bin (larger than 25 MB)"]);
    assert!(g.f.fake.s().repos["octo/ember"].private);
    // GitHub asks to wait in between.
    g.f.fake.s().busy = 2;
    let out = g.push().await;
    assert_eq!(out.pushed.expect("pushed").files, 4);
    assert_eq!(
        g.remote().keys().collect::<Vec<_>>(),
        ["README.md", "assets/hero.glb", "index.html", "src/main.js"]
    );
    assert_eq!(g.remote()["assets/hero.glb"], b"glTF\xff\x00\x01");
    assert!(g.remote()["README.md"].starts_with(b"# Ember\n"));
    // The README is GitHub's alone.
    assert_eq!(g.read("README.md"), None);
    let s = g.status().await;
    assert_eq!((s.state, s.changes.len()), (GitHubSyncState::UpToDate, 0));

    // Only what changed goes the next time.
    write(&g.folder, "src/main.js", b"start(2);\n");
    std::fs::remove_file(g.folder.join("assets/hero.glb")).expect("removes");
    g.games
        .checkpoint(&g.game, "After: faster start")
        .await
        .expect("keeps");
    let s = g.status().await;
    assert_eq!(s.message, "Faster start");
    assert_eq!(
        kinds(&s),
        [
            ("assets/hero.glb".to_owned(), FileChangeKind::Deleted),
            ("src/main.js".to_owned(), FileChangeKind::Changed),
        ]
    );
    let d = g.gh.file_diff(&g.id, "src/main.js").await.expect("diffs");
    assert_eq!(
        (d.before.as_deref(), d.after.as_deref()),
        (Some("start();\n"), Some("start(2);\n"))
    );
    g.f.fake.clear_log();
    g.push().await;
    assert_eq!(g.f.fake.count("POST /repos/octo/ember/git/blobs"), 1);
    assert!(!g.remote().contains_key("assets/hero.glb"));
}

#[tokio::test]
async fn a_file_that_outgrows_the_limit_stays_on_github() {
    let g = game(&[("world.bin", b"small")]).await;
    g.link_new().await;
    g.push().await;
    let big = std::fs::File::create(g.folder.join("world.bin")).expect("creates");
    big.set_len(oxide_core::MAX_GITHUB_GAME_FILE + 1)
        .expect("grows");
    // Ignored later, but on GitHub already: it goes on being pushed, as in git.
    write(&g.folder, ".gitignore", b"index.html\n");
    write(&g.folder, "index.html", b"<title>Ember 2</title>");
    let s = g.status().await;
    assert_eq!(
        kinds(&s),
        [("index.html".to_owned(), FileChangeKind::Changed)]
    );
    g.push().await;
    assert_eq!(g.remote()["world.bin"], b"small");
    assert!(g.status().await.changes.is_empty());
}

#[tokio::test]
async fn keys_stop_a_games_push() {
    let g = game(&[(
        "src/ai.js",
        b"\nconst k = \"sk-proj-abcdefghijklmnopqrstuvwx\";\n",
    )])
    .await;
    g.link_new().await;
    let out = g.push().await;
    assert!(out.pushed.is_none());
    assert_eq!(
        (out.keys[0].path.as_str(), out.keys[0].line),
        ("src/ai.js", 2)
    );
    let out =
        g.gh.push(&g.id, &push_req("Update", false, true))
            .await
            .expect("pushes");
    assert!(out.pushed.is_some());
}

#[tokio::test]
async fn new_games_have_nothing_that_looks_like_a_key() {
    let g = game(&[]).await;
    for t in GameTemplate::ALL {
        let at = g.f._dir.path().join("made").join(t.as_str());
        std::fs::create_dir_all(&at).expect("dirs");
        let made = g
            .games
            .create(CreateGame {
                title: format!("Game {}", t.as_str()),
                place: at.to_string_lossy().into_owned(),
                template: t,
            })
            .await
            .expect("creates");
        let tree =
            g.gh.game_tree(&made.id, &GitHubFiles::new())
                .await
                .expect("reads");
        let hits = games::key_hits_in(&tree, &GitHubFiles::new())
            .await
            .expect("looks");
        assert_eq!(hits, []);
        assert_eq!(tree.left_out, [""; 0]);
    }
}

#[tokio::test]
async fn a_pull_merges_file_by_file_between_two_checkpoints() {
    let g = game(&[
        ("src/a.js", b"a1"),
        ("src/b.js", b"b1"),
        ("src/both.js", b"1"),
        ("src/gone.js", b"g1"),
        ("src/kept.js", b"k1"),
    ])
    .await;
    g.link_new().await;
    g.push().await;
    g.edit(&[
        ("src/a.js", Some(b"a2")),
        ("src/both.js", Some(b"github")),
        ("src/gone.js", None),
        ("src/kept.js", None),
        ("img/new.png", Some(b"\x89PNG\xff")),
        (".github/ci.yml", Some(b"x")),
        ("IMG/new.png", Some(b"other")),
    ]);
    write(&g.folder, "src/b.js", b"b2");
    write(&g.folder, "src/both.js", b"mine");
    write(&g.folder, "src/kept.js", b"k2");
    write(&g.folder, "src/new.js", b"n");
    assert_eq!(g.status().await.state, GitHubSyncState::Diverged);
    let e =
        g.gh.push(&g.id, &push_req("x", false, false))
            .await
            .expect_err("refused");
    assert!(e.to_string().contains("changes made elsewhere"), "{e}");

    let p = g.gh.pull(&g.id).await.expect("pulls");
    assert!(p.checkpoint.is_some());
    assert_eq!(
        p.skipped,
        [
            ".github/ci.yml (not a game file)",
            "img/new.png (another file has its name)"
        ]
    );
    let now = |p: &str| g.read(p);
    assert_eq!(now("src/a.js").as_deref(), Some("a2"));
    assert_eq!(now("src/b.js").as_deref(), Some("b2"));
    assert_eq!(now("src/both.js").as_deref(), Some("github"));
    assert_eq!(now("src/gone.js"), None);
    assert_eq!(now("src/kept.js").as_deref(), Some("k2"));
    assert_eq!(now("src/new.js").as_deref(), Some("n"));
    assert_eq!(now("IMG/new.png").as_deref(), Some("other"));
    assert_eq!(now("README.md"), None);
    // What only the user changed is still there to push.
    assert_eq!(p.status.state, GitHubSyncState::Ahead);
    assert_eq!(
        kinds(&p.status),
        [
            ("src/b.js".to_owned(), FileChangeKind::Changed),
            ("src/kept.js".to_owned(), FileChangeKind::Added),
            ("src/new.js".to_owned(), FileChangeKind::Added),
        ]
    );
    let labels = g.labels().await;
    assert!(labels[0].starts_with("Pulled from GitHub ("), "{labels:?}");
    assert_eq!(labels[1], "Before pulling from GitHub");
    // The user's version of the file both changed is in the checkpoint before.
    let before = g.games.checkpoints(&g.game).await.expect("lists").list[1]
        .id
        .clone();
    g.games
        .restore(&g.game, &before, Vec::new())
        .await
        .expect("restores");
    assert_eq!(now("src/both.js").as_deref(), Some("mine"));
    assert_eq!(now("src/gone.js").as_deref(), Some("g1"));
}

#[tokio::test]
async fn an_existing_repository_is_pulled_whole_or_replaced() {
    let g = game(&[("src/main.js", b"mine"), ("only-here.txt", b"x")]).await;
    g.f.fake.add_repo(
        "octo/ember",
        true,
        &[
            ("index.html", b"theirs"),
            ("src/main.js", b"theirs"),
            ("README.md", b"Hello"),
        ],
    );
    g.f.fake.add_repo("octo/tools", true, &[("run.sh", b"x")]);
    let look = async |repo: &str| {
        g.gh.inspect(&g.id, "octo", "octo", repo, "main")
            .await
            .expect("looks")
    };
    assert!(!look("tools").await.can_pull);
    let info = look("ember").await;
    assert!(info.can_pull && info.app_id.is_none());
    g.gh.link_existing(&g.id, "octo", "octo", "ember", "main")
        .await
        .expect("links");
    let p = g.gh.pull(&g.id).await.expect("pulls");
    assert_eq!(p.files, 3);
    assert_eq!(g.read("src/main.js").as_deref(), Some("theirs"));
    assert_eq!(g.read("README.md").as_deref(), Some("Hello"));
    assert_eq!(
        kinds(&p.status),
        [("only-here.txt".to_owned(), FileChangeKind::Added)]
    );
    // A branch without the game's page can't come in.
    g.edit(&[("index.html", None)]);
    let e = g.gh.pull(&g.id).await.expect_err("refused");
    assert!(e.to_string().contains("doesn't hold this game"), "{e}");
    assert_eq!(g.read("index.html").as_deref(), Some("theirs"));

    // Off the shelf, the link goes; the repository stays.
    g.games.remove(&g.game).await.expect("removes");
    assert!(g.f.store.app_github(&g.id).await.expect("ok").is_none());
    assert!(g.f.fake.s().repos.contains_key("octo/ember"));
}

fn import(token: &str, title: &str, place: &Path) -> ImportGitHubGame {
    ImportGitHubGame {
        token: token.into(),
        title: title.into(),
        entry: "index.html".into(),
        place: place.to_string_lossy().into_owned(),
    }
}

#[tokio::test]
async fn a_game_comes_from_github_onto_the_shelf_and_stays_linked() {
    let g = game(&[
        ("src/main.js", b"start();\n"),
        ("art/hero.glb", b"glTF\xff\x00"),
    ])
    .await;
    g.link_new().await;
    g.push().await;
    g.edit(&[
        (".gitignore", Some(b"*.log\n")),
        (".github/ci.yml", Some(b"x")),
        ("src/dos.js", Some(b"a")),
    ]);
    g.f.fake.s().crlf = Some("src/dos.js".into());
    let r = g.gh.read_game("octo/ember").await.expect("reads");
    // The title is the one the game had here, from Oxide's README.
    assert_eq!((r.title.as_str(), r.branch.as_str()), ("Ember", "main"));
    assert_eq!(r.entry.as_deref(), Some("index.html"));
    assert_eq!(r.skipped, [".github/ci.yml (not a game file)"]);
    let place = g.f._dir.path().join("mine");
    std::fs::create_dir_all(&place).expect("dirs");
    std::fs::write(place.join("other.txt"), "x").expect("writes");
    let made =
        g.gh.import_game(import(&r.token, "Ember", &place))
            .await
            .expect("imports");
    let folder = Path::new(&made.folder);
    assert!(folder.ends_with("mine/ember"), "{}", made.folder);
    let read = |p: &str| std::fs::read(folder.join(p)).ok();
    assert_eq!(read("src/main.js").as_deref(), Some(&b"start();\n"[..]));
    assert_eq!(read("art/hero.glb").as_deref(), Some(&b"glTF\xff\x00"[..]));
    // As in the commit, not as in the zip.
    assert_eq!(read("src/dos.js").as_deref(), Some(&b"a"[..]));
    assert_eq!(read(".gitignore").as_deref(), Some(&b"*.log\n"[..]));
    assert_eq!(read("README.md"), None);
    assert_eq!(read(".github/ci.yml"), None);
    let c = g.games.checkpoints(&made.id).await.expect("lists");
    assert!(c.list[0].label.starts_with("Imported from GitHub ("));
    let project = g.f.store.project_folders(&made.project_id).await;
    assert_eq!(project.expect("lists")[0].path, made.folder);
    // Nothing to push or pull; later changes go both ways.
    let id = github_id_of_game(&made.id);
    let s = g.gh.status(&id, true).await.expect("status");
    assert_eq!((s.state, kinds(&s)), (GitHubSyncState::UpToDate, vec![]));
    g.edit(&[("src/main.js", Some(b"start(2);\n"))]);
    g.gh.pull(&id).await.expect("pulls");
    assert_eq!(read("src/main.js").as_deref(), Some(&b"start(2);\n"[..]));
    // Nothing is left of the download, and the token is used up.
    let left = std::fs::read_dir(g.f._dir.path().join("oxide/games"))
        .expect("lists")
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("importing"))
        .count();
    assert_eq!(left, 0);
    let e = g.gh.import_game(import(&r.token, "Again", &place)).await;
    assert!(
        e.expect_err("used")
            .to_string()
            .contains("Read the repository again")
    );
}

#[tokio::test]
async fn an_import_that_cant_be_a_game_or_has_no_room_changes_nothing() {
    let g = game(&[]).await;
    g.f.fake.add_repo(
        "other/tools",
        false,
        &[("run.sh", b"x"), ("a/b/c.html", b"x")],
    );
    g.f.fake.add_repo(
        "other/maze",
        false,
        &[
            ("play.html", b"<title>The  Maze</title>"),
            ("web/zoo.html", b"x"),
            ("README.md", b"# Mine\n"),
        ],
    );
    let e = g.gh.read_game("other/tools").await.expect_err("refused");
    assert!(e.to_string().contains("no web page"), "{e}");
    assert!(g.gh.read_game("nobody/x").await.is_err());
    // Without signing in, too.
    g.gh.sign_out("octo").await.expect("signs out");
    let r =
        g.gh.read_game("https://github.com/other/maze")
            .await
            .expect("reads");
    assert_eq!((r.title.as_str(), r.entry), ("The Maze", None));
    assert_eq!(r.pages, ["play.html", "web/zoo.html"]);
    let place = g.f._dir.path().join("mine");
    std::fs::create_dir_all(place.join("maze")).expect("dirs");
    std::fs::write(place.join("maze/save.txt"), "x").expect("writes");
    let mut input = import(&r.token, "Maze", &place);
    let e = g.gh.import_game(input.clone()).await.expect_err("no page");
    assert!(e.to_string().contains("Pick the page"), "{e}");
    input.entry = "play.html".into();
    g.f.fake.clear_log();
    let e = g.gh.import_game(input.clone()).await.expect_err("full");
    assert!(e.to_string().contains("something in this folder"), "{e}");
    assert_eq!(g.f.fake.log(), [""; 0]);
    // Another name, and it goes on.
    input.title = "Maze 2".into();
    let made = g.gh.import_game(input).await.expect("imports");
    assert_eq!(made.entry, "play.html");
    // A README of the game's own comes along.
    assert!(Path::new(&made.folder).join("README.md").exists());
}
