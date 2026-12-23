//! Shell commands and Python on **Full** (Phase 49): they run inside the shared folders
//! without asking, in Auto and in Manual. A few things still stop, decided by Oxide itself
//! (no model can be talked into letting them through): deleting, downloading or installing,
//! starting other programs from Python, and paths outside the shared folders.
//!
//! These are deliberately simple word and path checks that lean towards stopping: a
//! command that only looks like it deletes something gets one card (Manual) or goes to the
//! safety check (Auto), as on Limited.
//!
//! [`harmless_command`] and [`harmless_python`] are stricter: what they accept can't do harm,
//! so Auto runs it on Limited too, without the safety check. [`connector_code`] says the same
//! about code or a command handed to a connector (Blender's scripts, for one).

use serde_json::Value;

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

/// The text with every full path into a shared folder taken out, so a folder with a space in
/// its name (`C:\\AI Apps\\game`) isn't cut in two below. `None`: such a path leaves the folder
/// again (`…\\game\\..\\x`, or through a link).
fn without_shared_paths(text: &str, folders: &Sandbox) -> Option<String> {
    const QUOTES: [char; 3] = ['"', '\'', '`'];
    const ENDS: &str = "|;&(){}\"'`<>,=\r\n";
    let mut text = text.to_owned();
    for root in folders.root_paths() {
        let root = root.trim_end_matches(['/', '\\']);
        if root.is_empty() {
            continue;
        }
        let mut forms = vec![
            root.replace('\\', "\\\\"),
            root.to_owned(),
            root.replace('\\', "/"),
        ];
        forms.dedup();
        for form in forms {
            let form = form.to_ascii_lowercase();
            let mut from = 0;
            // Same byte positions: only ASCII letters change.
            while let Some(at) = text
                .to_ascii_lowercase()
                .get(from..)
                .and_then(|t| t.find(&form))
            {
                let start = from + at;
                let end = start + form.len();
                let before = text[..start].chars().next_back();
                let after = text[end..].chars().next();
                let whole = !before.is_some_and(char::is_alphanumeric)
                    && after.is_none_or(|c| matches!(c, '/' | '\\') || ENDS.contains(c));
                if !whole {
                    from = end;
                    continue;
                }
                let quote = before.filter(|c| QUOTES.contains(c));
                let rest = &text[end..];
                let length = rest
                    .find(|c: char| match quote {
                        Some(q) => c == q || c == '\n',
                        None => c.is_whitespace() || ENDS.contains(c),
                    })
                    .unwrap_or(rest.len());
                let inside = rest[..length].replace("\\\\", "\\");
                folders.resolve(&format!("{root}{inside}")).ok()?;
                text.replace_range(start..end + length, "x");
                from = start + 1;
            }
        }
    }
    Some(text)
}

/// Commands that only show or select something.
const SHOWS: [&str; 47] = [
    "get-content",
    "gc",
    "cat",
    "type",
    "get-childitem",
    "gci",
    "ls",
    "dir",
    "get-item",
    "gi",
    "test-path",
    "resolve-path",
    "split-path",
    "join-path",
    "get-location",
    "pwd",
    "set-location",
    "cd",
    "get-date",
    "get-filehash",
    "get-process",
    "get-command",
    "select-object",
    "select",
    "select-string",
    "sls",
    "findstr",
    "where-object",
    "where",
    "sort-object",
    "sort",
    "group-object",
    "measure-object",
    "measure",
    "foreach-object",
    "format-table",
    "ft",
    "format-list",
    "fl",
    "out-string",
    "convertfrom-json",
    "convertto-json",
    "write-output",
    "write-host",
    "echo",
    "compare-object",
    "tree",
];

/// Whether a shell command only looks at things in the shared folders. Anything it doesn't
/// know, and anything that calls methods, starts a program or writes a file, isn't harmless.
pub(crate) fn harmless_command(command: &str, folders: &Sandbox) -> bool {
    let lower = command.to_ascii_lowercase();
    if command_stop(command, folders).is_some()
        || command.contains(['>', '<', '`', '&', '=', '%', '['])
        || ["env:", "hklm:", "hkcu:", "cert:"]
            .iter()
            .any(|d| lower.contains(d))
        || calls_method(command)
    {
        return false;
    }
    let mut some = false;
    for part in lower.split(['|', ';', '\n', '\r', '(', ')', '{', '}']) {
        let words: Vec<&str> = part.split_whitespace().collect();
        let Some(first) = words.first() else { continue };
        let ok = match *first {
            // What a filter looks at (`$_.Length -gt 5`), a property of a result (`.Count`),
            // or the rest of a command after its brackets (`-Recurse`, `"a.txt"`).
            w if w.starts_with("$_") || w.starts_with(['.', '-', '"', '\'']) => some,
            "git" => {
                words
                    .get(1)
                    .is_some_and(|w| ["status", "log", "diff", "show", "ls-files"].contains(w))
                    && !words
                        .iter()
                        .any(|w| w.starts_with("--output") || w.starts_with("--ext"))
            }
            "node" => words.get(1) == Some(&"--check"),
            w => SHOWS.contains(&w),
        };
        if !ok {
            return false;
        }
        some = true;
    }
    some
}

/// `.Delete(`, `.Invoke(`: a method call.
fn calls_method(text: &str) -> bool {
    let mut after_dot = false;
    for c in text.chars() {
        match c {
            '.' => after_dot = true,
            '(' if after_dot => return true,
            c if c.is_alphanumeric() || c == '_' => {}
            _ => after_dot = false,
        }
    }
    false
}

/// Whether a script does nothing risky: it stays in the shared folders, deletes and downloads
/// nothing, starts no programs, and has no ways around that (code made at run time, Windows'
/// own functions).
pub(crate) fn harmless_python(code: &str, folders: &Sandbox) -> bool {
    let c = code.to_ascii_lowercase().replace("re.compile(", "");
    let risky = [
        "exec(",
        "eval(",
        "compile(",
        "__import__",
        "__builtins__",
        "__globals__",
        "__subclasses__",
        "builtins",
        "importlib",
        "runpy",
        "ctypes",
        "cffi",
        "winreg",
        "win32",
        "pickle",
        "marshal",
        "multiprocessing",
        "asyncio",
        "webbrowser",
        "smtplib",
        "shutil",
        "from os import",
        "import os as",
        "os.rename",
        "os.replace",
        "os.chmod",
        "os.kill",
        ".rename(",
        "getattr(os",
        "keyring",
        // Blender: another file in place of the user's, and scripts that run by themselves.
        "read_homefile",
        "read_factory",
        "open_mainfile",
        "quit_blender",
        "python_file_run",
        "addon_install",
        "package_install",
        "app.handlers",
        "app.timers",
    ];
    python_stop(code, folders).is_none() && !risky.iter().any(|n| c.contains(n))
}

/// Whether what a connector is asked to run could do harm. `None`: the call carries no code.
/// A shell command always counts as risky here, a script unless it is harmless.
pub(crate) fn connector_code(input: &Value, folders: &Sandbox) -> Option<bool> {
    match input {
        Value::Object(map) => map
            .iter()
            .filter_map(|(key, value)| {
                let key = key.to_ascii_lowercase();
                let names = |list: &[&str]| list.iter().any(|n| key == *n);
                let filled = match value {
                    Value::String(s) => !s.trim().is_empty(),
                    Value::Array(a) => !a.is_empty(),
                    _ => false,
                };
                if filled
                    && names(&[
                        "command",
                        "commands",
                        "command_line",
                        "cmd",
                        "shell",
                        "powershell",
                        "bash",
                    ])
                {
                    return Some(true);
                }
                if names(&["code", "script", "python", "python_code", "source_code"])
                    && let Value::String(code) = value
                    && filled
                {
                    return Some(code.contains("child_process") || !harmless_python(code, folders));
                }
                connector_code(value, folders)
            })
            .reduce(|a, b| a || b),
        Value::Array(list) => list
            .iter()
            .filter_map(|v| connector_code(v, folders))
            .reduce(|a, b| a || b),
        _ => None,
    }
}

/// Whether the text names a place outside the shared folders: an absolute path that doesn't
/// resolve inside them, a path climbing above the working folder (`..`), the home folder
/// (`~`) or an environment variable standing for one.
fn paths_outside(text: &str, folders: &Sandbox) -> bool {
    let Some(text) = without_shared_paths(text, folders) else {
        return true;
    };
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

    /// A shared folder with a space in its path, as `C:\\AI Apps\\game`.
    fn spaced() -> (tempfile::TempDir, Sandbox, String) {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("AI Apps").join("game");
        std::fs::create_dir_all(&path).expect("folder");
        std::fs::create_dir_all(dir.path().join("AI Apps").join("game secrets")).expect("folder");
        // As Oxide keeps it (Windows may give the temporary folder by its short name).
        let path = crate::tools::files::resolve_grant(&path.to_string_lossy()).expect("grant");
        let sb = Sandbox::from_folders(
            &[ChatFolder {
                path: path.clone(),
                name: "game".into(),
                added_at: 0,
                from_project: false,
            }],
            false,
        );
        (dir, sb, path)
    }

    #[test]
    fn a_shared_folder_with_a_space_in_its_path_is_known() {
        let (_dir, sb, path) = spaced();
        let sep = std::path::MAIN_SEPARATOR;
        for ok in [
            format!("Get-Content \"{path}{sep}src{sep}a b.js\""),
            format!("cd '{path}'; ls"),
            format!(
                "Get-Content \"{}/src/a.js\"",
                path.to_uppercase().replace('\\', "/")
            )
            .replace(&path.to_uppercase(), &path),
        ] {
            assert_eq!(command_stop(&ok, &sb), None, "{ok}");
        }
        let doubled = path.replace('\\', "\\\\");
        for code in [
            format!("bpy.ops.export_scene.gltf(filepath=r\"{path}{sep}a.glb\")"),
            format!("open('{doubled}')"),
        ] {
            assert_eq!(python_stop(&code, &sb), None, "{code}");
        }
        for out in [
            format!("Get-Content \"{path}{sep}..{sep}x.txt\""),
            format!("Get-Content \"{path} secrets{sep}x.txt\""),
            format!("Get-Content \"{path}2{sep}x.txt\""),
        ] {
            assert_eq!(command_stop(&out, &sb), Some(STOP_OUTSIDE), "{out}");
        }
    }

    #[test]
    fn only_commands_that_look_at_things_are_harmless() {
        let (_dir, sb) = folder();
        for ok in [
            "ls",
            "Get-Content src/main.js -TotalCount 20",
            "(Get-Content src/main.js).Count",
            "Get-ChildItem -Recurse src | Where-Object { $_.Length -gt 5000 } | Select-Object Name",
            "git status",
            "git diff src",
            "node --check src/main.js",
            "echo one; pwd",
        ] {
            assert!(harmless_command(ok, &sb), "{ok}");
        }
        for risky in [
            "",
            "$x",
            "python job.py",
            "node build.js",
            ".\\setup.exe",
            "npm run build",
            "git push --force",
            "git -c core.pager=calc log",
            "Get-Content a.txt > b.txt",
            "Get-Content a.txt | Out-File b.txt",
            "Remove-Item a.txt",
            "Get-ChildItem | ForEach-Object { $_.Delete() }",
            "[IO.File]::Delete('a')",
            "Get-ChildItem Env:",
            "Get-Content ../secret.txt",
            "Stop-Service Spooler",
            "& notepad",
            "ls; reg add HKCU\\x",
        ] {
            assert!(!harmless_command(risky, &sb), "{risky}");
        }
    }

    #[test]
    fn a_connectors_scripts_are_looked_at() {
        use serde_json::json;
        let (_dir, sb, path) = spaced();
        let look = |v: serde_json::Value| connector_code(&v, &sb);
        assert_eq!(
            look(json!({"shading": "solid", "views": [[0, 1, 0]]})),
            None
        );
        assert_eq!(look(json!({"code": 404})), None);
        let sep = std::path::MAIN_SEPARATOR;
        let export = format!(
            "import bpy, math\nfrom mathutils import Vector\no = bpy.data.objects['Troll']\n\
             bpy.data.objects.remove(o)\n\
             bpy.ops.export_scene.gltf(filepath=r\"{path}{sep}troll.glb\", export_yup=True)"
        );
        assert_eq!(
            look(json!({"code": export, "user_prompt": "a troll"})),
            Some(false)
        );
        for code in [
            "import os\nos.remove('a')",
            "import subprocess",
            "exec('x')",
            "from os import system",
            "import bpy\nbpy.ops.wm.read_homefile()",
            "import bpy\nbpy.ops.wm.save_as_mainfile(filepath='C:/Windows/x.blend')",
            "import urllib.request",
        ] {
            assert_eq!(look(json!({ "code": code })), Some(true), "{code}");
        }
        // A shell in a connector, also further in.
        assert_eq!(look(json!({"command": "ls"})), Some(true));
        assert_eq!(look(json!({"steps": [{"cmd": ["rm", "x"]}]})), Some(true));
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
