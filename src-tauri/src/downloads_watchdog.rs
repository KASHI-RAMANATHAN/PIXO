use notify::event::ModifyKind;
use notify::{recommended_watcher, Event, EventKind, RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadCompletePayload {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub size_bytes: u64,
}

fn downloads_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from);
    #[cfg(not(target_os = "windows"))]
    let home = std::env::var_os("HOME").map(PathBuf::from);

    home.map(|h| h.join("Downloads")).filter(|p| p.is_dir())
}

fn is_temp_download(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if name.is_empty() || name.starts_with('.') {
        return true;
    }
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("crdownload" | "part" | "tmp" | "partial" | "download" | "opdownload")
    )
}

fn should_emit_event(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::Create(_) | EventKind::Modify(ModifyKind::Name(_))
    )
}

/// Watches `~/Downloads` asynchronously for completed downloads (ignoring `.crdownload`/`.part`/`.tmp`)
/// and emits `"download-complete"` to the frontend.
pub fn spawn_downloads_watchdog(app: AppHandle) {
    let Some(dir) = downloads_dir() else {
        return;
    };

    let _ = std::thread::Builder::new()
        .name("deskpet-downloads-watchdog".to_string())
        .spawn(move || {
            let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
            let Ok(mut watcher) = recommended_watcher(tx) else {
                return;
            };
            if watcher.watch(&dir, RecursiveMode::NonRecursive).is_err() {
                return;
            }

            let mut last_path = PathBuf::new();
            let mut last_emitted = Instant::now() - Duration::from_secs(10);

            for res in rx {
                let Ok(event) = res else {
                    continue;
                };
                if !should_emit_event(&event.kind) {
                    continue;
                }

                for path in event.paths {
                    if is_temp_download(&path) {
                        continue;
                    }
                    // Skip duplicate burst events for the same newly-landed file within 3s
                    if path == last_path && last_emitted.elapsed() < Duration::from_secs(3) {
                        continue;
                    }
                    // Wait briefly so OS finishes flushing file handle & size
                    std::thread::sleep(Duration::from_millis(220));
                    let Ok(meta) = fs::symlink_metadata(&path) else {
                        continue;
                    };
                    if meta.file_type().is_symlink() || !meta.is_file() {
                        continue;
                    }

                    let name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("download")
                        .to_string();
                    let ext = path
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();

                    last_path = path.clone();
                    last_emitted = Instant::now();

                    let payload = DownloadCompletePayload {
                        path: path.to_string_lossy().to_string(),
                        name,
                        ext,
                        size_bytes: meta.len(),
                    };
                    let _ = app.emit("download-complete", &payload);
                }
            }
        });
}
