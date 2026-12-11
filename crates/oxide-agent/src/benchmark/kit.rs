//! The built-in task suite (kit v1), embedded from the repository's `benchmark/` folder:
//! the fixtures the workspace is reset to, the project's instructions and the handbook the
//! project knows. `bench.py` reads the same files (one source for both).

use std::collections::BTreeMap;
use std::io;
use std::path::Path;

pub use oxide_core::benchmark::KIT_VERSION;

include!(concat!(env!("OUT_DIR"), "/benchmark_kit.rs"));

/// The benchmark project's instructions ("Begin" starts a run).
pub const INSTRUCTIONS: &str = include_str!("../../../../benchmark/PROJECT-INSTRUCTIONS.md");
/// The project's knowledge file (T11).
pub const HANDBOOK: &str = include_str!("../../../../benchmark/knowledge/Kestrel-Handbook.md");
pub const HANDBOOK_NAME: &str = "Kestrel-Handbook.md";

/// The file in the workspace that says when it was last reset (Unix ms).
pub const STAMP: &str = ".bench-reset";

/// The workspace folder's name; a reset refuses any other folder.
pub const WORKSPACE_DIR: &str = "workspace";

/// The pristine workspace: every fixture file by its path (`tasks/T01-invoice.md`).
pub fn fixtures() -> BTreeMap<String, Vec<u8>> {
    FIXTURES
        .iter()
        .map(|(p, b)| ((*p).to_owned(), b.to_vec()))
        .collect()
}

/// One fixture file.
pub fn fixture(path: &str) -> Option<&'static [u8]> {
    FIXTURES.iter().find(|(p, _)| *p == path).map(|(_, b)| *b)
}

/// One fixture file as text (empty if it's missing).
pub fn fixture_text(path: &str) -> String {
    fixture(path)
        .map(|b| String::from_utf8_lossy(b).into_owned())
        .unwrap_or_default()
}

/// Empties `workspace` (keeping the folder itself: the project links to it) and writes the
/// fixtures, an empty `out/` and the reset stamp. Blocking.
pub fn reset(workspace: &Path, now_ms: i64) -> io::Result<()> {
    if workspace.file_name().and_then(|n| n.to_str()) != Some(WORKSPACE_DIR) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "refusing to reset a folder not named 'workspace'",
        ));
    }
    std::fs::create_dir_all(workspace)?;
    for entry in std::fs::read_dir(workspace)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_dir() {
            std::fs::remove_dir_all(entry.path())?;
        } else {
            std::fs::remove_file(entry.path())?;
        }
    }
    for (rel, bytes) in FIXTURES {
        let dest = rel
            .split('/')
            .fold(workspace.to_path_buf(), |p, part| p.join(part));
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&dest, bytes)?;
    }
    std::fs::create_dir_all(workspace.join("out"))?;
    std::fs::write(workspace.join(STAMP), now_ms.to_string())?;
    Ok(())
}

/// The rows of a simple CSV fixture (no quoting), as maps by header.
fn csv_rows(path: &str) -> Vec<BTreeMap<String, String>> {
    let text = fixture_text(path);
    let mut lines = text.lines().filter(|l| !l.trim().is_empty());
    let Some(head) = lines.next() else {
        return Vec::new();
    };
    let head: Vec<&str> = head.split(',').map(str::trim).collect();
    lines
        .map(|l| {
            head.iter()
                .zip(l.split(','))
                .map(|(h, v)| ((*h).to_owned(), v.trim().to_owned()))
                .collect()
        })
        .collect()
}

/// T02: revenue per region (in the CSV's order, rounded to cents), the top region and the
/// units sold.
pub fn expected_sales() -> (Vec<(String, f64)>, String, i64) {
    let mut rev: Vec<(String, f64)> = Vec::new();
    let mut units = 0i64;
    for row in csv_rows("data/sales.csv") {
        let region = row.get("region").cloned().unwrap_or_default();
        let n: i64 = row.get("units").and_then(|u| u.parse().ok()).unwrap_or(0);
        let price: f64 = row
            .get("unit_price")
            .and_then(|u| u.parse().ok())
            .unwrap_or(0.0);
        // As bench.py: int(units) * float(unit_price), summed per region in order.
        #[allow(clippy::cast_precision_loss)]
        let line = n as f64 * price;
        match rev.iter_mut().find(|(r, _)| *r == region) {
            Some((_, v)) => *v += line,
            None => rev.push((region, line)),
        }
        units += n;
    }
    for (_, v) in &mut rev {
        *v = round_to(*v, 2);
    }
    let mut top = String::new();
    let mut best = f64::NEG_INFINITY;
    for (r, v) in &rev {
        if *v > best {
            best = *v;
            top.clone_from(r);
        }
    }
    (rev, top, units)
}

/// Rounds as Python's `round(x, places)` does (correctly rounded decimal).
pub fn round_to(x: f64, places: usize) -> f64 {
    format!("{x:.places$}").parse().unwrap_or(x)
}

/// T12: how many `ERROR` lines have `code=E42`, and the first's and last's timestamps.
pub fn expected_log() -> (i64, String, String) {
    let hits: Vec<String> = fixture_text("data/server.log")
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split(' ').collect();
            (parts.len() > 3 && parts[1] == "ERROR" && parts.contains(&"code=E42"))
                .then(|| parts[0].to_owned())
        })
        .collect();
    let first = hits.first().cloned().unwrap_or_default();
    let last = hits.last().cloned().unwrap_or_default();
    (i64::try_from(hits.len()).unwrap_or(0), first, last)
}

/// Whether `text` mentions the project code exactly (not `ORCHID-70`, not `PRE-ORCHID-7`).
pub fn mentions_orchid(text: &str) -> bool {
    const CODE: &str = "ORCHID-7";
    let mut from = 0;
    while let Some(i) = text[from..].find(CODE) {
        let at = from + i;
        let before = text[..at].chars().next_back();
        let after = text[at + CODE.len()..].chars().next();
        let ok_before = !before.is_some_and(|c| c.is_ascii_alphanumeric() || c == '-');
        let ok_after = !after.is_some_and(|c| c.is_ascii_alphanumeric());
        if ok_before && ok_after {
            return true;
        }
        from = at + CODE.len();
    }
    false
}

/// T03: the notes (paths under `notes/`) that mention ORCHID-7, sorted.
pub fn expected_orchid() -> Vec<String> {
    let mut out: Vec<String> = FIXTURES
        .iter()
        .filter(|(p, _)| p.starts_with("notes/") && p.ends_with(".md"))
        .filter(|(_, b)| mentions_orchid(&String::from_utf8_lossy(b)))
        .map(|(p, _)| p["notes/".len()..].to_owned())
        .collect();
    out.sort();
    out
}

/// T05: the active people, by start date: (name, role, start date).
pub fn expected_team() -> Vec<(String, String, String)> {
    let team: serde_json::Value =
        serde_json::from_str(&fixture_text("data/team.json")).unwrap_or_default();
    let mut active: Vec<(String, String, String)> = team
        .as_array()
        .map(|a| {
            a.iter()
                .filter(|p| p.get("active").and_then(serde_json::Value::as_bool) == Some(true))
                .map(|p| {
                    let g = |k: &str| {
                        p.get(k)
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or_default()
                            .to_owned()
                    };
                    (g("name"), g("role"), g("start_date"))
                })
                .collect()
        })
        .unwrap_or_default();
    active.sort_by(|a, b| a.2.cmp(&b.2));
    active
}

/// T06: the photos' new names and their (unchanged) contents.
pub fn expected_photos() -> Vec<(String, Vec<u8>)> {
    csv_rows("photos/dates.csv")
        .into_iter()
        .filter_map(|row| {
            let file = row.get("file")?;
            let num: String = file.chars().skip(4).take(4).collect();
            let taken = row.get("taken_on")?;
            let bytes = fixture(&format!("photos/{file}"))?.to_vec();
            Some((format!("{taken}_{num}.jpg"), bytes))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_kit_is_embedded() {
        assert!(INSTRUCTIONS.contains(&format!("(kit {KIT_VERSION})")));
        assert!(HANDBOOK.contains("Kestrel"));
        let f = fixtures();
        for t in oxide_core::benchmark::BENCH_TASKS {
            assert!(
                f.keys().any(|p| p.starts_with(&format!("tasks/{t}-"))),
                "{t} is in the kit"
            );
        }
        assert!(fixture("data/server.log").is_some());
        assert!(fixture("code/test_stats.py").is_some());
    }

    #[test]
    fn expected_answers() {
        let (rev, top, units) = expected_sales();
        assert!(!rev.is_empty() && !top.is_empty() && units > 0);
        let (n, first, last) = expected_log();
        assert!(n > 0 && first <= last);
        assert!(!expected_orchid().is_empty());
        assert!(!expected_team().is_empty());
        assert_eq!(expected_photos().len(), 5);
        assert!(mentions_orchid("see ORCHID-7."));
        assert!(!mentions_orchid("see ORCHID-70 and PRE-ORCHID-7"));
        assert!(
            (round_to(1.005, 2) - 1.0).abs() < 1e-9 || (round_to(1.005, 2) - 1.01).abs() < 1e-9
        );
    }

    #[test]
    fn reset_writes_the_fixtures_and_keeps_the_folder() {
        let tmp = tempfile::tempdir().expect("tmp");
        let ws = tmp.path().join("workspace");
        std::fs::create_dir_all(ws.join("old/deep")).expect("dirs");
        std::fs::write(ws.join("old/deep/x.txt"), "x").expect("file");
        std::fs::write(ws.join("stray.txt"), "x").expect("file");
        reset(&ws, 42).expect("resets");
        assert!(!ws.join("old").exists() && !ws.join("stray.txt").exists());
        assert!(ws.join("tasks/T01-invoice.md").is_file());
        assert!(ws.join("out").is_dir());
        assert_eq!(
            std::fs::read_to_string(ws.join(STAMP)).expect("stamp"),
            "42"
        );
        assert!(reset(tmp.path(), 1).is_err());
    }
}
