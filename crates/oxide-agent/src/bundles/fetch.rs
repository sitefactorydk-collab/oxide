//! Downloading marketplaces and plugins over HTTPS (Phase 28c): no git is needed. GitHub
//! repositories come as the zip GitHub makes of a branch, tag or commit.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::time::Duration;

use oxide_mcp::archive::{self, ZipLimits};
use sha2::{Digest, Sha256};

/// Most bytes one download may have.
pub const MAX_DOWNLOAD: u64 = 200 * 1024 * 1024;
/// What one zip may unpack to.
pub const LIMITS: ZipLimits = ZipLimits {
    max_bytes: 500 * 1024 * 1024,
    max_entries: 20_000,
};

pub type FetchFuture<'a> = Pin<Box<dyn Future<Output = Result<Vec<u8>, String>> + Send + 'a>>;

/// Gets a URL's body (tests use a table of answers instead of the network).
pub trait Fetch: Send + Sync {
    fn get<'a>(&'a self, url: &'a str, max_bytes: u64) -> FetchFuture<'a>;
}

/// The real thing: `reqwest`, following redirects (GitHub's zips redirect to codeload).
pub struct HttpFetch {
    client: reqwest::Client,
}

impl HttpFetch {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(300))
            .user_agent(format!("Oxide/{}", oxide_core::version()))
            .build()
            .unwrap_or_default();
        Self { client }
    }
}

impl Default for HttpFetch {
    fn default() -> Self {
        Self::new()
    }
}

impl Fetch for HttpFetch {
    fn get<'a>(&'a self, url: &'a str, max_bytes: u64) -> FetchFuture<'a> {
        Box::pin(async move {
            let mut resp = self
                .client
                .get(url)
                .send()
                .await
                .map_err(|e| format!("couldn't reach {}: {e}", host(url)))?;
            let status = resp.status();
            if status.as_u16() == 404 {
                return Err(format!(
                    "{url} wasn't found (a private repository can't be read without signing in)"
                ));
            }
            if !status.is_success() {
                return Err(format!("{} answered {status}", host(url)));
            }
            if resp.content_length().is_some_and(|n| n > max_bytes) {
                return Err(too_big(max_bytes));
            }
            let mut out = Vec::new();
            while let Some(chunk) = resp
                .chunk()
                .await
                .map_err(|e| format!("the download from {} broke off: {e}", host(url)))?
            {
                out.extend_from_slice(&chunk);
                if out.len() as u64 > max_bytes {
                    return Err(too_big(max_bytes));
                }
            }
            Ok(out)
        })
    }
}

fn too_big(max: u64) -> String {
    format!("the download is larger than {} MB", max / (1024 * 1024))
}

fn host(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_else(|| url.to_owned())
}

/// The zip GitHub makes of a repository at a branch, tag or commit (`HEAD`: the default
/// branch).
pub fn github_zip(repo: &str, reference: Option<&str>) -> String {
    format!(
        "https://github.com/{repo}/archive/{}.zip",
        reference.unwrap_or("HEAD")
    )
}

/// The repository's page, for links.
pub fn github_page(repo: &str) -> String {
    format!("https://github.com/{repo}")
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let d = Sha256::digest(bytes);
    d.iter().map(|b| format!("{b:02x}")).collect()
}

/// Unpacks zip bytes into `dest` (created) and returns the folder that holds the contents:
/// the zip's only top folder when it has one (GitHub's zips do), else `dest`.
pub fn unzip(bytes: &[u8], dest: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dest).map_err(|e| format!("couldn't make a folder: {e}"))?;
    let file = dest.join(".download.zip");
    std::fs::write(&file, bytes).map_err(|e| format!("couldn't save the download: {e}"))?;
    let out = dest.join("files");
    let result = archive::extract_zip(&file, &out, LIMITS).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&file);
    result?;
    Ok(only_folder(&out).unwrap_or(out))
}

/// The one folder inside `dir`, when it holds nothing else (hidden files aside).
pub fn only_folder(dir: &Path) -> Option<PathBuf> {
    let entries: Vec<_> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .collect();
    match entries.as_slice() {
        [one] if one.file_type().is_ok_and(|t| t.is_dir()) => Some(one.path()),
        _ => None,
    }
}

/// Files under `dir` (relative, `/`-separated, sorted), skipping symlinks.
pub fn files(dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![(dir.to_path_buf(), String::new())];
    while let Some((d, prefix)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else {
            continue;
        };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let rel = if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            };
            match e.file_type() {
                Ok(t) if t.is_dir() => stack.push((e.path(), rel)),
                Ok(t) if t.is_file() => out.push(rel),
                _ => {}
            }
        }
    }
    out.sort();
    out
}

/// A fingerprint of a folder's files (names and contents), to tell whether a plugin changed.
pub fn folder_hash(dir: &Path) -> String {
    let mut h = Sha256::new();
    for rel in files(dir) {
        h.update(rel.as_bytes());
        h.update([0]);
        if let Ok(b) = std::fs::read(dir.join(&rel)) {
            h.update(sha256_hex(&b).as_bytes());
        }
        h.update([0]);
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Copies a folder's files (symlinks are skipped).
pub fn copy_dir(from: &Path, to: &Path) -> Result<(), String> {
    for rel in files(from) {
        let dest = to.join(&rel);
        if let Some(p) = dest.parent() {
            std::fs::create_dir_all(p).map_err(|e| format!("couldn't copy the plugin: {e}"))?;
        }
        std::fs::copy(from.join(&rel), &dest).map_err(|e| format!("couldn't copy {rel}: {e}"))?;
    }
    std::fs::create_dir_all(to).map_err(|e| format!("couldn't copy the plugin: {e}"))?;
    Ok(())
}
