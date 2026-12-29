//! A project's folder on the fake GitHub, with real folders.

use std::path::{Path, PathBuf};

use oxide_core::{NewProject, github_id_of_folder};

use super::*;

struct Site {
    f: Fixture,
    gh: GitHub,
    project: String,
    /// `project:<project>/<key>`.
    id: String,
    folder: PathBuf,
}

fn write(folder: &Path, path: &str, bytes: &[u8]) {
    let p = folder.join(path);
    std::fs::create_dir_all(p.parent().expect("parent")).expect("dirs");
    std::fs::write(p, bytes).expect("writes");
}

/// A project "Hansen Byg" with a linked folder of these files, signed in as `octo`.
async fn site(files: &[(&str, &[u8])]) -> Site {
    let f = fixture().await;
    f.sign_in().await;
    let folder = f._dir.path().join("www/hansen");
    std::fs::create_dir_all(&folder).expect("dirs");
    for (p, b) in files {
        write(&folder, p, b);
    }
    let project = f
        .store
        .create_project(NewProject {
            name: "Hansen Byg".into(),
            description: String::new(),
        })
        .await
        .expect("creates")
        .id;
    let path = folder.to_string_lossy().into_owned();
    f.store
        .add_project_folder(&project, &path)
        .await
        .expect("links");
    let gh = f.gh.clone().with_undo(f._dir.path().join("undo"));
    Site {
        id: github_id_of_folder(&project, &path),
        project,
        folder,
        f,
        gh,
    }
}

impl Site {
    async fn link_new(&self) -> GitHubStatus {
        self.gh
            .link_new(
                &self.id,
                &GitHubNewRepo {
                    account: "octo".into(),
                    owner: "octo".into(),
                    name: "hansen".into(),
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
        self.f.fake.files("octo/hansen", "main")
    }

    fn edit(&self, changes: &[(&str, Option<&[u8]>)]) {
        self.f.fake.s().edit("octo/hansen", "main", changes);
    }

    fn read(&self, path: &str) -> Option<String> {
        std::fs::read(self.folder.join(path))
            .ok()
            .map(|b| String::from_utf8_lossy(&b).into_owned())
    }
}

#[tokio::test]
async fn a_folder_goes_to_github_without_passwords_and_copies() {
    let s = site(&[
        ("index.php", b"<?php echo 1;"),
        ("sql/install.sql", b"CREATE TABLE x (id INT);"),
        (
            "configuration.php",
            b"<?php\nclass JConfig { public $password = 'x'; }",
        ),
        ("backup/db.sql", b"-- MySQL dump 10.13\nINSERT ..."),
        (".env", b"KEY=1"),
        (".gitignore", b"/cache/\n"),
        ("cache/page.html", b"x"),
    ])
    .await;
    let st = s.link_new().await;
    assert_eq!(st.state, GitHubSyncState::Ahead);
    assert_eq!(st.message, "Add Hansen Byg");
    assert_eq!(
        st.left_out,
        [
            "backup/db.sql (a copy of a database)",
            "configuration.php (it holds the site's passwords)",
        ]
    );
    s.push().await;
    // GitHub's own README stays, and none appears in the folder.
    assert_eq!(
        s.remote().keys().collect::<Vec<_>>(),
        ["README.md", "index.php", "sql/install.sql"]
    );
    assert_eq!(s.read("README.md"), None);
    let st = s.status().await;
    assert_eq!((st.state, st.changes.len()), (GitHubSyncState::UpToDate, 0));

    let list = s.gh.project_folders(&s.project).await.expect("lists");
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, s.id);
    assert_eq!(list[0].repo.as_deref(), Some("octo/hansen"));
    assert!(list[0].git.is_none() && list[0].game.is_none() && !list[0].missing);
}

#[tokio::test]
async fn a_pull_leaves_what_is_mine_and_can_be_undone() {
    let s = site(&[
        ("a.php", b"a1"),
        ("both.php", b"1"),
        ("gone.php", b"g1"),
        ("mine.php", b"m1"),
        ("configuration.php", b"class JConfig { mine }"),
    ])
    .await;
    s.link_new().await;
    s.push().await;
    assert_eq!(s.status().await.undo_pull, None);
    s.edit(&[
        ("a.php", Some(b"a2")),
        ("both.php", Some(b"github")),
        ("gone.php", None),
        ("css/new.css", Some(b"n1")),
        // Somebody put one on GitHub: the site's own is never written over.
        ("configuration.php", Some(b"class JConfig { theirs }")),
    ]);
    write(&s.folder, "both.php", b"here");
    write(&s.folder, "mine.php", b"m2");
    assert_eq!(s.status().await.state, GitHubSyncState::Diverged);

    let out = s.gh.pull(&s.id).await.expect("pulls");
    assert_eq!(out.files, 3);
    assert_eq!(
        out.skipped,
        ["configuration.php (yours stays: it isn't shared)"]
    );
    assert_eq!(s.read("a.php").as_deref(), Some("a2"));
    assert_eq!(s.read("both.php").as_deref(), Some("github"));
    assert_eq!(s.read("gone.php"), None);
    assert_eq!(s.read("css/new.css").as_deref(), Some("n1"));
    assert_eq!(s.read("mine.php").as_deref(), Some("m2"));
    assert_eq!(
        s.read("configuration.php").as_deref(),
        Some("class JConfig { mine }")
    );
    // What only I changed is still to be pushed.
    assert_eq!(
        kinds(&out.status),
        [("mine.php".to_owned(), FileChangeKind::Changed)]
    );
    assert!(out.status.undo_pull.is_some());

    // One of them is worked on before the pull is taken back.
    write(&s.folder, "a.php", b"a3");
    let undone = s.gh.undo_pull(&s.id).await.expect("undoes");
    assert_eq!((undone.files, undone.kept), (3, vec!["a.php".to_owned()]));
    assert_eq!(s.read("a.php").as_deref(), Some("a3"));
    assert_eq!(s.read("both.php").as_deref(), Some("here"));
    assert_eq!(s.read("gone.php").as_deref(), Some("g1"));
    assert_eq!(s.read("css/new.css"), None);
    assert_eq!(undone.status.state, GitHubSyncState::Diverged);
    assert_eq!(undone.status.undo_pull, None);
    assert!(s.gh.undo_pull(&s.id).await.is_err());
}

#[tokio::test]
async fn a_push_ends_the_undo_and_deletes_nothing_that_stays_here() {
    let s = site(&[("a.php", b"a1")]).await;
    s.link_new().await;
    s.push().await;
    s.edit(&[
        ("a.php", Some(b"a2")),
        ("wp-config.php", Some(b"<?php theirs")),
    ]);
    write(&s.folder, "wp-config.php", b"<?php mine");
    s.gh.pull(&s.id).await.expect("pulls");
    assert!(s.status().await.undo_pull.is_some());
    write(&s.folder, "a.php", b"a3");
    s.push().await;
    assert_eq!(s.status().await.undo_pull, None);
    assert_eq!(s.remote()["a.php"], b"a3");
    assert_eq!(s.remote()["wp-config.php"], b"<?php theirs");
    assert_eq!(s.status().await.state, GitHubSyncState::UpToDate);
}

#[tokio::test]
async fn an_existing_repository_can_be_pulled_into_an_empty_folder() {
    let s = site(&[]).await;
    s.f.fake.add_repo(
        "octo/site",
        true,
        &[("README.md", b"# Ours\n"), ("index.php", b"i")],
    );
    let info =
        s.gh.inspect(&s.id, "octo", "octo", "site", "main")
            .await
            .expect("looks");
    assert!(info.can_pull);
    let st =
        s.gh.link_existing(&s.id, "octo", "octo", "site", "main")
            .await
            .expect("links");
    // Its README isn't something I deleted.
    assert_eq!(
        kinds(&st),
        [("index.php".to_owned(), FileChangeKind::Deleted)]
    );
    s.gh.pull(&s.id).await.expect("pulls");
    assert_eq!(s.read("README.md").as_deref(), Some("# Ours\n"));
    assert_eq!(s.read("index.php").as_deref(), Some("i"));
    assert_eq!(s.status().await.state, GitHubSyncState::UpToDate);
}

#[tokio::test]
async fn a_folder_under_git_is_only_shown() {
    let s = site(&[("index.php", b"i")]).await;
    s.link_new().await;
    write(&s.folder, ".git/HEAD", b"ref: refs/heads/main\n");
    write(
        &s.folder,
        ".git/config",
        b"[remote \"origin\"]\n\turl = https://x:ghp_y@github.com/octo/other.git\n",
    );
    let list = s.gh.project_folders(&s.project).await.expect("lists");
    let git = list[0].git.clone().expect("git");
    assert_eq!(git.repo.as_deref(), Some("octo/other"));
    assert_eq!(git.branch.as_deref(), Some("main"));
    let e =
        s.gh.push(&s.id, &push_req("x", false, false))
            .await
            .expect_err("refuses");
    assert!(e.to_string().contains("under git"), "{e}");
}

#[tokio::test]
async fn a_project_has_one_repository_and_unlinking_forgets_it() {
    let s = site(&[("index.php", b"i")]).await;
    s.link_new().await;
    let second = s.f._dir.path().join("www/second");
    std::fs::create_dir_all(&second).expect("dirs");
    let path = second.to_string_lossy().into_owned();
    s.f.store
        .add_project_folder(&s.project, &path)
        .await
        .expect("links");
    s.f.fake.add_repo("octo/two", true, &[("a", b"a")]);
    let id = github_id_of_folder(&s.project, &path);
    let link = || s.gh.link_existing(&id, "octo", "octo", "two", "main");
    let e = link().await.expect_err("one is enough");
    assert!(e.to_string().contains("for the folder hansen"), "{e}");
    // Taking the folder out of the project unlinks it.
    s.f.store
        .remove_project_folder(&s.project, &s.folder.to_string_lossy())
        .await
        .expect("unlinks");
    link().await.expect("links");
    assert!(s.gh.status(&s.id, false).await.expect("ok").link.is_none());
    s.f.store.delete_project(&s.project).await.expect("deletes");
    assert!(s.f.store.app_github(&id).await.expect("ok").is_none());
}
