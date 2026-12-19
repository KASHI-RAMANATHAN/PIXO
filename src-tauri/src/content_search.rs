use rayon::prelude::*;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::{DirEntry, WalkDir};

const MAX_DEPTH: usize = 3;
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_HITS: usize = 4;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentSearchHit {
    pub name: String,
    pub path: String,
    pub folder: String,
    pub ext: String,
    pub line_number: usize,
    pub snippet: String,
    pub match_count: usize,
    pub size_bytes: u64,
}

fn user_home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    return std::env::var_os("USERPROFILE").map(PathBuf::from);
    #[cfg(not(target_os = "windows"))]
    return std::env::var_os("HOME").map(PathBuf::from);
}

fn search_roots() -> Vec<(&'static str, PathBuf)> {
    let Some(home) = user_home_dir() else {
        return Vec::new();
    };
    [
        ("Documents", home.join("Documents")),
        ("Desktop", home.join("Desktop")),
        ("Downloads", home.join("Downloads")),
    ]
    .into_iter()
    .filter(|(_, p)| p.is_dir())
    .collect()
}

fn is_skipped_entry(entry: &DirEntry) -> bool {
    if entry.depth() == 0 {
        return false;
    }
    let name = entry.file_name().to_string_lossy();
    name.starts_with('.') || name.eq_ignore_ascii_case("node_modules")
}

fn is_supported_text_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("txt" | "md" | "py" | "js" | "jsx" | "json" | "csv")
    )
}

fn compact_snippet(line: &str) -> String {
    let trimmed = line.trim();
    if trimmed.chars().count() <= 130 {
        return trimmed.to_string();
    }
    let truncated: String = trimmed.chars().take(127).collect();
    format!("{}...", truncated.trim_end())
}

/// Sub-50ms parallel full-text file search across ~/Documents, ~/Desktop, ~/Downloads
/// using `walkdir` + `rayon` (max depth 3, skipping `node_modules` and files > 2 MB).
#[tauri::command]
pub async fn search_file_contents(keyword: String) -> Result<Vec<ContentSearchHit>, String> {
    let query = keyword.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let query_lower = query.to_lowercase();

    tauri::async_runtime::spawn_blocking(move || {
        let mut candidates: Vec<(String, PathBuf, u64)> = Vec::new();

        for (folder_label, root) in search_roots() {
            let walker = WalkDir::new(&root)
                .max_depth(MAX_DEPTH)
                .follow_links(false)
                .into_iter()
                .filter_entry(|e| !is_skipped_entry(e));

            for entry in walker.flatten() {
                let path = entry.path();
                if !entry.file_type().is_file() || !is_supported_text_ext(path) {
                    continue;
                }
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                let len = meta.len();
                if len == 0 || len > MAX_FILE_BYTES {
                    continue;
                }
                candidates.push((folder_label.to_string(), path.to_path_buf(), len));
            }
        }

        let mut hits: Vec<ContentSearchHit> = candidates
            .into_par_iter()
            .filter_map(|(folder, path, size_bytes)| {
                let bytes = fs::read(&path).ok()?;
                let text = String::from_utf8_lossy(&bytes);
                let mut match_count = 0usize;
                let mut first_line_number = 0usize;
                let mut first_snippet = String::new();

                for (idx, line) in text.lines().enumerate() {
                    if line.to_lowercase().contains(&query_lower) {
                        match_count += 1;
                        if first_line_number == 0 {
                            first_line_number = idx + 1;
                            first_snippet = compact_snippet(line);
                        }
                    }
                }

                if match_count == 0 {
                    return None;
                }

                let name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("file")
                    .to_string();
                let ext = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();

                Some(ContentSearchHit {
                    name,
                    path: path.to_string_lossy().to_string(),
                    folder,
                    ext,
                    line_number: first_line_number,
                    snippet: first_snippet,
                    match_count,
                    size_bytes,
                })
            })
            .collect();

        hits.sort_by(|a, b| {
            b.match_count
                .cmp(&a.match_count)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        hits.truncate(MAX_HITS);
        hits
    })
    .await
    .map_err(|e| format!("Content search failed: {}", e))
}
