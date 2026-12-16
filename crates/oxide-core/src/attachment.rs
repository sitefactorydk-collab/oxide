//! Files attached to a message: what the composer sends, and the limits Oxide enforces.
//!
//! Attachments are copied into the app's data folder when they're added (images resized and
//! compressed, PDFs checked, text files validated, videos kept as they are). The copy's path
//! is what messages store.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::{ContentBlock, MediaSource};

/// What kind of file an attachment is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum AttachmentKind {
    Image,
    Pdf,
    /// Plain text or source code, inlined into the prompt with a filename header.
    Text,
    /// A video (mp4, mov, webm), stored unchanged. No model API takes video, so the window
    /// takes stills from it ([`VideoFrame`]) and models that can see images get those.
    Video,
}

/// A still the window took from a video attachment: a JPEG, base64-encoded, and where in the
/// video it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct VideoFrame {
    pub time_ms: u32,
    pub data: String,
}

/// What the window learned about a video when it loaded it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub duration_ms: u32,
    pub width: u32,
    pub height: u32,
}

/// The most stills kept from one video (one a second, spread out over longer videos).
pub const MAX_VIDEO_FRAMES: usize = 16;

/// Where a new attachment comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AttachmentSource {
    /// A file on disk (file picker, drag and drop).
    Path { path: String },
    /// Bytes from the clipboard or a browser file input, base64-encoded.
    Bytes { name: String, data: String },
}

/// A prepared attachment, ready to send.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    /// The original file name.
    pub name: String,
    pub kind: AttachmentKind,
    pub media_type: String,
    /// The stored copy in the app's data folder.
    pub path: String,
    /// Size of the stored copy, in bytes.
    pub size: u32,
    /// Size of the original file, in bytes.
    pub original_size: u32,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Page count of a PDF.
    pub pages: Option<u32>,
    /// A small JPEG preview of an image, as a `data:` URL.
    pub thumbnail: Option<String>,
    /// Something the user should know, such as "Resized from 4032×3024".
    pub note: Option<String>,
}

impl Attachment {
    /// The content block a message stores for this attachment.
    pub fn to_block(&self) -> ContentBlock {
        let source = MediaSource::Path {
            path: self.path.clone(),
        };
        match self.kind {
            AttachmentKind::Image => ContentBlock::Image {
                media_type: self.media_type.clone(),
                source,
            },
            AttachmentKind::Pdf | AttachmentKind::Text | AttachmentKind::Video => {
                ContentBlock::Document {
                    media_type: self.media_type.clone(),
                    name: self.name.clone(),
                    source,
                }
            }
        }
    }
}

/// Limits on attachments, shown in the UI and enforced when files are added.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentLimits {
    pub max_files: u32,
    /// Largest image accepted before resizing, in bytes.
    pub max_image_bytes: u32,
    /// Images are scaled down to fit inside this many pixels on each side.
    pub max_image_side: u32,
    pub max_pdf_bytes: u32,
    pub max_pdf_pages: u32,
    pub max_text_bytes: u32,
    pub max_video_bytes: u32,
}

/// The limits Oxide uses. The PDF limits are the Anthropic API's; images are scaled to the
/// size its docs recommend (larger images are downscaled by the API anyway). Videos never
/// reach an API (only stills from them do); their limit is the player's.
pub const ATTACHMENT_LIMITS: AttachmentLimits = AttachmentLimits {
    max_files: 20,
    max_image_bytes: 30 * 1024 * 1024,
    max_image_side: 1568,
    max_pdf_bytes: 32 * 1024 * 1024,
    max_pdf_pages: 100,
    max_text_bytes: 1024 * 1024,
    max_video_bytes: 200 * 1024 * 1024,
};

/// The media type of a video file from its first bytes: MP4 and QuickTime (an ISO `ftyp`
/// box that isn't an image or audio brand) and WebM/Matroska. `None` for anything else.
pub fn video_media_type(bytes: &[u8], ext: &str) -> Option<&'static str> {
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        const NOT_VIDEO: [&[u8; 4]; 10] = [
            b"avif", b"avis", b"heic", b"heix", b"heim", b"heis", b"mif1", b"msf1", b"M4A ",
            b"M4B ",
        ];
        if NOT_VIDEO.iter().any(|b| b.as_slice() == brand) {
            return None;
        }
        return Some(if brand == b"qt  " {
            "video/quicktime"
        } else {
            "video/mp4"
        });
    }
    if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return Some(if ext == "mkv" {
            "video/x-matroska"
        } else {
            "video/webm"
        });
    }
    None
}

/// The extension a stored video gets, by media type.
pub fn video_extension(media_type: &str) -> &'static str {
    match media_type {
        "video/quicktime" => "mov",
        "video/webm" => "webm",
        "video/x-matroska" => "mkv",
        _ => "mp4",
    }
}

/// Image formats Oxide accepts, by media type.
pub const IMAGE_TYPES: [&str; 5] = [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/bmp",
];

/// File extensions treated as text or source code (lower case, without the dot).
pub const TEXT_EXTENSIONS: &[&str] = &[
    "txt",
    "md",
    "markdown",
    "rst",
    "adoc",
    "org",
    "tex",
    "log",
    "csv",
    "tsv",
    "json",
    "jsonl",
    "ndjson",
    "yaml",
    "yml",
    "toml",
    "ini",
    "cfg",
    "conf",
    "env",
    "xml",
    "html",
    "htm",
    "css",
    "scss",
    "sass",
    "less",
    "svg",
    "js",
    "mjs",
    "cjs",
    "jsx",
    "ts",
    "mts",
    "cts",
    "tsx",
    "vue",
    "svelte",
    "astro",
    "py",
    "pyi",
    "ipynb",
    "rb",
    "php",
    "java",
    "kt",
    "kts",
    "scala",
    "groovy",
    "gradle",
    "c",
    "h",
    "cc",
    "cpp",
    "cxx",
    "hpp",
    "hh",
    "hxx",
    "m",
    "mm",
    "cs",
    "fs",
    "fsx",
    "vb",
    "go",
    "rs",
    "swift",
    "dart",
    "lua",
    "pl",
    "pm",
    "r",
    "jl",
    "hs",
    "ml",
    "mli",
    "ex",
    "exs",
    "erl",
    "clj",
    "cljs",
    "elm",
    "zig",
    "nim",
    "v",
    "sv",
    "vhd",
    "sol",
    "sh",
    "bash",
    "zsh",
    "fish",
    "ps1",
    "psm1",
    "bat",
    "cmd",
    "sql",
    "graphql",
    "gql",
    "proto",
    "dockerfile",
    "makefile",
    "cmake",
    "mk",
    "nix",
    "tf",
    "hcl",
    "lock",
    "gitignore",
    "gitattributes",
    "editorconfig",
    "properties",
    "srt",
    "vtt",
    "diff",
    "patch",
];

/// The media type stored for a text attachment, by extension.
pub fn text_media_type(ext: &str) -> &'static str {
    match ext {
        "md" | "markdown" => "text/markdown",
        "csv" => "text/csv",
        "tsv" => "text/tab-separated-values",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "xml" | "svg" => "text/xml",
        "json" | "jsonl" | "ndjson" | "ipynb" => "application/json",
        "yaml" | "yml" => "application/x-yaml",
        "toml" => "application/toml",
        "js" | "mjs" | "cjs" | "jsx" => "text/javascript",
        _ => "text/plain",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachments_become_blocks() {
        let mut a = Attachment {
            id: "a".into(),
            name: "photo.png".into(),
            kind: AttachmentKind::Image,
            media_type: "image/png".into(),
            path: "/data/attachments/a.png".into(),
            size: 10,
            original_size: 10,
            width: Some(1),
            height: Some(1),
            pages: None,
            thumbnail: None,
            note: None,
        };
        assert!(matches!(a.to_block(), ContentBlock::Image { .. }));
        a.kind = AttachmentKind::Pdf;
        a.media_type = "application/pdf".into();
        let ContentBlock::Document { name, source, .. } = a.to_block() else {
            panic!("document block")
        };
        assert_eq!(name, "photo.png");
        assert_eq!(
            source,
            MediaSource::Path {
                path: "/data/attachments/a.png".into()
            }
        );
    }

    #[test]
    fn sources_are_tagged() {
        let json =
            serde_json::to_value(AttachmentSource::Path { path: "x".into() }).expect("serializes");
        assert_eq!(json, serde_json::json!({"kind": "path", "path": "x"}));
    }

    #[test]
    fn videos_are_told_from_images_and_audio_that_share_the_box() {
        let ftyp = |brand: &[u8; 4]| {
            let mut b = vec![0, 0, 0, 0x20];
            b.extend_from_slice(b"ftyp");
            b.extend_from_slice(brand);
            b
        };
        assert_eq!(video_media_type(&ftyp(b"isom"), "mp4"), Some("video/mp4"));
        assert_eq!(video_media_type(&ftyp(b"mp42"), ""), Some("video/mp4"));
        assert_eq!(
            video_media_type(&ftyp(b"qt  "), "mov"),
            Some("video/quicktime")
        );
        assert_eq!(video_media_type(&ftyp(b"avif"), "avif"), None);
        assert_eq!(video_media_type(&ftyp(b"heic"), "heic"), None);
        assert_eq!(video_media_type(&ftyp(b"M4A "), "m4a"), None);
        let ebml = [0x1A, 0x45, 0xDF, 0xA3, 0x9F];
        assert_eq!(video_media_type(&ebml, "webm"), Some("video/webm"));
        assert_eq!(video_media_type(&ebml, "mkv"), Some("video/x-matroska"));
        assert_eq!(video_media_type(b"hello world!", "mp4"), None);
        assert_eq!(video_extension("video/quicktime"), "mov");
        assert_eq!(video_extension("video/mp4"), "mp4");
    }

    #[test]
    fn videos_become_documents() {
        let a = Attachment {
            id: "v".into(),
            name: "Recording.mp4".into(),
            kind: AttachmentKind::Video,
            media_type: "video/mp4".into(),
            path: "/data/attachments/v.mp4".into(),
            size: 10,
            original_size: 10,
            width: None,
            height: None,
            pages: None,
            thumbnail: None,
            note: None,
        };
        let ContentBlock::Document {
            media_type, name, ..
        } = a.to_block()
        else {
            panic!("document block")
        };
        assert_eq!(
            (media_type.as_str(), name.as_str()),
            ("video/mp4", "Recording.mp4")
        );
    }

    #[test]
    fn text_types() {
        assert_eq!(text_media_type("md"), "text/markdown");
        assert_eq!(text_media_type("rs"), "text/plain");
        assert!(TEXT_EXTENSIONS.contains(&"tsx"));
    }
}
