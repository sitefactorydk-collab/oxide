//! `read_file` on glTF models (Phase 48): a summary of a `.glb` or `.gltf` file's JSON
//! (scene tree, meshes with vertex counts and bounds, skins, animations, materials), so a
//! model can look inside one without writing a script that parses the GLB header.
//!
//! Only the JSON is read: a GLB's first chunk (its binary buffer is never loaded), or a
//! `.gltf` file's text. Blocking I/O; callers run it in `spawn_blocking`.

use std::fs;
use std::io::Read;
use std::path::Path;

use serde_json::Value;

/// Largest JSON part read (GLB chunk or `.gltf` file).
pub const MAX_GLTF_JSON_BYTES: u64 = 32 * 1024 * 1024;
/// Most nodes the scene tree lists.
const MAX_TREE_NODES: usize = 400;
/// Most joint names listed per skin.
const MAX_JOINT_NAMES: usize = 80;
/// Most items listed per section (meshes, animations, materials).
const MAX_ITEMS: usize = 200;

const GLB_MAGIC: &[u8; 4] = b"glTF";
const CHUNK_JSON: u32 = 0x4E4F_534A;

/// Whether `read_file` reads this path as a glTF model.
pub fn is_gltf(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("glb") || e.eq_ignore_ascii_case("gltf"))
}

/// The model's JSON text: a GLB's JSON chunk or a `.gltf` file.
pub fn gltf_json(path: &Path) -> Result<String, String> {
    let mut f = fs::File::open(path).map_err(|e| format!("The file can't be read: {e}"))?;
    let mut head = [0u8; 12];
    let n = read_up_to(&mut f, &mut head)?;
    if n >= 4 && &head[..4] == GLB_MAGIC {
        if n < 12 {
            return Err(broken("the GLB header is cut off"));
        }
        let version = u32::from_le_bytes([head[4], head[5], head[6], head[7]]);
        if version != 2 {
            return Err(broken(&format!("GLB version {version} (only 2 is read)")));
        }
        let mut chunk = [0u8; 8];
        if read_up_to(&mut f, &mut chunk)? < 8 {
            return Err(broken("there is no JSON chunk"));
        }
        let len = u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        let kind = u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);
        if kind != CHUNK_JSON {
            return Err(broken("the first chunk isn't JSON"));
        }
        if u64::from(len) > MAX_GLTF_JSON_BYTES {
            return Err(broken("its JSON chunk is too large"));
        }
        let mut json = vec![0u8; len as usize];
        if read_up_to(&mut f, &mut json)? < json.len() {
            return Err(broken("the JSON chunk is cut off"));
        }
        // The chunk is padded with spaces to 4 bytes; some writers pad with zeros.
        while json.last() == Some(&0) {
            json.pop();
        }
        return String::from_utf8(json).map_err(|_| broken("the JSON chunk isn't UTF-8"));
    }
    let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    if size > MAX_GLTF_JSON_BYTES {
        return Err(broken("it is too large"));
    }
    let mut text = head[..n].to_vec();
    f.read_to_end(&mut text)
        .map_err(|e| format!("The file can't be read: {e}"))?;
    let text = String::from_utf8(text).map_err(|_| broken("it isn't a GLB or UTF-8 JSON"))?;
    Ok(text.strip_prefix('\u{feff}').unwrap_or(&text).to_owned())
}

/// The JSON pretty-printed (for `raw: true`).
pub fn pretty(json: &str) -> Result<String, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| broken(&format!("bad JSON ({e})")))?;
    serde_json::to_string_pretty(&v).map_err(|e| broken(&e.to_string()))
}

fn broken(why: &str) -> String {
    format!("This isn't a glTF model that can be read: {why}.")
}

fn read_up_to(f: &mut fs::File, buf: &mut [u8]) -> Result<usize, String> {
    let mut got = 0;
    while got < buf.len() {
        match f.read(&mut buf[got..]) {
            Ok(0) => break,
            Ok(n) => got += n,
            Err(e) => return Err(format!("The file can't be read: {e}")),
        }
    }
    Ok(got)
}

/// A readable summary of the model's JSON.
pub fn summary(json: &str) -> Result<String, String> {
    let g: Value = serde_json::from_str(json).map_err(|e| broken(&format!("bad JSON ({e})")))?;
    let arr = |k: &str| {
        g.get(k)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    };
    let (nodes, meshes, skins) = (arr("nodes"), arr("meshes"), arr("skins"));
    let (anims, mats, accessors) = (arr("animations"), arr("materials"), arr("accessors"));
    let mut out = Vec::new();
    let generator = g
        .pointer("/asset/generator")
        .and_then(Value::as_str)
        .map(|s| format!(", made by {s}"))
        .unwrap_or_default();
    out.push(format!(
        "glTF {}{generator}: {} nodes, {} meshes, {} skins, {} animations, {} materials, {} \
         textures, {} images.",
        g.pointer("/asset/version")
            .and_then(Value::as_str)
            .unwrap_or("?"),
        nodes.len(),
        meshes.len(),
        skins.len(),
        anims.len(),
        mats.len(),
        arr("textures").len(),
        arr("images").len()
    ));

    // The scene tree.
    let node_name = |i: usize| -> String {
        nodes
            .get(i)
            .and_then(|n| n.get("name"))
            .and_then(Value::as_str)
            .map(|s| format!("“{s}”"))
            .unwrap_or_else(|| format!("node {i}"))
    };
    let scenes = arr("scenes");
    let scene_i = g.get("scene").and_then(Value::as_u64).unwrap_or(0) as usize;
    let roots: Vec<usize> = match scenes.get(scene_i) {
        Some(s) => indices(s.get("nodes")),
        // No scene: the nodes no other node holds.
        None => {
            let held: Vec<usize> = nodes
                .iter()
                .flat_map(|n| indices(n.get("children")))
                .collect();
            (0..nodes.len()).filter(|i| !held.contains(i)).collect()
        }
    };
    if !nodes.is_empty() {
        out.push(String::new());
        out.push(
            "Scene tree (node: translation / rotation quaternion / scale; what it holds):".into(),
        );
        let mut shown = 0usize;
        let mut seen = vec![false; nodes.len()];
        let mut stack: Vec<(usize, usize)> = roots.iter().rev().map(|r| (*r, 0)).collect();
        while let Some((i, depth)) = stack.pop() {
            let Some(n) = nodes.get(i) else { continue };
            if seen[i] {
                continue;
            }
            seen[i] = true;
            if shown >= MAX_TREE_NODES {
                out.push(format!(
                    "… (only the first {MAX_TREE_NODES} nodes are shown; raw: true gives all)"
                ));
                break;
            }
            shown += 1;
            let mut parts = Vec::new();
            for (k, label) in [("translation", "t"), ("rotation", "r"), ("scale", "s")] {
                if let Some(v) = n.get(k).and_then(Value::as_array) {
                    parts.push(format!("{label} {}", nums(v)));
                }
            }
            if n.get("matrix").is_some() {
                parts.push("matrix".into());
            }
            if let Some(m) = n.get("mesh").and_then(Value::as_u64) {
                parts.push(format!("mesh {m}{}", name_of(&meshes, m as usize)));
            }
            if let Some(s) = n.get("skin").and_then(Value::as_u64) {
                parts.push(format!("skin {s}{}", name_of(&skins, s as usize)));
            }
            if n.get("camera").is_some() {
                parts.push("camera".into());
            }
            let extra = if parts.is_empty() {
                String::new()
            } else {
                format!(": {}", parts.join("; "))
            };
            out.push(format!(
                "{}{} ({i}){extra}",
                "  ".repeat(depth + 1),
                node_name(i)
            ));
            for c in indices(n.get("children")).iter().rev() {
                stack.push((*c, depth + 1));
            }
        }
    }

    // Meshes.
    if !meshes.is_empty() {
        out.push(String::new());
        out.push("Meshes (vertices; bounds of POSITION, min → max):".into());
        for (i, m) in meshes.iter().enumerate().take(MAX_ITEMS) {
            let prims = m
                .get("primitives")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut verts = 0u64;
            let mut lo = [f64::INFINITY; 3];
            let mut hi = [f64::NEG_INFINITY; 3];
            let mut targets = 0usize;
            for p in &prims {
                targets = targets.max(
                    p.get("targets")
                        .and_then(Value::as_array)
                        .map_or(0, Vec::len),
                );
                let Some(a) = p
                    .pointer("/attributes/POSITION")
                    .and_then(Value::as_u64)
                    .and_then(|a| accessors.get(a as usize))
                else {
                    continue;
                };
                verts += a.get("count").and_then(Value::as_u64).unwrap_or(0);
                for (k, v) in [("min", &mut lo), ("max", &mut hi)] {
                    if let Some(xs) = a.get(k).and_then(Value::as_array) {
                        for (j, x) in xs.iter().take(3).enumerate() {
                            if let Some(x) = x.as_f64() {
                                v[j] = if k == "min" { v[j].min(x) } else { v[j].max(x) };
                            }
                        }
                    }
                }
            }
            let bounds = if lo.iter().chain(hi.iter()).all(|x| x.is_finite()) {
                let size: Vec<f64> = (0..3).map(|j| hi[j] - lo[j]).collect();
                format!(
                    ", bounds {} → {} (size {})",
                    fmt3(&lo),
                    fmt3(&hi),
                    fmt3(&size)
                )
            } else {
                String::new()
            };
            let morphs = if targets > 0 {
                format!(", {targets} morph targets")
            } else {
                String::new()
            };
            out.push(format!(
                "  mesh {i}{}: {} primitive{}, {verts} vertices{bounds}{morphs}",
                name_of(&meshes, i),
                prims.len(),
                if prims.len() == 1 { "" } else { "s" }
            ));
        }
        more(&mut out, meshes.len());
    }

    // Skins.
    for (i, s) in skins.iter().enumerate().take(MAX_ITEMS) {
        if i == 0 {
            out.push(String::new());
            out.push("Skins:".into());
        }
        let joints = indices(s.get("joints"));
        let names: Vec<String> = joints
            .iter()
            .take(MAX_JOINT_NAMES)
            .map(|j| node_name(*j))
            .collect();
        let cut = if joints.len() > MAX_JOINT_NAMES {
            ", …"
        } else {
            ""
        };
        let root = s
            .get("skeleton")
            .and_then(Value::as_u64)
            .map(|r| format!(", root {}", node_name(r as usize)))
            .unwrap_or_default();
        out.push(format!(
            "  skin {i}{}: {} joints{root}: {}{cut}",
            name_of(&skins, i),
            joints.len(),
            names.join(", ")
        ));
    }
    more(&mut out, skins.len());

    // Animations.
    if !anims.is_empty() {
        out.push(String::new());
        out.push("Animations:".into());
        for (i, a) in anims.iter().enumerate().take(MAX_ITEMS) {
            let samplers = a
                .get("samplers")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let channels = a
                .get("channels")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let duration = samplers
                .iter()
                .filter_map(|s| s.get("input").and_then(Value::as_u64))
                .filter_map(|acc| accessors.get(acc as usize))
                .filter_map(|acc| acc.pointer("/max/0").and_then(Value::as_f64))
                .fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.max(x))));
            let mut targets: Vec<String> = Vec::new();
            for c in &channels {
                if let Some(n) = c.pointer("/target/node").and_then(Value::as_u64) {
                    let name = node_name(n as usize);
                    if !targets.contains(&name) {
                        targets.push(name);
                    }
                }
            }
            let shown: Vec<String> = targets.iter().take(12).cloned().collect();
            let rest = if targets.len() > 12 {
                format!(" and {} more", targets.len() - 12)
            } else {
                String::new()
            };
            out.push(format!(
                "  animation {i}{}: {} channel{}, {}; moves {}{rest}",
                name_of(&anims, i),
                channels.len(),
                if channels.len() == 1 { "" } else { "s" },
                duration.map_or("no duration".into(), |d| format!("{} s", trim(d))),
                if shown.is_empty() {
                    "nothing".into()
                } else {
                    shown.join(", ")
                }
            ));
        }
        more(&mut out, anims.len());
    }

    // Materials.
    if !mats.is_empty() {
        let names: Vec<String> = mats
            .iter()
            .enumerate()
            .take(MAX_ITEMS)
            .map(|(i, _)| format!("{i}{}", name_of(&mats, i)))
            .collect();
        out.push(String::new());
        out.push(format!("Materials: {}", names.join(", ")));
    }
    out.push(String::new());
    out.push("(raw: true gives the model's JSON itself.)".into());
    Ok(out.join("\n"))
}

fn indices(v: Option<&Value>) -> Vec<usize> {
    v.and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_u64)
                .map(|i| i as usize)
                .collect()
        })
        .unwrap_or_default()
}

fn name_of(items: &[Value], i: usize) -> String {
    items
        .get(i)
        .and_then(|x| x.get("name"))
        .and_then(Value::as_str)
        .map(|s| format!(" “{s}”"))
        .unwrap_or_default()
}

fn more(out: &mut Vec<String>, n: usize) {
    if n > MAX_ITEMS {
        out.push(format!("  … and {} more", n - MAX_ITEMS));
    }
}

/// A number with at most 3 decimals and no trailing zeros.
pub fn trim(x: f64) -> String {
    let s = format!("{x:.3}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" { "0".into() } else { s.to_owned() }
}

fn nums(v: &[Value]) -> String {
    let xs: Vec<String> = v
        .iter()
        .map(|x| x.as_f64().map_or("?".into(), trim))
        .collect();
    format!("[{}]", xs.join(", "))
}

fn fmt3(v: &[f64]) -> String {
    let xs: Vec<String> = v.iter().map(|x| trim(*x)).collect();
    format!("[{}]", xs.join(", "))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use serde_json::json;

    /// A small rigged model: a root, a body mesh, two joints, one animation.
    pub(crate) fn sample_json() -> Value {
        json!({
            "asset": {"version": "2.0", "generator": "Test"},
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": [
                {"name": "Root", "children": [1, 2]},
                {"name": "Body", "mesh": 0, "skin": 0},
                {"name": "Hips", "translation": [0.0, 1.0, 0.0], "children": [3]},
                {"name": "ArmR", "rotation": [0.0, 0.0, 0.6, 0.8]}
            ],
            "meshes": [{"name": "BodyMesh", "primitives": [{"attributes": {"POSITION": 0}}]}],
            "skins": [{"name": "Rig", "joints": [2, 3], "skeleton": 2}],
            "animations": [{
                "name": "Swing",
                "samplers": [{"input": 1, "output": 2}],
                "channels": [{"sampler": 0, "target": {"node": 3, "path": "rotation"}}]
            }],
            "materials": [{"name": "Skin"}],
            "accessors": [
                {"count": 24, "min": [-0.5, 0.0, -0.25], "max": [0.5, 1.8, 0.25]},
                {"count": 10, "min": [0.0], "max": [1.25]},
                {"count": 10}
            ]
        })
    }

    /// The JSON as a GLB (with a small BIN chunk after it).
    pub(crate) fn sample_glb() -> Vec<u8> {
        let mut json = serde_json::to_vec(&sample_json()).expect("json");
        while !json.len().is_multiple_of(4) {
            json.push(b' ');
        }
        let bin = vec![0u8; 16];
        let total = 12 + 8 + json.len() + 8 + bin.len();
        let mut out = Vec::new();
        out.extend_from_slice(b"glTF");
        out.extend_from_slice(&2u32.to_le_bytes());
        out.extend_from_slice(&(total as u32).to_le_bytes());
        out.extend_from_slice(&(json.len() as u32).to_le_bytes());
        out.extend_from_slice(&CHUNK_JSON.to_le_bytes());
        out.extend_from_slice(&json);
        out.extend_from_slice(&(bin.len() as u32).to_le_bytes());
        out.extend_from_slice(&0x004E_4942u32.to_le_bytes());
        out.extend_from_slice(&bin);
        out
    }

    #[test]
    fn a_glb_is_summed_up() {
        let dir = tempfile::tempdir().expect("tmp");
        let p = dir.path().join("hero.glb");
        fs::write(&p, sample_glb()).expect("write");
        assert!(is_gltf(&p) && is_gltf(Path::new("a.GLTF")) && !is_gltf(Path::new("a.js")));
        let s = summary(&gltf_json(&p).expect("json")).expect("summary");
        assert!(
            s.starts_with("glTF 2.0, made by Test: 4 nodes, 1 meshes, 1 skins"),
            "{s}"
        );
        assert!(
            s.contains("  “Root” (0)\n    “Body” (1): mesh 0 “BodyMesh”; skin 0 “Rig”"),
            "{s}"
        );
        assert!(s.contains("“Hips” (2): t [0, 1, 0]"), "{s}");
        assert!(s.contains("“ArmR” (3): r [0, 0, 0.6, 0.8]"), "{s}");
        assert!(
            s.contains(
                "mesh 0 “BodyMesh”: 1 primitive, 24 vertices, bounds [-0.5, 0, -0.25] → \
                        [0.5, 1.8, 0.25] (size [1, 1.8, 0.5])"
            ),
            "{s}"
        );
        assert!(
            s.contains("skin 0 “Rig”: 2 joints, root “Hips”: “Hips”, “ArmR”"),
            "{s}"
        );
        assert!(
            s.contains("animation 0 “Swing”: 1 channel, 1.25 s; moves “ArmR”"),
            "{s}"
        );
        assert!(s.contains("Materials: 0 “Skin”"), "{s}");
        let raw = pretty(&gltf_json(&p).expect("json")).expect("raw");
        assert!(raw.contains("\"name\": \"BodyMesh\""), "{raw}");
    }

    #[test]
    fn a_gltf_file_reads_the_same_and_broken_files_say_why() {
        let dir = tempfile::tempdir().expect("tmp");
        let p = dir.path().join("hero.gltf");
        fs::write(&p, serde_json::to_vec(&sample_json()).expect("json")).expect("write");
        let s = summary(&gltf_json(&p).expect("json")).expect("summary");
        assert!(s.contains("24 vertices"), "{s}");
        let bad = dir.path().join("bad.glb");
        let mut glb = sample_glb();
        glb.truncate(30);
        fs::write(&bad, &glb).expect("write");
        assert!(gltf_json(&bad).expect_err("cut").contains("cut off"));
        let v1 = dir.path().join("v1.glb");
        let mut glb = sample_glb();
        glb[4] = 1;
        fs::write(&v1, &glb).expect("write");
        assert!(gltf_json(&v1).expect_err("v1").contains("version 1"));
        let junk = dir.path().join("junk.gltf");
        fs::write(&junk, "not json").expect("write");
        let e = summary(&gltf_json(&junk).expect("text")).expect_err("junk");
        assert!(e.contains("bad JSON"), "{e}");
    }
}
