//! What a game's chat hears about a 3D model it just made (Phase 51b's second follow-up): the
//! size the game loads, and a picture from the front and from the side. An AI builds a
//! character facing the wrong way without noticing, and its own scripts don't tell it: this
//! comes with the result of the call that wrote the file, whether or not it thinks of looking.
//! Oxide's window makes the picture with the Assets view's page (`viewer/viewer.js`).

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use base64::Engine as _;
use oxide_core::ContentBlock;

use super::chat::GameTurn;
use super::files::{relative, sandbox, scan};
use super::{Games, blocking, clean_jpeg, invalid};
use crate::error::AgentError;
use crate::tools::gltf::{self, is_gltf, trim};

/// How long the window may take for one picture.
const PATIENCE: Duration = Duration::from_secs(12);
/// The longest side of the picture a model gets.
const PICTURE_SIDE: u32 = 1_024;
/// Models of one call that are shown; the rest are only named.
const MAX_SHOWN: usize = 3;

/// The models in a folder: path → size and time.
pub(super) type Models = HashMap<String, (u64, i64)>;

/// Blocking.
fn models_in(folder: &str) -> Models {
    scan(Path::new(folder))
        .unwrap_or_default()
        .into_iter()
        .filter(|f| is_gltf(Path::new(&f.path)))
        .map(|f| (f.path, (f.size, f.modified_at)))
        .collect()
}

/// What Oxide told the model about the files it wrote in this reply.
#[derive(Default)]
pub(super) struct Told {
    /// The height each one had last, by path.
    heights: HashMap<String, f64>,
    /// The last one it wrote, until a script ran that wrote none.
    fresh: Option<String>,
}

/// What the numbers of one model say, and its height. `was`: its height when Oxide last looked.
fn measured(path: &str, file: &Path, was: Option<f64>) -> (String, Option<f64>) {
    let facts = match gltf::gltf_json(file).and_then(|j| gltf::facts(&j)) {
        Ok(f) => f,
        Err(e) => return (format!("{path}: {e}"), None),
    };
    let Some((low, high)) = facts.bounds else {
        return (format!("{path} has nothing in it that has a size."), None);
    };
    let height = high[1] - low[1];
    let mut t = format!(
        "{path} is {} × {} × {} m (width × height × depth) in the game, its lowest point is at \
         y = {}, and it has {} triangles. That is the size it loads with, whatever a script \
         measures on one of its parts.",
        trim(high[0] - low[0]),
        trim(height),
        trim(high[2] - low[2]),
        trim(low[1]),
        facts.triangles,
    );
    if let Some(was) = was
        && (height - was).abs() > was.abs() * 0.02
    {
        t.push_str(&format!(
            " Before this call it was {} m high: if you didn't mean to change its size, the \
             script did.",
            trim(was)
        ));
    }
    if let Some(s) = facts.left_scale {
        t.push_str(&format!(
            " The size is right, but its object still carries a scale of {} that wasn't applied. \
             To apply it, select the object and run bpy.ops.object.transform_apply(\
             location=False, rotation=True, scale=True), then export again. Don't set obj.scale \
             to 1 yourself: that undoes the scaling and the model comes out in another size.",
            if s[0] == s[1] && s[1] == s[2] {
                trim(s[0])
            } else {
                format!("{} × {} × {}", trim(s[0]), trim(s[1]), trim(s[2]))
            }
        ));
    }
    (t, Some(height))
}

impl GameTurn {
    /// Remembers the models there are now.
    pub(super) async fn note_models(&self) -> Models {
        let folder = self.game().folder.clone();
        let now = blocking(move || Ok(models_in(&folder)))
            .await
            .unwrap_or_default();
        std::mem::replace(
            &mut *self.models.lock().unwrap_or_else(|e| e.into_inner()),
            now,
        )
    }

    /// After a call that may have written models: what the new and changed ones look like.
    /// `tell`: only then; the user's or a file tool's changes are just remembered.
    pub async fn new_models(&self, tell: bool) -> Vec<ContentBlock> {
        let before = self.note_models().await;
        if !tell {
            return Vec::new();
        }
        let mut new: Vec<(String, i64)> = {
            let now = self.models.lock().unwrap_or_else(|e| e.into_inner());
            now.iter()
                .filter(|(path, was)| before.get(*path) != Some(*was))
                .map(|(path, (_, at))| (path.clone(), *at))
                .collect()
        };
        new.sort();
        let mut out = Vec::new();
        for (path, at) in new.iter().take(MAX_SHOWN) {
            let file = Path::new(&self.game().folder).join(path);
            let p = path.clone();
            let was = self.told().heights.get(path).copied();
            let (mut text, height) = blocking(move || Ok(measured(&p, &file, was)))
                .await
                .unwrap_or_default();
            {
                let mut told = self.told();
                if let Some(h) = height {
                    told.heights.insert(path.clone(), h);
                }
                told.fresh = Some(path.clone());
            }
            let picture = self.games.look_at(&self.game().id, path, *at).await;
            text = format!("Oxide looked at the model this call wrote. {text}");
            if picture.is_some() {
                text.push_str(
                    " The picture shows it twice, as the game does before it turns anything. \
                     LEFT: seen from its front (+z, −Y in Blender). RIGHT: from its side; it \
                     walks along the orange arrow, to the right. If it is a character, an animal \
                     or a vehicle, answer for yourself before you go on: is its face in the left \
                     picture, and does it look to the right in the right one? If not, it is \
                     backwards and would walk backwards: turn the model 180° around Z in \
                     Blender (obj.rotation_euler.z += math.pi, leave obj.scale alone, then \
                     transform_apply), and export it again; don't turn it in the \
                     game's code. Look for parts that float or sink in, too.",
                );
            } else {
                text.push_str(
                    " There is no picture of it (the game isn't open in Creative Studio). If it \
                     has a face, check with a view from −Y in Blender that you see the face: \
                     −Y is the front in the game.",
                );
            }
            out.push(ContentBlock::text(text));
            if let Some(bytes) = picture {
                out.push(ContentBlock::Image {
                    media_type: "image/jpeg".into(),
                    source: oxide_core::MediaSource::Base64 {
                        data: base64::engine::general_purpose::STANDARD.encode(bytes),
                    },
                });
            }
        }
        if new.len() > MAX_SHOWN {
            let more: Vec<&str> = new[MAX_SHOWN..].iter().map(|(p, _)| p.as_str()).collect();
            out.push(ContentBlock::text(format!(
                "It wrote more models, which Oxide didn't look at: {}.",
                more.join(", ")
            )));
        }
        out
    }

    /// After a script that wrote no model, the first one since a model was written: the file is
    /// still the old one, so numbers from Blender and from the game may differ.
    pub fn unexported(&self) -> Option<ContentBlock> {
        let path = self.told().fresh.take()?;
        Some(ContentBlock::text(format!(
            "This script wrote no model file: {path} is still as Oxide last saw it. If you \
             changed the model in Blender, export it again before you measure or judge the file."
        )))
    }

    fn told(&self) -> std::sync::MutexGuard<'_, Told> {
        self.told.lock().unwrap_or_else(|e| e.into_inner())
    }
}

impl Games {
    /// Asks the window for a picture of a model (`None`: the game isn't open, or no answer).
    async fn look_at(&self, id: &str, path: &str, modified_at: i64) -> Option<Vec<u8>> {
        if !self.is_shown(id) {
            return None;
        }
        let request = uuid::Uuid::now_v7().to_string();
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.looks_waiting().insert(request.clone(), tx);
        self.sink().model_request(&request, id, path, modified_at);
        let answer = tokio::time::timeout(PATIENCE, rx).await;
        self.looks_waiting().remove(&request);
        let url = answer.ok()?.ok()??;
        blocking(move || clean_jpeg(&url, PICTURE_SIDE)).await.ok()
    }

    fn looks_waiting(
        &self,
    ) -> std::sync::MutexGuard<'_, HashMap<String, tokio::sync::oneshot::Sender<Option<String>>>>
    {
        self.0
            .looks_waiting
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    /// The window made the picture (a JPEG `data:` URL), or couldn't. `false`: nobody waits.
    pub fn answer_look(&self, request_id: &str, picture: Option<String>) -> bool {
        let waiting = self.looks_waiting().remove(request_id);
        waiting.is_some_and(|tx| tx.send(picture).is_ok())
    }

    /// Turns a model's front to its back, in its file. A checkpoint of its own; what the user
    /// changed elsewhere since the last one is kept in one before it.
    pub async fn turn_model(&self, id: &str, path: &str) -> Result<(), AgentError> {
        let folder = self.folder(id).await?;
        let path = relative(path)?.to_owned();
        if !is_gltf(Path::new(&path)) {
            return Err(invalid(format!("{path} isn't a model.")));
        }
        if let Err(e) = self.checkpoint(id, "Your own changes").await {
            tracing::warn!("couldn't make a game checkpoint: {e}");
        }
        let p = path.clone();
        blocking(move || {
            let file = sandbox(&folder)?.resolve(&p).map_err(invalid)?;
            let bytes = std::fs::read(&file).map_err(invalid)?;
            let turned = gltf::turned(&bytes).map_err(AgentError::Invalid)?;
            std::fs::write(&file, turned).map_err(invalid)
        })
        .await?;
        let name = path.rsplit('/').next().unwrap_or(&path);
        if let Err(e) = self.checkpoint(id, &format!("Turned {name} around")).await {
            tracing::warn!("couldn't make a game checkpoint: {e}");
        }
        Ok(())
    }
}
