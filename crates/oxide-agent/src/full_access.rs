//! Shell commands and Python on **Full** (Phase 49): they run inside the shared folders
//! without asking, in Auto and in Manual. A few things still stop, decided by Oxide itself
//! (no model can be talked into letting them through): deleting, downloading or installing,
//! starting other programs from Python, and paths outside the shared folders.
//!
//! These are deliberately simple word and path checks that lean towards stopping: a
//! command that only looks like it deletes something gets one card (Manual) or goes to the
//! safety check (Auto), as on Limited.

use crate::tools::files::Sandbox;

pub(crate) const STOP_DELETE: &str = "it deletes files, which still asks on Full";
pub(crate) const STOP_DOWNLOAD: &str =
    "it downloads or installs something from the internet, which still asks on Full";
pub(crate) const STOP_OUTSIDE: &str =
    "it names a path outside the folders shared with this chat, which still asks on Full";
pub(crate) const STOP_PROGRAMS: &str =
    "it starts other programs from Python, which still asks on Full (use shell commands)";

/// Splits a command into lowercase words (quotes, pipes and brackets separate words).
fn words(text: &str) -> Vec<String> {
    text.split(|c: char| c.is_whitespace() || "|;&(){}\"'`<>,=".contains(c))
        .filter(|t| !t.is_empty())
        .map(str::to_ascii_lowercase)
        .collect()
}

/// Why a shell command on Full still stops, if it does.
pub(crate) fn command_stop(command: &str, folders: &Sandbox) -> Option<&'static str> {
    let w = words(command);
    let has = |names: &[&str]| w.iter().any(|t| names.contains(&t.as_str()));
    let pair = |a: &str, bs: &[&str]| {
        w.windows(2)
            .any(|p| p[0] == a && bs.contains(&p[1].as_str()))
    };
    if has(&[
        "rm",
        "rmdir",
        "rd",
        "del",
        "erase",
        "ri",
        "remove-item",
        "unlink",
        "shred",
        "clear-recyclebin",
        "format",
        "format-volume",
    ]) || pair("git", &["clean"])
    {
        return Some(STOP_DELETE);
    }
    let lower = command.to_ascii_lowercase();
    if has(&[
        "iwr",
        "irm",
        "invoke-webrequest",
        "invoke-restmethod",
        "curl",
        "curl.exe",
        "wget",
        "wget.exe",
        "start-bitstransfer",
        "bitsadmin",
        "npx",
        "pnpx",
        "bunx",
        "install-module",
        "install-package",
    ]) || lower.contains("http://")
        || lower.contains("https://")
        || lower.contains("net.webclient")
        || [
            "pip", "pip3", "uv", "winget", "choco", "scoop", "brew", "apt", "apt-get",
        ]
        .iter()
        .any(|p| pair(p, &["install", "add"]))
        || ["npm", "pnpm", "yarn", "bun"]
            .iter()
            .any(|p| pair(p, &["install", "i", "add", "ci"]))
        || pair("git", &["clone"])
    {
        return Some(STOP_DOWNLOAD);
    }
    paths_outside(command, folders).then_some(STOP_OUTSIDE)
}

/// Why a Python script on Full still stops, if it does.
pub(crate) fn python_stop(code: &str, folders: &Sandbox) -> Option<&'static str> {
    let c = code.to_ascii_lowercase();
    let any = |needles: &[&str]| needles.iter().any(|n| c.contains(n));
    if any(&[
        "os.remove(",
        "os.unlink(",
        "os.rmdir(",
        "os.removedirs(",
        "shutil.rmtree(",
        ".unlink(",
        ".rmdir(",
        "send2trash",
    ]) {
        return Some(STOP_DELETE);
    }
    if any(&[
        "urllib",
        "urlopen",
        "requests.",
        "import requests",
        "httpx",
        "http.client",
        "aiohttp",
        "socket.",
        "import socket",
        "ftplib",
        "pip install",
        "pip.main",
        "http://",
        "https://",
    ]) {
        return Some(STOP_DOWNLOAD);
    }
    if any(&[
        "subprocess",
        "os.system(",
        "os.popen(",
        "os.exec",
        "os.spawn",
        "os.startfile(",
        "pty.spawn",
    ]) {
        return Some(STOP_PROGRAMS);
    }
    if any(&[
        "expanduser(",
        "path.home(",
        "os.environ",
        "getenv(",
        "chdir(",
    ]) {
        return Some(STOP_OUTSIDE);
    }
    paths_outside(code, folders).then_some(STOP_OUTSIDE)
}

/// Whether the text names a place outside the shared folders: an absolute path that doesn't
/// resolve inside them, a path climbing above the working folder (`..`), the home folder
/// (`~`) or an environment variable standing for one.
fn paths_outside(text: &str, folders: &Sandbox) -> bool {
    let lower = text.to_ascii_lowercase();
    if [
        "$env:",
        "%userprofile%",
        "%appdata%",
        "%localappdata%",
        "%temp%",
        "%tmp%",
        "%programfiles",
        "%systemroot%",
        "%windir%",
        "$home",
        "${home}",
    ]
    .iter()
    .any(|v| lower.contains(v))
    {
        return true;
    }
    for token in text.split(|c: char| c.is_whitespace() || "|;&(){}\"'`<>,=".contains(c)) {
        let t = token.trim_matches(|c: char| c == '[' || c == ']');
        if t.is_empty() {
            continue;
        }
        if t == "~" || t.starts_with("~/") || t.starts_with("~\\") {
            return true;
        }
        if t == ".." || t.starts_with("../") || t.starts_with("..\\") || climbs_out(t) {
            return true;
        }
        // A path of the other system's form (`C:\x` on Linux, `/etc/x` on Windows) can't be
        // inside a shared folder either.
        if looks_absolute(t)
            && (!std::path::Path::new(t).is_absolute() || folders.resolve(t).is_err())
        {
            return true;
        }
    }
    false
}

/// `a/../../b`: more `..` than names before them.
fn climbs_out(t: &str) -> bool {
    if !t.contains("..") {
        return false;
    }
    let mut depth: i32 = 0;
    for part in t.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                depth -= 1;
                if depth < 0 {
                    return true;
                }
            }
            _ => depth += 1,
        }
    }
    false
}

/// `C:\x`, `C:/x`, `\\server\share`, or a POSIX path with at least two parts (`/etc/x`; a
/// lone `/c` is a switch such as `cmd /c`).
fn looks_absolute(t: &str) -> bool {
    let b = t.as_bytes();
    if b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')
    {
        return true;
    }
    if t.starts_with("\\\\") {
        return true;
    }
    t.starts_with('/') && t[1..].contains('/')
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxide_core::ChatFolder;

    fn folder() -> (tempfile::TempDir, Sandbox) {
        let dir = tempfile::tempdir().expect("tempdir");
        let sb = Sandbox::from_folders(
            &[ChatFolder {
                path: dir.path().to_string_lossy().into_owned(),
                name: "game".into(),
                added_at: 0,
                from_project: false,
            }],
            false,
        );
        (dir, sb)
    }

    #[test]
    fn everyday_commands_run_and_risky_ones_stop() {
        let (dir, sb) = folder();
        let inside = dir.path().join("src").join("main.js");
        for ok in [
            "node --check src\\main.js",
            "Get-ChildItem -Recurse src | Select-Object Name, Length",
            "npm run build",
            "git status",
            "python shot.py --frames 3",
            "cmd /c exit 3",
            "Copy-Item a.txt b.txt",
            "cd src; ls",
        ] {
            assert_eq!(command_stop(ok, &sb), None, "{ok}");
        }
        let inside_cmd = format!("Get-Content \"{}\"", inside.display());
        assert_eq!(command_stop(&inside_cmd, &sb), None, "{inside_cmd}");
        for (cmd, why) in [
            ("Remove-Item old -Recurse", STOP_DELETE),
            ("rm -rf build", STOP_DELETE),
            ("git clean -fdx", STOP_DELETE),
            (
                "Invoke-WebRequest https://x.example/a.zip -OutFile a.zip",
                STOP_DOWNLOAD,
            ),
            ("pip install pillow", STOP_DOWNLOAD),
            ("npm i three", STOP_DOWNLOAD),
            ("npx create-vite", STOP_DOWNLOAD),
            ("git clone https://github.com/x/y", STOP_DOWNLOAD),
            ("Get-ChildItem C:\\Users", STOP_OUTSIDE),
            ("Get-Content ..\\secrets.txt", STOP_OUTSIDE),
            ("type src\\..\\..\\x", STOP_OUTSIDE),
            ("ls ~/Downloads", STOP_OUTSIDE),
            ("Get-ChildItem $env:USERPROFILE", STOP_OUTSIDE),
            ("cat /etc/passwd", STOP_OUTSIDE),
        ] {
            assert_eq!(command_stop(cmd, &sb), Some(why), "{cmd}");
        }
    }

    #[test]
    fn python_on_full_stops_for_deletes_network_programs_and_outside_paths() {
        let (_dir, sb) = folder();
        assert_eq!(
            python_stop(
                "from PIL import Image\nim = Image.open('shot.png')\nim.crop((0,0,10,10)).save('c.png')",
                &sb
            ),
            None
        );
        assert_eq!(python_stop("import pandas as pd\nprint(1)", &sb), None);
        for (code, why) in [
            ("import os\nos.remove('a.txt')", STOP_DELETE),
            ("import shutil\nshutil.rmtree('build')", STOP_DELETE),
            ("import requests\nrequests.get('x')", STOP_DOWNLOAD),
            ("from urllib.request import urlopen", STOP_DOWNLOAD),
            ("import subprocess\nsubprocess.run(['ls'])", STOP_PROGRAMS),
            ("open('C:/Windows/win.ini').read()", STOP_OUTSIDE),
            ("open('../x.txt')", STOP_OUTSIDE),
            ("import os\nprint(os.environ['HOME'])", STOP_OUTSIDE),
        ] {
            assert_eq!(python_stop(code, &sb), Some(why), "{code}");
        }
    }
}
