//! Playtest recordings (Phase 46g): saving, motion, busiest moments, `chrome__frames`, the cap.

use super::*;
use serde_json::json;

/// A 320×180 frame (page 640×360 at half scale) with a white 20×20 box at `x`.
fn frame_jpeg(x: u32) -> Vec<u8> {
    let mut img = RgbImage::from_pixel(320, 180, image::Rgb([20, 30, 40]));
    for dy in 80..100 {
        for dx in x..(x + 20).min(320) {
            img.put_pixel(dx, dy, image::Rgb([255, 255, 255]));
        }
    }
    jpeg(&img).expect("encodes")
}

fn done(frames: u32, watch: &[&str]) -> Done {
    Done {
        clock: Some("stepped".into()),
        fps_asked: 20,
        fps: 20.0,
        longest_gap: 50,
        frames,
        length_ms: 0,
        page: Size { w: 640.0, h: 360.0 },
        dpr: 1.0,
        watch: watch.iter().map(|w| (*w).to_owned()).collect(),
        notes: Vec::new(),
        capped: None,
        around: None,
        size: 0.0,
    }
}

fn reading(v: Value) -> Reading {
    Reading {
        v: Some(v),
        error: None,
    }
}

/// A recording of 20 frames, 50 ms apart: the box stands still, then jumps at frame 11 and
/// stands again; `x` is watched as a number and `screen` as a page point (its middle).
async fn sample(recs: &Recordings, chat: &str) -> Index {
    let mut w = recs.writer(chat, "rec-00000001").await.expect("writer");
    for n in 1..=20u32 {
        let x = if n <= 10 { 40 } else { 200 };
        let page_x = f64::from(x + 10) * 2.0;
        w.add_frame_bytes(
            n,
            (n - 1) * 50,
            frame_jpeg(x),
            vec![
                reading(json!(page_x)),
                reading(json!({"x": page_x, "y": 180.0})),
            ],
        )
        .await
        .expect("saves");
    }
    w.finish(
        Some(done(20, &["box.x", "game.debug.screen(box)"])),
        Vec::new(),
    )
    .await
    .expect("finishes")
}

#[tokio::test]
async fn frames_and_index_are_saved_with_a_motion_score() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    let index = sample(&recs, "chat-1").await;
    assert_eq!(index.frames.len(), 20);
    assert!(!index.partial);
    assert_eq!(index.length_ms, 950);
    assert_eq!((index.frames[0].w, index.frames[0].h), (320, 180));
    assert!((index.scale() - 0.5).abs() < 1e-9);
    // Still frames barely differ; the jump stands out.
    assert_eq!(index.frames[0].motion, 0.0);
    assert!(index.frames[5].motion < 1.0, "{}", index.frames[5].motion);
    assert!(index.frames[10].motion > 3.0, "{}", index.frames[10].motion);
    let path = dir.path().join("chat-1/rec-00000001");
    assert!(path.join("00001.jpg").exists() && path.join("00020.jpg").exists());
    let back: Index = serde_json::from_slice(&std::fs::read(path.join(INDEX_FILE)).expect("index"))
        .expect("json");
    assert_eq!(back, index);
    // The latest is the default; an unknown id says which ones there are.
    assert_eq!(
        recs.load("chat-1", None).await.expect("latest").id,
        "rec-00000001"
    );
    let err = recs.load("chat-1", Some("rec-nope")).await.unwrap_err();
    assert!(
        err.to_string().contains("Its recordings: rec-00000001"),
        "{err}"
    );
    let none = recs.load("chat-2", None).await.unwrap_err();
    assert!(none.to_string().contains("no recordings yet"), "{none}");
    assert!(recs.load("chat-1", Some("../x")).await.is_err());
}

#[test]
fn motion_score_on_known_pictures() {
    assert_eq!(motion_score(&[10, 10, 10, 10], &[10, 10, 10, 10]), 0.0);
    assert_eq!(motion_score(&[0, 0, 0, 0], &[255, 255, 0, 0]), 127.5);
    assert_eq!(motion_score(&[1, 2], &[1]), 0.0);
}

#[tokio::test]
async fn a_recording_missing_frames_is_partial() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    let mut w = recs.writer("c", "rec-1").await.expect("writer");
    w.add_frame_bytes(1, 0, frame_jpeg(10), Vec::new())
        .await
        .expect("saves");
    // The extension took 5, one came.
    let i = w
        .finish(Some(done(5, &[])), Vec::new())
        .await
        .expect("index");
    assert!(i.partial);
    assert!(play_summary(&i).contains("Partial recording: 1 of the 5 frames taken"));
    // No closing message at all (the link went away).
    let mut w = recs.writer("c", "rec-2").await.expect("writer");
    w.add_frame_bytes(1, 0, frame_jpeg(10), Vec::new())
        .await
        .expect("saves");
    let i = w.finish(None, vec!["x".into()]).await.expect("index");
    assert!(i.partial && i.watch == vec!["x".to_owned()]);
    assert!(play_summary(&i).contains("went away during the run"));
}

#[tokio::test]
async fn the_busiest_moments_find_a_planted_change() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    let index = sample(&recs, "c").await;
    let m = busiest_moments(&index, 5);
    assert_eq!(m.len(), 1, "{m:?}");
    assert_eq!((m[0].from_n, m[0].peak_n), (10, 11));
    assert!(m[0].to_n >= 11 && m[0].to_n <= 12, "{m:?}");
    assert_eq!(m[0].from_t, 450);

    // A watched number that changes while the picture doesn't: found by its value.
    let mut quiet = index.clone();
    for f in &mut quiet.frames {
        f.motion = 0.0;
        f.values = vec![reading(json!(if f.n >= 15 { 9.0 } else { 1.0 }))];
    }
    quiet.watch = vec!["player.hp".into()];
    let m = busiest_moments(&quiet, 5);
    assert_eq!(m.len(), 1);
    assert_eq!(
        (m[0].from_n, m[0].peak_n, m[0].why.as_str()),
        (14, 15, "player.hp")
    );
    // Nothing changes: nothing to report.
    for f in &mut quiet.frames {
        f.values.clear();
    }
    assert!(busiest_moments(&quiet, 5).is_empty());
}

#[tokio::test]
async fn the_play_result_text_for_a_recording() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    let index = sample(&recs, "c").await;
    let text = play_summary(&index);
    assert!(
        text.starts_with(
            "Recording rec-00000001: 20 frames, stepped clock, 20 fps, 0.95 s long. Viewport \
             640×360 page pixels; frames are 320×180 recording pixels."
        ),
        "{text}"
    );
    assert!(text.contains("Busiest moments:\n  0.45 s–"), "{text}");
    assert!(text.contains("(frames 10–"), "{text}");
    assert!(text.contains("Ask chrome__frames for the frames you need"));
    let mut live = index.clone();
    live.clock = "live".into();
    live.fps = 14.2;
    live.longest_gap_ms = 210;
    assert!(play_summary(&live).contains(
        "live clock, 14.2 fps real (asked 20; Chrome sends a frame only when the page repaints), \
         longest gap 210 ms"
    ));
}

fn image_size(b: &[u8]) -> (u32, u32) {
    image::load_from_memory(b).expect("picture").dimensions()
}

#[tokio::test]
async fn chrome_frames_picks_by_time_span_every_count_list_and_max() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    sample(&recs, "c").await;
    // A span with every 2nd frame: 0.40–0.70 s holds frames 9–15.
    let out = frames(
        &recs,
        "c",
        &json!({"from_ms": 400, "to_ms": 700, "every": 2}),
    )
    .await
    .expect("frames");
    assert!(
        out.text
            .contains("4 of the 7 frames between 0.40 s and 0.70 s"),
        "{}",
        out.text
    );
    assert!(
        out.text.contains("  1: frame 9 at 0.40 s · box.x = 100"),
        "{}",
        out.text
    );
    assert!(
        out.text.contains("  4: frame 15 at 0.70 s · box.x = 420"),
        "{}",
        out.text
    );
    // Four or fewer: one picture each, full size.
    assert_eq!(out.images.len(), 4);
    assert_eq!(image_size(&out.images[0]), (320, 180));
    // count spreads evenly, first and last included.
    let out = frames(&recs, "c", &json!({"count": 3}))
        .await
        .expect("frames");
    assert!(out.text.contains("frame 1 at 0.00 s") && out.text.contains("frame 20 at 0.95 s"));
    assert!(out.text.contains("frame 10 at") || out.text.contains("frame 11 at"));
    // By number.
    let out = frames(&recs, "c", &json!({"frames": [3, 11]}))
        .await
        .expect("frames");
    assert!(out.text.contains("2 frames asked by number"));
    // More than max: cut to max, and a sheet past four.
    let out = frames(&recs, "c", &json!({})).await.expect("frames");
    assert!(out.text.contains("6 of the 20 frames"), "{}", out.text);
    assert_eq!(out.images.len(), 1, "a contact sheet");
    assert!(out.text.contains("One contact sheet"));
    let out = frames(&recs, "c", &json!({"max": 50}))
        .await
        .expect("frames");
    assert!(out.text.contains("12 of the 20 frames"), "{}", out.text);
    let out = frames(
        &recs,
        "c",
        &json!({"frames": [1, 2, 3, 4, 5, 6, 7], "max": 3, "sheet": false}),
    )
    .await
    .expect("frames");
    assert!(out.text.contains("3 of the 7 frames asked"));
    assert_eq!(out.images.len(), 3);
}

#[tokio::test]
async fn chrome_frames_crops_around_a_point_or_a_watched_point() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    sample(&recs, "c").await;
    // A fixed point: 200 page pixels → 100 recording pixels square.
    let out = frames(
        &recs,
        "c",
        &json!({"frames": [12], "around": [420, 180], "size": 200}),
    )
    .await
    .expect("frames");
    assert_eq!(image_size(&out.images[0]), (100, 100));
    assert!(
        out.text
            .contains("close-ups of 200 page pixels around [420, 180]")
    );
    // The box (page x 420 at frame 12) is in the middle of the close-up.
    let img = image::load_from_memory(&out.images[0])
        .expect("pic")
        .to_rgb8();
    assert!(
        img.get_pixel(50, 50).0[0] > 200,
        "{:?}",
        img.get_pixel(50, 50)
    );
    // A watched point, read per frame: the box stays in the middle as it moves.
    let out = frames(
        &recs,
        "c",
        &json!({"frames": [5, 15], "around": "game.debug.screen(box)", "size": 80, "sheet": false}),
    )
    .await
    .expect("frames");
    for b in &out.images {
        let img = image::load_from_memory(b).expect("pic").to_rgb8();
        assert_eq!(img.dimensions(), (40, 40));
        assert!(
            img.get_pixel(20, 25).0[0] > 200,
            "{:?}",
            img.get_pixel(20, 25)
        );
    }
    // By its number too.
    assert!(
        frames(&recs, "c", &json!({"frames": [5], "around": "#2"}))
            .await
            .is_ok()
    );
    // Clamped at the edges: a point in the corner still gives a full square inside the frame.
    let out = frames(
        &recs,
        "c",
        &json!({"frames": [1], "around": [0, 0], "size": 320}),
    )
    .await
    .expect("frames");
    assert_eq!(image_size(&out.images[0]), (160, 160));
    assert_eq!(
        closeup_rect(
            (630.0, 350.0),
            320.0,
            Size { w: 640.0, h: 360.0 },
            0.5,
            (320, 180)
        ),
        (160, 20, 160, 160)
    );
    // Bigger than the page: never bigger than the frame.
    assert_eq!(
        closeup_rect(
            (320.0, 180.0),
            1200.0,
            Size { w: 640.0, h: 360.0 },
            0.5,
            (320, 180)
        ),
        (70, 0, 180, 180)
    );
}

#[tokio::test]
async fn chrome_frames_errors_say_what_is_wrong() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    sample(&recs, "c").await;
    let e = frames(&recs, "c", &json!({"recording": "rec-zzz"}))
        .await
        .unwrap_err();
    assert!(e.to_string().contains("No recording “rec-zzz”"), "{e}");
    let e = frames(&recs, "c", &json!({"from_ms": 2000, "to_ms": 2100}))
        .await
        .unwrap_err();
    assert_eq!(
        e.to_string(),
        "No frames between 2.00 s and 2.10 s: recording rec-00000001 runs 0.00 s–0.95 s with \
         frames about every 50 ms."
    );
    let e = frames(&recs, "c", &json!({"frames": [99]}))
        .await
        .unwrap_err();
    assert!(
        e.to_string()
            .contains("Frame 99 isn't in recording rec-00000001 (frames 1–20)")
    );
    let e = frames(&recs, "c", &json!({"frames": [3], "around": "box.x"}))
        .await
        .unwrap_err();
    assert!(
        e.to_string()
            .contains("isn't a point at the frames asked (at frame 3 it is 100)"),
        "{e}"
    );
    let e = frames(&recs, "c", &json!({"around": "player.pos"}))
        .await
        .unwrap_err();
    assert!(
        e.to_string()
            .contains("isn't one of this recording's watched values (1: box.x"),
        "{e}"
    );
}

#[tokio::test]
async fn labels_show_the_named_values() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    sample(&recs, "c").await;
    let out = frames(&recs, "c", &json!({"frames": [2], "show": ["#2"]}))
        .await
        .expect("frames");
    assert!(
        out.text
            .contains("frame 2 at 0.05 s · game.debug.screen(box) = {\"x\":100.0,\"y\":180.0}"),
        "{}",
        out.text
    );
    assert!(!out.text.contains("box.x ="));
    let r = Reading {
        v: Some(json!("x".repeat(100))),
        error: None,
    };
    assert_eq!(r.show(40).chars().count(), 40);
    assert_eq!(
        Reading {
            v: None,
            error: Some("boom".into())
        }
        .show(40),
        "error: boom"
    );
    assert_eq!(Reading::default().show(40), "undefined");
    // Zero-padded digits stay text (Phase 46).
    assert_eq!(reading(json!("00110")).number(), None);
    assert_eq!(reading(json!("3.5")).number(), Some(3.5));
}

#[tokio::test]
async fn recordings_go_with_their_chat_and_the_oldest_go_past_the_cap() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    sample(&recs, "chat-a").await;
    assert!(recs.has_any("chat-a").await && recs.has_any_now("chat-a"));
    recs.forget_chat("chat-a").await;
    assert!(!recs.has_any("chat-a").await && !recs.has_any_now("chat-a"));
    assert!(!dir.path().join("chat-a").exists());

    // Three recordings of ~20 frames each; a cap that fits about one and a half.
    let one = {
        let r = Recordings::new(dir.path());
        let i = sample(&r, "chat-b").await;
        i.frames.iter().map(|f| f.bytes).sum::<u64>()
    };
    let recs = Recordings::new(dir.path()).with_cap(one * 3 / 2 + 4_000);
    for (chat, id) in [("chat-c", "rec-2"), ("chat-b", "rec-3")] {
        let mut w = recs.writer(chat, id).await.expect("writer");
        for n in 1..=20 {
            w.add_frame_bytes(n, n * 50, frame_jpeg(n * 5), Vec::new())
                .await
                .expect("saves");
        }
        w.finish(Some(done(20, &[])), Vec::new())
            .await
            .expect("index");
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    let gone = recs.enforce_cap().await;
    assert_eq!(gone, vec!["rec-00000001".to_owned(), "rec-2".to_owned()]);
    let e = recs.load("chat-b", Some("rec-00000001")).await.unwrap_err();
    assert_eq!(e, RecordingError::Deleted("rec-00000001".into()));
    assert!(
        e.to_string()
            .contains("deleted to keep recordings under 1 GB")
    );
    assert!(recs.load("chat-b", Some("rec-3")).await.is_ok());
    // Under the cap: nothing more goes.
    assert!(recs.enforce_cap().await.is_empty());
}

#[tokio::test]
async fn the_player_reads_one_frame_with_its_time_and_values() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    sample(&recs, "c").await;
    let f = recs
        .frame_view("c", "rec-00000001", 12)
        .await
        .expect("frame");
    assert_eq!((f.n, f.count, f.t_ms), (12, 20, 550));
    assert_eq!(f.values[0], "box.x = 420");
    assert!(f.data_url.starts_with("data:image/jpeg;base64,"));
    // Past the end: the last frame.
    assert_eq!(
        recs.frame_view("c", "rec-00000001", 99)
            .await
            .expect("frame")
            .n,
        20
    );
}

#[test]
fn frames_labels_and_stats() {
    assert_eq!(
        frames_label(&json!({"recording": "rec-1", "from_ms": 1200, "to_ms": 1600})).as_deref(),
        Some("1.20 s–1.60 s of rec-1")
    );
    assert_eq!(
        frames_label(&json!({"frames": [3, 4]})).as_deref(),
        Some("frames 3, 4")
    );
    assert_eq!(frame_stats(&[0, 50, 100, 400]), (7.5, 300));
    assert_eq!(spread(&[1, 2, 3, 4, 5, 6, 7, 8, 9], 3), vec![1, 5, 9]);
}

// ---- Phase 46h: close-ups, local motion ----------------------------------------------------------

/// A close-up of 160 page pixels at dpr 1 (160×160 recording pixels): a white 20×20 box with
/// its top left at (bx, by).
fn closeup_jpeg(bx: u32, by: u32) -> Vec<u8> {
    let mut img = RgbImage::from_pixel(160, 160, image::Rgb([20, 30, 40]));
    for y in by..(by + 20).min(160) {
        for x in bx..(bx + 20).min(160) {
            img.put_pixel(x, y, image::Rgb([255, 255, 255]));
        }
    }
    jpeg(&img).expect("encodes")
}

/// A close-up recording of 10 frames: the box moves 10 page pixels right per frame, the clip
/// follows it (centred on the point), and frame 6 couldn't find the point (a full 640×360
/// viewport frame at half scale, as max_side shrinks a full frame).
async fn closeup_sample(recs: &Recordings, chat: &str) -> Index {
    let mut w = recs.writer(chat, "rec-close").await.expect("writer");
    w.set_view(Size { w: 640.0, h: 360.0 }, 1.0);
    w.set_closeup(
        vec!["hero.x".into()],
        Some("game.debug.screen(1, 2)".into()),
        160.0,
    );
    for n in 1..=10u32 {
        let px = 100.0 + f64::from(n) * 10.0;
        if n == 6 {
            w.add_frame_at(
                n,
                (n - 1) * 50,
                &base64::engine::general_purpose::STANDARD.encode(frame_jpeg(40)),
                vec![reading(json!(px))],
                None,
                None,
            )
            .await
            .expect("saves");
            continue;
        }
        let clip = Rect {
            x: px - 80.0,
            y: 100.0,
            width: 160.0,
            height: 160.0,
        };
        // The box sits at the point: the middle of the clip (80 recording pixels in).
        w.add(FrameIn {
            n,
            t: (n - 1) * 50,
            bytes: closeup_jpeg(70, 70),
            values: vec![reading(json!(px))],
            point: Some([px, 180.0]),
            clip: Some(clip),
        })
        .await
        .expect("saves");
    }
    let mut d = done(10, &["hero.x"]);
    d.around = Some("game.debug.screen(1, 2)".into());
    d.size = 160.0;
    w.finish(Some(d), Vec::new()).await.expect("finishes")
}

#[tokio::test]
async fn a_closeup_recording_keeps_points_clips_around_and_size() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    let index = closeup_sample(&recs, "c").await;
    assert_eq!(index.around.as_deref(), Some("game.debug.screen(1, 2)"));
    assert_eq!(index.size, Some(160.0));
    assert_eq!(index.closeups(), 9);
    let f = &index.frames[0];
    assert_eq!(f.point, Some([110.0, 180.0]));
    assert_eq!(
        f.clip,
        Some(Rect {
            x: 30.0,
            y: 100.0,
            width: 160.0,
            height: 160.0
        })
    );
    assert_eq!((f.w, f.h), (160, 160));
    assert!(index.frames[5].clip.is_none() && index.frames[5].point.is_none());
    // The full frame's scale, not the close-ups'.
    assert!((index.scale() - 0.5).abs() < 1e-9);
    // Saved and read back the same.
    let back = recs.load("c", Some("rec-close")).await.expect("loads");
    assert_eq!(back, index);
    // An index from before Phase 46h (no point, clip, around, size) still reads.
    let mut old = serde_json::to_value(&index).expect("json");
    for k in ["around", "size", "motionNear"] {
        old.as_object_mut().expect("object").remove(k);
    }
    for f in old["frames"].as_array_mut().expect("frames") {
        for k in ["point", "clip", "local_motion"] {
            f.as_object_mut().expect("frame").remove(k);
        }
    }
    let old: Index = serde_json::from_value(old).expect("old index reads");
    assert!(old.around.is_none() && old.frames[0].clip.is_none());
    // The play result says what the frames are.
    let text = play_summary(&index);
    assert!(
        text.contains(
            "frames are close-ups of 160×160 page pixels around “game.debug.screen(1, 2)” at the \
             screen's resolution (160×160 recording pixels); 1 of them the full viewport"
        ),
        "{text}"
    );
}

#[test]
fn closeup_settings_come_from_record_or_from_frames_beside_it() {
    let (a, s) = closeup_args(&json!({"record": {"around": "#hero", "size": 200}}));
    assert_eq!((a.as_deref(), s), (Some("#hero"), 200.0));
    let (a, s) = closeup_args(&json!({"record": "{}", "frames": {"around": "#b", "size": 5000}}));
    assert_eq!((a.as_deref(), s), (Some("#b"), 1200.0));
    let (a, s) = closeup_args(&json!({"record": {"fps": 30}}));
    assert_eq!((a, s), (None, 320.0));
}

#[tokio::test]
async fn chrome_frames_on_closeups_crops_inside_the_clip() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    closeup_sample(&recs, "c").await;
    // No around: the close-ups as recorded, sharp (no low-resolution note).
    let out = frames(&recs, "c", &json!({"frames": [1, 2], "sheet": false}))
        .await
        .expect("frames");
    assert_eq!(image_size(&out.images[0]), (160, 160));
    assert!(!out.text.contains("Low resolution"), "{}", out.text);
    // around on a close-up: page → clip pixels. Frame 2's clip starts at x 40; its point
    // (120, 180) is the clip's middle; an 80-page-pixel square is 80 recording pixels.
    let out = frames(
        &recs,
        "c",
        &json!({"frames": [2], "around": [120, 180], "size": 80}),
    )
    .await
    .expect("frames");
    assert_eq!(image_size(&out.images[0]), (80, 80));
    let img = image::load_from_memory(&out.images[0])
        .expect("pic")
        .to_rgb8();
    assert!(img.get_pixel(40, 40).0[0] > 200, "the box in the middle");
    // The recording's own point, by its expression or as "point".
    for name in ["game.debug.screen(1, 2)", "point"] {
        let out = frames(
            &recs,
            "c",
            &json!({"frames": [3, 6], "around": name, "size": 80, "sheet": false}),
        )
        .await
        .expect("frames");
        assert_eq!(image_size(&out.images[0]), (80, 80), "{name}");
        assert!(
            out.text.contains("each close-up's own point"),
            "{}",
            out.text
        );
        // Frame 6 is a full frame without a point: shown whole.
        assert!(
            out.text.contains("1 frame is the full picture"),
            "{}",
            out.text
        );
    }
    // A point outside the clip: the close-up as recorded, with a note.
    let out = frames(&recs, "c", &json!({"frames": [2], "around": [400, 20]}))
        .await
        .expect("frames");
    assert_eq!(image_size(&out.images[0]), (160, 160));
    assert!(
        out.text
            .contains("at 1 frame the point is outside the recorded close-up"),
        "{}",
        out.text
    );
}

#[tokio::test]
async fn small_pictures_get_a_low_resolution_note_at_the_threshold() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    // Full frames at the page's own scale (640×360).
    let mut w = recs.writer("c", "rec-full").await.expect("writer");
    for n in 1..=3u32 {
        w.add_frame_bytes(n, (n - 1) * 50, flicker_jpeg(n, 9), Vec::new())
            .await
            .expect("saves");
    }
    w.finish(Some(done(3, &[])), Vec::new())
        .await
        .expect("finishes");
    // 200 page pixels = 200 recording pixels: no note...
    let out = frames(
        &recs,
        "c",
        &json!({"frames": [3], "around": [320, 180], "size": 200}),
    )
    .await
    .expect("frames");
    assert!(!out.text.contains("Low resolution"), "{}", out.text);
    // ...199: the note.
    let out = frames(
        &recs,
        "c",
        &json!({"frames": [3], "around": [320, 180], "size": 199}),
    )
    .await
    .expect("frames");
    assert!(
        out.text.contains(
            "only 199 recording pixels across, so small details may not be readable. Record \
             again with record.around for sharp close-ups at screen resolution, or a larger \
             max_side."
        ),
        "{}",
        out.text
    );
    // The picture isn't blown up.
    assert_eq!(image_size(&out.images[0]), (199, 199));
}

/// A 640×360 full frame (scale 1): the left half flickers hard (bright on odd frames), and a
/// small 6×6 box near (500, 200) moves only at frame `step`.
fn flicker_jpeg(n: u32, step: u32) -> Vec<u8> {
    let mut img = RgbImage::from_pixel(640, 360, image::Rgb([30, 30, 30]));
    if n % 2 == 1 {
        for y in 0..360 {
            for x in 0..300 {
                img.put_pixel(x, y, image::Rgb([200, 160, 90]));
            }
        }
    }
    let bx = if n >= step { 510 } else { 495 };
    for y in 197..203 {
        for x in bx..bx + 6 {
            img.put_pixel(x, y, image::Rgb([255, 255, 255]));
        }
    }
    jpeg(&img).expect("encodes")
}

#[tokio::test]
async fn local_motion_finds_a_small_change_near_the_point_and_ignores_flicker() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    let mut w = recs.writer("c", "rec-flicker").await.expect("writer");
    w.set_view(Size { w: 640.0, h: 360.0 }, 1.0);
    w.set_closeup(vec!["torch".into(), "screen".into()], None, 120.0);
    for n in 1..=16u32 {
        w.add_frame_bytes(
            n,
            (n - 1) * 50,
            flicker_jpeg(n, 9),
            vec![reading(json!(n)), reading(json!([500.0, 200.0]))],
        )
        .await
        .expect("saves");
    }
    let index = w
        .finish(Some(done(16, &["torch", "screen"])), Vec::new())
        .await
        .expect("finishes");
    // Whole-picture motion is all flicker; near the point only frame 9 changes.
    assert!(index.frames[2].motion > 20.0, "{}", index.frames[2].motion);
    let near = |i: usize| index.frames[i].local_motion.unwrap_or(-1.0);
    assert!(
        near(8) > 0.5 && near(8) > 4.0 * near(2),
        "{} {}",
        near(8),
        near(2)
    );
    assert_eq!(index.motion_near.as_deref(), Some("screen"));
    assert_eq!(motion_kind(&index), MotionKind::Near);
    let m = busiest_moments(&index, 5);
    let motion: Vec<&Moment> = m.iter().filter(|m| m.why == "motion near").collect();
    assert_eq!(motion.len(), 1, "{m:?}");
    assert_eq!(motion[0].peak_n, 9);
    let text = play_summary(&index);
    assert!(
        text.contains("Busiest moments (motion near “screen”):"),
        "{text}"
    );
    assert!(
        text.contains("motion near “screen” is largest, at frame 9"),
        "{text}"
    );
}

#[tokio::test]
async fn evenly_spread_motion_is_named_instead_of_listed() {
    let dir = tempfile::tempdir().expect("tmp");
    let recs = Recordings::new(dir.path());
    let mut w = recs.writer("c", "rec-even").await.expect("writer");
    for n in 1..=12u32 {
        // Flicker everywhere and nothing else: every frame differs about as much.
        w.add_frame_bytes(n, (n - 1) * 50, flicker_jpeg(n, 99), Vec::new())
            .await
            .expect("saves");
    }
    let index = w
        .finish(Some(done(12, &[])), Vec::new())
        .await
        .expect("finishes");
    assert_eq!(motion_kind(&index), MotionKind::Even);
    assert!(busiest_moments(&index, 5).is_empty());
    let text = play_summary(&index);
    assert!(
        text.contains(
            "The whole picture changes about evenly from frame to frame: lights or particles? \
             Watch a point, or record with record.around"
        ),
        "{text}"
    );
    assert!(!text.contains("the picture changes most"), "{text}");
    // The planted jump of the 46g sample still stands out as whole-picture motion.
    let other = sample(&recs, "d").await;
    assert_eq!(motion_kind(&other), MotionKind::Whole);
}
