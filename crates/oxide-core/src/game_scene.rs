//! A game's scenes as data and its models (Phase 51b): `scenes/<name>.json` files, the 3D
//! models in a game's folder with what looks wrong about them, and the Blender connector.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::Timestamp;

/// The tool that changes a scene file.
pub const SCENE_EDIT: &str = "scene_edit";

/// What an entity without a model can look like. Each is one unit large and has its middle at
/// the entity's position; `scale` makes it larger.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum SceneShape {
    Box,
    Sphere,
    Cylinder,
    Cone,
    Plane,
}

impl SceneShape {
    pub const ALL: [SceneShape; 5] = [
        SceneShape::Box,
        SceneShape::Sphere,
        SceneShape::Cylinder,
        SceneShape::Cone,
        SceneShape::Plane,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            SceneShape::Box => "box",
            SceneShape::Sphere => "sphere",
            SceneShape::Cylinder => "cylinder",
            SceneShape::Cone => "cone",
            SceneShape::Plane => "plane",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.as_str() == s)
    }
}

/// One thing placed in a scene file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SceneEntity {
    pub id: String,
    /// A `.glb` or `.gltf` file, relative to the game's folder. Without a model or a shape the
    /// entity only marks a place (a start, a spawn point).
    pub model: Option<String>,
    pub shape: Option<SceneShape>,
    pub position: [f64; 3],
    /// Degrees around x, y and z.
    pub rotation: [f64; 3],
    pub scale: [f64; 3],
    /// Bodies stop at the box around it.
    pub solid: bool,
    pub tags: Vec<String>,
}

/// A scene file of a game.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameScene {
    /// `scenes/level.json`.
    pub path: String,
    /// Empty when the file can't be read (see `problems`).
    pub entities: Vec<SceneEntity>,
    /// What is wrong with it, one line each.
    pub problems: Vec<String>,
}

/// A change to a scene file made in Creative Studio.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SceneChange {
    /// Numbers typed in the Scene view.
    Transform {
        id: String,
        position: [f64; 3],
        rotation: [f64; 3],
        scale: [f64; 3],
    },
    /// "Place in scene" in the Assets view.
    Place {
        id: String,
        model: String,
        position: [f64; 3],
        solid: bool,
    },
}

/// What looks wrong about a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GameAssetWarningKind {
    /// It can't be read as a glTF model.
    Broken,
    /// Nothing in the game names it.
    Unused,
    /// Many triangles or a large file.
    Heavy,
    /// Its origin isn't at its lowest point.
    Origin,
    /// Very large or very small for a model in metres.
    Size,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameAssetWarning {
    pub kind: GameAssetWarningKind,
    pub text: String,
}

/// A 3D model in a game's folder.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameAsset {
    /// Relative to the game's folder.
    pub path: String,
    pub size: u64,
    pub modified_at: Timestamp,
    pub triangles: u32,
    /// Its lowest corner and its size in metres (`None`: it has no measured meshes).
    pub low: Option<[f64; 3]>,
    pub dimensions: Option<[f64; 3]>,
    pub animations: Vec<String>,
    pub warnings: Vec<GameAssetWarning>,
}

/// A model the game names that isn't there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameMissingAsset {
    /// As it is written in the game.
    pub name: String,
    /// The file that names it.
    pub used_in: String,
}

/// The models of a game.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameAssets {
    pub assets: Vec<GameAsset>,
    pub missing: Vec<GameMissingAsset>,
    /// There are more models than Oxide lists.
    pub more: bool,
}

/// An earlier content of a model, from the game's checkpoints.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameAssetVersion {
    /// Its content's hash; the asset viewer shows it by this.
    pub hash: String,
    pub size: u64,
    /// The newest checkpoint that has it.
    pub checkpoint: String,
    pub created_at: Timestamp,
}

/// How the Blender connector is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BlenderState {
    /// No connector offers Blender's tools.
    Missing,
    /// There is one, but it doesn't run (turned off, failed, not trusted yet).
    Stopped,
    Starting,
    /// The connector runs, but Blender doesn't answer it.
    Closed,
    /// Blender took too long to answer: it may be working.
    Busy,
    Ready,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BlenderStatus {
    pub state: BlenderState,
    /// The connector's name.
    pub server: Option<String>,
    /// Why it doesn't run, in the connector's words.
    pub problem: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_have_stable_names() {
        for s in SceneShape::ALL {
            assert_eq!(SceneShape::parse(s.as_str()), Some(s));
            assert_eq!(
                serde_json::to_value(s).expect("json"),
                serde_json::json!(s.as_str())
            );
        }
        assert_eq!(SceneShape::parse("torus"), None);
    }
}
