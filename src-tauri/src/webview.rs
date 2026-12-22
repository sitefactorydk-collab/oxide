//! Settings every one of Oxide's web views shares.

/// Chromium switches for WebView2 (Windows; ignored elsewhere). Setting any replaces wry's
/// own defaults, so those are repeated: no mini menu, no PDF menu, no SmartScreen, sound
/// without a click first.
///
/// Oxide adds `LocalNetworkAccessChecks` (Phase 50). With that check on, a page that didn't
/// come from this computer's own network address (which is how Chromium sees the packaged
/// app's `http://tauri.localhost`) may not open a frame from `127.0.0.1`, and a game in
/// Creative Studio would stay blank. `tauri dev` runs from `http://localhost` and never
/// shows the problem. What Oxide's window may frame stays limited by its policy
/// (`frame-src` in `tauri.conf.json`).
///
/// WebView2 refuses to open windows of one app with different switches, so every window uses
/// this: the main one through `additionalBrowserArgs` in `tauri.conf.json` and
/// `tauri.windows.conf.json` (whose window list replaces the first file's on Windows; a test
/// keeps them the same), the others when they are built.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,LocalNetworkAccessChecks --autoplay-policy=no-user-gesture-required";

/// The origins Oxide's main window can have: the game bridge talks to no other. Windows uses
/// `http://tauri.localhost`, macOS and Linux `tauri://localhost`; debug builds run from
/// Vite's server.
pub fn app_origins() -> Vec<String> {
    let mut origins = vec![
        "http://tauri.localhost".to_owned(),
        "tauri://localhost".to_owned(),
    ];
    if cfg!(debug_assertions) {
        origins.push("http://localhost:1420".to_owned());
    }
    origins
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> serde_json::Value {
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid JSON")
    }

    #[test]
    fn every_window_uses_the_same_browser_switches() {
        // On Windows, `tauri.windows.conf.json`'s list of windows replaces the main file's, so
        // the switches must be in both.
        let on_windows: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.windows.conf.json")).expect("valid JSON");
        for config in [config(), on_windows] {
            let windows = config["app"]["windows"].as_array().expect("windows");
            assert!(!windows.is_empty());
            for w in windows {
                assert_eq!(w["additionalBrowserArgs"], BROWSER_ARGS);
            }
        }
        // Windows built in code.
        for source in [
            include_str!("computer.rs"),
            include_str!("desktop/quick.rs"),
        ] {
            assert_eq!(
                source.matches("WebviewWindowBuilder::new(").count(),
                source
                    .matches(".additional_browser_args(crate::webview::BROWSER_ARGS)")
                    .count()
            );
        }
    }

    #[test]
    fn debug_builds_know_the_dev_servers_origin() {
        let dev = config()["build"]["devUrl"]
            .as_str()
            .expect("a dev address")
            .to_owned();
        assert_eq!(app_origins().contains(&dev), cfg!(debug_assertions));
    }
}
