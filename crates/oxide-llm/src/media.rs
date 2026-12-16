//! Reading attachment bytes for requests, and PDF text extraction for models that can't
//! read PDFs natively.

use std::panic::AssertUnwindSafe;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use oxide_core::MediaSource;

use crate::LlmError;

/// The base64 data of an attachment (files on disk are read and encoded).
pub(crate) async fn base64_of(source: &MediaSource) -> Result<String, LlmError> {
    match source {
        MediaSource::Base64 { data } => Ok(data.clone()),
        MediaSource::Path { path } => {
            let bytes = tokio::fs::read(path)
                .await
                .map_err(|e| LlmError::Invalid(format!("couldn't read the attachment: {e}")))?;
            Ok(STANDARD.encode(bytes))
        }
    }
}

/// The text of a text attachment (invalid UTF-8 is replaced).
pub(crate) async fn text_of(source: &MediaSource) -> Result<String, LlmError> {
    let bytes = bytes_of(source).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// The raw bytes of an attachment.
async fn bytes_of(source: &MediaSource) -> Result<Vec<u8>, LlmError> {
    match source {
        MediaSource::Base64 { data } => STANDARD
            .decode(data.trim())
            .map_err(|e| LlmError::Invalid(format!("attachment isn't valid base64: {e}"))),
        MediaSource::Path { path } => tokio::fs::read(path)
            .await
            .map_err(|e| LlmError::Invalid(format!("couldn't read the attachment: {e}"))),
    }
}

/// File next to a stored PDF that holds its extracted text (written when it was attached).
pub fn pdf_text_sidecar(pdf_path: &str) -> String {
    format!("{pdf_path}.txt")
}

/// Text of a PDF, one string per page. Runs on a blocking thread; a parser panic on a
/// malformed file becomes an error instead of taking the app down.
pub async fn pdf_pages(bytes: Vec<u8>) -> Result<Vec<String>, LlmError> {
    let job = tokio::task::spawn_blocking(move || {
        std::panic::catch_unwind(AssertUnwindSafe(|| {
            pdf_extract::extract_text_from_mem_by_pages(&bytes)
        }))
    });
    match job.await {
        Ok(Ok(Ok(pages))) => Ok(pages),
        Ok(Ok(Err(e))) => Err(LlmError::Invalid(format!("couldn't read the PDF: {e}"))),
        Ok(Err(_)) | Err(_) => Err(LlmError::Invalid(
            "couldn't read the PDF (it may be damaged or encrypted)".into(),
        )),
    }
}

/// Joins page texts with page markers, so the model can cite pages.
pub fn join_pages(pages: &[String]) -> String {
    let mut out = String::new();
    for (i, page) in pages.iter().enumerate() {
        let text = page.trim();
        if text.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push_str("\n\n");
        }
        out.push_str(&format!("[Page {}]\n{text}", i + 1));
    }
    out
}

/// The text of a PDF attachment: the sidecar written when it was attached, or extracted now.
pub(crate) async fn pdf_text_of(source: &MediaSource) -> Result<String, LlmError> {
    if let MediaSource::Path { path } = source
        && let Ok(text) = tokio::fs::read_to_string(pdf_text_sidecar(path)).await
    {
        return Ok(text);
    }
    let pages = pdf_pages(bytes_of(source).await?).await?;
    Ok(join_pages(&pages))
}

/// The prompt text for a PDF given to a model that can't read PDFs.
pub(crate) async fn pdf_as_text(name: &str, source: &MediaSource) -> String {
    match pdf_text_of(source).await {
        Ok(text) if !text.trim().is_empty() => {
            format!("<file name=\"{name}\" type=\"pdf, extracted text\">\n{text}\n</file>")
        }
        Ok(_) => format!(
            "[Attached PDF {name} has no extractable text (it may be scanned images). \
             This model can't read it.]"
        ),
        Err(e) => format!("[Attached PDF {name} couldn't be read: {e}]"),
    }
}

/// File next to a stored video that holds the stills taken from it (written once the window
/// has taken them).
pub fn video_frames_sidecar(video_path: &str) -> String {
    format!("{video_path}.frames.json")
}

/// The stills of a video attachment, as kept in its sidecar.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoFrames {
    pub duration_ms: u32,
    pub frames: Vec<StoredFrame>,
}

/// One still: an image the model APIs accept, base64-encoded.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredFrame {
    pub time_ms: u32,
    pub media_type: String,
    pub data: String,
}

/// The stored file of an attachment (`None` for inline data).
pub(crate) fn path_of(source: &MediaSource) -> Option<&str> {
    match source {
        MediaSource::Path { path } => Some(path),
        MediaSource::Base64 { .. } => None,
    }
}

/// The stills of a video attachment, if the window took any (only stored files have them).
pub(crate) async fn video_frames_of(source: &MediaSource) -> Option<VideoFrames> {
    let MediaSource::Path { path } = source else {
        return None;
    };
    let text = tokio::fs::read_to_string(video_frames_sidecar(path))
        .await
        .ok()?;
    serde_json::from_str(&text).ok()
}

/// A time in a video: "0:07", "12:30", "1:02:03"; with `tenths`, "0:07.5".
pub fn video_clock(ms: u32, tenths: bool) -> String {
    let total = ms / 1000;
    let (h, m, s) = (total / 3600, total / 60 % 60, total % 60);
    let mut out = if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    };
    if tenths {
        out.push_str(&format!(".{}", ms % 1000 / 100));
    }
    out
}

/// What a model gets for a video, in order.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum VideoPart<'a> {
    Text(String),
    Image { media_type: &'a str, data: &'a str },
}

/// The parts that stand for a video attachment: a header, then each still after its time.
/// Models that can't see images get one line saying a video was attached. Both say where
/// the stored video is (`path`), so a model with command or script tools can take a closer
/// look itself instead of searching the disk for the user's copy.
pub(crate) fn video_parts<'a>(
    name: &str,
    path: Option<&str>,
    video: &'a VideoFrames,
    images: bool,
) -> Vec<VideoPart<'a>> {
    let length = video_clock(video.duration_ms, false);
    if !images || video.frames.is_empty() {
        let at = path.map_or(String::new(), |p| format!(" The file is at {p}."));
        return vec![VideoPart::Text(format!(
            "[A video, {name} ({length} long), was attached here, but this model can't see \
             images, so it can't watch it.{at}]"
        ))];
    }
    let closer = path.map_or(String::new(), |p| {
        format!(
            " The video file itself is at {p}. For a closer look (more frames around a \
             moment, or a part of the picture enlarged), take frames from that file with a \
             command or script (ffmpeg, if it's installed) and open each image with read_file \
             to see it; don't measure pixels in code."
        )
    });
    let mut parts = vec![VideoPart::Text(format!(
        "<video name=\"{name}\" length=\"{length}\">The user attached a video. Models can't \
         take video directly, so {count} taken from it {follow} in order, each after its time \
         in the video.{closer}</video>",
        count = match video.frames.len() {
            1 => "1 still".to_owned(),
            n => format!("{n} stills"),
        },
        follow = if video.frames.len() == 1 {
            "follows"
        } else {
            "follow"
        },
    ))];
    for f in &video.frames {
        parts.push(VideoPart::Text(format!(
            "[{name} at {}]",
            video_clock(f.time_ms, true)
        )));
        parts.push(VideoPart::Image {
            media_type: &f.media_type,
            data: &f.data,
        });
    }
    parts
}

/// A minimal valid PDF with one line of Helvetica text per page (`text` must not contain
/// parentheses or backslashes). Used by tests and the demo conversation.
pub fn sample_pdf(pages: &[&str]) -> Vec<u8> {
    let n = pages.len();
    let mut objects: Vec<String> = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".into(),
        format!(
            "<< /Type /Pages /Kids [{}] /Count {n} >>",
            (0..n)
                .map(|i| format!("{} 0 R", 4 + 2 * i))
                .collect::<Vec<_>>()
                .join(" ")
        ),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into(),
    ];
    for (i, text) in pages.iter().enumerate() {
        let stream = format!("BT /F1 18 Tf 72 720 Td ({text}) Tj ET");
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] \
             /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
            5 + 2 * i
        ));
        objects.push(format!(
            "<< /Length {} >>\nstream\n{stream}\nendstream",
            stream.len()
        ));
    }
    let mut out = String::from("%PDF-1.4\n");
    let mut offsets = Vec::new();
    for (i, body) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.push_str(&format!("{} 0 obj\n{body}\nendobj\n", i + 1));
    }
    let xref = out.len();
    out.push_str(&format!(
        "xref\n0 {}\n0000000000 65535 f \n",
        objects.len() + 1
    ));
    for o in offsets {
        out.push_str(&format!("{o:010} 00000 n \n"));
    }
    out.push_str(&format!(
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
        objects.len() + 1
    ));
    out.into_bytes()
}

/// Note used instead of an image for models that can't see images.
pub(crate) const IMAGE_OMITTED: &str =
    "[An image was attached here, but this model can't see images.]";

/// Whether a document's media type is plain text that can be inlined.
pub fn is_text(media_type: &str) -> bool {
    media_type.starts_with("text/")
        || matches!(
            media_type,
            "application/json" | "application/xml" | "application/x-yaml" | "application/toml"
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn text_attachments_decode() {
        let src = MediaSource::Base64 {
            data: STANDARD.encode("h\u{e6}j"),
        };
        assert_eq!(text_of(&src).await.expect("decodes"), "h\u{e6}j");
        assert!(is_text("text/markdown"));
        assert!(!is_text("application/pdf"));
    }

    #[tokio::test]
    async fn files_are_read_and_encoded() {
        let dir = std::env::temp_dir().join(format!("oxide-llm-media-{}", std::process::id()));
        tokio::fs::create_dir_all(&dir).await.expect("dir");
        let path = dir.join("a.bin");
        tokio::fs::write(&path, [1u8, 2, 3]).await.expect("writes");
        let src = MediaSource::Path {
            path: path.to_string_lossy().into_owned(),
        };
        assert_eq!(base64_of(&src).await.expect("reads"), "AQID");
        tokio::fs::remove_dir_all(&dir).await.ok();
    }

    #[test]
    fn pages_are_joined_with_markers() {
        let pages = vec!["one".to_owned(), "  ".to_owned(), "three\n".to_owned()];
        assert_eq!(join_pages(&pages), "[Page 1]\none\n\n[Page 3]\nthree");
    }

    #[tokio::test]
    async fn broken_pdfs_are_errors_not_panics() {
        assert!(pdf_pages(b"%PDF-1.4 garbage".to_vec()).await.is_err());
        assert!(pdf_pages(Vec::new()).await.is_err());
    }

    #[tokio::test]
    async fn pdf_text_prefers_the_sidecar() {
        let dir = std::env::temp_dir().join(format!("oxide-llm-pdf-{}", std::process::id()));
        tokio::fs::create_dir_all(&dir).await.expect("dir");
        let pdf = dir.join("doc.pdf");
        tokio::fs::write(&pdf, b"not really a pdf")
            .await
            .expect("writes");
        let path = pdf.to_string_lossy().into_owned();
        tokio::fs::write(pdf_text_sidecar(&path), "[Page 1]\nhello")
            .await
            .expect("writes");
        let text = pdf_as_text("doc.pdf", &MediaSource::Path { path }).await;
        assert!(text.contains("[Page 1]\nhello") && text.contains("doc.pdf"));
        tokio::fs::remove_dir_all(&dir).await.ok();
    }

    #[tokio::test]
    async fn pdf_text_is_extracted_per_page() {
        let pages = pdf_pages(sample_pdf(&["Hello Oxide", "Second page"]))
            .await
            .expect("extracts");
        assert_eq!(pages.len(), 2);
        assert!(pages[0].contains("Hello Oxide"), "{pages:?}");
        assert!(pages[1].contains("Second page"), "{pages:?}");
    }

    #[test]
    fn video_times_read_like_a_player() {
        assert_eq!(video_clock(7_500, false), "0:07");
        assert_eq!(video_clock(7_550, true), "0:07.5");
        assert_eq!(video_clock(750_000, false), "12:30");
        assert_eq!(video_clock(3_723_000, false), "1:02:03");
    }

    #[test]
    fn videos_become_labelled_stills_or_one_line() {
        let video = VideoFrames {
            duration_ms: 3_200,
            frames: vec![
                StoredFrame {
                    time_ms: 0,
                    media_type: "image/jpeg".into(),
                    data: "AAA".into(),
                },
                StoredFrame {
                    time_ms: 1_500,
                    media_type: "image/jpeg".into(),
                    data: "BBB".into(),
                },
            ],
        };
        let parts = video_parts("cape.mp4", Some("C:/data/v.mp4"), &video, true);
        assert_eq!(parts.len(), 5);
        let VideoPart::Text(head) = &parts[0] else {
            panic!("header first")
        };
        assert!(
            head.contains("cape.mp4") && head.contains("0:03") && head.contains("2 stills taken")
        );
        assert!(
            head.contains("at C:/data/v.mp4") && head.contains("read_file"),
            "{head}"
        );
        assert_eq!(parts[3], VideoPart::Text("[cape.mp4 at 0:01.5]".into()));
        assert_eq!(
            parts[4],
            VideoPart::Image {
                media_type: "image/jpeg",
                data: "BBB"
            }
        );
        let blind = video_parts("cape.mp4", None, &video, false);
        assert_eq!(blind.len(), 1);
        assert!(matches!(&blind[0], VideoPart::Text(t) if t.contains("can't see images")));
        assert!(matches!(&blind[0], VideoPart::Text(t) if !t.contains("The file is at")));
        let blind = video_parts("cape.mp4", Some("C:/data/v.mp4"), &video, false);
        assert!(
            matches!(&blind[0], VideoPart::Text(t) if t.contains("The file is at C:/data/v.mp4"))
        );
    }

    #[tokio::test]
    async fn video_stills_come_from_the_sidecar() {
        let dir = std::env::temp_dir().join(format!("oxide-llm-video-{}", std::process::id()));
        tokio::fs::create_dir_all(&dir).await.expect("dir");
        let path = dir.join("v.mp4").to_string_lossy().into_owned();
        let source = MediaSource::Path { path: path.clone() };
        assert_eq!(video_frames_of(&source).await, None);
        let video = VideoFrames {
            duration_ms: 1_000,
            frames: Vec::new(),
        };
        tokio::fs::write(
            video_frames_sidecar(&path),
            serde_json::to_string(&video).expect("serializes"),
        )
        .await
        .expect("writes");
        assert_eq!(video_frames_of(&source).await, Some(video));
        tokio::fs::remove_dir_all(&dir).await.ok();
    }
}
