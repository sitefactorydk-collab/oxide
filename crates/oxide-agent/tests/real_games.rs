//! The game templates in a real Chrome (Phase 51): each starts without errors in the console and
//! answers real keys and mouse, served as Oxide serves games.
//!
//! Ignored by default. Needs Chrome and Python with Playwright:
//!
//! ```text
//! OXIDE_TEST_CHROME=/usr/bin/google-chrome cargo test -p oxide-agent --test real_games -- --ignored --nocapture
//! ```

use std::path::Path;

use oxide_agent::Games;
use oxide_agent::preview::Previews;
use oxide_core::{CreateGame, GameTemplate};
use oxide_store::Store;

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs Chrome and Python Playwright"]
async fn every_template_starts_clean_and_answers_input() {
    let tmp = tempfile::tempdir().expect("tmp");
    let store = Store::open_in_memory().await.expect("store");
    let previews = Previews::new(&[], false, Vec::new());
    let games = Games::new(store, previews, tmp.path().join("oxide"));
    let chrome = std::env::var("OXIDE_TEST_CHROME").unwrap_or_else(|_| "google-chrome".into());
    let python = std::env::var("OXIDE_TEST_PYTHON").unwrap_or_else(|_| "python3".into());
    let driver = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/drive_games.py");
    for template in GameTemplate::ALL {
        let place = tmp.path().join(template.as_str());
        std::fs::create_dir_all(&place).expect("folder");
        let game = games
            .create(CreateGame {
                title: format!("Try {}", template.as_str()),
                place: place.to_string_lossy().into_owned(),
                template,
            })
            .await
            .expect("creates");
        let session = games.play(&game.id).await.expect("plays");
        let out = tokio::process::Command::new(&python)
            .arg(&driver)
            .args([&chrome, template.as_str(), &session.url])
            .output()
            .await
            .expect("runs the driver");
        println!("{}", String::from_utf8_lossy(&out.stdout));
        assert!(
            out.status.success(),
            "{}: {}",
            template.as_str(),
            String::from_utf8_lossy(&out.stderr)
        );
    }
}
