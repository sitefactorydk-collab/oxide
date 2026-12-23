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
    let roots = scene_roots(&g, &nodes);
    // Where the scene's meshes are, in world units (Phase 48 follow-up): the whole scene
    // and, with several roots, each root.
    let bounds = |root: usize| world_bounds(root, &nodes, &meshes, &accessors);
    let mut all = Aabb::EMPTY;
    let per_root: Vec<(usize, Aabb)> = roots.iter().map(|r| (*r, bounds(*r))).collect();
    for (_, b) in &per_root {
        all.union(b);
    }
    if let Some(line) = all.describe() {
        out.push(String::new());
        out.push(format!(
            "Scene bounds (world units, rest pose; y is up in glTF): {line}{}",
            if skins.is_empty() {
                ""
            } else {
                " (skinned meshes as authored, without their joints' pose)"
            }
        ));
        if per_root.len() > 1 {
            for (r, b) in per_root.iter().take(MAX_ITEMS) {
                if let Some(line) = b.describe() {
                    out.push(format!("  {} ({r}): {line}", node_name(*r)));
                }
            }
        }
    }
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

/// What the Assets view shows about a model (Phase 51b).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Facts {
    /// Of everything in its scene, each copy counted.
    pub triangles: u64,
    /// The scene's lowest and highest corner (`None`: nothing in it has a size).
    pub bounds: Option<([f64; 3], [f64; 3])>,
    /// The animations' names.
    pub animations: Vec<String>,
    /// The scale of the first mesh's own node when it isn't 1: it wasn't applied in Blender.
    pub left_scale: Option<[f64; 3]>,
}

/// Reads them from the model's JSON.
pub fn facts(json: &str) -> Result<Facts, String> {
    let g: Value = serde_json::from_str(json).map_err(|e| broken(&format!("bad JSON ({e})")))?;
    let arr = |k: &str| {
        g.get(k)
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
    };
    let (nodes, meshes, accessors) = (arr("nodes"), arr("meshes"), arr("accessors"));
    let count = |a: Option<&Value>| {
        a.and_then(Value::as_u64)
            .and_then(|a| accessors.get(a as usize))
            .and_then(|a| a.get("count"))
            .and_then(Value::as_u64)
            .unwrap_or(0)
    };
    let triangles = |mesh: &Value| -> u64 {
        mesh.get("primitives")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|p| {
                let corners = match p.get("indices") {
                    Some(i) => count(Some(i)),
                    None => count(p.pointer("/attributes/POSITION")),
                };
                match p.get("mode").and_then(Value::as_u64).unwrap_or(4) {
                    4 => corners / 3,
                    // Strips and fans.
                    5 | 6 => corners.saturating_sub(2),
                    _ => 0,
                }
            })
            .sum()
    };
    let mut out = Facts::default();
    let mut all = Aabb::EMPTY;
    let mut seen = vec![false; nodes.len()];
    let roots = scene_roots(&g, nodes);
    for r in &roots {
        all.union(&world_bounds(*r, nodes, meshes, accessors));
    }
    let mut open = roots;
    while let Some(i) = open.pop() {
        let Some(n) = nodes.get(i) else { continue };
        if std::mem::replace(&mut seen[i], true) {
            continue;
        }
        if let Some(m) = n
            .get("mesh")
            .and_then(Value::as_u64)
            .and_then(|m| meshes.get(m as usize))
        {
            out.triangles += triangles(m);
            if out.left_scale.is_none() && n.get("skin").is_none() {
                out.left_scale = node_scale(n);
            }
        }
        open.extend(indices(n.get("children")));
    }
    if all.lo.iter().chain(&all.hi).all(|x| x.is_finite()) {
        out.bounds = Some((all.lo, all.hi));
    }
    out.animations = arr("animations")
        .iter()
        .enumerate()
        .take(MAX_ITEMS)
        .map(|(i, a)| {
            a.get("name")
                .and_then(Value::as_str)
                .map_or_else(|| format!("animation {i}"), str::to_owned)
        })
        .collect();
    Ok(out)
}

/// A node's scale when it isn't 1.
fn node_scale(n: &Value) -> Option<[f64; 3]> {
    let v: Vec<f64> = n
        .get("scale")?
        .as_array()?
        .iter()
        .filter_map(Value::as_f64)
        .collect();
    let s: [f64; 3] = v.try_into().ok()?;
    s.iter().any(|x| (x - 1.0).abs() > 0.001).then_some(s)
}

/// The name of the node Oxide puts around a model to turn it.
const TURNED: &str = "Turned by Oxide";

/// The model's file turned half a turn around its upright axis, so its front becomes its back.
/// A node around the scene does it; nothing else changes, and a second time takes it out
/// again. For a `.glb` or a `.gltf`.
pub fn turned(file: &[u8]) -> Result<Vec<u8>, String> {
    if file.get(..4) != Some(GLB_MAGIC.as_slice()) {
        let text = std::str::from_utf8(file).map_err(|_| broken("it isn't a GLB or UTF-8 JSON"))?;
        let g = turn_scene(text.strip_prefix('\u{feff}').unwrap_or(text))?;
        return serde_json::to_vec_pretty(&g).map_err(|e| broken(&e.to_string()));
    }
    let word = |at: usize| -> Option<u32> {
        let b = file.get(at..at + 4)?;
        Some(u32::from_le_bytes(b.try_into().ok()?))
    };
    let cut = || broken("it is cut off");
    if word(4) != Some(2) || word(16) != Some(CHUNK_JSON) {
        return Err(broken("it isn't a GLB version 2 with JSON first"));
    }
    let end = 20 + word(12).ok_or_else(cut)? as usize;
    let json = std::str::from_utf8(file.get(20..end).ok_or_else(cut)?)
        .map_err(|_| broken("the JSON chunk isn't UTF-8"))?;
    let g = turn_scene(json.trim_end_matches(['\0', ' ']))?;
    let mut json = serde_json::to_vec(&g).map_err(|e| broken(&e.to_string()))?;
    json.resize(json.len().next_multiple_of(4), b' ');
    let rest = &file[end..];
    let size = |n: usize| u32::try_from(n).map_err(|_| broken("it is too large"));
    let mut out = Vec::with_capacity(20 + json.len() + rest.len());
    out.extend_from_slice(GLB_MAGIC);
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&size(20 + json.len() + rest.len())?.to_le_bytes());
    out.extend_from_slice(&size(json.len())?.to_le_bytes());
    out.extend_from_slice(&CHUNK_JSON.to_le_bytes());
    out.extend_from_slice(&json);
    out.extend_from_slice(rest);
    Ok(out)
}

fn turn_scene(json: &str) -> Result<Value, String> {
    let mut g: Value =
        serde_json::from_str(json).map_err(|e| broken(&format!("bad JSON ({e})")))?;
    let nodes = g
        .get("nodes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let roots = scene_roots(&g, &nodes);
    if roots.is_empty() {
        return Err("There is nothing in this model to turn.".into());
    }
    // Turned before: the node goes, unless it isn't the last one (others are counted by place).
    let ours = |i: usize| nodes.get(i).is_some_and(|n| n["name"] == TURNED);
    let (nodes, roots) = match roots[..] {
        [i] if ours(i) && i + 1 == nodes.len() => {
            (nodes[..i].to_vec(), indices(nodes[i].get("children")))
        }
        _ => {
            let at = nodes.len();
            let mut nodes = nodes;
            nodes.push(serde_json::json!({
                "name": TURNED, "rotation": [0, 1, 0, 0], "children": roots,
            }));
            (nodes, vec![at])
        }
    };
    g["nodes"] = Value::Array(nodes);
    let at = g.get("scene").and_then(Value::as_u64).unwrap_or(0) as usize;
    match g
        .get_mut("scenes")
        .and_then(Value::as_array_mut)
        .and_then(|s| s.get_mut(at))
    {
        Some(scene) => scene["nodes"] = serde_json::json!(roots),
        None => {
            g["scene"] = 0.into();
            g["scenes"] = serde_json::json!([{ "nodes": roots }]);
        }
    }
    Ok(g)
}

/// The nodes at the top of the model's scene.
fn scene_roots(g: &Value, nodes: &[Value]) -> Vec<usize> {
    let at = g.get("scene").and_then(Value::as_u64).unwrap_or(0) as usize;
    match g
        .get("scenes")
        .and_then(Value::as_array)
        .and_then(|s| s.get(at))
    {
        Some(s) => indices(s.get("nodes")),
        // No scene: the nodes no other node holds.
        None => {
            let held: Vec<usize> = nodes
                .iter()
                .flat_map(|n| indices(n.get("children")))
                .collect();
            (0..nodes.len()).filter(|i| !held.contains(i)).collect()
        }
    }
}

/// An axis-aligned box.
#[derive(Debug, Clone, Copy)]
struct Aabb {
    lo: [f64; 3],
    hi: [f64; 3],
}

impl Aabb {
    const EMPTY: Self = Self {
        lo: [f64::INFINITY; 3],
        hi: [f64::NEG_INFINITY; 3],
    };

    fn add(&mut self, p: [f64; 3]) {
        for ((lo, hi), x) in self.lo.iter_mut().zip(self.hi.iter_mut()).zip(p) {
            *lo = lo.min(x);
            *hi = hi.max(x);
        }
    }

    fn union(&mut self, o: &Self) {
        if o.lo.iter().chain(o.hi.iter()).all(|x| x.is_finite()) {
            self.add(o.lo);
            self.add(o.hi);
        }
    }

    /// `min → max (size [w, h, d]; height h)`, or `None` when empty.
    fn describe(&self) -> Option<String> {
        if !self.lo.iter().chain(self.hi.iter()).all(|x| x.is_finite()) {
            return None;
        }
        let size: Vec<f64> = (0..3).map(|j| self.hi[j] - self.lo[j]).collect();
        Some(format!(
            "{} → {} (size {}; height {})",
            fmt3(&self.lo),
            fmt3(&self.hi),
            fmt3(&size),
            trim(size[1])
        ))
    }
}

/// A 4×4 matrix, column-major as in glTF.
type Mat = [f64; 16];

const IDENTITY: Mat = [
    1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
];

fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut m = [0.0; 16];
    for c in 0..4 {
        for r in 0..4 {
            m[c * 4 + r] = (0..4).map(|k| a[k * 4 + r] * b[c * 4 + k]).sum();
        }
    }
    m
}

fn apply(m: &Mat, p: [f64; 3]) -> [f64; 3] {
    let mut out = [0.0; 3];
    for (r, o) in out.iter_mut().enumerate() {
        *o = m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];
    }
    out
}

/// A node's own transform: its `matrix`, or translation × rotation × scale.
fn local_matrix(n: &Value) -> Mat {
    let vals = |k: &str, len: usize| -> Option<Vec<f64>> {
        let v: Vec<f64> = n
            .get(k)?
            .as_array()?
            .iter()
            .filter_map(Value::as_f64)
            .collect();
        (v.len() == len).then_some(v)
    };
    if let Some(m) = vals("matrix", 16) {
        let mut out = IDENTITY;
        out.copy_from_slice(&m);
        return out;
    }
    let t = vals("translation", 3).unwrap_or_else(|| vec![0.0; 3]);
    let q = vals("rotation", 4).unwrap_or_else(|| vec![0.0, 0.0, 0.0, 1.0]);
    let s = vals("scale", 3).unwrap_or_else(|| vec![1.0; 3]);
    let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
    // Rotation columns, each scaled.
    let r = [
        [
            1.0 - 2.0 * (y * y + z * z),
            2.0 * (x * y + z * w),
            2.0 * (x * z - y * w),
        ],
        [
            2.0 * (x * y - z * w),
            1.0 - 2.0 * (x * x + z * z),
            2.0 * (y * z + x * w),
        ],
        [
            2.0 * (x * z + y * w),
            2.0 * (y * z - x * w),
            1.0 - 2.0 * (x * x + y * y),
        ],
    ];
    let mut m = IDENTITY;
    for c in 0..3 {
        for row in 0..3 {
            m[c * 4 + row] = r[c][row] * s[c];
        }
        m[12 + c] = t[c];
    }
    m
}

/// The local bounds of a mesh: its primitives' POSITION min/max.
fn mesh_bounds(mesh: &Value, accessors: &[Value]) -> Aabb {
    let mut b = Aabb::EMPTY;
    for p in mesh
        .get("primitives")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let Some(a) = p
            .pointer("/attributes/POSITION")
            .and_then(Value::as_u64)
            .and_then(|a| accessors.get(a as usize))
        else {
            continue;
        };
        let get = |k: &str| -> Option<[f64; 3]> {
            let v: Vec<f64> = a
                .get(k)?
                .as_array()?
                .iter()
                .filter_map(Value::as_f64)
                .collect();
            (v.len() == 3).then(|| [v[0], v[1], v[2]])
        };
        if let (Some(lo), Some(hi)) = (get("min"), get("max")) {
            b.add(lo);
            b.add(hi);
        }
    }
    b
}

/// The world bounds of the meshes under `root` (its own included). A skinned mesh is taken
/// as authored (glTF ignores a skinned mesh node's own transform).
fn world_bounds(root: usize, nodes: &[Value], meshes: &[Value], accessors: &[Value]) -> Aabb {
    let mut out = Aabb::EMPTY;
    let mut seen = vec![false; nodes.len()];
    let mut stack = vec![(root, IDENTITY)];
    while let Some((i, parent)) = stack.pop() {
        let Some(n) = nodes.get(i) else { continue };
        if std::mem::replace(&mut seen[i], true) {
            continue;
        }
        let world = mul(&parent, &local_matrix(n));
        if let Some(mesh) = n
            .get("mesh")
            .and_then(Value::as_u64)
            .and_then(|m| meshes.get(m as usize))
        {
            let local = mesh_bounds(mesh, accessors);
            if local
                .lo
                .iter()
                .chain(local.hi.iter())
                .all(|x| x.is_finite())
            {
                let m = if n.get("skin").is_some() {
                    IDENTITY
                } else {
                    world
                };
                for k in 0..8 {
                    let corner = [
                        if k & 1 == 0 { local.lo[0] } else { local.hi[0] },
                        if k & 2 == 0 { local.lo[1] } else { local.hi[1] },
                        if k & 4 == 0 { local.lo[2] } else { local.hi[2] },
                    ];
                    out.add(apply(&m, corner));
                }
            }
        }
        for c in indices(n.get("children")) {
            stack.push((c, world));
        }
    }
    out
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
    fn a_model_is_turned_and_turned_back() {
        let glb = sample_glb();
        let dir = tempfile::tempdir().expect("tmp");
        let file = dir.path().join("a.glb");
        let look = |bytes: &[u8]| {
            fs::write(&file, bytes).expect("write");
            let json = gltf_json(&file).expect("json");
            let all: Value = serde_json::from_str(&json).expect("json");
            (all, facts(&json).expect("facts"))
        };
        let once = turned(&glb).expect("turns");
        let (g, f) = look(&once);
        assert_eq!(once.len() % 4, 0);
        assert_eq!(
            u32::from_le_bytes([once[8], once[9], once[10], once[11]]) as usize,
            once.len()
        );
        // The binary part is as it was.
        assert_eq!(once[once.len() - 24..], glb[glb.len() - 24..]);
        assert_eq!(g["scenes"][0]["nodes"], json!([4]));
        assert_eq!(g["nodes"][4]["children"], json!([0]));
        assert_eq!(g["animations"], sample_json()["animations"]);
        assert_eq!(f.triangles, look(&glb).1.triangles);
        let (back, _) = look(&turned(&once).expect("turns back"));
        assert_eq!(back, sample_json());
        // What stood on one side stands on the other.
        let mut off = sample_json();
        off["nodes"][1] = json!({"mesh": 0, "translation": [0, 0, 2]});
        let text = off.to_string();
        let z = |t: &str| facts(t).expect("facts").bounds.expect("bounds").1[2];
        assert!((z(&text) - 2.25).abs() < 1e-6);
        let t = turned(text.as_bytes()).expect("turns a .gltf");
        assert!((z(std::str::from_utf8(&t).expect("text")) + 1.75).abs() < 1e-6);
        assert!(turned(b"nope").is_err());
        assert!(turned(&glb[..30]).is_err());
        assert!(turned(br#"{"asset":{"version":"2.0"}}"#).is_err());
    }

    #[test]
    fn facts_count_copies_and_measure_the_scene() {
        let mut g = sample_json();
        g["nodes"][0]["translation"] = json!([0.0, 0.5, 0.0]);
        // Not skinned, so it follows its parent; drawn twice, once by index.
        g["nodes"][1] = json!({"name": "Body", "mesh": 0});
        g["nodes"][3]["mesh"] = json!(1);
        let add = |list: &mut Value, item: Value| list.as_array_mut().expect("list").push(item);
        add(
            &mut g["meshes"],
            json!({"primitives": [
                {"attributes": {"POSITION": 0}, "indices": 3},
                {"attributes": {"POSITION": 0}, "mode": 1}
            ]}),
        );
        add(&mut g["accessors"], json!({"count": 36}));
        add(&mut g["animations"], json!({}));
        let f = facts(&g.to_string()).expect("facts");
        assert_eq!(f.triangles, 24 / 3 + 36 / 3);
        assert_eq!(f.animations, ["Swing", "animation 1"]);
        assert_eq!(f.left_scale, None);
        g["nodes"][1]["scale"] = json!([0.5, 0.5, 0.5]);
        let scaled = facts(&g.to_string()).expect("facts");
        assert_eq!(scaled.left_scale, Some([0.5; 3]));
        let (low, high) = f.bounds.expect("bounds");
        assert!(
            (low[1] - 0.5).abs() < 1e-9 && high[1] > 2.3,
            "{low:?} {high:?}"
        );
        assert_eq!(
            facts(r#"{"asset":{"version":"2.0"}}"#).expect("empty"),
            Facts::default()
        );
        assert!(facts("nope").is_err());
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

    #[test]
    fn scene_bounds_follow_the_node_transforms() {
        // A hero (a box lifted and stretched, an arm turned 90° about z, a matrix-placed
        // boot) and a shield as a second root.
        let g = json!({
            "asset": {"version": "2.0"},
            "scenes": [{"nodes": [0, 4]}],
            "nodes": [
                {"name": "Hero", "translation": [0.0, 0.1, 0.0], "children": [1, 2, 3]},
                {"name": "Torso", "translation": [0.0, 1.5, 0.0], "scale": [1.0, 2.0, 1.0], "mesh": 0},
                {"name": "Arm", "translation": [1.0, 1.0, 0.0],
                 "rotation": [0.0, 0.0, 0.6, 0.8], "mesh": 1},
                {"name": "Boot", "matrix": [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,-0.05,0,1], "mesh": 0},
                {"name": "Shield", "translation": [3.0, 0.0, 0.0], "mesh": 1}
            ],
            "meshes": [
                {"primitives": [{"attributes": {"POSITION": 0}}]},
                {"primitives": [{"attributes": {"POSITION": 1}}]}
            ],
            "accessors": [
                {"count": 8, "min": [-0.5, -0.5, -0.5], "max": [0.5, 0.5, 0.5]},
                {"count": 8, "min": [-1.0, -0.1, -0.1], "max": [1.0, 0.1, 0.1]}
            ]
        });
        let s = summary(&g.to_string()).expect("summary");
        // Torso: y 0.1 + 1.5 ± 1 → 0.6..2.6; boot: 0.1 - 0.05 ± 0.5 → -0.45..0.55.
        // Arm (cos 0.28, sin 0.96 turn): x 1 ± (0.28 + 0.096), y 1.1 ± (0.96 + 0.028).
        // Shield: x 3 ± 1.
        assert!(
            s.contains(
                "Scene bounds (world units, rest pose; y is up in glTF): \
                        [-0.5, -0.45, -0.5] → [4, 2.6, 0.5] (size [4.5, 3.05, 1]; height 3.05)"
            ),
            "{s}"
        );
        assert!(
            s.contains("  “Hero” (0): [-0.5, -0.45, -0.5] → [1.376, 2.6, 0.5] (size [1.876, 3.05, 1]; height 3.05)"),
            "{s}"
        );
        assert!(
            s.contains(
                "  “Shield” (4): [2, -0.1, -0.1] → [4, 0.1, 0.1] (size [2, 0.2, 0.2]; height 0.2)"
            ),
            "{s}"
        );
        assert!(!s.contains("skinned"), "{s}");
        // One root: no list per root; skinned meshes are noted.
        let one = summary(&sample_json().to_string()).expect("summary");
        assert!(
            one.contains(
                "[-0.5, 0, -0.25] → [0.5, 1.8, 0.25] (size [1, 1.8, 0.5]; height 1.8) \
                          (skinned meshes as authored"
            ),
            "{one}"
        );
        assert!(!one.contains("  “Root” (0): ["), "{one}");
    }
}
