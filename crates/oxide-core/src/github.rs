//! Utility Apps on GitHub (Phase 29): signing in to GitHub, linking an app to a repository,
//! pushing the app's files there, pulling changes back and importing apps from GitHub.
//!
//! Everything goes through GitHub's REST API; there is no git on the computer. What Oxide
//! last pushed or pulled is remembered per app ([`GitHubLink`]) with each file's blob hash
//! ([`git_blob_sha`]), so “what changed” needs no network.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::{CheckpointChange, Timestamp};

/// GitHub's REST API version Oxide was written against (`X-GitHub-Api-Version`).
pub const GITHUB_API_VERSION: &str = "2026-03-10";
/// The scopes the device flow asks for: repositories (private ones too) and the user's
/// organizations (to create repositories in them).
pub const GITHUB_SCOPES: &str = "repo read:org";
/// The README Oxide writes when an app has none of its own.
pub const GITHUB_README: &str = "README.md";

/// The largest file of a game that goes to GitHub. Its API takes files in one request, and
/// GitHub asks to keep larger ones out of repositories.
pub const MAX_GITHUB_GAME_FILE: u64 = 25 * 1024 * 1024;
/// Games of Creative Studio use the same links as Utility Apps, as `game:<id>` (an app's id
/// can't have a colon).
const GAME_PREFIX: &str = "game:";

/// What a game is called where an app's id is expected (`app_github`, the commands).
pub fn github_id_of_game(game_id: &str) -> String {
    format!("{GAME_PREFIX}{game_id}")
}

/// A linked folder of a project uses the same links, as `project:<project id>/<key>`; the key
/// is made of the folder's path, so another folder is another link.
const PROJECT_PREFIX: &str = "project:";

/// What a project's folder is called where an app's id is expected.
pub fn github_id_of_folder(project_id: &str, path: &str) -> String {
    let key = git_blob_sha(path.as_bytes());
    format!("{PROJECT_PREFIX}{project_id}/{}", &key[..12])
}

/// The project's id in such a name.
pub fn github_project(id: &str) -> Option<&str> {
    let (project, _) = id.strip_prefix(PROJECT_PREFIX)?.split_once('/')?;
    Some(project)
}

/// The repository a folder's own git pushes to.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitFolder {
    /// `owner/repo` on GitHub (`None`: no remote, or one elsewhere).
    pub repo: Option<String>,
    pub html_url: Option<String>,
    pub branch: Option<String>,
}

/// A linked folder of a project, and how it goes to GitHub.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGitHubFolder {
    /// Pass it where an app's id is expected. A game's own when the folder is a game's.
    pub id: String,
    pub name: String,
    pub path: String,
    /// `owner/repo`, when Oxide links the folder to one.
    pub repo: Option<String>,
    /// The folder is under git, so Oxide only shows its repository.
    pub git: Option<GitFolder>,
    /// The title of the game that has this folder.
    pub game: Option<String>,
    /// The folder isn't there.
    pub missing: bool,
}

/// What undoing a pull did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubUndone {
    /// Files put back as they were.
    pub files: u32,
    /// Files that were changed after the pull, so they stay.
    pub kept: Vec<String>,
    pub status: GitHubStatus,
}

/// The game's id in such a name; `None`: a Utility App.
pub fn github_game(id: &str) -> Option<&str> {
    id.strip_prefix(GAME_PREFIX)
}

/// The keychain entry of a GitHub account's token.
pub fn github_secret_name(login: &str) -> String {
    format!("github:{login}")
}

/// Git's blob hash of `bytes`: `sha1("blob <len>\0" + bytes)`, as 40 hex digits.
pub fn git_blob_sha(bytes: &[u8]) -> String {
    use sha1::{Digest, Sha1};
    let mut h = Sha1::new();
    h.update(format!("blob {}\0", bytes.len()).as_bytes());
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// How an account signed in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GitHubAuthKind {
    /// GitHub's device flow with Oxide's OAuth App.
    Device,
    /// A personal access token the user pasted.
    Token,
}

impl GitHubAuthKind {
    pub fn as_str(self) -> &'static str {
        match self {
            GitHubAuthKind::Device => "device",
            GitHubAuthKind::Token => "token",
        }
    }

    pub fn parse(s: &str) -> GitHubAuthKind {
        if s == "token" {
            GitHubAuthKind::Token
        } else {
            GitHubAuthKind::Device
        }
    }
}

/// A signed-in GitHub account (its token is in the keychain, never here).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubAccount {
    pub login: String,
    pub name: Option<String>,
    /// The avatar as a `data:` URL (the window loads no remote images).
    pub avatar_url: Option<String>,
    pub kind: GitHubAuthKind,
    pub added_at: Timestamp,
}

/// The code the user types at github.com/login/device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubDeviceCode {
    /// Pass it to the poll command (the device code itself stays in Oxide).
    pub flow: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u32,
    /// Seconds to wait between polls.
    pub interval: u32,
}

/// One poll of a device sign-in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubSignInPoll {
    /// The account, once the user approved.
    pub account: Option<GitHubAccount>,
    /// Seconds to wait before the next poll (GitHub can ask for longer).
    pub interval: u32,
}

/// Where a new repository can be made: the account itself or one of its organizations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubOwner {
    pub login: String,
    pub organization: bool,
    pub avatar_url: Option<String>,
}

/// A repository the account can reach.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubRepo {
    pub owner: String,
    pub name: String,
    pub private: bool,
    pub description: Option<String>,
    pub default_branch: String,
    pub html_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubBranch {
    pub name: String,
    pub sha: String,
}

/// What a branch holds, before an app is linked to it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubBranchInfo {
    /// Files Oxide would treat as the app's (others, like `.github/`, are left alone).
    pub files: u32,
    /// The id in the branch's `oxide-app.json`, if it has a valid one.
    pub app_id: Option<String>,
    /// Pulling the branch into this app is possible (its manifest has this app's id).
    pub can_pull: bool,
    /// The repository has no commits yet.
    pub empty: bool,
}

/// A new repository for an app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubNewRepo {
    pub account: String,
    /// The account's login or one of its organizations.
    pub owner: String,
    pub name: String,
    pub description: String,
    pub private: bool,
}

/// An app's repository on GitHub, as Oxide last synced it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubLink {
    pub app_id: String,
    /// The signed-in account used for this app (empty: none yet, e.g. a public import).
    pub account: String,
    pub owner: String,
    pub repo: String,
    pub branch: String,
    /// The commit Oxide last pushed or pulled.
    pub head_sha: Option<String>,
    pub synced_at: Option<Timestamp>,
}

/// Each file's blob hash at a link's last synced commit (path → hash).
pub type GitHubFiles = BTreeMap<String, String>;

impl GitHubLink {
    pub fn html_url(&self) -> String {
        format!("https://github.com/{}/{}", self.owner, self.repo)
    }

    pub fn full_name(&self) -> String {
        format!("{}/{}", self.owner, self.repo)
    }
}

/// How the app and its repository compare.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GitHubSyncState {
    /// Not linked to a repository.
    NotLinked,
    UpToDate,
    /// The app changed since the last sync: ready to push.
    Ahead,
    /// GitHub has commits Oxide hasn't seen.
    Behind,
    /// Both changed.
    Diverged,
    /// GitHub couldn't be reached (or wasn't asked); the changes are still listed.
    Unknown,
    /// The link's account isn't signed in (or its token stopped working).
    SignedOut,
}

/// The GitHub panel's state for one app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubStatus {
    pub link: Option<GitHubLink>,
    pub html_url: Option<String>,
    pub state: GitHubSyncState,
    /// Files added, changed and deleted since the last sync (what a push sends).
    pub changes: Vec<CheckpointChange>,
    /// GitHub's latest commit on the branch, when it was asked.
    pub remote_sha: Option<String>,
    /// A commit message made from the builder's checkpoints since the last sync.
    pub message: String,
    /// Why GitHub couldn't be reached, in plain words.
    pub problem: Option<String>,
    /// The files come from the builder's draft (else from the saved app). Always for a game.
    pub from_draft: bool,
    /// Files of a game that don't go to GitHub, with why (`big.glb (larger than 25 MB)`).
    pub left_out: Vec<String>,
    /// When the last pull into a project's folder was, while it can be undone.
    pub undo_pull: Option<Timestamp>,
}

/// One file's last pushed version against the app's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubFileDiff {
    pub path: String,
    /// The version on GitHub at the last sync (`None`: the file is new).
    pub before: Option<String>,
    /// The app's version (`None`: the file was deleted).
    pub after: Option<String>,
    /// One side isn't text.
    pub binary: bool,
}

/// Something in the app's files that looks like a key or a token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubKeyHit {
    pub path: String,
    pub line: u32,
    /// The key's kind, by its prefix (`ghp_`, `sk-`, …).
    pub prefix: String,
}

/// A push request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubPushRequest {
    pub message: String,
    /// Push on top of GitHub's latest commit (when GitHub has changes made elsewhere).
    pub on_top: bool,
    /// Push even though the files look like they hold keys.
    pub anyway: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubPushed {
    pub sha: String,
    pub url: String,
    /// Files sent (added or changed) and deleted.
    pub files: u32,
}

/// What a push did: pushed, or stopped because the files look like they hold keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubPushOutcome {
    pub pushed: Option<GitHubPushed>,
    pub keys: Vec<GitHubKeyHit>,
    pub status: GitHubStatus,
}

/// What a pull did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubPulled {
    pub sha: String,
    /// Files written into the app.
    pub files: u32,
    /// Files on GitHub that aren't the app's, with why (`.github/ (not an app file)`).
    pub skipped: Vec<String>,
    /// The checkpoint the pull made in the builder (Restore undoes it).
    pub checkpoint: Option<String>,
    pub status: GitHubStatus,
}

/// What Oxide writes as `README.md` when the app has none: the manifest's details and how to
/// import the app.
pub fn github_readme(m: &crate::AppManifest, owner: &str, repo: &str) -> String {
    let mut out = format!("# {}\n\n", m.name.trim());
    if !m.description.trim().is_empty() {
        out.push_str(m.description.trim());
        out.push_str("\n\n");
    }
    out.push_str("An [Oxide](https://github.com/sitefactorydk-collab/oxide) Utility App.\n\n");
    out.push_str("| | |\n|---|---|\n");
    out.push_str(&format!("| Icon | {} |\n", m.icon));
    out.push_str(&format!("| Category | {} |\n", m.category));
    out.push_str(&format!("| Version | {} |\n", m.version));
    if let Some(a) = m.author.as_deref().filter(|a| !a.trim().is_empty()) {
        out.push_str(&format!("| Author | {} |\n", a.trim()));
    }
    let caps: Vec<&str> = m.capabilities.iter().map(|c| c.as_str()).collect();
    out.push_str(&format!(
        "| Uses | {} |\n\n",
        if caps.is_empty() {
            "no models or tools".to_owned()
        } else {
            caps.join(", ")
        }
    ));
    if !m.capabilities.is_empty() {
        out.push_str("The app asks before it uses any of these for the first time.\n\n");
    }
    out.push_str("## Import into Oxide\n\n");
    out.push_str(&format!(
        "- In Oxide: **Utility Apps → Import → Import from GitHub**, then `{owner}/{repo}`.\n"
    ));
    out.push_str(
        "- Or download this repository as a zip (Code → Download ZIP), rename it to \
         `.oxideapp` and use **Utility Apps → Import → Import from file**.\n",
    );
    out
}

/// Whether a path in a repository is one of the app's files: a valid app path with no
/// hidden part (`.github/`, `.gitignore` stay GitHub's).
pub fn github_app_path(path: &str) -> bool {
    crate::valid_app_path(path) && !path.split('/').any(|s| s.starts_with('.'))
}

/// A repository with a game in it, read before the game is brought onto the shelf.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitHubGame {
    /// Pass it back to import the game.
    pub token: String,
    /// `owner/name`.
    pub repo: String,
    pub branch: String,
    /// The suggested title.
    pub title: String,
    /// The page to start with: `index.html` when there is one, else the user picks.
    pub entry: Option<String>,
    pub pages: Vec<String>,
    pub files: u32,
    pub bytes: u64,
    /// Files that won't be imported, with why.
    pub skipped: Vec<String>,
}

/// A game to bring in from GitHub.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ImportGitHubGame {
    pub token: String,
    pub title: String,
    pub entry: String,
    /// The folder the user picked, as in [`crate::CreateGame`].
    pub place: String,
}

const GAME_README: &str =
    "A browser game made with [Oxide](https://github.com/sitefactorydk-collab/oxide).";

/// The title in a README that Oxide wrote for a game; `None`: it is somebody's own.
pub fn github_game_readme_title(text: &str) -> Option<&str> {
    let (title, rest) = text.strip_prefix("# ")?.split_once('\n')?;
    rest.trim_start()
        .starts_with(GAME_README)
        .then(|| title.trim())
}

/// The `README.md` of a game's repository when the game has none.
pub fn github_game_readme(title: &str) -> String {
    format!(
        "# {}\n\n{GAME_README}\n\n\
         ## Play\n\n\
         - In Oxide: **Creative Studio → Games → Import from GitHub…**.\n\
         - In a browser: serve the folder with any web server and open its page.\n",
        title.trim()
    )
}

/// Whether a path is one of a game's files on GitHub, and one Windows can have too. Hidden
/// files (`.env`, `.github/`) and the folders Oxide leaves out of games never are.
pub fn github_game_path(path: &str) -> bool {
    path.len() <= 400
        && !path
            .chars()
            .any(|c| c.is_control() || matches!(c, '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        && path.split('/').all(|part| {
            let stem = part.split('.').next().unwrap_or("").trim_end();
            let device = ["CON", "PRN", "AUX", "NUL"]
                .iter()
                .any(|d| stem.eq_ignore_ascii_case(d))
                || (stem.len() == 4
                    && stem.is_char_boundary(3)
                    && (stem[..3].eq_ignore_ascii_case("COM")
                        || stem[..3].eq_ignore_ascii_case("LPT"))
                    && stem.as_bytes()[3].is_ascii_digit());
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with(['.', ' '])
                && !["node_modules", "_to_delete"]
                    .iter()
                    .any(|d| part.eq_ignore_ascii_case(d))
                && !device
        })
}

/// `owner/repo`, `owner/repo@branch` or a GitHub address (`https://github.com/o/r`,
/// `…/tree/<branch>`, `….git`), as `(owner, repo, branch)`.
pub fn parse_github_repo(input: &str) -> Option<(String, String, Option<String>)> {
    let s = input.trim();
    let s = s
        .strip_prefix("https://")
        .or_else(|| s.strip_prefix("http://"))
        .unwrap_or(s);
    let s = s.strip_prefix("www.").unwrap_or(s);
    let (s, from_url) = match s.strip_prefix("github.com/") {
        Some(rest) => (rest, true),
        None => (s, false),
    };
    let (path, at) = match s.split_once('@') {
        Some((p, b)) if !from_url => (p, Some(b.trim().to_owned())),
        _ => (s, None),
    };
    let mut parts = path.trim_end_matches('/').split('/');
    let owner = parts.next()?.trim();
    let repo = parts.next()?.trim().trim_end_matches(".git");
    let mut branch = at;
    if from_url {
        match (parts.next(), parts.next()) {
            (Some("tree"), Some(b)) => {
                let rest: Vec<&str> = parts.collect();
                let mut b = b.to_owned();
                for r in rest {
                    b.push('/');
                    b.push_str(r);
                }
                branch = Some(b);
            }
            (None, _) => {}
            _ => {}
        }
    } else if parts.next().is_some() {
        return None;
    }
    let ok = |x: &str| {
        !x.is_empty()
            && x.len() <= 100
            && x.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
            && x != "."
            && x != ".."
    };
    if !ok(owner) || !ok(repo) {
        return None;
    }
    let branch = branch.filter(|b| !b.is_empty());
    Some((owner.to_owned(), repo.to_owned(), branch))
}

/// A repository name made from an app's name (GitHub allows letters, digits, `-`, `_`, `.`).
pub fn github_repo_name(app_name: &str) -> String {
    crate::app_slug(app_name)
}

/// The commit message the panel suggests: the builder's requests since the last sync
/// (checkpoint labels “After: add CSV export”), joined with “; ”.
pub fn github_commit_message(labels: &[String], app_name: &str, first: bool) -> String {
    let mut parts: Vec<String> = Vec::new();
    for l in labels {
        let Some(t) = l.strip_prefix("After: ") else {
            continue;
        };
        let t = t.trim().trim_end_matches('…').trim().trim_end_matches('.');
        if t.is_empty() || parts.iter().any(|p| p.eq_ignore_ascii_case(t)) {
            continue;
        }
        parts.push(t.to_owned());
    }
    if parts.is_empty() {
        return if first {
            format!("Add {}", app_name.trim())
        } else {
            format!("Update {}", app_name.trim())
        };
    }
    let mut out = String::new();
    for (i, p) in parts.iter().enumerate() {
        let next = if i == 0 {
            let mut c = p.chars();
            match c.next() {
                Some(f) => f.to_uppercase().chain(c).collect(),
                None => String::new(),
            }
        } else {
            p.clone()
        };
        if i > 0 && out.chars().count() + next.chars().count() + 2 > 120 {
            out.push_str(&format!(" and {} more", parts.len() - i));
            break;
        }
        if i > 0 {
            out.push_str("; ");
        }
        out.push_str(&next);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blob_hashes_match_git() {
        assert_eq!(
            git_blob_sha(b"hello\n"),
            "ce013625030ba8dba906f756967f9e9ca394464a"
        );
        assert_eq!(
            git_blob_sha(b""),
            "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"
        );
    }

    #[test]
    fn repositories_are_read_from_what_users_type() {
        let r = |s: &str| parse_github_repo(s);
        assert_eq!(r("acme/tool"), Some(("acme".into(), "tool".into(), None)));
        assert_eq!(
            r(" acme/tool@dev "),
            Some(("acme".into(), "tool".into(), Some("dev".into())))
        );
        assert_eq!(
            r("https://github.com/acme/tool.git"),
            Some(("acme".into(), "tool".into(), None))
        );
        assert_eq!(
            r("github.com/acme/tool/tree/feature/x"),
            Some(("acme".into(), "tool".into(), Some("feature/x".into())))
        );
        assert_eq!(r("acme"), None);
        assert_eq!(r("acme/tool/extra"), None);
        assert_eq!(r("ac me/tool"), None);
        assert_eq!(r("acme/.."), None);
    }

    #[test]
    fn app_paths_leave_hidden_files_to_github() {
        assert!(github_app_path("App.tsx"));
        assert!(github_app_path("lib/x.ts"));
        assert!(!github_app_path(".github/workflows/ci.yml"));
        assert!(!github_app_path("src/.env"));
        assert!(!github_app_path("../x"));
    }

    #[test]
    fn games_have_names_and_paths_of_their_own() {
        assert_eq!(github_game(&github_id_of_game("a-1")), Some("a-1"));
        assert_eq!(github_game("csv"), None);
        for good in [
            "index.html",
            "assets/My hero (2).glb",
            "src/console.js",
            "æ/ø.png",
        ] {
            assert!(github_game_path(good), "{good}");
        }
        for bad in [
            "",
            "/x",
            "a//b",
            "../x",
            ".env",
            "src/.git/config",
            "node_modules/x.js",
            "_to_delete/old.js",
            "C:/x",
            "a\\b",
            "con.txt",
            "a/LPT1",
            "ends.",
            "what?.png",
        ] {
            assert!(!github_game_path(bad), "{bad}");
        }
        let readme = github_game_readme(" Ember ");
        assert_eq!(github_game_readme_title(&readme), Some("Ember"));
        assert_eq!(github_game_readme_title("# Ember\n\nMy game\n"), None);
    }

    #[test]
    fn commit_messages_come_from_checkpoints() {
        let labels = vec![
            "Start".to_owned(),
            "After: add CSV export".to_owned(),
            "Saved App.tsx".to_owned(),
            "After: fix chart colours.".to_owned(),
            "After: add CSV export".to_owned(),
        ];
        assert_eq!(
            github_commit_message(&labels, "Charts", false),
            "Add CSV export; fix chart colours"
        );
        assert_eq!(github_commit_message(&[], "Charts", true), "Add Charts");
        assert_eq!(github_commit_message(&[], "Charts", false), "Update Charts");
        let many: Vec<String> = (0..20)
            .map(|i| format!("After: change number {i} of the layout"))
            .collect();
        assert!(github_commit_message(&many, "C", false).contains("more"));
    }

    #[test]
    fn the_readme_says_how_to_import() {
        let m: crate::AppManifest = serde_json::from_str(
            r#"{"id":"csv","name":"CSV Charts","description":"Charts from CSV","capabilities":["text"]}"#,
        )
        .expect("parses");
        let r = github_readme(&m, "me", "csv");
        assert!(r.starts_with("# CSV Charts\n\nCharts from CSV"));
        assert!(r.contains("Import from GitHub"));
        assert!(r.contains("`me/csv`"));
        assert!(r.contains("| Uses | text |"));
        assert_eq!(github_secret_name("octo"), "github:octo");
    }
}
