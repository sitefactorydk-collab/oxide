//! The shelf against real folders and an in-memory database.

use super::*;

#[path = "creator_tests.rs"]
mod creator;

struct Fixture {
    tmp: tempfile::TempDir,
    store: Store,
    games: Games,
}

impl Fixture {
    async fn new() -> Self {
        Self::with(checkpoints::Limits::default()).await
    }

    async fn with(limits: checkpoints::Limits) -> Self {
        let tmp = tempfile::tempdir().expect("tmp");
        let data = tmp.path().join("oxide");
        std::fs::create_dir_all(data.join("inside")).expect("dirs");
        std::fs::write(data.join("inside/index.html"), "x").expect("file");
        let store = Store::open_in_memory().await.expect("store");
        let previews = Previews::new(std::slice::from_ref(&data), false, Vec::new());
        let games = Games::with_limits(store.clone(), previews, data.join("games"), limits);
        Self { tmp, store, games }
    }

    /// A game folder with these files; its path as the shelf keeps it.
    fn game(&self, name: &str, files: &[(&str, &str)]) -> String {
        let root = self.tmp.path().join("code").join(name);
        std::fs::create_dir_all(&root).expect("dirs");
        for (path, text) in files {
            let p = root.join(path);
            std::fs::create_dir_all(p.parent().expect("parent")).expect("dirs");
            std::fs::write(p, text).expect("file");
        }
        resolve_grant(&root.to_string_lossy()).expect("resolves")
    }

    async fn project(&self, name: &str, folder: Option<&str>) -> String {
        let id = self
            .store
            .create_project(NewProject {
                name: name.into(),
                description: String::new(),
            })
            .await
            .expect("creates")
            .id;
        if let Some(f) = folder {
            self.store.add_project_folder(&id, f).await.expect("links");
        }
        id
    }
}

fn new(folder: &str, title: &str, project_id: Option<String>) -> NewGame {
    NewGame {
        folder: folder.into(),
        entry: "index.html".into(),
        title: title.into(),
        project_id,
    }
}

const PAGE: &str = "<!doctype html><html><head><title>\n Ember &amp; Fall </title></head></html>";

#[tokio::test]
async fn a_folder_gives_its_title_page_and_project() {
    let f = Fixture::new().await;
    let folder = f.game("emberfall", &[("index.html", PAGE), ("extra.html", "")]);
    let info = f.games.inspect(&folder).await.expect("inspects");
    assert_eq!(info.title, "Ember & Fall");
    assert_eq!(info.entry.as_deref(), Some("index.html"));
    assert_eq!(info.pages, ["index.html", "extra.html"]);
    assert_eq!((info.project, info.existing), (None, None));

    // The nearest linking project wins over one that links a folder around it.
    let around = Path::new(&folder).parent().expect("parent").to_path_buf();
    f.project("Everything", Some(&around.to_string_lossy()))
        .await;
    let near = f.games.inspect(&folder).await.expect("inspects");
    assert_eq!(near.project.expect("suggested").name, "Everything");
    f.project("Emberfall", Some(&folder)).await;
    let near = f.games.inspect(&folder).await.expect("inspects");
    assert_eq!(near.project.expect("suggested").name, "Emberfall");
    // A folder with a similar name isn't inside it.
    let other = f.game("emberfall2", &[("index.html", "")]);
    let info = f.games.inspect(&other).await.expect("inspects");
    assert_eq!(info.project.expect("suggested").name, "Everything");
    assert_eq!(info.title, "emberfall2");
}

#[tokio::test]
async fn folders_without_an_index_ask_which_page() {
    let f = Fixture::new().await;
    let folder = f.game(
        "many",
        &[
            ("play.html", ""),
            ("about.html", ""),
            ("dist/index.html", ""),
            ("node_modules/x/index.html", ""),
            ("_to_delete/old.html", ""),
        ],
    );
    let info = f.games.inspect(&folder).await.expect("inspects");
    assert_eq!(info.entry, None);
    assert_eq!(info.pages, ["dist/index.html", "about.html", "play.html"]);
    // Only a page that was found can be chosen.
    let mut g = new(&folder, "Many", None);
    g.entry = "../oxide/inside/index.html".into();
    assert!(f.games.add(g.clone()).await.is_err());
    assert!(f.store.list_projects().await.expect("lists").is_empty());
    g.entry = "dist/index.html".into();
    let g = f.games.add(g).await.expect("adds");
    let s = f.games.play(&g.id).await.expect("plays");
    assert!(s.url.ends_with("/dist/index.html"), "{}", s.url);

    let empty = f.game("empty", &[("readme.txt", "")]);
    let e = f.games.inspect(&empty).await.expect_err("no page");
    assert!(e.to_string().contains("no web page"), "{e}");
    // Oxide's own folders never go on the shelf.
    let own = f.tmp.path().join("oxide/inside");
    assert!(f.games.inspect(&own.to_string_lossy()).await.is_err());
}

#[tokio::test]
async fn adding_links_the_folder_and_removing_leaves_the_files() {
    let f = Fixture::new().await;
    let folder = f.game("ember", &[("index.html", PAGE)]);
    // Without a project one is made, with the folder linked.
    let g = f
        .games
        .add(new(&folder, "Ember", None))
        .await
        .expect("adds");
    assert_eq!(g.project_name, "Ember");
    let linked = f.store.project_folders(&g.project_id).await.expect("lists");
    assert_eq!(linked.len(), 1);
    assert_eq!(linked[0].path, folder);
    let again = f.games.add(new(&folder, "Again", None)).await;
    assert!(again.expect_err("refused").to_string().contains("“Ember”"));
    assert_eq!(f.store.list_projects().await.expect("lists").len(), 1);

    // A project that links a folder around it needs no second link.
    let second = f.game("second", &[("index.html", "")]);
    let around = Path::new(&second).parent().expect("parent").to_path_buf();
    let p = f.project("Code", Some(&around.to_string_lossy())).await;
    f.games
        .add(new(&second, "Second", Some(p.clone())))
        .await
        .expect("adds");
    assert_eq!(f.store.project_folders(&p).await.expect("lists").len(), 1);

    assert_eq!(
        f.games.rename(&g.id, "Emberfall").await.expect("ok").title,
        "Emberfall"
    );
    f.games.remove(&g.id).await.expect("removes");
    assert!(Path::new(&folder).join("index.html").is_file());
    assert!(f.store.get_project(&g.project_id).await.is_ok());
    assert_eq!(f.games.list().await.expect("lists").len(), 1);
}

#[tokio::test]
async fn a_missing_folder_or_page_is_said() {
    let f = Fixture::new().await;
    let folder = f.game("gone", &[("index.html", "")]);
    let g = f.games.add(new(&folder, "Gone", None)).await.expect("adds");
    assert_eq!(f.games.list().await.expect("lists")[0].problem, None);
    std::fs::remove_file(Path::new(&folder).join("index.html")).expect("removes");
    assert_eq!(
        f.games.list().await.expect("lists")[0].problem,
        Some(GameProblem::PageMissing)
    );
    assert!(f.games.folder(&g.id).await.is_ok());
    std::fs::remove_dir_all(&folder).expect("removes");
    assert_eq!(
        f.games.list().await.expect("lists")[0].problem,
        Some(GameProblem::FolderMissing)
    );
    let e = f.games.play(&g.id).await.expect_err("can't play");
    assert!(e.to_string().contains("folder is gone"), "{e}");
    assert!(f.games.folder(&g.id).await.is_err());
}

#[tokio::test]
async fn a_game_is_served_while_a_session_is_open() {
    let f = Fixture::new().await;
    let folder = f.game("live", &[("index.html", "")]);
    let g = f.games.add(new(&folder, "Live", None)).await.expect("adds");
    let previews = f.games.0.previews.clone();
    let port = previews.port().await.expect("port");
    let host = format!("g-{}.localhost:{port}", g.id);
    let served = || previews.serves_game(&host, port);

    assert!(!served());
    let a = f.games.play(&g.id).await.expect("plays");
    let b = f.games.play(&g.id).await.expect("plays");
    assert!(a.game.last_played_at.is_some());
    assert_eq!(a.url, b.url);
    // React mounts effects twice in development: ending one session keeps the other.
    f.games.stop(&g.id, &a.session);
    assert!(served());
    f.games.stop(&g.id, "unknown");
    f.games.stop(&g.id, &b.session);
    assert!(!served());
    // Opened in the browser it stays until the game leaves the shelf.
    f.games.browser_url(&g.id).await.expect("opens");
    let c = f.games.play(&g.id).await.expect("plays");
    f.games.stop(&g.id, &c.session);
    assert!(served());
    f.games.remove(&g.id).await.expect("removes");
    assert!(!served());
}

#[tokio::test]
async fn pictures_are_written_anew_and_go_with_the_game() {
    let f = Fixture::new().await;
    let folder = f.game("pic", &[("index.html", "")]);
    let g = f.games.add(new(&folder, "Pic", None)).await.expect("adds");
    assert_eq!(f.games.picture(&g.id).await.expect("ok"), None);
    let mut jpg = Vec::new();
    image::RgbImage::from_pixel(1280, 720, image::Rgb([200, 80, 20]))
        .write_with_encoder(image::codecs::jpeg::JpegEncoder::new(&mut jpg))
        .expect("encodes");
    let url = |b: &[u8]| format!("data:image/jpeg;base64,{}", STANDARD.encode(b));
    f.games
        .save_picture(&g.id, &url(&jpg))
        .await
        .expect("saves");
    let saved = f.games.picture(&g.id).await.expect("ok").expect("there");
    let bytes = STANDARD
        .decode(saved.trim_start_matches("data:image/jpeg;base64,"))
        .expect("base64");
    let img = image::load_from_memory(&bytes).expect("decodes");
    assert_eq!((img.width(), img.height()), (640, 360));
    assert!(f.games.list().await.expect("lists")[0].picture_at.is_some());

    for bad in [
        url(b"not a picture"),
        "data:text/html;base64,AAAA".into(),
        url(&vec![0; MAX_PICTURE_BYTES + 10]),
    ] {
        assert!(f.games.save_picture(&g.id, &bad).await.is_err());
    }
    assert!(f.games.save_picture("../x", &url(&jpg)).await.is_err());

    // Deleting the project takes its games off the shelf, picture included.
    let dir = f.tmp.path().join("oxide/games").join(&g.id);
    assert!(dir.is_dir());
    f.games
        .delete_project(&g.project_id)
        .await
        .expect("deletes");
    assert!(!dir.exists());
    assert!(f.games.list().await.expect("lists").is_empty());
    assert!(Path::new(&folder).join("index.html").is_file());
}
