//! Playtest recordings (Phase 46g): record first, look later.
//!
//! ## How it fits together
//! - `chrome__play` with `record` asks the extension to record the run's timed part densely
//!   (up to 600 frames, 20 s). The extension sends the frames over the bridge as it takes them,
//!   in `record_frame` messages of a few frames each (`oxide-bridge`'s `RecordingFeed`), each
//!   frame with its time and the watched values read at that same moment. The chat writes them
//!   here while the call runs ([`RecordingWriter`]), so a lost link keeps what came before it.
//! - Each recording is a folder `recordings/<chat id>/<recording id>/` in the app's data folder:
//!   the JPEG frames (`00001.jpg`, …) and `index.json` ([`Index`]): per frame its number, time,
//!   size, watched values and a motion score (the mean difference from the previous frame on a
//!   64-pixel-wide grey copy, worked out while saving).
//! - The `chrome__play` result carries no pictures by default: the recording's facts and its
//!   busiest moments ([`busiest_moments`]) instead, and then the model asks `chrome__frames`
//!   ([`frames`]) for the frames that settle its question, close up if it wants, served from
//!   here with Chrome closed or the tab gone.
//! - Close-ups (Phase 46h): with `record.around`, the extension takes each frame as a square of
//!   `record.size` page pixels around a point read at that frame, at the screen's resolution.
//!   Each such frame carries its point and its clip (page pixels) here; `chrome__frames` gives
//!   them back as recorded and crops inside the clip when asked. When frames have a point (a
//!   close-up's, or a watched page point), the motion score is also worked out near it
//!   (`local_motion`), so busiest moments aren't drowned by flicker elsewhere.
//! - The transcript's player reads frames through the `recording_frame` command
//!   ([`Recordings::frame_view`]).
//! - Recordings go with their chat ([`Recordings::forget_chat`]). Past 1 GB in all, the oldest
//!   are deleted ([`Recordings::enforce_cap`]) and remembered in `deleted.json`, so a later call
//!   that names one says why it is gone.

use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use image::{GenericImageView, ImageFormat, RgbImage};
use oxide_core::chrome::RecordingFrame;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

/// All recordings together may take this much disk; past it the oldest are deleted.
pub const RECORDINGS_CAP: u64 = 1 << 30;
/// Each recording's facts and frame list.
pub const INDEX_FILE: &str = "index.json";
/// Recordings deleted to stay under the cap: `"<chat>/<id>" → when`.
const DELETED_FILE: &str = "deleted.json";
/// Width of the grey copy the motion score compares.
const MOTION_WIDTH: u32 = 64;
/// `chrome__frames`: pictures per call by default and at most.
pub const FRAMES_DEFAULT: usize = 6;
pub const FRAMES_MAX: usize = 12;
/// Close-ups (Phase 46f's rules): the square's side in page pixels.
pub const CLOSEUP_DEFAULT: f64 = 320.0;
const CLOSEUP_MIN: f64 = 80.0;
const CLOSEUP_MAX: f64 = 1200.0;
/// A contact sheet's cell width.
const SHEET_CELL: u32 = 320;
/// A picture whose shorter side holds fewer stored pixels than this gets a note (Phase 46h).
pub const LOW_RES_PIXELS: u32 = 200;

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum RecordingError {
    #[error("{0}")]
    Unknown(String),
    #[error(
        "Recording {0} was deleted to keep recordings under 1 GB (the oldest go first). Record \
         again if you still need it."
    )]
    Deleted(String),
    #[error("{0}")]
    Bad(String),
    #[error("Oxide couldn't read or write the recording: {0}")]
    Io(String),
}

impl From<std::io::Error> for RecordingError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e.to_string())
    }
}

fn present<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(d).map(Some)
}

/// One watched value at one frame: its value (`v`, which may be `null`), or why it failed. Both
/// missing means `undefined`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Reading {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub v: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl Reading {
    /// Short text for labels and the player: the value, `undefined` or `error: …`.
    pub fn show(&self, max: usize) -> String {
        let s = match (&self.v, &self.error) {
            (_, Some(e)) => format!("error: {e}"),
            (Some(Value::String(s)), _) => s.clone(),
            (Some(Value::Number(n)), _) => fmt_number(n.as_f64().unwrap_or(0.0)),
            (Some(v), _) => v.to_string(),
            (None, None) => "undefined".into(),
        };
        cut(&s, max)
    }

    /// The value as a number, if it is one (or text that is one, keeping digit strings with
    /// leading zeros as text, Phase 46).
    pub fn number(&self) -> Option<f64> {
        match self.v.as_ref()? {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => {
                let t = s.trim();
                let leading_zero = t.len() > 1 && t.starts_with('0') && !t.starts_with("0.");
                if leading_zero {
                    None
                } else {
                    t.parse::<f64>().ok().filter(|x| x.is_finite())
                }
            }
            _ => None,
        }
    }

    /// The value as a point in page pixels: `[x, y]` or `{x, y}`.
    pub fn point(&self) -> Option<(f64, f64)> {
        let v = self.v.as_ref()?;
        let n = |v: &Value| v.as_f64().filter(|x| x.is_finite());
        match v {
            Value::Array(a) if a.len() >= 2 => Some((n(&a[0])?, n(&a[1])?)),
            Value::Object(o) => Some((n(o.get("x")?)?, n(o.get("y")?)?)),
            _ => None,
        }
    }
}

fn fmt_number(x: f64) -> String {
    if x.fract() == 0.0 && x.abs() < 1e15 {
        format!("{x:.0}")
    } else {
        let s = format!("{x:.3}");
        s.trim_end_matches('0').trim_end_matches('.').to_owned()
    }
}

fn cut(s: &str, max: usize) -> String {
    let one: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= max {
        one
    } else {
        format!(
            "{}…",
            one.chars().take(max.saturating_sub(1)).collect::<String>()
        )
    }
}

fn secs(ms: f64) -> String {
    format!("{:.2} s", ms / 1000.0)
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Size {
    pub w: f64,
    pub h: f64,
}

/// A rectangle in page (CSS) pixels: a close-up's clip.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    fn contains(&self, p: (f64, f64)) -> bool {
        p.0 >= self.x && p.1 >= self.y && p.0 < self.x + self.width && p.1 < self.y + self.height
    }
}

/// One recorded frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FrameEntry {
    /// 1-based, in recording order.
    pub n: u32,
    /// Ms since the timed part began (game time with the stepped clock).
    pub t: u32,
    pub file: String,
    /// The picture's size in recording pixels.
    pub w: u32,
    pub h: u32,
    pub bytes: u64,
    /// Mean difference from the previous frame (0–255) on a 64-pixel-wide grey copy.
    pub motion: f32,
    #[serde(default)]
    pub values: Vec<Reading>,
    /// A close-up's point, in page pixels (Phase 46h).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub point: Option<[f64; 2]>,
    /// A close-up's square, in page pixels; none for a full frame.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip: Option<Rect>,
    /// The motion score near the frame's point (Phase 46h), when it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_motion: Option<f32>,
}

impl FrameEntry {
    /// Recording pixels per page pixel, and the page point of the picture's top left.
    fn mapping(&self, page: Size) -> (f64, (f64, f64)) {
        match &self.clip {
            Some(c) if c.width > 0.0 => (f64::from(self.w) / c.width, (c.x, c.y)),
            _ if page.w > 0.0 => (f64::from(self.w) / page.w, (0.0, 0.0)),
            _ => (1.0, (0.0, 0.0)),
        }
    }
}

/// A recording's `index.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Index {
    pub id: String,
    pub chat: String,
    pub created_ms: i64,
    /// "stepped" or "live" (what the run used, after any fallback).
    pub clock: String,
    pub fps_asked: u32,
    /// The real frame rate.
    pub fps: f64,
    pub longest_gap_ms: u32,
    pub length_ms: u32,
    /// The viewport in page (CSS) pixels.
    pub page: Size,
    pub dpr: f64,
    pub watch: Vec<String>,
    /// Fewer frames arrived than the extension took (the link or the tab went away).
    pub partial: bool,
    /// How many frames the extension says it took (0 when it never said).
    pub frames_taken: u32,
    #[serde(default)]
    pub notes: Vec<String>,
    pub frames: Vec<FrameEntry>,
    /// `record.around`: the close-ups' point (Phase 46h).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub around: Option<String>,
    /// The close-ups' side (or the local motion square's) in page pixels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    /// What the local motion score is near: `record.around` or a watched page point.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion_near: Option<String>,
}

impl Index {
    /// Recording pixels per page pixel (of the first full frame).
    pub fn scale(&self) -> f64 {
        match self.frames.iter().find(|f| f.clip.is_none()) {
            Some(f) if self.page.w > 0.0 => f64::from(f.w) / self.page.w,
            _ => 1.0,
        }
    }

    /// How many frames are close-ups.
    pub fn closeups(&self) -> usize {
        self.frames.iter().filter(|f| f.clip.is_some()).count()
    }

    fn frame(&self, n: u32) -> Option<&FrameEntry> {
        self.frames.iter().find(|f| f.n == n)
    }
}

/// What the extension's closing `record_frame` message says (`done`).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Done {
    pub clock: Option<String>,
    pub fps_asked: u32,
    pub fps: f64,
    pub longest_gap: u32,
    pub frames: u32,
    pub length_ms: u32,
    pub page: Size,
    pub dpr: f64,
    pub watch: Vec<String>,
    pub notes: Vec<String>,
    pub capped: Option<String>,
    /// `record.around` and `record.size` (Phase 46h).
    pub around: Option<String>,
    pub size: f64,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// Ids are Oxide's own (`rec-` and 8 hex digits); anything else never names a folder.
fn safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The grey copy the motion score compares.
fn motion_thumb(img: &image::DynamicImage) -> (u32, Vec<u8>) {
    let (w, h) = img.dimensions();
    let th = ((u64::from(MOTION_WIDTH) * u64::from(h)) / u64::from(w.max(1))).max(1) as u32;
    let small = img.resize_exact(MOTION_WIDTH, th, image::imageops::FilterType::Triangle);
    (th, small.to_luma8().into_raw())
}

/// Mean absolute difference of two grey copies of the same size (0–255).
pub fn motion_score(a: &[u8], b: &[u8]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let sum: u64 = a
        .iter()
        .zip(b)
        .map(|(x, y)| u64::from(x.abs_diff(*y)))
        .sum();
    (sum as f64 / a.len() as f64) as f32
}

/// A playtest's close-up settings (Phase 46h): `record.around` and `record.size`, or
/// `frames.around` (with `frames.size`) beside a recording, as the extension reads them.
pub fn closeup_args(input: &Value) -> (Option<String>, f64) {
    let obj = |key: &str| -> Option<Value> {
        match input.get(key)? {
            Value::String(t) => serde_json::from_str::<Value>(t).ok(),
            v => Some(v.clone()),
        }
    };
    let text = |v: &Value| {
        v.get("around")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(2_000).collect::<String>())
    };
    let size = |v: &Value| num(v, "size");
    let record = obj("record").unwrap_or(Value::Null);
    let frames = obj("frames").unwrap_or(Value::Null);
    let (around, size) = match text(&record) {
        Some(a) => (Some(a), size(&record)),
        None => match text(&frames) {
            Some(a) => (Some(a), size(&record).or_else(|| size(&frames))),
            None => (None, size(&record)),
        },
    };
    (
        around,
        size.unwrap_or(CLOSEUP_DEFAULT)
            .round()
            .clamp(CLOSEUP_MIN, CLOSEUP_MAX),
    )
}

/// Writes one recording's frames as they arrive, then its index.
pub struct RecordingWriter {
    dir: PathBuf,
    id: String,
    chat: String,
    frames: Vec<FrameEntry>,
    prev: Option<(u32, Vec<u8>)>,
    /// The viewport (page size, dpr) from the frame batches (Phase 46h).
    view: Option<(Size, f64)>,
    watch: Vec<String>,
    around: Option<String>,
    size: f64,
    /// The watched page point the local motion follows, once one was seen.
    near_watch: Option<usize>,
    /// The previous full frame in grey, for the local motion score.
    prev_grey: Option<image::GrayImage>,
    /// The previous close-up's grey copy.
    prev_close: Option<(u32, Vec<u8>)>,
}

/// One frame as it arrives.
pub struct FrameIn {
    pub n: u32,
    pub t: u32,
    pub bytes: Vec<u8>,
    pub values: Vec<Reading>,
    pub point: Option<[f64; 2]>,
    pub clip: Option<Rect>,
}

/// Mean absolute difference of two grey pictures over the same rectangle (0–255).
fn rect_motion(a: &image::GrayImage, b: &image::GrayImage, r: (u32, u32, u32, u32)) -> f32 {
    let (x, y, w, h) = r;
    if a.dimensions() != b.dimensions() || w == 0 || h == 0 {
        return 0.0;
    }
    let mut sum: u64 = 0;
    let mut count: u64 = 0;
    for py in y..(y + h).min(a.height()) {
        for px in x..(x + w).min(a.width()) {
            sum += u64::from(a.get_pixel(px, py).0[0].abs_diff(b.get_pixel(px, py).0[0]));
            count += 1;
        }
    }
    if count == 0 {
        0.0
    } else {
        (sum as f64 / count as f64) as f32
    }
}

impl RecordingWriter {
    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn frame_count(&self) -> usize {
        self.frames.len()
    }

    /// The viewport a frame batch carries (Phase 46h).
    pub fn set_view(&mut self, page: Size, dpr: f64) {
        if page.w > 0.0 && page.h > 0.0 {
            self.view = Some((page, if dpr > 0.0 { dpr } else { 1.0 }));
        }
    }

    /// The watched expressions, `record.around` and the close-up side (Phase 46h), so frames
    /// can be scored near their point while they are saved.
    pub fn set_closeup(&mut self, watch: Vec<String>, around: Option<String>, size: f64) {
        self.watch = watch;
        self.around = around.filter(|a| !a.trim().is_empty());
        self.size = size.clamp(CLOSEUP_MIN, CLOSEUP_MAX);
    }

    /// Which watched value is a page point inside the viewport at this frame.
    fn watched_point(&mut self, values: &[Reading]) -> Option<(f64, f64)> {
        let (page, _) = self.view?;
        let inside = |p: (f64, f64)| p.0 >= 0.0 && p.1 >= 0.0 && p.0 < page.w && p.1 < page.h;
        if let Some(j) = self.near_watch {
            return values
                .get(j)
                .and_then(Reading::point)
                .filter(|p| inside(*p));
        }
        let j = values.iter().position(|r| r.point().is_some_and(inside))?;
        self.near_watch = Some(j);
        values[j].point()
    }

    /// Saves one frame (a base64 JPEG) with its values; works out its motion score.
    pub async fn add_frame(
        &mut self,
        n: u32,
        t: u32,
        data_b64: &str,
        values: Vec<Reading>,
    ) -> Result<(), RecordingError> {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data_b64.trim())
            .map_err(|e| RecordingError::Bad(format!("frame {n} isn't base64: {e}")))?;
        self.add(FrameIn {
            n,
            t,
            bytes,
            values,
            point: None,
            clip: None,
        })
        .await
    }

    /// [`RecordingWriter::add_frame`] with a close-up's point and clip (Phase 46h).
    pub async fn add_frame_at(
        &mut self,
        n: u32,
        t: u32,
        data_b64: &str,
        values: Vec<Reading>,
        point: Option<[f64; 2]>,
        clip: Option<Rect>,
    ) -> Result<(), RecordingError> {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data_b64.trim())
            .map_err(|e| RecordingError::Bad(format!("frame {n} isn't base64: {e}")))?;
        self.add(FrameIn {
            n,
            t,
            bytes,
            values,
            point,
            clip,
        })
        .await
    }

    pub async fn add_frame_bytes(
        &mut self,
        n: u32,
        t: u32,
        bytes: Vec<u8>,
        values: Vec<Reading>,
    ) -> Result<(), RecordingError> {
        self.add(FrameIn {
            n,
            t,
            bytes,
            values,
            point: None,
            clip: None,
        })
        .await
    }

    /// Saves one frame with its values and, for a close-up, its point and clip; works out its
    /// motion scores (whole picture, and near its point when it has one).
    pub async fn add(&mut self, f: FrameIn) -> Result<(), RecordingError> {
        let FrameIn {
            n,
            t,
            bytes,
            values,
            point,
            clip,
        } = f;
        let file = format!("{n:05}.jpg");
        let path = self.dir.join(&file);
        let prev = self.prev.take();
        let closeup = clip.is_some() && point.is_some();
        // Where the local score looks in a full frame: a watched page point.
        let near = if closeup {
            None
        } else {
            self.watched_point(&values)
        };
        let view = self.view;
        let size = self.size;
        let prev_grey = if closeup { None } else { self.prev_grey.take() };
        let prev_close = if closeup {
            self.prev_close.take()
        } else {
            None
        };
        let (entry, thumb, grey, close) = tokio::task::spawn_blocking(move || {
            let img = image::load_from_memory(&bytes)
                .map_err(|e| RecordingError::Bad(format!("frame {n} isn't a picture: {e}")))?;
            let (w, h) = img.dimensions();
            let thumb = motion_thumb(&img);
            let motion = match &prev {
                Some((ph, p)) if *ph == thumb.0 => motion_score(p, &thumb.1),
                _ => 0.0,
            };
            // A close-up's own picture is the square around its point.
            let (local_motion, grey, close) = if closeup {
                let local = match &prev_close {
                    Some((ph, p)) if *ph == thumb.0 => motion_score(p, &thumb.1),
                    _ => 0.0,
                };
                (Some(local), None, Some(thumb.clone()))
            } else {
                let grey = img.to_luma8();
                let local = match (near, view) {
                    (Some(p), Some((page, _))) => {
                        let scale = if page.w > 0.0 {
                            f64::from(w) / page.w
                        } else {
                            1.0
                        };
                        let r = closeup_rect(p, size, page, scale, (w, h));
                        Some(match &prev_grey {
                            Some(pg) => rect_motion(pg, &grey, r),
                            None => 0.0,
                        })
                    }
                    _ => None,
                };
                (local, Some(grey), None)
            };
            std::fs::write(&path, &bytes)?;
            Ok::<_, RecordingError>((
                FrameEntry {
                    n,
                    t,
                    file,
                    w,
                    h,
                    bytes: bytes.len() as u64,
                    motion,
                    values,
                    point,
                    clip,
                    local_motion,
                },
                thumb,
                grey,
                close,
            ))
        })
        .await
        .map_err(|e| RecordingError::Io(e.to_string()))??;
        self.prev = Some(thumb);
        if grey.is_some() {
            self.prev_grey = grey;
        }
        if close.is_some() {
            self.prev_close = close;
        }
        self.frames.push(entry);
        Ok(())
    }

    /// Writes `index.json` and returns it. `done` is the extension's closing message (none when
    /// the link went away first).
    pub async fn finish(
        self,
        done: Option<Done>,
        watch: Vec<String>,
    ) -> Result<Index, RecordingError> {
        let d = done.clone().unwrap_or_default();
        let mut frames = self.frames;
        frames.sort_by_key(|f| f.n);
        let partial = done.is_none() || (frames.len() as u32) < d.frames;
        let times: Vec<u32> = frames.iter().map(|f| f.t).collect();
        let (fps, gap) = if d.fps > 0.0 {
            (d.fps, d.longest_gap)
        } else {
            frame_stats(&times)
        };
        let mut notes = d.notes.clone();
        if let Some(c) = &d.capped {
            notes.push(format!("{c}; the run went on without frames"));
        }
        let watch = if d.watch.is_empty() { watch } else { d.watch };
        let around = self.around.or(d.around.filter(|a| !a.trim().is_empty()));
        let size = if d.size > 0.0 { d.size } else { self.size };
        let motion_near = if frames.iter().any(|f| f.local_motion.is_some()) {
            if frames.iter().any(|f| f.clip.is_some()) {
                around.clone()
            } else {
                self.near_watch.and_then(|j| watch.get(j).cloned())
            }
        } else {
            None
        };
        let (page, dpr) = match (d.page.w > 0.0, self.view) {
            (true, _) => (d.page, d.dpr),
            (false, Some(v)) => v,
            (false, None) => (d.page, d.dpr),
        };
        let index = Index {
            id: self.id,
            chat: self.chat,
            created_ms: now_ms(),
            clock: d.clock.unwrap_or_else(|| "unknown".into()),
            fps_asked: d.fps_asked,
            fps,
            longest_gap_ms: gap,
            length_ms: times.last().copied().unwrap_or(0),
            page,
            dpr: if dpr > 0.0 { dpr } else { 1.0 },
            watch,
            partial,
            frames_taken: d.frames,
            notes,
            frames,
            size: (around.is_some() || motion_near.is_some()).then_some(size),
            around,
            motion_near,
        };
        let body =
            serde_json::to_vec_pretty(&index).map_err(|e| RecordingError::Io(e.to_string()))?;
        let tmp = self.dir.join("index.json.tmp");
        tokio::fs::write(&tmp, body).await?;
        tokio::fs::rename(&tmp, self.dir.join(INDEX_FILE)).await?;
        Ok(index)
    }
}

/// The real frame rate and the longest gap of frame times.
pub fn frame_stats(times: &[u32]) -> (f64, u32) {
    if times.len() < 2 {
        return (0.0, 0);
    }
    let gap = times
        .windows(2)
        .map(|w| w[1].saturating_sub(w[0]))
        .max()
        .unwrap_or(0);
    let span = f64::from(times[times.len() - 1].saturating_sub(times[0]));
    let fps = if span > 0.0 {
        ((times.len() - 1) as f64 * 1000.0 / span * 10.0).round() / 10.0
    } else {
        0.0
    };
    (fps, gap)
}

/// The recordings in the app's data folder.
#[derive(Clone)]
pub struct Recordings {
    dir: PathBuf,
    cap: u64,
}

impl Recordings {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self {
            dir: dir.into(),
            cap: RECORDINGS_CAP,
        }
    }

    /// A smaller cap (tests).
    pub fn with_cap(mut self, bytes: u64) -> Self {
        self.cap = bytes;
        self
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// A new recording id: `rec-` and 8 hex digits.
    pub fn new_id() -> String {
        format!("rec-{:08x}", rand::random::<u32>())
    }

    fn folder(&self, chat: &str, id: &str) -> Result<PathBuf, RecordingError> {
        if !safe_id(chat) || !safe_id(id) {
            return Err(RecordingError::Unknown(format!(
                "No recording “{id}” in this chat."
            )));
        }
        Ok(self.dir.join(chat).join(id))
    }

    /// Starts writing recording `id` of `chat`.
    pub async fn writer(&self, chat: &str, id: &str) -> Result<RecordingWriter, RecordingError> {
        let dir = self.folder(chat, id)?;
        tokio::fs::create_dir_all(&dir).await?;
        Ok(RecordingWriter {
            dir,
            id: id.to_owned(),
            chat: chat.to_owned(),
            frames: Vec::new(),
            prev: None,
            view: None,
            watch: Vec::new(),
            around: None,
            size: CLOSEUP_DEFAULT,
            near_watch: None,
            prev_grey: None,
            prev_close: None,
        })
    }

    async fn deleted(&self) -> BTreeMap<String, i64> {
        match tokio::fs::read(self.dir.join(DELETED_FILE)).await {
            Ok(b) => serde_json::from_slice(&b).unwrap_or_default(),
            Err(_) => BTreeMap::new(),
        }
    }

    /// The chat's recordings, oldest first.
    pub async fn list(&self, chat: &str) -> Vec<Index> {
        let mut out = Vec::new();
        if !safe_id(chat) {
            return out;
        }
        let Ok(mut rd) = tokio::fs::read_dir(self.dir.join(chat)).await else {
            return out;
        };
        while let Ok(Some(e)) = rd.next_entry().await {
            if let Ok(b) = tokio::fs::read(e.path().join(INDEX_FILE)).await
                && let Ok(i) = serde_json::from_slice::<Index>(&b)
            {
                out.push(i);
            }
        }
        out.sort_by_key(|i| (i.created_ms, i.id.clone()));
        out
    }

    /// Whether the chat has any recording (so `chrome__frames` is offered without Chrome).
    pub async fn has_any(&self, chat: &str) -> bool {
        !self.list(chat).await.is_empty()
    }

    /// [`Recordings::has_any`] without waiting (a look at the chat's folder), for code that
    /// can't await.
    pub fn has_any_now(&self, chat: &str) -> bool {
        safe_id(chat)
            && std::fs::read_dir(self.dir.join(chat))
                .into_iter()
                .flatten()
                .flatten()
                .any(|e| e.path().join(INDEX_FILE).is_file())
    }

    /// Recording `id` of `chat`, or the chat's latest when `id` is `None`.
    pub async fn load(&self, chat: &str, id: Option<&str>) -> Result<Index, RecordingError> {
        let Some(id) = id.map(str::trim).filter(|s| !s.is_empty()) else {
            return self.list(chat).await.pop().ok_or_else(|| {
                RecordingError::Unknown(
                    "This chat has no recordings yet: record one with chrome__play's record \
                     argument first."
                        .into(),
                )
            });
        };
        let dir = self.folder(chat, id)?;
        match tokio::fs::read(dir.join(INDEX_FILE)).await {
            Ok(b) => serde_json::from_slice(&b).map_err(|e| RecordingError::Io(e.to_string())),
            Err(_) => {
                if self.deleted().await.contains_key(&format!("{chat}/{id}")) {
                    return Err(RecordingError::Deleted(id.to_owned()));
                }
                let known: Vec<String> = self.list(chat).await.into_iter().map(|i| i.id).collect();
                Err(RecordingError::Unknown(if known.is_empty() {
                    format!(
                        "No recording “{id}” in this chat, and it has none yet: record one with \
                         chrome__play's record argument."
                    )
                } else {
                    format!(
                        "No recording “{id}” in this chat. Its recordings: {}.",
                        known.join(", ")
                    )
                }))
            }
        }
    }

    /// One frame's JPEG.
    pub async fn frame_bytes(&self, index: &Index, n: u32) -> Result<Vec<u8>, RecordingError> {
        let f = index.frame(n).ok_or_else(|| {
            RecordingError::Bad(format!(
                "Frame {n} isn't in recording {} (frames 1–{}).",
                index.id,
                index.frames.len()
            ))
        })?;
        let dir = self.folder(&index.chat, &index.id)?;
        Ok(tokio::fs::read(dir.join(&f.file)).await?)
    }

    /// Deletes all of a chat's recordings (the chat was deleted).
    pub async fn forget_chat(&self, chat: &str) {
        if !safe_id(chat) {
            return;
        }
        let dir = self.dir.join(chat);
        if let Err(e) = tokio::fs::remove_dir_all(&dir).await
            && e.kind() != std::io::ErrorKind::NotFound
        {
            tracing::warn!("couldn't delete the recordings in {}: {e}", dir.display());
        }
    }

    /// Deletes the oldest recordings until all of them together fit the cap (the newest always
    /// stays). Returns the ids deleted.
    pub async fn enforce_cap(&self) -> Vec<String> {
        let dir = self.dir.clone();
        let cap = self.cap;
        let found = tokio::task::spawn_blocking(move || {
            let mut all: Vec<(i64, String, String, u64)> = Vec::new();
            for chat in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                if !chat.path().is_dir() {
                    continue;
                }
                for rec in std::fs::read_dir(chat.path())
                    .into_iter()
                    .flatten()
                    .flatten()
                {
                    let p = rec.path();
                    let size: u64 = std::fs::read_dir(&p)
                        .into_iter()
                        .flatten()
                        .flatten()
                        .filter_map(|f| f.metadata().ok())
                        .map(|m| m.len())
                        .sum();
                    let created = std::fs::read(p.join(INDEX_FILE))
                        .ok()
                        .and_then(|b| serde_json::from_slice::<Index>(&b).ok())
                        .map(|i| i.created_ms)
                        .unwrap_or(i64::MAX);
                    all.push((
                        created,
                        chat.file_name().to_string_lossy().into_owned(),
                        rec.file_name().to_string_lossy().into_owned(),
                        size,
                    ));
                }
            }
            all.sort();
            let mut total: u64 = all.iter().map(|r| r.3).sum();
            let mut gone = Vec::new();
            let keep_last = all.len().saturating_sub(1);
            for (created, chat, id, size) in all.into_iter().take(keep_last) {
                if total <= cap {
                    break;
                }
                let p = dir.join(&chat).join(&id);
                if std::fs::remove_dir_all(&p).is_ok() {
                    total = total.saturating_sub(size);
                    gone.push((chat, id, created));
                }
            }
            gone
        })
        .await
        .unwrap_or_default();
        if found.is_empty() {
            return Vec::new();
        }
        let mut deleted = self.deleted().await;
        let when = now_ms();
        for (chat, id, _) in &found {
            deleted.insert(format!("{chat}/{id}"), when);
            tracing::info!("recording {chat}/{id} deleted to keep recordings under the cap");
        }
        if let Ok(b) = serde_json::to_vec_pretty(&deleted) {
            let _ = tokio::fs::write(self.dir.join(DELETED_FILE), b).await;
        }
        found.into_iter().map(|(_, id, _)| id).collect()
    }

    /// One frame for the transcript's player: its time, values and picture.
    pub async fn frame_view(
        &self,
        chat: &str,
        id: &str,
        n: u32,
    ) -> Result<RecordingFrame, RecordingError> {
        let index = self.load(chat, Some(id)).await?;
        let count = index.frames.len() as u32;
        let n = n.clamp(1, count.max(1));
        let bytes = self.frame_bytes(&index, n).await?;
        let f = index
            .frame(n)
            .cloned()
            .ok_or_else(|| RecordingError::Bad(format!("Frame {n} isn't in recording {id}.")))?;
        let values = index
            .watch
            .iter()
            .zip(
                f.values
                    .iter()
                    .chain(std::iter::repeat(&Reading::default())),
            )
            .map(|(w, r)| format!("{} = {}", cut(w, 60), r.show(80)))
            .collect();
        Ok(RecordingFrame {
            n,
            count,
            t_ms: f.t,
            clock: index.clock.clone(),
            values,
            data_url: format!(
                "data:image/jpeg;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(bytes)
            ),
        })
    }
}

// ---- The play result ------------------------------------------------------------------------------

/// A span of a recording where much changed.
#[derive(Debug, Clone, PartialEq)]
pub struct Moment {
    pub from_n: u32,
    pub to_n: u32,
    pub from_t: u32,
    pub to_t: u32,
    /// The frame where it changed most.
    pub peak_n: u32,
    pub why: String,
}

/// Which motion score busiest moments use (Phase 46h).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum MotionKind {
    /// Near the frames' point (a close-up's, or a watched page point).
    Near,
    /// The whole picture.
    Whole,
    /// The whole picture changes about evenly (lights, particles): left out.
    Even,
}

/// Whether the recording's frames have a local motion score, else whether whole-picture motion
/// is spread about evenly (the busiest frame under twice the median frame).
pub fn motion_kind(index: &Index) -> MotionKind {
    let fs = &index.frames;
    if fs.iter().any(|f| f.local_motion.is_some()) {
        return MotionKind::Near;
    }
    let mut m: Vec<f32> = fs.iter().skip(1).map(|f| f.motion).collect();
    if m.len() < 3 {
        return MotionKind::Whole;
    }
    m.sort_by(f32::total_cmp);
    let median = m[m.len() / 2];
    let top = m[m.len() - 1];
    if median > 0.0 && top < 2.0 * median {
        MotionKind::Even
    } else {
        MotionKind::Whole
    }
}

/// Up to `max` spans where the motion score or a watched number changed most, in time order.
/// Each frame's change is scored against the recording's largest (motion) or the value's whole
/// range (numbers); a span grows around a peak while the change stays above half of it. Motion
/// is the score near the frames' point when they have one (Phase 46h), and left out when the
/// whole picture changes about evenly.
pub fn busiest_moments(index: &Index, max: usize) -> Vec<Moment> {
    let fs = &index.frames;
    if fs.len() < 2 {
        return Vec::new();
    }
    let kind = motion_kind(index);
    let motion_of = |f: &FrameEntry| match kind {
        MotionKind::Near => f.local_motion.unwrap_or(0.0),
        MotionKind::Whole => f.motion,
        MotionKind::Even => 0.0,
    };
    let motion_why = if kind == MotionKind::Near {
        "motion near"
    } else {
        "motion"
    };
    let max_motion = fs.iter().map(motion_of).fold(0.0f32, f32::max);
    // Watched values that are numbers at every frame where they were read.
    let numeric: Vec<(usize, f64)> = (0..index.watch.len())
        .filter_map(|j| {
            let xs: Vec<f64> = fs
                .iter()
                .filter_map(|f| f.values.get(j).and_then(Reading::number))
                .collect();
            if xs.len() < 2 {
                return None;
            }
            let lo = xs.iter().copied().fold(f64::INFINITY, f64::min);
            let hi = xs.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            (hi > lo).then_some((j, hi - lo))
        })
        .collect();
    // Per frame: its score (0–1) and what gave it.
    let mut score = vec![(0.0f64, String::new()); fs.len()];
    for i in 1..fs.len() {
        if max_motion > 0.0 {
            score[i] = (f64::from(motion_of(&fs[i]) / max_motion), motion_why.into());
        }
        for &(j, range) in &numeric {
            let a = fs[i - 1].values.get(j).and_then(Reading::number);
            let b = fs[i].values.get(j).and_then(Reading::number);
            if let (Some(a), Some(b)) = (a, b) {
                let s = (b - a).abs() / range;
                if s > score[i].0 {
                    score[i] = (s, cut(&index.watch[j], 40));
                }
            }
        }
    }
    let mut order: Vec<usize> = (1..fs.len()).filter(|&i| score[i].0 > 0.0).collect();
    order.sort_by(|&a, &b| score[b].0.total_cmp(&score[a].0).then(a.cmp(&b)));
    let top = order.first().map(|&i| score[i].0).unwrap_or(0.0);
    let mut covered = vec![false; fs.len()];
    let mut out = Vec::new();
    for i in order {
        if out.len() >= max || score[i].0 < top * 0.15 {
            break;
        }
        if covered[i] {
            continue;
        }
        let peak = score[i].0;
        let (mut lo, mut hi) = (i, i);
        while lo > 1 && i - (lo - 1) <= 10 && !covered[lo - 1] && score[lo - 1].0 >= peak * 0.5 {
            lo -= 1;
        }
        while hi + 1 < fs.len()
            && (hi + 1) - i <= 10
            && !covered[hi + 1]
            && score[hi + 1].0 >= peak * 0.5
        {
            hi += 1;
        }
        // The change into frame `lo` starts at the frame before it.
        let from = lo - 1;
        for c in covered
            .iter_mut()
            .take((hi + 2).min(fs.len()))
            .skip(from.saturating_sub(1))
        {
            *c = true;
        }
        out.push(Moment {
            from_n: fs[from].n,
            to_n: fs[hi].n,
            from_t: fs[from].t,
            to_t: fs[hi].t,
            peak_n: fs[i].n,
            why: score[i].1.clone(),
        });
    }
    out.sort_by_key(|m| m.from_t);
    out
}

/// What `chrome__play`'s result says about a recording, after the extension's own text.
pub fn play_summary(index: &Index) -> String {
    let n = index.frames.len();
    let mut lines = Vec::new();
    let rate = match index.clock.as_str() {
        "stepped" => format!("stepped clock, {} fps", index.fps_asked),
        "live" => format!(
            "live clock, {} fps real (asked {}; Chrome sends a frame only when the page repaints), \
             longest gap {} ms",
            fmt_number(index.fps),
            index.fps_asked,
            index.longest_gap_ms
        ),
        other => format!("{other} clock, {} fps", fmt_number(index.fps)),
    };
    let close = index.closeups();
    let (rw, rh) = index
        .frames
        .iter()
        .find(|f| (close > 0) == f.clip.is_some())
        .map(|f| (f.w, f.h))
        .unwrap_or((0, 0));
    let what = match (&index.around, close) {
        (Some(a), c) if c > 0 => format!(
            "frames are close-ups of {s}×{s} page pixels around “{}” at the screen's \
             resolution ({rw}×{rh} recording pixels){}",
            cut(a, 80),
            if c < n {
                format!(
                    "; {} of them the full viewport, where the point couldn't be found",
                    n - c
                )
            } else {
                String::new()
            },
            s = fmt_number(index.size.unwrap_or(CLOSEUP_DEFAULT)),
        ),
        (Some(a), _) => format!(
            "no close-ups: “{}” gave no point at any frame, so frames are the full viewport \
             ({rw}×{rh} recording pixels)",
            cut(a, 80)
        ),
        (None, _) => format!("frames are {rw}×{rh} recording pixels"),
    };
    lines.push(format!(
        "Recording {}: {n} frame{}, {rate}, {} long. Viewport {}×{} page pixels; {what}.",
        index.id,
        if n == 1 { "" } else { "s" },
        secs(f64::from(index.length_ms)),
        fmt_number(index.page.w),
        fmt_number(index.page.h),
    ));
    if index.partial {
        lines.push(if index.frames_taken > 0 {
            format!(
                "Partial recording: {n} of the {} frames taken reached Oxide before the link \
                 to Chrome or the tab went away. The frames that came are kept.",
                index.frames_taken
            )
        } else {
            format!(
                "Partial recording: the link to Chrome or the tab went away during the run; the \
                 {n} frames that came are kept."
            )
        });
    }
    for note in &index.notes {
        lines.push(format!("Note: {note}."));
    }
    let moments = busiest_moments(index, 5);
    let kind = motion_kind(index);
    let near = index
        .motion_near
        .as_deref()
        .map(|e| format!("motion near “{}”", cut(e, 60)))
        .unwrap_or_else(|| "motion near the point".into());
    if kind == MotionKind::Even {
        lines.push(
            "The whole picture changes about evenly from frame to frame: lights or particles? \
             Watch a point, or record with record.around, to see where the action is."
                .into(),
        );
    }
    if !moments.is_empty() {
        lines.push(if kind == MotionKind::Near {
            format!("Busiest moments ({near}):")
        } else {
            "Busiest moments:".into()
        });
        for m in &moments {
            let what = match m.why.as_str() {
                "motion" => "the picture changes most".to_owned(),
                "motion near" => format!("{near} is largest"),
                other => format!("{other} changes most"),
            };
            lines.push(format!(
                "  {}–{} (frames {}–{}): {what}, at frame {}",
                secs(f64::from(m.from_t)),
                secs(f64::from(m.to_t)),
                m.from_n,
                m.to_n,
                m.peak_n
            ));
        }
    } else if n > 1 && kind == MotionKind::Near {
        lines.push(format!(
            "Busiest moments ({near}): nothing changed between frames."
        ));
    } else if n > 1 && kind != MotionKind::Even {
        lines.push("Busiest moments: nothing changed between frames.".into());
    }
    if n > 0 {
        lines.push(format!(
            "Ask chrome__frames for the frames you need (by time or frame number, optionally \
             close up): {{\"recording\": \"{}\", \"from_ms\": …, \"to_ms\": …}}. No need to \
             play the scene again just to re-time frames.",
            index.id
        ));
    }
    lines.join("\n")
}

// ---- chrome__frames -------------------------------------------------------------------------------

/// What `chrome__frames` returns: text, then the pictures (JPEG).
#[derive(Debug)]
pub struct FramesOutput {
    pub text: String,
    pub images: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, PartialEq)]
enum Around {
    Point(f64, f64),
    /// A watched value (by its index in `watch`), read per frame.
    Watched(usize),
    /// Each close-up's own stored point (`record.around`, Phase 46h).
    Stored,
}

fn num(input: &Value, key: &str) -> Option<f64> {
    input
        .get(key)
        .and_then(|v| {
            v.as_f64()
                .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
        })
        .filter(|x| x.is_finite())
}

/// Which watched value a name means: its expression, or its number (1-based, or "#2").
fn watched_index(watch: &[String], name: &str) -> Option<usize> {
    let t = name.trim();
    if let Some(i) = watch.iter().position(|w| w.trim() == t) {
        return Some(i);
    }
    t.trim_start_matches('#')
        .parse::<usize>()
        .ok()
        .filter(|&k| k >= 1 && k <= watch.len())
        .map(|k| k - 1)
}

/// The frames a call picks (indices into `index.frames`) and a note on how.
fn pick(index: &Index, input: &Value, max: usize) -> Result<(Vec<usize>, String), RecordingError> {
    let fs = &index.frames;
    if fs.is_empty() {
        return Err(RecordingError::Bad(format!(
            "Recording {} has no frames.",
            index.id
        )));
    }
    if let Some(list) = input.get("frames").and_then(Value::as_array) {
        let mut out = Vec::new();
        for v in list {
            let n = v.as_u64().ok_or_else(|| {
                RecordingError::Bad("frames is a list of frame numbers, e.g. [12, 14, 16].".into())
            })?;
            let i = fs.iter().position(|f| u64::from(f.n) == n).ok_or_else(|| {
                RecordingError::Bad(format!(
                    "Frame {n} isn't in recording {} (frames 1–{}).",
                    index.id,
                    fs.len()
                ))
            })?;
            if !out.contains(&i) {
                out.push(i);
            }
        }
        if out.is_empty() {
            return Err(RecordingError::Bad(
                "frames is empty: name at least one frame.".into(),
            ));
        }
        let asked = out.len();
        let shown = spread(&out, max);
        let note = if asked > shown.len() {
            format!(
                "{} of the {asked} frames asked (at most {max} per call)",
                shown.len()
            )
        } else {
            format!(
                "{} frame{} asked by number",
                shown.len(),
                if asked == 1 { "" } else { "s" }
            )
        };
        return Ok((shown, note));
    }
    let last_t = f64::from(fs[fs.len() - 1].t);
    let from = num(input, "from_ms").unwrap_or(0.0);
    let to = num(input, "to_ms").unwrap_or(last_t);
    let span: Vec<usize> = (0..fs.len())
        .filter(|&i| {
            let t = f64::from(fs[i].t);
            t >= from - 0.5 && t <= to + 0.5
        })
        .collect();
    if span.is_empty() {
        let every = if fs.len() > 1 {
            format!(
                " with frames about every {} ms",
                fmt_number(last_t / (fs.len() - 1) as f64)
            )
        } else {
            String::new()
        };
        return Err(RecordingError::Bad(format!(
            "No frames between {} and {}: recording {} runs {}–{}{every}.",
            secs(from),
            secs(to),
            index.id,
            secs(f64::from(fs[0].t)),
            secs(last_t),
        )));
    }
    let chosen: Vec<usize> =
        if let Some(every) = num(input, "every").map(|e| e.round().max(1.0) as usize) {
            span.iter().copied().step_by(every).collect()
        } else if let Some(count) = num(input, "count").map(|c| c.round().max(1.0) as usize) {
            spread(&span, count)
        } else {
            spread(&span, max)
        };
    let shown = spread(&chosen, max);
    let note = format!(
        "{} of the {} frames between {} and {}{}",
        shown.len(),
        span.len(),
        secs(f64::from(fs[span[0]].t)),
        secs(f64::from(fs[span[span.len() - 1]].t)),
        if chosen.len() > shown.len() {
            format!(" (at most {max} per call; ask for a narrower span or every Nth for the rest)")
        } else {
            String::new()
        }
    );
    Ok((shown, note))
}

/// `max` of `items` spread evenly, the first and the last included.
fn spread(items: &[usize], max: usize) -> Vec<usize> {
    if max == 0 {
        return Vec::new();
    }
    if items.len() <= max {
        return items.to_vec();
    }
    if max == 1 {
        return vec![items[items.len() - 1]];
    }
    (0..max)
        .map(|i| items[(i * (items.len() - 1) + (max - 1) / 2) / (max - 1)])
        .collect()
}

/// Phase 46f's clip rules, in recording pixels: a square of `size` page pixels around a page
/// point, moved (not cut) to stay inside the frame, never bigger than it.
pub fn closeup_rect(
    at: (f64, f64),
    size: f64,
    page: Size,
    scale: f64,
    frame: (u32, u32),
) -> (u32, u32, u32, u32) {
    let side_page = size.min(page.w.floor()).min(page.h.floor()).max(1.0);
    let side = ((side_page * scale).round() as u32).clamp(1, frame.0.min(frame.1).max(1));
    let fit = |c: f64, max: u32| -> u32 {
        let c = c * scale - f64::from(side) / 2.0;
        let hi = f64::from(max.saturating_sub(side));
        c.clamp(0.0, hi).round() as u32
    };
    (fit(at.0, frame.0), fit(at.1, frame.1), side, side)
}

// A tiny 3×5 font for the labels drawn on pictures: digits, '.', 's', '#', ' '.
fn glyph(c: char) -> Option<[u8; 5]> {
    Some(match c {
        '0' => [7, 5, 5, 5, 7],
        '1' => [2, 6, 2, 2, 7],
        '2' => [7, 1, 7, 4, 7],
        '3' => [7, 1, 7, 1, 7],
        '4' => [5, 5, 7, 1, 1],
        '5' => [7, 4, 7, 1, 7],
        '6' => [7, 4, 7, 5, 7],
        '7' => [7, 1, 1, 1, 1],
        '8' => [7, 5, 7, 5, 7],
        '9' => [7, 5, 7, 1, 7],
        '.' => [0, 0, 0, 0, 2],
        's' => [0, 3, 6, 1, 6],
        '#' => [5, 7, 5, 7, 5],
        ' ' => [0, 0, 0, 0, 0],
        _ => return None,
    })
}

/// Draws `text` (3×5 glyphs at ×`k`) on a dark box at (x, y).
fn draw_label(img: &mut RgbImage, x: u32, y: u32, text: &str, k: u32) {
    let chars: Vec<[u8; 5]> = text.chars().filter_map(glyph).collect();
    let w = chars.len() as u32 * 4 * k + 2 * k;
    let h = 7 * k;
    for dy in 0..h {
        for dx in 0..w {
            let (px, py) = (x + dx, y + dy);
            if px < img.width() && py < img.height() {
                let p = img.get_pixel_mut(px, py);
                for v in &mut p.0 {
                    *v = (u16::from(*v) * 64 / 256) as u8;
                }
            }
        }
    }
    for (i, g) in chars.iter().enumerate() {
        for (row, bits) in g.iter().enumerate() {
            for col in 0..3u32 {
                if bits & (4 >> col) == 0 {
                    continue;
                }
                for sy in 0..k {
                    for sx in 0..k {
                        let px = x + k + i as u32 * 4 * k + col * k + sx;
                        let py = y + k + row as u32 * k + sy;
                        if px < img.width() && py < img.height() {
                            img.put_pixel(px, py, image::Rgb([255, 255, 255]));
                        }
                    }
                }
            }
        }
    }
}

fn jpeg(img: &RgbImage) -> Result<Vec<u8>, RecordingError> {
    let mut out = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(img.clone())
        .write_to(&mut out, ImageFormat::Jpeg)
        .map_err(|e| RecordingError::Io(e.to_string()))?;
    Ok(out.into_inner())
}

/// One contact sheet of the pictures, each in a 320-pixel cell with its label (up to 4 columns).
fn sheet(pics: &[(RgbImage, String)]) -> RgbImage {
    let cols = pics.len().clamp(1, 4) as u32;
    let rows = (pics.len() as u32).div_ceil(cols);
    let (fw, fh) = pics.first().map(|p| p.0.dimensions()).unwrap_or((1, 1));
    let ch = ((u64::from(SHEET_CELL) * u64::from(fh)) / u64::from(fw.max(1))).max(1) as u32;
    let gap = 4;
    let mut out = RgbImage::new(
        cols * SHEET_CELL + (cols - 1) * gap,
        rows * ch + (rows - 1) * gap,
    );
    for (i, (img, label)) in pics.iter().enumerate() {
        let (w, h) = img.dimensions();
        let s =
            (f64::from(SHEET_CELL) / f64::from(w.max(1))).min(f64::from(ch) / f64::from(h.max(1)));
        let (tw, th) = (
            ((f64::from(w) * s).round() as u32).max(1),
            ((f64::from(h) * s).round() as u32).max(1),
        );
        let small = image::imageops::resize(img, tw, th, image::imageops::FilterType::Triangle);
        let x = (i as u32 % cols) * (SHEET_CELL + gap) + (SHEET_CELL - tw) / 2;
        let y = (i as u32 / cols) * (ch + gap) + (ch - th) / 2;
        image::imageops::overlay(&mut out, &small, i64::from(x), i64::from(y));
        draw_label(
            &mut out,
            (i as u32 % cols) * (SHEET_CELL + gap),
            (i as u32 / cols) * (ch + gap),
            label,
            2,
        );
    }
    out
}

/// `chrome__frames`: the frames a call asks for, from disk, optionally close up.
pub async fn frames(
    recs: &Recordings,
    chat: &str,
    input: &Value,
) -> Result<FramesOutput, RecordingError> {
    let id = input.get("recording").and_then(Value::as_str);
    let index = recs.load(chat, id).await?;
    let max = num(input, "max")
        .map(|m| (m.round().max(1.0) as usize).min(FRAMES_MAX))
        .unwrap_or(FRAMES_DEFAULT);
    let (chosen, how) = pick(&index, input, max)?;
    // Close-ups.
    let size = num(input, "size")
        .unwrap_or(CLOSEUP_DEFAULT)
        .clamp(CLOSEUP_MIN, CLOSEUP_MAX);
    let around = match input.get("around") {
        None | Some(Value::Null) => None,
        Some(Value::Array(a)) if a.len() >= 2 => match (a[0].as_f64(), a[1].as_f64()) {
            (Some(x), Some(y)) => Some(Around::Point(x, y)),
            _ => None,
        },
        Some(Value::Object(o)) => match (
            o.get("x").and_then(Value::as_f64),
            o.get("y").and_then(Value::as_f64),
        ) {
            (Some(x), Some(y)) => Some(Around::Point(x, y)),
            _ => None,
        },
        Some(Value::String(name))
            if name.trim() == "point"
                || index.around.as_deref().map(str::trim) == Some(name.trim()) =>
        {
            if !index.frames.iter().any(|f| f.point.is_some()) {
                return Err(RecordingError::Bad(format!(
                    "Recording {} has no close-up points (it wasn't recorded with record.around, \
                     or the point was never found). Give [x, y] in page pixels, or a watched \
                     value that returns a point.",
                    index.id
                )));
            }
            Some(Around::Stored)
        }
        Some(Value::String(name)) => Some(Around::Watched(
            watched_index(&index.watch, name).ok_or_else(|| {
                RecordingError::Bad(format!(
                    "around “{name}” isn't one of this recording's watched values ({}){}. Give \
                     [x, y] in page pixels, or a watched value that returns a point.",
                    if index.watch.is_empty() {
                        "it watched none".to_owned()
                    } else {
                        index
                            .watch
                            .iter()
                            .enumerate()
                            .map(|(i, w)| format!("{}: {}", i + 1, cut(w, 40)))
                            .collect::<Vec<_>>()
                            .join("; ")
                    },
                    match &index.around {
                        Some(a) => format!(", nor its record.around “{}”", cut(a, 60)),
                        None => String::new(),
                    }
                ))
            })?,
        )),
        Some(other) => {
            return Err(RecordingError::Bad(format!(
                "around needs [x, y] in page pixels or the name of a watched value, not {other}."
            )));
        }
    };
    if let Some(Around::Watched(j)) = &around {
        let any_point = chosen.iter().any(|&i| {
            index.frames[i]
                .values
                .get(*j)
                .and_then(Reading::point)
                .is_some()
        });
        if !any_point {
            let f = &index.frames[chosen[0]];
            return Err(RecordingError::Bad(format!(
                "The watched value “{}” isn't a point at the frames asked (at frame {} it is {}). \
                 around needs a value that returns [x, y] or {{x, y}} in page pixels, e.g. \
                 game.debug.screen(x, z).",
                cut(&index.watch[*j], 60),
                f.n,
                f.values
                    .get(*j)
                    .map(|r| r.show(60))
                    .unwrap_or_else(|| "undefined".into())
            )));
        }
    }
    // Which values the labels show.
    let show: Vec<usize> = match input.get("show").and_then(Value::as_array) {
        Some(list) => list
            .iter()
            .filter_map(|v| match v {
                Value::String(s) => watched_index(&index.watch, s),
                Value::Number(n) => n
                    .as_u64()
                    .and_then(|k| watched_index(&index.watch, &k.to_string())),
                _ => None,
            })
            .collect(),
        None => (0..index.watch.len()).collect(),
    };
    let as_sheet = input
        .get("sheet")
        .and_then(Value::as_bool)
        .unwrap_or(chosen.len() > 4);
    let mut pics: Vec<(RgbImage, String)> = Vec::new();
    let mut lines: Vec<String> = Vec::new();
    let mut fell_back = 0;
    let mut outside_clip = 0;
    let mut smallest: Option<u32> = None;
    for (k, &i) in chosen.iter().enumerate() {
        let f = &index.frames[i];
        let bytes = recs.frame_bytes(&index, f.n).await?;
        let img = image::load_from_memory(&bytes)
            .map_err(|e| RecordingError::Io(format!("frame {}: {e}", f.n)))?
            .to_rgb8();
        let point = match &around {
            Some(Around::Point(x, y)) => Some((*x, *y)),
            Some(Around::Watched(j)) => f.values.get(*j).and_then(Reading::point),
            Some(Around::Stored) => f.point.map(|p| (p[0], p[1])),
            None => None,
        };
        // A close-up is cropped inside its own clip (page → clip pixels, Phase 46h).
        let (scale, origin) = f.mapping(index.page);
        let img = match (point, &f.clip) {
            (Some(p), Some(c)) if !c.contains(p) => {
                outside_clip += 1;
                img
            }
            (Some(p), Some(c)) => {
                let area = Size {
                    w: c.width,
                    h: c.height,
                };
                let local = (p.0 - origin.0, p.1 - origin.1);
                let (x, y, w, h) = closeup_rect(local, size, area, scale, img.dimensions());
                image::imageops::crop_imm(&img, x, y, w, h).to_image()
            }
            (Some(p), None) => {
                let (x, y, w, h) = closeup_rect(p, size, index.page, scale, img.dimensions());
                image::imageops::crop_imm(&img, x, y, w, h).to_image()
            }
            (None, _) => {
                if around.is_some() {
                    fell_back += 1;
                }
                img
            }
        };
        // A close-up kept at the screen's resolution is as sharp as it gets.
        let sharp = f
            .clip
            .is_some_and(|c| f64::from(f.w) + 1.0 >= c.width * index.dpr);
        if !sharp {
            let side = img.width().min(img.height());
            smallest = Some(smallest.map_or(side, |s| s.min(side)));
        }
        let values: Vec<String> = show
            .iter()
            .take(3)
            .map(|&j| {
                format!(
                    "{} = {}",
                    cut(&index.watch[j], 40),
                    f.values
                        .get(j)
                        .map(|r| r.show(40))
                        .unwrap_or_else(|| "undefined".into())
                )
            })
            .collect();
        lines.push(format!(
            "  {}: frame {} at {}{}",
            k + 1,
            f.n,
            secs(f64::from(f.t)),
            if values.is_empty() {
                String::new()
            } else {
                format!(" · {}", values.join(" · "))
            }
        ));
        let label = format!("#{} {:.2}s", f.n, f64::from(f.t) / 1000.0);
        pics.push((img, label));
    }
    let images = if as_sheet {
        vec![jpeg(&sheet(&pics))?]
    } else {
        pics.iter_mut()
            .map(|(img, label)| {
                let k = if img.width() >= 600 { 3 } else { 2 };
                draw_label(img, 0, 0, label, k);
                jpeg(img)
            })
            .collect::<Result<Vec<_>, _>>()?
    };
    let close = match (&around, point_name(&around, &index)) {
        (Some(_), Some(name)) => format!(
            "; close-ups of {} page pixels around {name}{}",
            fmt_number(size),
            if fell_back > 0 {
                format!(
                    " ({fell_back} frame{} the full picture: no point there)",
                    if fell_back == 1 { " is" } else { "s are" }
                )
            } else {
                String::new()
            }
        ),
        _ => String::new(),
    };
    let mut notes = String::new();
    if outside_clip > 0 {
        notes.push_str(&format!(
            "\nNote: at {outside_clip} frame{} the point is outside the recorded close-up, so \
             {} shown as recorded, uncropped.",
            if outside_clip == 1 { "" } else { "s" },
            if outside_clip == 1 {
                "it is"
            } else {
                "they are"
            }
        ));
    }
    if let Some(n) = smallest.filter(|&n| n < LOW_RES_PIXELS) {
        notes.push_str(&format!("\n{}", low_res_note(n)));
    }
    let text = format!(
        "Recording {} ({} clock, {} frames, {}): {how}{close}. {}\n{}{notes}",
        index.id,
        index.clock,
        index.frames.len(),
        secs(f64::from(index.length_ms)),
        if as_sheet {
            "One contact sheet; each cell is labelled with its frame number and time:"
        } else {
            "One picture per frame, labelled with its frame number and time:"
        },
        lines.join("\n")
    );
    Ok(FramesOutput { text, images })
}

fn point_name(around: &Option<Around>, index: &Index) -> Option<String> {
    match around.as_ref()? {
        Around::Point(x, y) => Some(format!("[{}, {}]", fmt_number(*x), fmt_number(*y))),
        Around::Watched(j) => Some(format!("“{}”", cut(&index.watch[*j], 60))),
        Around::Stored => Some(format!(
            "each close-up's own point (“{}”)",
            cut(index.around.as_deref().unwrap_or("point"), 60)
        )),
    }
}

/// What a picture with only `n` stored pixels across says (Phase 46h). No upscaling: a small
/// crop of a shrunk frame holds no more than this.
pub fn low_res_note(n: u32) -> String {
    format!(
        "Low resolution: a picture here holds only {n} recording pixels across, so small \
         details may not be readable. Record again with record.around for sharp close-ups at \
         screen resolution, or a larger max_side."
    )
}

/// The frames tool's arguments for a usage label ("frames 1.20–1.60 s of rec-…").
pub fn frames_label(input: &Value) -> Option<String> {
    let rec = input.get("recording").and_then(Value::as_str);
    let what = if let Some(list) = input.get("frames").and_then(Value::as_array) {
        let ns: Vec<String> = list
            .iter()
            .filter_map(Value::as_u64)
            .map(|n| n.to_string())
            .collect();
        format!("frames {}", ns.join(", "))
    } else {
        match (num(input, "from_ms"), num(input, "to_ms")) {
            (Some(a), Some(b)) => format!("{}–{}", secs(a), secs(b)),
            (Some(a), None) => format!("from {}", secs(a)),
            (None, Some(b)) => format!("to {}", secs(b)),
            (None, None) => "frames".into(),
        }
    };
    Some(match rec {
        Some(r) => format!("{what} of {r}"),
        None => what,
    })
}

#[cfg(test)]
#[path = "recordings_tests.rs"]
mod tests;
