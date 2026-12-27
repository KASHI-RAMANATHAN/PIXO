use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

mod active_window;
pub mod content_search;
pub mod downloads_watchdog;
pub mod eyedropper;
mod pet_tools;
pub mod finder;
pub mod vitals_engine;
pub mod window_manager;

const MAX_SEARCH_DEPTH: usize = 3;
const SECONDARY_DRIVE_DEPTH: usize = 4;
const EXPLICIT_DRIVE_DEPTH: usize = 5;
const MAX_RESULTS: usize = 4;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchResult {
    pub name: String,
    pub path: String,
    pub folder: String,
    pub ext: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

fn user_home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    return std::env::var_os("USERPROFILE").map(PathBuf::from);
    #[cfg(not(target_os = "windows"))]
    return std::env::var_os("HOME").map(PathBuf::from);
}

fn search_roots() -> Vec<(String, PathBuf)> {
    let Some(home) = user_home_dir() else {
        return Vec::new();
    };
    let candidates = [
        ("Downloads", home.join("Downloads")),
        ("Desktop", home.join("Desktop")),
        ("Documents", home.join("Documents")),
    ];
    candidates
        .into_iter()
        .filter(|(_, p)| p.is_dir())
        .map(|(label, path)| (label.to_string(), path))
        .collect()
}

fn should_skip_dir_name(name: &str) -> bool {
    if name.starts_with('.') {
        return true;
    }
    matches!(
        name.to_ascii_lowercase().as_str(),
        "node_modules"
            | ".git"
            | "windows"
            | "program files"
            | "program files (x86)"
            | "$recycle.bin"
            | "system volume information"
            | "recovery"
            | "perflogs"
    )
}

#[cfg(target_os = "windows")]
fn secondary_drive_roots() -> Vec<(String, PathBuf)> {
    let home_drive = user_home_dir()
        .and_then(|h| h.to_string_lossy().chars().next())
        .map(|c| c.to_ascii_uppercase());
    let mut roots = Vec::new();
    for letter in b'D'..=b'Z' {
        let ch = letter as char;
        if Some(ch) == home_drive {
            continue;
        }
        let root = PathBuf::from(format!("{}:\\", ch));
        if root.is_dir() {
            roots.push((format!("{}:", ch), root));
        }
    }
    roots
}

/// Extracts an explicit drive/volume mention (e.g. "in D", "D:", "New Volume D")
/// from the query and returns the remaining clean filename query.
fn parse_drive_query(query_lower: &str) -> (Option<char>, String) {
    let tokens: Vec<&str> = query_lower.split_whitespace().collect();
    let mut drive: Option<char> = None;
    let mut remove: Vec<usize> = Vec::new();

    // Pattern 1: "d:" / "d:\" / "d:/"
    for (i, tok) in tokens.iter().enumerate() {
        let t = tok.trim_matches(|c: char| matches!(c, '"' | '\'' | ',' | '.' | '(' | ')'));
        if t.len() >= 2 && t.chars().nth(1) == Some(':') {
            if let Some(ch) = t.chars().next() {
                if ch.is_ascii_alphabetic() {
                    drive = Some(ch.to_ascii_uppercase());
                    remove.push(i);
                    break;
                }
            }
        }
    }

    // Pattern 2: single drive letter after in/on/drive/volume/from/inside
    if drive.is_none() {
        for i in 0..tokens.len() {
            let t = tokens[i].trim_matches(|c: char| matches!(c, ':' | ',' | '.' | '"' | '\''));
            if t.len() == 1 {
                let ch = t.chars().next().unwrap();
                if ch.is_ascii_alphabetic() {
                    let prev = if i > 0 {
                        tokens[i - 1].trim_matches(|c: char| matches!(c, ',' | '.'))
                    } else {
                        ""
                    };
                    if matches!(prev, "in" | "on" | "drive" | "volume" | "from" | "inside") {
                        drive = Some(ch.to_ascii_uppercase());
                        remove.push(i);
                        if matches!(prev, "drive" | "volume") {
                            remove.push(i - 1);
                            if prev == "volume" && i >= 2 && tokens[i - 2] == "new" {
                                remove.push(i - 2);
                            }
                        }
                        break;
                    }
                }
            }
        }
    }

    if drive.is_none() {
        return (None, query_lower.to_string());
    }

    let cleaned = tokens
        .iter()
        .enumerate()
        .filter(|(i, _)| !remove.contains(i))
        .map(|(_, t)| *t)
        .collect::<Vec<_>>()
        .join(" ");
    (drive, cleaned)
}

fn normalize_match_name(raw: &str) -> String {
    raw.to_lowercase()
        .chars()
        .map(|c| if c == '_' || c == '-' || c.is_whitespace() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn compact_match_name(raw: &str) -> String {
    normalize_match_name(raw).replace(' ', "")
}

fn match_score(file_name_lower: &str, query_lower: &str) -> Option<u8> {
    let cand_norm = normalize_match_name(file_name_lower);
    let query_norm = normalize_match_name(query_lower);
    let cand_compact = compact_match_name(file_name_lower);
    let query_compact = compact_match_name(query_lower);

    if query_norm.is_empty() && query_compact.is_empty() {
        return Some(1);
    }
    if cand_norm == query_norm
        || (!query_compact.is_empty() && cand_compact == query_compact)
    {
        return Some(4);
    }
    if (!query_norm.is_empty() && cand_norm.starts_with(&query_norm))
        || (!query_compact.is_empty() && cand_compact.starts_with(&query_compact))
    {
        return Some(3);
    }
    let stem = Path::new(file_name_lower)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name_lower);
    let stem_norm = normalize_match_name(stem);
    let stem_compact = compact_match_name(stem);
    if stem_norm == query_norm
        || (!query_compact.is_empty() && stem_compact == query_compact)
        || (!query_norm.is_empty() && stem_norm.starts_with(&query_norm))
        || (!query_compact.is_empty() && stem_compact.starts_with(&query_compact))
    {
        return Some(3);
    }
    if (!query_norm.is_empty() && cand_norm.contains(&query_norm))
        || (!query_compact.is_empty() && cand_compact.contains(&query_compact))
    {
        return Some(2);
    }
    // Multi-token AND match so "budget pdf" finds "Q4_Budget_Summary.pdf"
    let tokens: Vec<&str> = query_norm.split_whitespace().collect();
    if tokens.len() > 1 && tokens.iter().all(|t| cand_norm.contains(t) || cand_compact.contains(t)) {
        return Some(1);
    }
    None
}

fn walk_dir_limited(
    dir: &Path,
    folder_label: &str,
    depth: usize,
    max_depth: usize,
    query_lower: &str,
    scored: &mut Vec<(u8, u64, FileSearchResult)>,
) {
    if depth > max_depth {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        // Skip symlinks to prevent traversal loops or escaping allowed roots
        if meta.file_type().is_symlink() {
            continue;
        }
        let Some(name_os) = path.file_name() else {
            continue;
        };
        let name = name_os.to_string_lossy().to_string();

        if meta.is_dir() {
            let skip = should_skip_dir_name(&name);
            if !skip && !name.starts_with('.') {
                let name_lower = name.to_lowercase();
                if let Some(score) = match_score(&name_lower, query_lower) {
                    let modified_ms = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);
                    scored.push((
                        score,
                        modified_ms,
                        FileSearchResult {
                            name: name.clone(),
                            path: path.to_string_lossy().to_string(),
                            folder: folder_label.to_string(),
                            ext: String::new(),
                            size_bytes: 0,
                            modified_ms,
                        },
                    ));
                }
            }
            if depth < max_depth && !skip {
                walk_dir_limited(&path, folder_label, depth + 1, max_depth, query_lower, scored);
            }
            continue;
        }

        if !meta.is_file() || name.starts_with('.') {
            continue;
        }

        let name_lower = name.to_lowercase();
        if let Some(score) = match_score(&name_lower, query_lower) {
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();

            scored.push((
                score,
                modified_ms,
                FileSearchResult {
                    name,
                    path: path.to_string_lossy().to_string(),
                    folder: folder_label.to_string(),
                    ext,
                    size_bytes: meta.len(),
                    modified_ms,
                },
            ));
        }
    }
}

/// Fast local filename search across ~/Downloads, ~/Desktop, and ~/Documents
/// (max depth 3, skipping hidden entries, symlinks, and node_modules).
/// Returns the top 4 matches sorted by relevance and most-recently-modified.
pub fn search_user_files(query: String) -> Vec<FileSearchResult> {
    let raw_lower = query.trim().to_lowercase();
    if raw_lower.is_empty() || raw_lower.len() > 160 {
        return Vec::new();
    }

    let (drive_opt, clean_query) = parse_drive_query(&raw_lower);
    let query_lower = clean_query.trim().to_string();

    let mut scored: Vec<(u8, u64, FileSearchResult)> = Vec::new();
    if let Some(letter) = drive_opt {
        #[cfg(target_os = "windows")]
        {
            let root = PathBuf::from(format!("{}:\\", letter));
            if root.is_dir() {
                walk_dir_limited(
                    &root,
                    &format!("{}:", letter),
                    1,
                    EXPLICIT_DRIVE_DEPTH,
                    &query_lower,
                    &mut scored,
                );
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = letter;
        }
    } else {
        for (label, root) in search_roots() {
            walk_dir_limited(&root, &label, 1, MAX_SEARCH_DEPTH, &query_lower, &mut scored);
        }
        #[cfg(target_os = "windows")]
        for (label, root) in secondary_drive_roots() {
            walk_dir_limited(&root, &label, 1, SECONDARY_DRIVE_DEPTH, &query_lower, &mut scored);
        }
    }

    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.cmp(&a.1))
            .then_with(|| a.2.name.to_lowercase().cmp(&b.2.name.to_lowercase()))
    });

    scored
        .into_iter()
        .take(MAX_RESULTS)
        .map(|(_, _, item)| item)
        .collect()
}

fn validate_allowed_user_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid path.".to_string());
    }
    let target = PathBuf::from(trimmed);
    let canon_target = fs::canonicalize(&target).map_err(|_| "File not found.".to_string())?;

    let in_user_folders = search_roots().into_iter().any(|(_, root)| {
        fs::canonicalize(&root)
            .map(|canon_root| canon_target.starts_with(&canon_root))
            .unwrap_or(false)
    });

    #[cfg(target_os = "windows")]
    let on_user_drive = {
        let text = canon_target.to_string_lossy().to_lowercase();
        let bytes = text.as_bytes();
        let has_drive_prefix = bytes.len() >= 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && (bytes[2] == b'\\' || bytes[2] == b'/');
        let in_system_dir = text.split(['\\', '/']).any(|seg| {
            matches!(
                seg,
                "windows"
                    | "program files"
                    | "program files (x86)"
                    | "$recycle.bin"
                    | "system volume information"
            )
        });
        has_drive_prefix && !in_system_dir
    };
    #[cfg(not(target_os = "windows"))]
    let on_user_drive = false;

    if !in_user_folders && !on_user_drive {
        return Err("Access restricted to user folders and local drives.".to_string());
    }
    Ok(canon_target)
}

/// Safe fallback opener command when tauri-plugin-opener is unavailable.
pub fn open_local_path(path: String) -> Result<(), String> {
    let safe_path = validate_allowed_user_path(&path)?;
    #[cfg(target_os = "macos")]
    Command::new("open")
        .arg(&safe_path)
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &safe_path.to_string_lossy()])
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    Command::new("xdg-open")
        .arg(&safe_path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Safe fallback reveal-in-folder command when tauri-plugin-opener is unavailable.
pub fn reveal_local_path(path: String) -> Result<(), String> {
    let safe_path = validate_allowed_user_path(&path)?;
    #[cfg(target_os = "macos")]
    Command::new("open")
        .args(["-R", &safe_path.to_string_lossy()])
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    Command::new("explorer")
        .arg(format!("/select,{}", safe_path.to_string_lossy()))
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    {
        let parent = safe_path.parent().unwrap_or(&safe_path);
        Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn default_projects_root() -> Result<PathBuf, String> {
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let desktop = home.join("Desktop");
    let base = if desktop.is_dir() { desktop } else { home };
    Ok(base.join("DeskPet-Projects"))
}

fn allowed_workspace_roots() -> Vec<PathBuf> {
    let Some(home) = user_home_dir() else {
        return Vec::new();
    };
    vec![
        home.join("Desktop"),
        home.join("Documents"),
        home.join("Downloads"),
        home.join("Projects"),
        home.join("Desktop").join("DeskPet-Projects"),
    ]
}

fn has_parent_traversal(path: &Path) -> bool {
    path.components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
}

fn resolve_safe_write_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid file path.".to_string());
    }

    let candidate = if trimmed.starts_with("~/") || trimmed.starts_with("~\\") {
        let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
        home.join(&trimmed[2..])
    } else {
        let p = PathBuf::from(trimmed);
        if p.is_absolute() {
            p
        } else {
            default_projects_root()?.join(p)
        }
    };

    if has_parent_traversal(&candidate) {
        return Err("Parent directory traversal ('..') is not allowed.".to_string());
    }

    let roots = allowed_workspace_roots();
    let in_allowed_root = roots.iter().any(|root| candidate.starts_with(root));
    if !in_allowed_root {
        return Err("Writing is restricted to Desktop, Documents, Downloads, or Projects.".to_string());
    }

    // Verify the closest existing ancestor stays strictly inside an allowed workspace root
    let mut ancestor = candidate.as_path();
    while !ancestor.exists() {
        let Some(parent) = ancestor.parent() else {
            break;
        };
        ancestor = parent;
    }
    if ancestor.exists() {
        let canon_ancestor =
            fs::canonicalize(ancestor).map_err(|_| "Could not verify target folder.".to_string())?;
        let canon_ok = roots.iter().any(|root| {
            fs::canonicalize(root)
                .map(|cr| canon_ancestor.starts_with(&cr))
                .unwrap_or_else(|_| canon_ancestor.starts_with(root))
        });
        if !canon_ok {
            return Err("Target path resolves outside allowed workspace folders.".to_string());
        }
    }

    Ok(candidate)
}

pub fn get_default_projects_dir() -> String {
    default_projects_root()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| "~/Desktop/DeskPet-Projects".to_string())
}

/// Opens a project folder in VS Code and optionally focuses a file with `code -r`.
pub fn open_in_vscode(folder_path: String, file_path: Option<String>) -> Result<String, String> {
    let safe_folder = resolve_safe_write_path(&folder_path)?;
    fs::create_dir_all(&safe_folder).map_err(|e| format!("Could not create folder: {}", e))?;

    let spawn_code = |args: &[String]| -> Result<(), String> {
        #[cfg(target_os = "windows")]
        {
            if Command::new("code.cmd").args(args).spawn().is_ok() {
                return Ok(());
            }
        }
        Command::new("code")
            .args(args)
            .spawn()
            .map(|_| ())
            .map_err(|_| "VS Code CLI ('code') not found in PATH.".to_string())
    };

    let folder_str = safe_folder.to_string_lossy().to_string();
    spawn_code(&[folder_str.clone()])?;

    if let Some(fp) = file_path {
        let trimmed_fp = fp.trim();
        if !trimmed_fp.is_empty() {
            let safe_file = resolve_safe_write_path(trimmed_fp)?;
            let _ = spawn_code(&["-r".to_string(), safe_file.to_string_lossy().to_string()]);
        }
    }

    Ok(folder_str)
}

/// Creates parent directories if missing and writes or appends a UTF-8 code chunk to disk.
pub fn stream_write_file(file_path: String, content: String, append: bool) -> Result<usize, String> {
    use std::io::Write;

    let safe_path = resolve_safe_write_path(&file_path)?;
    if let Some(parent) = safe_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create parent directory: {}", e))?;
    }

    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(append)
        .truncate(!append)
        .open(&safe_path)
        .map_err(|e| format!("Could not open file: {}", e))?;

    let bytes = content.as_bytes();
    file.write_all(bytes)
        .map_err(|e| format!("Could not write file: {}", e))?;
    file.flush()
        .map_err(|e| format!("Could not flush file: {}", e))?;

    Ok(bytes.len())
}

fn sanitize_note_filename(raw: &str) -> String {
    let trimmed = raw.trim();
    let without_ext = trimmed
        .strip_suffix(".txt")
        .or_else(|| trimmed.strip_suffix(".TXT"))
        .or_else(|| trimmed.strip_suffix(".md"))
        .unwrap_or(trimmed);

    let mut slug = String::new();
    let mut last_dash = false;
    for ch in without_ext.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            slug.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash && !slug.is_empty() {
            slug.push('-');
            last_dash = true;
        }
        if slug.len() >= 56 {
            break;
        }
    }
    let cleaned = slug.trim_matches(|c| c == '-' || c == '_').to_string();
    if cleaned.is_empty() {
        "deskpet-note".to_string()
    } else {
        cleaned
    }
}

/// Saves generated plain text into `~/Desktop/DeskPet-Notes/<filename>.txt` and launches
/// the OS native text editor (Notepad on Windows, TextEdit on macOS).
pub fn open_text_in_editor(
    filename: String,
    content: String,
    overwrite: Option<bool>,
) -> Result<String, String> {
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let notes_dir = home.join("Desktop").join("DeskPet-Notes");
    fs::create_dir_all(&notes_dir)
        .map_err(|e| format!("Could not create DeskPet-Notes folder: {}", e))?;

    let safe_stem = sanitize_note_filename(&filename);
    let safe_path = notes_dir.join(format!("{}.txt", safe_stem));
    if has_parent_traversal(&safe_path) || !safe_path.starts_with(&notes_dir) {
        return Err("Invalid note path.".to_string());
    }
    if safe_path.exists() && !overwrite.unwrap_or(false) {
        return Err(format!("OVERWRITE_CONFIRM:{}", safe_path.to_string_lossy()));
    }

    fs::write(&safe_path, content.as_bytes())
        .map_err(|e| format!("Could not save note file: {}", e))?;

    #[cfg(target_os = "windows")]
    {
        Command::new("notepad.exe")
            .arg(&safe_path)
            .spawn()
            .map_err(|e| {
                format!(
                    "EDITOR_OPEN_FAILED:{}:Could not launch Notepad: {}",
                    safe_path.to_string_lossy(),
                    e
                )
            })?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-a", "TextEdit"])
            .arg(&safe_path)
            .spawn()
            .map_err(|e| {
                format!(
                    "EDITOR_OPEN_FAILED:{}:Could not launch TextEdit: {}",
                    safe_path.to_string_lossy(),
                    e
                )
            })?;
    }

    #[cfg(target_os = "linux")]
    {
        if let Err(e) = Command::new("xdg-open").arg(&safe_path).spawn() {
            if let Err(e2) = Command::new("gedit").arg(&safe_path).spawn() {
                return Err(format!(
                    "EDITOR_OPEN_FAILED:{}:Could not launch editor ({}; {})",
                    safe_path.to_string_lossy(),
                    e,
                    e2
                ));
            }
        }
    }

    Ok(safe_path.to_string_lossy().to_string())
}

const MAX_SCREEN_TEXT_CHARS: usize = 12000;
const MIN_CLIPBOARD_CHARS: usize = 40;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveScreenText {
    pub text: String,
    pub source: String,
    pub window_title: String,
    pub app_name: String,
    pub truncated: bool,
    pub is_multi_page_pdf: bool,
}

fn normalize_plain_text(raw: &str, max_chars: usize) -> (String, bool) {
    let mut lines: Vec<String> = Vec::new();
    let mut last_blank = false;
    for raw_line in raw.lines() {
        let collapsed: String = raw_line.split_whitespace().collect::<Vec<_>>().join(" ");
        if collapsed.is_empty() {
            if !last_blank && !lines.is_empty() {
                lines.push(String::new());
                last_blank = true;
            }
        } else {
            lines.push(collapsed);
            last_blank = false;
        }
    }
    let joined = lines.join("\n").trim().to_string();
    let total_chars = joined.chars().count();
    if total_chars > max_chars {
        let capped: String = joined.chars().take(max_chars).collect();
        (capped.trim_end().to_string(), true)
    } else {
        (joined, false)
    }
}

fn read_clipboard_plain() -> String {
    #[cfg(target_os = "macos")]
    {
        return Command::new("pbpaste")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
    }
    #[cfg(target_os = "windows")]
    {
        return Command::new("powershell")
            .args(["-NoProfile", "-Command", "Get-Clipboard -Raw"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(out) = Command::new("xclip").args(["-o", "-selection", "clipboard"]).output() {
            if out.status.success() {
                return String::from_utf8_lossy(&out.stdout).to_string();
            }
        }
        return Command::new("wl-paste")
            .arg("-n")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    String::new()
}

fn read_foreground_window_meta() -> (String, String) {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
tell application "System Events"
  set frontApp to first application process whose frontmost is true
  set appName to name of frontApp
  set winTitle to ""
  try
    set winTitle to name of front window of frontApp
  end try
  return appName & linefeed & winTitle
end tell
"#;
        if let Ok(out) = Command::new("osascript").arg("-e").arg(script).output() {
            if out.status.success() {
                let txt = String::from_utf8_lossy(&out.stdout);
                let mut lines = txt.lines();
                let app = lines.next().unwrap_or("").trim().to_string();
                let title = lines.next().unwrap_or("").trim().to_string();
                return (app, title);
            }
        }
        return (String::new(), String::new());
    }
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW};
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return (String::new(), String::new());
            }
            let mut buf = [0u16; 512];
            let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            let title = if len > 0 {
                OsString::from_wide(&buf[..len as usize]).to_string_lossy().to_string()
            } else {
                String::new()
            };
            return (String::new(), title);
        }
    }
    #[cfg(target_os = "linux")]
    {
        let title = Command::new("xdotool")
            .args(["getactivewindow", "getwindowname"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .unwrap_or_default();
        return (String::new(), title);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    (String::new(), String::new())
}

fn find_document_from_title(window_title: &str) -> Option<PathBuf> {
    let lower = window_title.to_lowercase();
    let exts = [".pdf", ".txt", ".md"];
    for ext in exts {
        if let Some(idx) = lower.find(ext) {
            let end = idx + ext.len();
            let prefix = &window_title[..end];
            // Extract filename or path token ending in ext
            let token = prefix
                .rsplit(|c: char| matches!(c, '|' | '\n' | '\r' | '"' | '\'' | '(' | '['))
                .next()
                .unwrap_or(prefix)
                .trim();

            let candidate = PathBuf::from(token);
            if candidate.is_file() {
                if let Ok(canon) = validate_allowed_user_path(&candidate.to_string_lossy()) {
                    return Some(canon);
                }
            }

            if let Some(fname) = Path::new(token)
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
            {
                let hits = search_user_files(fname.to_string());
                if let Some(first) = hits.into_iter().next() {
                    if let Ok(canon) = validate_allowed_user_path(&first.path) {
                        return Some(canon);
                    }
                }
            }
        }
    }
    None
}

fn extract_pdf_plain_text(path: &Path) -> (String, bool) {
    let raw_bytes = fs::read(path).unwrap_or_default();
    let slice = if raw_bytes.len() > 2 * 1024 * 1024 {
        &raw_bytes[..2 * 1024 * 1024]
    } else {
        &raw_bytes[..]
    };
    let lossy = String::from_utf8_lossy(slice);
    let page_count = lossy.matches("/Type /Page").count().saturating_sub(lossy.matches("/Type /Pages").count());
    let is_multi = page_count > 1;

    // Prefer native pdftotext CLI when installed (handles compressed streams cleanly)
    if let Ok(out) = Command::new("pdftotext").args(["-q", "-nopgbrk"]).arg(path).arg("-").output() {
        if out.status.success() {
            let txt = String::from_utf8_lossy(&out.stdout).to_string();
            if !txt.trim().is_empty() {
                return (txt, is_multi);
            }
        }
    }

    // Pure-Rust lightweight PDF parenthesized literal extractor fallback
    let mut extracted = String::new();
    let mut in_paren = false;
    let mut escaped = false;
    let mut current = String::new();
    for ch in lossy.chars() {
        if in_paren {
            if escaped {
                match ch {
                    'n' => current.push('\n'),
                    'r' => current.push(' '),
                    't' => current.push(' '),
                    _ => current.push(ch),
                }
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == ')' {
                in_paren = false;
                let cleaned = current.trim();
                if cleaned.len() >= 2 && cleaned.chars().any(|c| c.is_alphanumeric()) {
                    extracted.push_str(cleaned);
                    extracted.push(' ');
                }
                current.clear();
            } else if ch.is_ascii() && !ch.is_control() {
                current.push(ch);
            }
        } else if ch == '(' {
            in_paren = true;
            current.clear();
        }
    }
    (extracted, is_multi)
}

/// Strips WordprocessingML tags from `.docx` `word/document.xml` into plain text.
fn strip_docx_xml(xml: &str) -> String {
    let with_breaks = xml
        .replace("</w:p>", "\n")
        .replace("<w:br/>", "\n")
        .replace("<w:tab/>", " ");
    let mut out = String::with_capacity(with_breaks.len());
    let mut in_tag = false;
    for ch in with_breaks.chars() {
        if ch == '<' {
            in_tag = true;
        } else if ch == '>' {
            in_tag = false;
        } else if !in_tag {
            out.push(ch);
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

fn extract_docx_plain_text(path: &Path) -> String {
    // Try `unzip -p` first, then Windows/macOS `tar -xOf` (bsdtar handles zip).
    let attempts: [( &str, Vec<&str> ); 2] = [
        ("unzip", vec!["-p"]),
        ("tar", vec!["-xOf"]),
    ];
    for (cmd, args) in attempts {
        let mut command = Command::new(cmd);
        command.args(&args).arg(path).arg("word/document.xml");
        if let Ok(out) = command.output() {
            if out.status.success() {
                let xml = String::from_utf8_lossy(&out.stdout);
                let text = strip_docx_xml(&xml);
                if !text.trim().is_empty() {
                    return text;
                }
            }
        }
    }
    String::new()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailedDocumentResult {
    pub text: String,
    pub encoding: String,
    pub lossy: bool,
    pub is_multi_page_pdf: bool,
    pub truncated: bool,
}

/// Reads plain text plus encoding/truncation metadata from a local `.pdf`, `.docx`, `.txt`, or `.md` file.
pub fn read_local_document_detailed(path: String) -> Result<DetailedDocumentResult, String> {
    let safe_path = validate_allowed_user_path(&path)?;
    if !safe_path.is_file() {
        return Err("File not found.".to_string());
    }
    let ext = safe_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let (raw, is_multi_page_pdf, lossy, byte_truncated) = match ext.as_str() {
        "pdf" => {
            let (text, multi) = extract_pdf_plain_text(&safe_path);
            (text, multi, false, false)
        }
        "docx" => (extract_docx_plain_text(&safe_path), false, false, false),
        "txt" | "md" | "markdown" => {
            let bytes = fs::read(&safe_path).map_err(|e| format!("Could not read file: {}", e))?;
            let byte_trunc = bytes.len() > 512 * 1024;
            let capped = if byte_trunc {
                &bytes[..512 * 1024]
            } else {
                &bytes[..]
            };
            let is_lossy = std::str::from_utf8(capped).is_err();
            (
                String::from_utf8_lossy(capped).to_string(),
                false,
                is_lossy,
                byte_trunc,
            )
        }
        _ => return Err("Only .pdf, .docx, .txt, and .md files can be read.".to_string()),
    };
    let (normalized, norm_truncated) = normalize_plain_text(&raw, MAX_SCREEN_TEXT_CHARS);
    if normalized.is_empty() {
        return Err("Could not extract text from this file.".to_string());
    }
    Ok(DetailedDocumentResult {
        text: normalized,
        encoding: if lossy {
            "UTF-8 (lossy)".to_string()
        } else {
            "UTF-8".to_string()
        },
        lossy,
        is_multi_page_pdf,
        truncated: byte_truncated || norm_truncated,
    })
}

/// Reads plain text from a local `.pdf`, `.docx`, `.txt`, or `.md` file
/// (used by compound commands such as `find X and summarize it`).
pub fn read_local_document(path: String) -> Result<String, String> {
    read_local_document_detailed(path).map(|d| d.text)
}

fn read_accessibility_text_os() -> String {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
tell application "System Events"
  set frontApp to first application process whose frontmost is true
  set collected to {}
  try
    set win to front window of frontApp
    set elems to entire contents of win
    set lim to 140
    if (count of elems) < lim then set lim to (count of elems)
    repeat with i from 1 to lim
      set el to item i of elems
      try
        set sr to subrole of el
        if sr is not "AXSecureTextField" then
          set val to value of el
          if val is not missing value and class of val is text and (length of val) > 2 then
            set end of collected to val
          else
            set ttl to title of el
            if ttl is not missing value and class of ttl is text and (length of ttl) > 2 then
              set end of collected to ttl
            end if
          end if
        end if
      end try
    end repeat
  end try
  set AppleScript's text item delimiters to linefeed
  return collected as text
end tell
"#;
        if let Ok(out) = Command::new("osascript").arg("-e").arg(script).output() {
            if out.status.success() {
                return String::from_utf8_lossy(&out.stdout).to_string();
            }
        }
        return String::new();
    }
    #[cfg(target_os = "windows")]
    {
        let ps = r#"
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::FocusedElement
if (-not $root) { exit 0 }
$cond = [System.Windows.Automation.Condition]::TrueCondition
$items = $root.FindAll([System.Windows.Automation.TreeScope]::Subtree, $cond)
$out = New-Object System.Collections.Generic.List[string]
$count = [Math]::Min($items.Count, 120)
for ($i = 0; $i -lt $count; $i++) {
  $el = $items.Item($i)
  if ($el.Current.IsPassword) { continue }
  $name = $el.Current.Name
  if ($name -and $name.Length -gt 2) { $out.Add($name) }
}
$out -join "`n"
"#;
        if let Ok(out) = Command::new("powershell").args(["-NoProfile", "-Command", ps]).output() {
            if out.status.success() {
                return String::from_utf8_lossy(&out.stdout).to_string();
            }
        }
        return String::new();
    }
    #[cfg(target_os = "linux")]
    {
        return Command::new("xclip")
            .args(["-o", "-selection", "primary"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    String::new()
}

/// Reads plain text from the user's active screen with zero screenshot uploads:
/// 1) Returns clipboard selection if >40 chars.
/// 2) Otherwise extracts text from a local .pdf/.txt/.md referenced in the active window title,
///    or reads visible foreground accessibility text (skipping password fields).
/// 3) Normalizes whitespace and caps output at 6,000 characters.
// === NEW MODULE 5: Write to Notepad ===

/// Writes content to %USERPROFILE%\Desktop\<filename>.txt (defaulting to pixo_note.txt),
/// launches notepad.exe on the file, and returns the file path.
pub fn write_to_notepad(filename: Option<String>, content: String) -> Result<String, String> {
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let desktop = home.join("Desktop");
    let notes_dir = desktop.join("PIXO_Notes");
    fs::create_dir_all(&notes_dir)
        .map_err(|e| format!("Could not create PIXO_Notes folder: {}", e))?;

    let safe_filename = match filename {
        Some(ref f) if !f.trim().is_empty() => {
            let trimmed = f.trim();
            let without_ext = trimmed
                .strip_suffix(".txt")
                .or_else(|| trimmed.strip_suffix(".TXT"))
                .unwrap_or(trimmed);
            if without_ext.chars().any(|c| c.is_control()) {
                return Err("Invalid filename.".to_string());
            }
            without_ext.to_string()
        }
        _ => "pixo_note".to_string(),
    };

    let safe_path = notes_dir.join(format!("{}.txt", safe_filename));
    if !safe_path.starts_with(&notes_dir) {
        return Err("Invalid note path.".to_string());
    }

    fs::write(&safe_path, content.as_bytes())
        .map_err(|e| format!("Could not save note file: {}", e))?;

    #[cfg(target_os = "windows")]
    {
        Command::new("notepad.exe")
            .arg(&safe_path)
            .spawn()
            .map_err(|e| format!("Could not launch Notepad: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-a", "TextEdit"])
            .arg(&safe_path)
            .spawn()
            .map_err(|e| format!("Could not launch TextEdit: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        if Command::new("xdg-open").arg(&safe_path).spawn().is_err() {
            let _ = Command::new("gedit").arg(&safe_path).spawn();
        }
    }

    Ok(safe_path.to_string_lossy().to_string())
}

// === NEW MODULE 6: Open URL or App ===

/// Opens URLs, known websites, or Windows apps via cmd /C start "" <target>.
pub fn open_url_or_app(target: String) -> Result<String, String> {
    let trimmed = target.trim();
    if trimmed.is_empty() {
        return Err("No target specified.".to_string());
    }

    let lower = trimmed.to_lowercase();

    // Known websites
    let website_urls: std::collections::HashMap<&str, &str> = [
        ("youtube", "https://www.youtube.com"),
        ("gmail", "https://mail.google.com"),
        ("github", "https://github.com"),
        ("chatgpt", "https://chatgpt.com"),
        ("spotify", "https://open.spotify.com"),
        ("whatsapp", "https://web.whatsapp.com"),
        ("google", "https://www.google.com"),
        ("netflix", "https://www.netflix.com"),
        ("reddit", "https://www.reddit.com"),
        ("linkedin", "https://www.linkedin.com"),
        ("instagram", "https://www.instagram.com"),
        ("twitter", "https://x.com"),
        ("x", "https://x.com"),
    ]
    .iter()
    .cloned()
    .collect();

    let url = if lower.starts_with("http://") || lower.starts_with("https://") {
        if lower.starts_with("http://") {
            format!("https://{}", &trimmed[7..])
        } else {
            trimmed.to_string()
        }
    } else if let Some(ws_url) = website_urls.get(lower.as_str()) {
        ws_url.to_string()
    } else if lower.starts_with("www.") {
        format!("https://{}", trimmed)
    } else {
        // Windows app names
        let app_map: std::collections::HashMap<&str, &str> = [
            ("notepad", "notepad"),
            ("calc", "calc"),
            ("cmd", "cmd"),
            ("command prompt", "cmd"),
            ("powershell", "powershell"),
            ("explorer", "explorer"),
            ("chrome", "chrome"),
            ("edge", "msedge"),
            ("vscode", "code"),
            ("code", "code"),
            ("visual studio code", "code"),
        ]
        .iter()
        .cloned()
        .collect();

        if let Some(app) = app_map.get(lower.as_str()) {
            return run_cmd_start(app);
        }

        // Assume it's a URL-like thing or file path
        if trimmed.contains('.') && !trimmed.contains('\\') && !trimmed.contains('/') {
            format!("https://{}", trimmed)
        } else {
            return Err(format!("Unknown target: {}", trimmed));
        }
    };

    run_cmd_start(&url)
}

#[cfg(target_os = "windows")]
fn run_cmd_start(target: &str) -> Result<String, String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    let mut cmd = Command::new("cmd");
    cmd.args(["/C", "start", "", target]);
    cmd.spawn()
        .map_err(|e| format!("Could not open target: {}", e))?;
    Ok(target.to_string())
}

#[cfg(target_os = "macos")]
fn run_cmd_start(target: &str) -> Result<String, String> {
    if target.starts_with("http") {
        Command::new("open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Could not open URL: {}", e))?;
    } else {
        Command::new("open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Could not open app: {}", e))?;
    }
    Ok(target.to_string())
}

#[cfg(target_os = "linux")]
fn run_cmd_start(target: &str) -> Result<String, String> {
    if target.starts_with("http") {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Could not open URL: {}", e))?;
    } else {
        Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map_err(|e| format!("Could not open app: {}", e))?;
    }
    Ok(target.to_string())
}

// === NEW MODULE 7: Find Local Files (broader search) ===

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFileResult {
    pub name: String,
    pub path: String,
    pub folder: String,
    pub ext: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

/// Scans Desktop, Downloads, Documents, and top-level roots of all mounted drives
/// (C:\, D:\, E:\, G:\, etc.), including directories. Normalizes case and _/-/spaces
/// so queries like "TO_IBM" or "to_ibm" find "D:\TO_IBM".
pub fn find_local_files(query: String) -> Result<Vec<LocalFileResult>, String> {
    let raw_lower = query.trim().to_lowercase();
    if raw_lower.is_empty() || raw_lower.len() > 160 {
        return Ok(Vec::new());
    }

    let (drive_opt, clean_query) = parse_drive_query(&raw_lower);
    let query_lower = clean_query.trim().to_string();

    let mut results: Vec<LocalFileResult> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    let mut scan_root = |root: &Path, label: &str, max_depth: usize, seen: &mut std::collections::HashSet<String>| {
        if let Some(ref drive) = drive_opt {
            if !root.to_string_lossy().starts_with(&format!("{}:\\", drive)) {
                return;
            }
        }
        walk_find_dir_limited(root, label, 1, max_depth, &query_lower, &mut results, seen);
    };

    // Always scan user folders
    for (label, root) in search_roots() {
        scan_root(&root, &label, 3, &mut seen);
    }

    // Scan secondary drives on Windows
    #[cfg(target_os = "windows")]
    for (label, root) in secondary_drive_roots() {
        scan_root(&root, &label, 2, &mut seen);
    }

    // Also scan top-level drive letters that might not be in secondary_drive_roots
    #[cfg(target_os = "windows")]
    {
        for letter in b'C'..=b'Z' {
            let ch = letter as char;
            let root = PathBuf::from(format!("{}:\\", ch));
            if root.is_dir() {
                let label = format!("{}:", ch);
                // Skip if already scanned via secondary_drive_roots or user folders
                if seen.iter().any(|p| p.starts_with(&format!("{}:\\", ch))) {
                    continue;
                }
                scan_root(&root, &label, 1, &mut seen);
            }
        }
    }

    // Deduplicate and sort by relevance (name match first, then modified time)
    results.sort_by(|a, b| {
        let a_norm = normalize_match_name(&a.name);
        let b_norm = normalize_match_name(&b.name);
        let q_norm = normalize_match_name(&query_lower);
        let a_score = if a_norm == q_norm || compact_match_name(&a.name) == compact_match_name(&query_lower) {
            4
        } else if a_norm.starts_with(&q_norm) || compact_match_name(&a.name).starts_with(&compact_match_name(&query_lower)) {
            3
        } else if a_norm.contains(&q_norm) || compact_match_name(&a.name).contains(&compact_match_name(&query_lower)) {
            2
        } else {
            1
        };
        let b_score = if b_norm == q_norm || compact_match_name(&b.name) == compact_match_name(&query_lower) {
            4
        } else if b_norm.starts_with(&q_norm) || compact_match_name(&b.name).starts_with(&compact_match_name(&query_lower)) {
            3
        } else if b_norm.contains(&q_norm) || compact_match_name(&b.name).contains(&compact_match_name(&query_lower)) {
            2
        } else {
            1
        };
        b_score.cmp(&a_score)
            .then_with(|| b.modified_ms.cmp(&a.modified_ms))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    results.dedup_by(|a, b| a.path == b.path);

    // Limit to top 20 results
    Ok(results.into_iter().take(20).collect())
}

fn walk_find_dir_limited(
    dir: &Path,
    folder_label: &str,
    depth: usize,
    max_depth: usize,
    query_lower: &str,
    results: &mut Vec<LocalFileResult>,
    seen: &mut std::collections::HashSet<String>,
) {
    if depth > max_depth {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };

        // Skip symlinks
        if meta.file_type().is_symlink() {
            continue;
        }

        let Some(name_os) = path.file_name() else {
            continue;
        };
        let name = name_os.to_string_lossy().to_string();

        if name.starts_with('.') {
            continue;
        }

        // Check if this matches the query
        let name_lower = name.to_lowercase();
        let matches = if query_lower.is_empty() {
            true
        } else {
            let norm = normalize_match_name(&name_lower);
            let q_norm = normalize_match_name(query_lower);
            norm == q_norm
                || compact_match_name(&name_lower) == compact_match_name(query_lower)
                || norm.starts_with(&q_norm)
                || compact_match_name(&name_lower).starts_with(&compact_match_name(query_lower))
                || norm.contains(&q_norm)
                || compact_match_name(&name_lower).contains(&compact_match_name(query_lower))
        };

        if matches {
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);

            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();

            let canonical_path = match path.to_string_lossy().to_string() {
                p if seen.contains(&p) => return,
                p => {
                    seen.insert(p.clone());
                    p
                }
            };

            results.push(LocalFileResult {
                name: name.clone(),
                path: canonical_path,
                folder: folder_label.to_string(),
                ext,
                size_bytes: if meta.is_dir() { 0 } else { meta.len() },
                modified_ms,
            });
        }

        // Recurse into directories
        if meta.is_dir() && depth < max_depth && !should_skip_dir_name(&name) {
            walk_find_dir_limited(&path, folder_label, depth + 1, max_depth, query_lower, results, seen);
        }
    }
}

// === NEW MODULE 8: Read Local File ===

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChunkResult {
    pub text: String,
    pub offset: usize,
    pub next_offset: usize,
    pub has_more: bool,
    pub total_chars: usize,
    pub encoding: String,
    pub lossy: bool,
}

/// Reads a UTF-8 char-safe 6,000-character chunk of a text/code/markdown file starting at `offset`.
pub fn read_local_file_chunk(path: String, offset: usize) -> Result<FileChunkResult, String> {
    let safe_path = validate_allowed_user_path(&path)?;
    if !safe_path.is_file() {
        return Err("File not found.".to_string());
    }

    let ext = safe_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    let allowed_ext = [
        "txt", "md", "markdown", "js", "ts", "jsx", "tsx", "html", "css", "json", "xml", "yaml",
        "yml", "py", "rs", "c", "cpp", "h", "java", "rb", "go", "sh", "bat", "ps1",
    ];
    if !allowed_ext.contains(&ext.as_str()) {
        return Err(format!(
            "Cannot read .{} files. Only text/code files are supported.",
            ext
        ));
    }

    let bytes = fs::read(&safe_path).map_err(|e| format!("Could not read file: {}", e))?;
    let max_bytes = 2 * 1024 * 1024;
    let capped = if bytes.len() > max_bytes {
        &bytes[..max_bytes]
    } else {
        &bytes[..]
    };
    let lossy = std::str::from_utf8(capped).is_err();
    let full_text = String::from_utf8_lossy(capped);

    let total_chars = full_text.chars().count();
    let start = offset.min(total_chars);
    let chunk_size = 6000;
    let end = (start + chunk_size).min(total_chars);
    let chunk: String = full_text.chars().skip(start).take(end - start).collect();

    Ok(FileChunkResult {
        text: chunk,
        offset: start,
        next_offset: end,
        has_more: end < total_chars,
        total_chars,
        encoding: if lossy {
            "UTF-8 (lossy)".to_string()
        } else {
            "UTF-8".to_string()
        },
        lossy,
    })
}

/// Reads text/code/markdown files (up to 6,000 chars) and returns the content.
pub fn read_local_file(path: String) -> Result<String, String> {
    let safe_path = validate_allowed_user_path(&path)?;
    if !safe_path.is_file() {
        return Err("File not found.".to_string());
    }

    let ext = safe_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    // Allow reading text-based files
    let allowed_ext = ["txt", "md", "markdown", "js", "ts", "jsx", "tsx", "html", "css", "json", "xml", "yaml", "yml", "py", "rs", "c", "cpp", "h", "java", "rb", "go", "sh", "bat", "ps1"];
    if !allowed_ext.contains(&ext.as_str()) {
        return Err(format!("Cannot read .{} files. Only text/code files are supported.", ext));
    }

    let bytes = fs::read(&safe_path).map_err(|e| format!("Could not read file: {}", e))?;
    let max_chars = 6000;
    let capped = if bytes.len() > max_chars * 4 {
        &bytes[..max_chars * 4]
    } else {
        &bytes[..]
    };

    let text = String::from_utf8_lossy(capped).to_string();

    let mut lines: Vec<String> = Vec::new();
    for line in text.lines() {
        let collapsed: String = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !collapsed.is_empty() {
            lines.push(collapsed);
        }
    }

    let joined = lines.join("\n").trim().to_string();
    let final_text = if joined.chars().count() > max_chars {
        joined.chars().take(max_chars).collect::<String>()
    } else {
        joined
    };

    Ok(final_text)
}

// === NEW MODULE 9: Scaffold and Open VS Code (Coding Agent) ===

/// Creates %USERPROFILE%\Desktop\PIXO_Projects\<project_name>, writes all generated
/// starter files, and launches VS Code into the project folder.
pub fn scaffold_and_open_vscode(project_name: String, files: Vec<(String, String)>) -> Result<String, String> {
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let desktop = home.join("Desktop");
    let projects_dir = desktop.join("PIXO_Projects");
    fs::create_dir_all(&projects_dir)
        .map_err(|e| format!("Could not create PIXO_Projects folder: {}", e))?;

    let safe_name = sanitize_project_name(&project_name);
    let project_dir = projects_dir.join(&safe_name);
    fs::create_dir_all(&project_dir)
        .map_err(|e| format!("Could not create project folder: {}", e))?;

    // Write all files
    for (filename, content) in files {
        let safe_filename = sanitize_filename(&filename);
        if safe_filename.is_empty() {
            continue;
        }
        let file_path = project_dir.join(&safe_filename);
        if file_path.starts_with(&project_dir) {
            fs::write(&file_path, content.as_bytes())
                .map_err(|e| format!("Could not write {}: {}", safe_filename, e))?;
        }
    }

    // Launch VS Code into the project folder
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("cmd")
            .args(["/C", "start", "", "code", &project_dir.to_string_lossy()])
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open")
            .args(["-a", "Visual Studio Code", &project_dir.to_string_lossy()])
            .spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = Command::new("code")
            .arg(&project_dir.to_string_lossy())
            .spawn();
    }

    Ok(project_dir.to_string_lossy().to_string())
}

fn sanitize_project_name(name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return "StarterProject".to_string();
    }
    let slug: String = trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let replaced = slug.replace(' ', "_");
    let cleaned: String = replaced
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let final_name = cleaned.trim_matches(|c| c == '-' || c == '_').to_string();
    if final_name.is_empty() {
        "StarterProject".to_string()
    } else {
        final_name.chars().take(60).collect()
    }
}

fn sanitize_filename(filename: &str) -> String {
    let trimmed = filename.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    // Remove path separators and parent dir references
    let without_traversal: String = trimmed
        .chars()
        .filter(|c| !matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect::<String>()
        .replace("..", "");
    let cleaned: String = without_traversal
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    cleaned
}

// === NEW MODULE 10: Read Active Screen (captures text from screen/foreground window) ===

/// Captures text from the screen/foreground window without freezing the UI thread.
/// Returns clear diagnostic text if unavailable.
pub fn read_active_screen() -> Result<String, String> {
    let screen_text = read_active_screen_text();
    Ok(screen_text.text)
}

// === NEW MODULE 11: Coding Agent HTTP Listener (Phase 1) ===

use std::sync::atomic::AtomicU64;
use std::sync::OnceLock;

static AGENT_STATE: AtomicU64 = AtomicU64::new(0);
static AGENT_SAY_TEXT: Mutex<Option<String>> = Mutex::new(None);
static ROUTINES_LOCK: Mutex<()> = Mutex::new(());

// MCP server state persisted in app data so the UI button is idempotent.
static MCP_RUNNING: AtomicBool = AtomicBool::new(false);
static MCP_URL_STORE: OnceLock<String> = OnceLock::new();
static MCP_SERVER_LOCK: Mutex<Option<std::process::Child>> = Mutex::new(None);

/// Returns the URL the MCP server is listening on, if one was started.
pub fn mcp_server_url() -> Option<String> {
    MCP_URL_STORE.get().cloned()
}

fn record_mcp_state(http_port: u16) -> Result<String, String> {
    let dir = user_home_dir()
        .ok_or_else(|| "Could not locate home directory.".to_string())?
        .join(".pixo");
    let _ = std::fs::create_dir_all(&dir);
    let state_path = dir.join("mcp_state.json");

    let url = format!("http://127.0.0.1:{}", http_port);
    let state = serde_json::json!({
        "server_url": url,
        "pid": std::process::id(),
        "started_at": std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    });
    let _ = std::fs::write(&state_path, serde_json::to_string_pretty(&state).unwrap_or_default());

    MCP_URL_STORE.set(url.clone()).ok();
    MCP_RUNNING.store(true, Ordering::SeqCst);
    Ok(url)
}

/// Runs the MCP stdin/stdout JSON-RPC loop and records its URL.
/// Invoked headlessly by `main.rs` when launched with `--pixo-mcp <port>`.
pub fn start_mcp_server_loop(http_port: u16) -> Result<String, String> {
    let url = record_mcp_state(http_port)?;
    let _ = run_mcp_server_loop(http_port);
    Ok(url)
}

/// Reads stdin line-by-line and answers a minimal JSON-RPC interface used by
/// the `pixo-start` tool and its `pixo-run` alias.
fn run_mcp_server_loop(http_port: u16) -> Result<(), String> {
    use std::io::{BufRead, Write};

    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut locked = stdin.lock();
    let mut out = stdout.lock();
    let mut line = String::new();
    loop {
        line.clear();
        match locked.read_line(&mut line) {
            Ok(0) => return Ok(()),
            Ok(_) => {}
            Err(e) => return Err(format!("MCP stdin read error: {}", e)),
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let payload: serde_json::Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(_) => {
                let reply = serde_json::json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": "Parse error" }
                });
                let _ = writeln!(out, "{}", reply);
                let _ = out.flush();
                continue;
            }
        };

        let method = payload
            .get("method")
            .and_then(|m| m.as_str())
            .unwrap_or("");
        let method_lower = method.to_lowercase();

        let reply = if method_lower == "pixo_start" || method_lower == "pixo-run" {
            let tool_name = if method_lower == "pixo_start" {
                "pixo_start"
            } else {
                "pixo_run_alias"
            };
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": payload.get("id").cloned().unwrap_or(serde_json::Value::Null),
                "result": {
                    "server_url": mcp_server_url().unwrap_or_else(|| format!("http://127.0.0.1:{}", http_port)),
                    "running": MCP_RUNNING.load(Ordering::SeqCst),
                    "tool": tool_name,
                    "status": "ok"
                }
            })
        } else {
            let id = payload.get("id").cloned().unwrap_or(serde_json::Value::Null);
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Method not found: {}", method) }
            })
        };

        let _ = writeln!(out, "{}", reply);
        let _ = out.flush();
    }
}


#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub ok: bool,
    pub pet: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatePayload {
    pub state: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSayPayload {
    pub text: String,
}

const AGENT_STATE_IDLE: u64 = 0;
const AGENT_STATE_THINKING: u64 = 1;
const AGENT_STATE_RUNNING: u64 = 2;
const AGENT_STATE_EDITING: u64 = 3;
const AGENT_STATE_REVIEW: u64 = 4;
const AGENT_STATE_FAILED: u64 = 5;
const AGENT_STATE_SUCCESS: u64 = 6;

fn agent_state_to_str(state: u64) -> &'static str {
    match state {
        AGENT_STATE_IDLE => "idle",
        AGENT_STATE_THINKING => "thinking",
        AGENT_STATE_RUNNING => "running",
        AGENT_STATE_EDITING => "editing",
        AGENT_STATE_REVIEW => "review",
        AGENT_STATE_FAILED => "failed",
        AGENT_STATE_SUCCESS => "success",
        _ => "idle",
    }
}

fn str_to_agent_state(s: &str) -> u64 {
    match s.to_lowercase().as_str() {
        "idle" => AGENT_STATE_IDLE,
        "thinking" => AGENT_STATE_THINKING,
        "running" => AGENT_STATE_RUNNING,
        "editing" => AGENT_STATE_EDITING,
        "review" => AGENT_STATE_REVIEW,
        "failed" => AGENT_STATE_FAILED,
        "success" => AGENT_STATE_SUCCESS,
        _ => AGENT_STATE_IDLE,
    }
}

/// Secret sanitizer: redacts paths, URLs, API keys, tokens, and code blocks.
pub fn sanitize_speech(text: &str) -> String {
    let mut result = text.to_string();
    
    // Redact Windows paths: C:\path, D:\path, etc.
    let windows_path_re = regex::Regex::new(r"[A-Za-z]:\\[^\s]+").unwrap();
    result = windows_path_re.replace_all(&result, "[path]").to_string();
    
    // Redact Unix paths: /Users/..., /home/..., /var/..., /etc/..., /tmp/...
    let unix_path_re = regex::Regex::new(r"/(?:Users|home|var|etc|tmp)/[^\s]+").unwrap();
    result = unix_path_re.replace_all(&result, "[path]").to_string();
    
    // Redact URLs: http://..., https://...
    let url_re = regex::Regex::new(r"https?://[^\s]+").unwrap();
    result = url_re.replace_all(&result, "[link]").to_string();
    
    // Redact API keys and tokens
    // sk-... (OpenAI style)
    let sk_key_re = regex::Regex::new(r"sk-[A-Za-z0-9_-]+").unwrap();
    result = sk_key_re.replace_all(&result, "[redacted]").to_string();
    
    // AIza... (Google API keys)
    let aiza_re = regex::Regex::new(r"AIza[A-Za-z0-9_-]+").unwrap();
    result = aiza_re.replace_all(&result, "[redacted]").to_string();
    
    // ghp_... (GitHub PATs)
    let ghp_re = regex::Regex::new(r"ghp_[A-Za-z0-9]+").unwrap();
    result = ghp_re.replace_all(&result, "[redacted]").to_string();
    
    // Bearer tokens
    let bearer_re = regex::Regex::new(r"Bearer\s+[^\s]+").unwrap();
    result = bearer_re.replace_all(&result, "Bearer [redacted]").to_string();
    
    // .env assignments: KEY=secret_value
    let env_re = regex::Regex::new(r"[A-Z_][A-Z0-9_]*=.*").unwrap();
    result = env_re.replace_all(&result, "[redacted]").to_string();
    
    // Redact multiline code blocks: ```...```
    let code_block_re = regex::Regex::new(r"```[\s\S]*?```").unwrap();
    result = code_block_re.replace_all(&result, "[code snippet]").to_string();
    
    // Cap at 120 characters
    if result.chars().count() > 120 {
        result = result.chars().take(120).collect::<String>();
    }
    
    result
}

pub fn get_agent_status() -> AgentStatus {
    let state = AGENT_STATE.load(Ordering::SeqCst);
    AgentStatus {
        ok: true,
        pet: "PIXO".to_string(),
        state: agent_state_to_str(state).to_string(),
    }
}

pub fn set_agent_state(payload: AgentStatePayload) -> Result<(), String> {
    let state = str_to_agent_state(&payload.state);
    AGENT_STATE.store(state, Ordering::SeqCst);
    Ok(())
}

pub fn get_agent_say_text() -> String {
    if let Ok(guard) = AGENT_SAY_TEXT.lock() {
        guard.clone().unwrap_or_default()
    } else {
        String::new()
    }
}

pub fn clear_agent_say_text() -> Result<(), String> {
    if let Ok(mut guard) = AGENT_SAY_TEXT.lock() {
        *guard = None;
    }
    Ok(())
}

/// Starts the coding-agent HTTP listener on 127.0.0.1:47621
pub fn start_agent_listener(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        use tauri::Emitter;
        let listener = match std::net::TcpListener::bind("127.0.0.1:47621") {
            Ok(l) => l,
            Err(e) => {
                eprintln!("Failed to bind agent listener: {}", e);
                return;
            }
        };
        
        loop {
            match listener.accept() {
                Ok((mut stream, _addr)) => {
                    use std::io::{Read, Write};
                    
                    let mut buffer = [0u8; 8192];
                    let n = match stream.read(&mut buffer) {
                        Ok(n) => n,
                        Err(_) => continue,
                    };
                    
                    if n == 0 {
                        continue;
                    }
                    
                    let request = String::from_utf8_lossy(&buffer[..n]);
                    let lines: Vec<&str> = request.split("\r\n").collect();
                    
                    // Parse request line
                    let method = lines.first().map(|l| {
                        let parts: Vec<&str> = l.split_whitespace().collect();
                        if parts.len() >= 1 { parts[0] } else { "GET" }
                    }).unwrap_or("GET");
                    
                    let path = lines.first().map(|l| {
                        let parts: Vec<&str> = l.split_whitespace().collect();
                        if parts.len() >= 2 { parts[1] } else { "/" }
                    }).unwrap_or("/\r").trim_end_matches('\r').to_string();
                    
                    // Parse headers
                    let mut content_length = 0usize;
                    let mut headers_end = 0;
                    for (i, line) in lines.iter().enumerate().skip(1) {
                        if line.trim().is_empty() {
                            headers_end = i;
                            break;
                        }
                        let lower = line.to_lowercase();
                        if lower.starts_with("content-length:") {
                            content_length = lower["content-length:".len()..].trim().parse().unwrap_or(0);
                        }
                    }
                    
                    // Get body
                    let body_start = if headers_end > 0 { headers_end + 1 } else { 0 };
                    let body = if body_start < lines.len() {
                        lines[body_start..].join("\r\n")
                    } else {
                        String::new()
                    };
                    
                    let (response_body, status_code, content_type) = match (method, path.as_str()) {
                        ("GET", "/status") => {
                            let state = AGENT_STATE.load(Ordering::SeqCst);
                            let json = serde_json::json!({
                                "ok": true,
                                "pet": "PIXO",
                                "state": agent_state_to_str(state)
                            });
                            (json.to_string(), 200, "application/json")
                        },
                        ("POST", "/react") => {
                            if let Ok(payload) = serde_json::from_str::<AgentStatePayload>(&body) {
                                let state = str_to_agent_state(&payload.state);
                                AGENT_STATE.store(state, Ordering::SeqCst);
                                
                                // Emit event to frontend
                                let state_str = agent_state_to_str(state);
                                let source = payload.source.clone();
                                let event_data = serde_json::json!({
                                    "state": state_str,
                                    "source": source
                                });
                                
                                let app_handle = app.clone();
                                let _ = app_handle.emit("pixo://agent-state", event_data);
                                
                                // Auto-reset to idle after 8 seconds
                                std::thread::sleep(std::time::Duration::from_secs(8));
                                AGENT_STATE.store(AGENT_STATE_IDLE, Ordering::SeqCst);
                                
                                let json = serde_json::json!({"ok": true});
                                (json.to_string(), 200, "application/json")
                            } else {
                                let json = serde_json::json!({"error": "Invalid payload"});
                                (json.to_string(), 400, "application/json")
                            }
                        },
                        ("POST", "/say") => {
                            if let Ok(payload) = serde_json::from_str::<AgentSayPayload>(&body) {
                                let sanitized = sanitize_speech(&payload.text);
                                
                                // Store sanitized text
                                {
                                    if let Ok(mut guard) = AGENT_SAY_TEXT.lock() {
                                        *guard = Some(sanitized.clone());
                                    }
                                }
                                
                                // Emit event to frontend
                                let event_data = serde_json::json!({
                                    "text": sanitized
                                });
                                
                                let app_handle = app.clone();
                                let _ = app_handle.emit("pixo://agent-say", event_data);
                                
                                let json = serde_json::json!({"ok": true, "text": sanitized});
                                (json.to_string(), 200, "application/json")
                            } else {
                                let json = serde_json::json!({"error": "Invalid payload"});
                                (json.to_string(), 400, "application/json")
                            }
                        },
                        _ => {
                            let json = serde_json::json!({"error": "Not found"});
                            (json.to_string(), 404, "application/json")
                        }
                    };
                    
                    // CORS headers
                    let cors_headers = "Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: Content-Type
";
                    
                    let response = format!(
                        "HTTP/1.1 {} OK
{}
Content-Type: {}
Content-Length: {}

{}",
                        status_code,
                        cors_headers,
                        content_type,
                        response_body.len(),
                        response_body
                    );
                    
                    let _ = stream.write_all(response.as_bytes());
                    let _ = stream.flush();
                },
                Err(_) => continue,
            }
        }
    });
}

/// Captures text from the active screen/foreground window.
pub fn read_active_screen_text() -> ActiveScreenText {
    let clip_raw = read_clipboard_plain();
    let (clip_norm, clip_trunc) = normalize_plain_text(&clip_raw, MAX_SCREEN_TEXT_CHARS);
    if clip_norm.chars().count() > MIN_CLIPBOARD_CHARS {
        let (app_name, window_title) = read_foreground_window_meta();
        return ActiveScreenText {
            text: clip_norm,
            source: "clipboard".to_string(),
            window_title,
            app_name,
            truncated: clip_trunc,
            is_multi_page_pdf: false,
        };
    }

    let (app_name, window_title) = read_foreground_window_meta();

    if let Some(doc_path) = find_document_from_title(&window_title) {
        let ext = doc_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let (raw_doc, is_multi_pdf) = if ext == "pdf" {
            extract_pdf_plain_text(&doc_path)
        } else {
            let bytes = fs::read(&doc_path).unwrap_or_default();
            let capped_bytes = if bytes.len() > 256 * 1024 { &bytes[..256 * 1024] } else { &bytes[..] };
            (String::from_utf8_lossy(capped_bytes).to_string(), false)
        };
        let (norm, truncated) = normalize_plain_text(&raw_doc, MAX_SCREEN_TEXT_CHARS);
        if !norm.is_empty() {
            return ActiveScreenText {
                text: norm,
                source: "document".to_string(),
                window_title,
                app_name,
                truncated,
                is_multi_page_pdf: is_multi_pdf,
            };
        }
    }

    let acc_raw = read_accessibility_text_os();
    let (acc_norm, acc_trunc) = normalize_plain_text(&acc_raw, MAX_SCREEN_TEXT_CHARS);
    if !acc_norm.is_empty() {
        return ActiveScreenText {
            text: acc_norm,
            source: "accessibility".to_string(),
            window_title,
            app_name,
            truncated: acc_trunc,
            is_multi_page_pdf: false,
        };
    }

    let (title_norm, title_trunc) = normalize_plain_text(&window_title, MAX_SCREEN_TEXT_CHARS);
    ActiveScreenText {
        text: title_norm.clone(),
        source: if title_norm.is_empty() { "empty" } else { "window_title" }.to_string(),
        window_title,
        app_name,
        truncated: title_trunc,
        is_multi_page_pdf: false,
    }
}

// === NEW MODULE 1: Coffee Mode (keep_awake) ===

static KEEP_AWAKE_ACTIVE: AtomicBool = AtomicBool::new(false);
static KEEP_AWAKE_CHILD: Mutex<Option<Child>> = Mutex::new(None);

/// Prevents OS display/system sleep while active (`enabled = true`), or restores normal sleep.
pub fn toggle_keep_awake(enabled: bool) -> Result<bool, String> {
    if let Ok(mut guard) = KEEP_AWAKE_CHILD.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::System::Power::{
            SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
        };
        unsafe {
            if enabled {
                SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED);
            } else {
                SetThreadExecutionState(ES_CONTINUOUS);
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if enabled {
            let child = Command::new("caffeinate")
                .args(["-d", "-i", "-s"])
                .spawn()
                .map_err(|e| format!("Could not start caffeinate: {}", e))?;
            if let Ok(mut guard) = KEEP_AWAKE_CHILD.lock() {
                *guard = Some(child);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if enabled {
            if let Ok(child) = Command::new("systemd-inhibit")
                .args(["--what=idle:sleep", "--who=DeskPet", "--why=CoffeeMode", "sleep", "86400"])
                .spawn()
            {
                if let Ok(mut guard) = KEEP_AWAKE_CHILD.lock() {
                    *guard = Some(child);
                }
            }
        }
    }

    KEEP_AWAKE_ACTIVE.store(enabled, Ordering::SeqCst);
    Ok(enabled)
}

// === NEW MODULE 2: Instant Local Image Compressor (compress_image) ===

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressImageResult {
    pub ok: bool,
    pub input_path: String,
    pub output_path: String,
    pub original_bytes: u64,
    pub compressed_bytes: u64,
    pub saved_percent: u8,
}

fn is_supported_image_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif")
    )
}

/// Compresses an image inside Downloads/Desktop/Documents to `<name>-min.jpg` (80% JPEG quality).
pub fn compress_image(path: String) -> Result<CompressImageResult, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Provide an image filename or path to compress.".to_string());
    }

    let candidate_path = match validate_allowed_user_path(trimmed) {
        Ok(p) => p,
        Err(_) => {
            // Allow bare filenames by finding the most recent match in user folders
            let hits = search_user_files(trimmed.to_string());
            let found = hits
                .into_iter()
                .find(|h| is_supported_image_ext(Path::new(&h.path)))
                .ok_or_else(|| format!("No image matching '{}' found in Downloads, Desktop, or Documents.", trimmed))?;
            validate_allowed_user_path(&found.path)?
        }
    };

    if !candidate_path.is_file() || !is_supported_image_ext(&candidate_path) {
        return Err("Target file must be a PNG, JPG, WebP, GIF, or BMP image.".to_string());
    }

    let original_bytes = fs::metadata(&candidate_path).map(|m| m.len()).unwrap_or(0);
    let img = image::open(&candidate_path)
        .map_err(|e| format!("Could not decode image: {}", e))?;

    let parent = candidate_path
        .parent()
        .ok_or_else(|| "Could not determine target folder.".to_string())?;
    let stem = candidate_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("image");
    let clean_stem = stem.strip_suffix("-min").unwrap_or(stem);
    let output_path = parent.join(format!("{}-min.jpg", clean_stem));

    let rgb = img.to_rgb8();
    let mut out_file = fs::File::create(&output_path)
        .map_err(|e| format!("Could not create output file: {}", e))?;
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out_file, 80);
    encoder
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| format!("Could not encode JPEG: {}", e))?;

    let compressed_bytes = fs::metadata(&output_path).map(|m| m.len()).unwrap_or(0);
    let saved_percent = if original_bytes > 0 && compressed_bytes < original_bytes {
        (((original_bytes - compressed_bytes) as f64 / original_bytes as f64) * 100.0)
            .round()
            .clamp(0.0, 99.0) as u8
    } else {
        0
    };

    Ok(CompressImageResult {
        ok: true,
        input_path: candidate_path.to_string_lossy().to_string(),
        output_path: output_path.to_string_lossy().to_string(),
        original_bytes,
        compressed_bytes,
        saved_percent,
    })
}

// === NEW MODULE 4: Auto-Mute on Call (call_watchdog) ===

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallStatus {
    pub in_call: bool,
    pub app_name: String,
    pub active_app: String,
    pub window_title: String,
}

fn detect_call_app_label(hay_lower: &str) -> Option<&'static str> {
    if hay_lower.contains("meet.google.com")
        || hay_lower.contains("google meet")
        || hay_lower.starts_with("meet - ")
        || hay_lower.contains(" meet - ")
    {
        return Some("Google Meet");
    }
    if hay_lower.contains("zoom") || hay_lower.contains("caphost") {
        return Some("Zoom");
    }
    if hay_lower.contains("teams") || hay_lower.contains("ms-teams") {
        return Some("Microsoft Teams");
    }
    if hay_lower.contains("discord") {
        return Some("Discord");
    }
    None
}

/// Checks if Zoom, Google Meet, Microsoft Teams, or Discord is active / in an audio session.
pub fn check_call_active() -> CallStatus {
    let info = active_window::poll_active_app();
    let hay = format!("{} {}", info.process_name, info.window_title).to_lowercase();
    if let Some(label) = detect_call_app_label(&hay) {
        return CallStatus {
            in_call: true,
            app_name: label.to_string(),
            active_app: info.process_name,
            window_title: info.window_title,
        };
    }

    // Fallback: inspect active call processes when minimized in background
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = Command::new("pgrep")
            .args(["-if", "zoom\\.us|CptHost|Microsoft Teams|Discord"])
            .output()
        {
            if out.status.success() && !out.stdout.is_empty() {
                let matched = String::from_utf8_lossy(&out.stdout).to_lowercase();
                if let Some(label) = detect_call_app_label(&matched) {
                    return CallStatus {
                        in_call: true,
                        app_name: label.to_string(),
                        active_app: info.process_name,
                        window_title: info.window_title,
                    };
                }
            }
        }
    }

    CallStatus {
        in_call: false,
        app_name: String::new(),
        active_app: info.process_name,
        window_title: info.window_title,
    }
}

/// Starts async background loops for System Vitals and Downloads Watchdog on desktop startup.
pub fn start_os_superpowers(app: tauri::AppHandle) {
    vitals_engine::spawn_vitals_loop(app.clone());
    downloads_watchdog::spawn_downloads_watchdog(app);
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkAreaMetrics {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale_factor: f64,
}

    #[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorClientPos {
    pub x: f64,
    pub y: f64,
}

/// Output for the generate_deliverable command
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliverableResult {
    pub ok: bool,
    pub kind: String,
    pub path: String,
    pub opened: bool,
    pub message: String,
}

/// A scheduled routine task
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineTask {
    pub id: String,
    pub name: String,
    pub schedule: String, // e.g. "every_day_9am", "every_2_hours", "every_week_monday"
    pub prompt: String,
    pub enabled: bool,
    pub last_run: Option<String>,
    pub last_result: Option<String>,
}

/// Response from running a routine
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineResult {
    pub ok: bool,
    pub task_id: String,
    pub output: String,
    pub triggered: bool,
}

/// Manage scheduled routine tasks (CRUD operations)
pub fn manage_routine(action: String, task: Option<RoutineTask>) -> Result<Vec<RoutineTask>, String> {
    let _guard = ROUTINES_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let routines_file = home.join(".pixo").join("routines.json");
    
    // Read existing tasks
    let mut tasks: Vec<RoutineTask> = if routines_file.exists() {
        fs::read_to_string(&routines_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    
    match action.to_lowercase().as_str() {
        "list" => {
            Ok(tasks)
        },
        "add" => {
            let new_task = task.ok_or_else(|| "Task required for add action".to_string())?;
            // Generate ID if not present
            let task_with_id = if new_task.id.is_empty() {
                let id = format!("task_{}_{}", new_task.name.chars().take(20).collect::<String>(),
                    chrono_timestamp());
                RoutineTask { id, ..new_task }
            } else {
                new_task
            };
            tasks.push(task_with_id);
            save_tasks(&routines_file, &tasks)?;
            Ok(tasks)
        },
        "update" => {
            let updated = task.ok_or_else(|| "Task required for update action".to_string())?;
            let idx = tasks.iter().position(|t| t.id == updated.id);
            if let Some(i) = idx {
                tasks[i] = updated;
                save_tasks(&routines_file, &tasks)?;
            }
            Ok(tasks)
        },
        "remove" => {
            let id = task.map(|t| t.id).unwrap_or_default();
            tasks.retain(|t| t.id != id);
            save_tasks(&routines_file, &tasks)?;
            Ok(tasks)
        },
        "toggle" => {
            let id = task.map(|t| t.id).unwrap_or_default();
            if let Some(task) = tasks.iter_mut().find(|t| t.id == id) {
                task.enabled = !task.enabled;
                save_tasks(&routines_file, &tasks)?;
            }
            Ok(tasks)
        },
        _ => Err(format!("Unknown action: {}. Supported: list, add, update, remove, toggle", action)),
    }
}

/// Run a specific routine task (returns the prompt to be sent to /ai/route)
pub fn run_routine_task(task_id: String) -> Result<RoutineResult, String> {
    let _guard = ROUTINES_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let routines_file = home.join(".pixo").join("routines.json");
    
    let tasks: Vec<RoutineTask> = if routines_file.exists() {
        fs::read_to_string(&routines_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    
    let task = tasks.iter().find(|t| t.id == task_id).cloned().ok_or_else(|| "Task not found".to_string())?;
    
    // Return the prompt and update last_run
    let now = chrono_now();
    let mut updated_tasks = tasks;
    if let Some(t) = updated_tasks.iter_mut().find(|t| t.id == task_id) {
        t.last_run = Some(now.clone());
        save_tasks(&routines_file, &updated_tasks)?;
    }
    
    Ok(RoutineResult {
        ok: true,
        task_id: task.id.clone(),
        output: task.prompt.clone(),
        triggered: true,
    })
}

fn schedule_slot_key(schedule: &str, clock: &LocalClock) -> Option<String> {
    let s = schedule.trim().to_lowercase();
    match s.as_str() {
        "every_day_9am" => {
            if clock.hour == 9 { Some(format!("daily@{}@09:00", clock.day_key)) } else { None }
        }
        "every_day_noon" => {
            if clock.hour == 12 { Some(format!("daily@{}@12:00", clock.day_key)) } else { None }
        }
        "every_day_6pm" => {
            if clock.hour == 18 { Some(format!("daily@{}@18:00", clock.day_key)) } else { None }
        }
        "every_2_hours" => {
            if clock.hour % 2 == 0 {
                Some(format!("2h@{}@{:02}", clock.day_key, clock.hour))
            } else {
                None
            }
        }
        "every_hour" => Some(format!("1h@{}@{:02}", clock.day_key, clock.hour)),
        "every_30_minutes" => {
            let bucket = if clock.minute < 30 { 0 } else { 30 };
            Some(format!("30m@{}@{:02}:{:02}", clock.day_key, clock.hour, bucket))
        }
        _ if s.starts_with("every_week_") => {
            let day = extract_weekday_from_schedule(&s);
            if day >= 0 && day == clock.weekday {
                Some(format!("weekly@{}@{}", clock.day_key, day))
            } else {
                None
            }
        }
        _ if s.contains(':') => {
            let parts: Vec<&str> = s.split(':').collect();
            if parts.len() == 2 {
                let h: i32 = parts[0].trim().parse().ok()?;
                let m: i32 = parts[1].trim().parse().ok()?;
                if h < 0 || h > 23 || m < 0 || m > 59 { return None; }
                // Fire once when we are at/past the minute within the same local day.
                // (minute-level granularity; checker runs every 30s so this hits.)
                if clock.hour == h && clock.minute == m {
                    return Some(format!("hm@{}@{:02}:{:02}", clock.day_key, h, m));
                }
                // Misfire-once: if we're later in the same day and haven't fired this slot, allow catch-up.
                if clock.hour > h || (clock.hour == h && clock.minute > m) {
                    return Some(format!("hm@{}@{:02}:{:02}", clock.day_key, h, m));
                }
            }
            None
        }
        _ if s.starts_with("every_") && s.ends_with("min") => {
            let mins: i32 = s.trim_start_matches("every_").trim_end_matches("min").trim().parse().ok()?;
            if mins <= 0 { return None; }
            let mins_in_day = clock.hour * 60 + clock.minute;
            let bucket = (mins_in_day / mins) * mins;
            Some(format!("{}min@{}@{}", mins, clock.day_key, bucket))
        }
        _ => None,
    }
}

fn routine_is_due(task: &RoutineTask, clock: &LocalClock) -> Option<String> {
    if !task.enabled {
        return None;
    }
    let slot = schedule_slot_key(&task.schedule, clock)?;
    if task.last_run.as_deref() == Some(slot.as_str()) {
        return None;
    }
    Some(slot)
}

/// Atomically compute due routines, stamp last_run with the slot key, persist, and return due tasks.
/// Misfire policy: fire once when a missed slot is first observed.
fn collect_due_routines(tasks: &mut [RoutineTask], clock: &LocalClock) -> Vec<RoutineTask> {
    let mut due: Vec<RoutineTask> = Vec::new();
    for task in tasks.iter_mut() {
        if let Some(slot) = routine_is_due(task, clock) {
            task.last_run = Some(slot);
            task.last_result = Some(format!("due@{}:{:02}", clock.hour, clock.minute));
            due.push(task.clone());
        }
    }
    due
}

/// Get tasks that should be triggered now (called by the 30-second checker / background thread)
pub fn check_scheduled_tasks() -> Result<Vec<RoutineTask>, String> {
    let _guard = ROUTINES_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let routines_file = home.join(".pixo").join("routines.json");

    let mut tasks: Vec<RoutineTask> = if routines_file.exists() {
        fs::read_to_string(&routines_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    let clock = local_clock_now();
    let due = collect_due_routines(&mut tasks, &clock);
    if !due.is_empty() {
        save_tasks(&routines_file, &tasks)?;
    }
    Ok(due)
}

fn save_tasks(path: &std::path::Path, tasks: &[RoutineTask]) -> Result<(), String> {
    fs::create_dir_all(path.parent().unwrap_or(path))
        .map_err(|e| format!("Could not create directory: {}", e))?;
    fs::write(path, serde_json::to_string_pretty(tasks).unwrap_or_default())
        .map_err(|e| format!("Could not save tasks: {}", e))?;
    Ok(())
}

fn chrono_timestamp() -> u64 {
    use std::time::SystemTime;
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct LocalClock {
    hour: i32,    // 0-23 local
    minute: i32,  // 0-59 local
    weekday: i32, // 0=Sunday..6=Saturday local
    day_key: i64, // local days since epoch for interval tracking
}

fn local_clock_now() -> LocalClock {
    #[cfg(target_os = "windows")]
    {
        #[repr(C)]
        #[allow(non_snake_case)]
        struct SYSTEMTIME {
            wYear: u16,
            wMonth: u16,
            wDayOfWeek: u16,
            wDay: u16,
            wHour: u16,
            wMinute: u16,
            wSecond: u16,
            wMilliseconds: u16,
        }
        extern "system" {
            fn GetLocalTime(lpSystemTime: *mut SYSTEMTIME);
        }
        unsafe {
            let mut st: SYSTEMTIME = std::mem::zeroed();
            GetLocalTime(&mut st as *mut SYSTEMTIME);
            // Days since Unix epoch for the local date (civil days, no DST ambiguity for day_key).
            let day_key = days_from_civil(st.wYear as i32, st.wMonth as i32, st.wDay as i32);
            return LocalClock {
                hour: st.wHour as i32,
                minute: st.wMinute as i32,
                weekday: st.wDayOfWeek as i32,
                day_key,
            };
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        // Portable fallback: UTC. (Windows is the primary target; this keeps non-win builds compiling.)
        use std::time::SystemTime;
        let secs = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let days = secs.div_euclid(86_400);
        let rem = secs.rem_euclid(86_400);
        LocalClock {
            hour: (rem / 3600) as i32,
            minute: ((rem % 3600) / 60) as i32,
            weekday: ((days + 4).rem_euclid(7)) as i32,
            day_key: days,
        }
    }
}

// Howard Hinnant civil_from_days inverse (public domain) for local day_key.
fn days_from_civil(y: i32, m: i32, d: i32) -> i64 {
    let y = (y - if m <= 2 { 1 } else { 0 }) as i64;
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = m as i64;
    let d = d as i64;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn chrono_now() -> String {
    let clock = local_clock_now();
    let total_secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let sec = (total_secs % 60) as i32;
    format!("{:02}:{:02}:{:02}|{:02}|{}", clock.hour, clock.minute, sec, clock.weekday, clock.day_key)
}

fn extract_hour_from_time(time_str: &str) -> i32 {
    time_str.split('|').next().and_then(|t| t.split(':').next()).and_then(|h| h.parse().ok()).unwrap_or(0)
}

fn extract_minute_from_time(time_str: &str) -> i32 {
    time_str.split('|').next().and_then(|t| {
        let parts: Vec<&str> = t.split(':').collect();
        if parts.len() >= 2 { Some(parts[1]) } else { None }
    }).and_then(|m| m.parse().ok()).unwrap_or(0)
}

fn extract_day_from_time(time_str: &str) -> i32 {
    let parts: Vec<&str> = time_str.split('|').collect();
    if parts.len() >= 2 {
        parts[1].parse().unwrap_or(0)
    } else {
        0
    }
}

pub fn start_routine_scheduler(app: tauri::AppHandle) {
    use tauri::Emitter;
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(30));
            match check_scheduled_tasks() {
                Ok(due) if !due.is_empty() => {
                    // Emit to the whole app; frontend listens for "pixo://routine-due".
                    // Payload is the list of due RoutineTask items (includes prompt).
                    let _ = app.emit("pixo://routine-due", &due);
                }
                Ok(_) => {}
                Err(_e) => {
                    // Silent: next tick will retry.
                }
            }
        }
    });
}

fn extract_weekday_from_schedule(schedule: &str) -> i32 {
    // e.g. "every_week_monday" -> 1, "every_week_sunday" -> 0
    let day = schedule.trim_start_matches("every_week_");
    match day.to_lowercase().as_str() {
        "sunday" => 0,
        "monday" => 1,
        "tuesday" => 2,
        "wednesday" => 3,
        "thursday" => 4,
        "friday" => 5,
        "saturday" => 6,
        _ => -1,
    }
}

fn html_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn csv_guard_cell(cell: &str) -> String {
    let trimmed = cell.trim_start();
    // Guard formula injection in spreadsheet apps (=, +, -, @, tab, CR).
    if matches!(trimmed.chars().next(), Some('=') | Some('+') | Some('-') | Some('@') | Some('\t') | Some('\r')) {
        format!("'{}", cell)
    } else {
        cell.to_string()
    }
}

fn csv_guard_content(content: &str) -> String {
    content
        .lines()
        .map(|line| {
            // Simple CSV split (no quoted-comma parser here); good enough for our generated CSVs.
            line.split(',')
                .map(csv_guard_cell)
                .collect::<Vec<_>>()
                .join(",")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn unique_output_path(dir: &Path, base_name: &str, ext: &str) -> PathBuf {
    let safe_base = base_name.trim().trim_end_matches('.').trim();
    let safe_base = if safe_base.is_empty() { "pixo_output" } else { safe_base };
    let candidate = dir.join(format!("{}.{}", safe_base, ext));
    if !candidate.exists() {
        return candidate;
    }
    for n in 2..1000 {
        let p = dir.join(format!("{}-{}.{}", safe_base, n, ext));
        if !p.exists() {
            return p;
        }
    }
    dir.join(format!("{}-{}.{}", safe_base, chrono_timestamp(), ext))
}

fn split_stem_ext(name: &str, default_ext: &str) -> (String, String) {
    let lower = name.to_lowercase();
    let suffix = format!(".{}", default_ext);
    if lower.ends_with(&suffix) {
        let stem = name[..name.len().saturating_sub(suffix.len())].to_string();
        (stem, default_ext.to_string())
    } else {
        (name.to_string(), default_ext.to_string())
    }
}

/// Generates a deliverable file (csv, slides, doc, md) and opens it.
/// Saves to %USERPROFILE%\Desktop\PIXO_Outputs\
pub fn generate_deliverable(kind: String, filename: String, content: String) -> Result<DeliverableResult, String> {
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let desktop = home.join("Desktop");
    let outputs_dir = desktop.join("PIXO_Outputs");
    fs::create_dir_all(&outputs_dir)
        .map_err(|e| format!("Could not create PIXO_Outputs folder: {}", e))?;

    let safe_kind = kind.to_lowercase();
    let safe_filename = filename.trim();
    if safe_filename.is_empty() {
        return Err("Filename cannot be empty.".to_string());
    }

    // Sanitize filename (strip path chars) then enforce collision-safe suffix.
    let safe_name: String = safe_filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let safe_name = safe_name.trim().trim_start_matches('.').to_string();
    let safe_name = if safe_name.is_empty() { "pixo_output".to_string() } else { safe_name };

    let (file_path, message) = match safe_kind.as_str() {
        "csv" => {
            let (stem, ext) = split_stem_ext(&safe_name, "csv");
            let path = unique_output_path(&outputs_dir, &stem, &ext);
            let guarded = csv_guard_content(&content);
            fs::write(&path, guarded.as_bytes())
                .map_err(|e| format!("Could not write CSV: {}", e))?;
            (path.clone(), format!("CSV saved to {}", path.display()))
        }
        "slides" | "presentation" | "deck" => {
            let html_content = generate_slides_html(&content);
            let (stem, ext) = split_stem_ext(&safe_name, "html");
            let path = unique_output_path(&outputs_dir, &stem, &ext);
            fs::write(&path, html_content.as_bytes())
                .map_err(|e| format!("Could not write HTML: {}", e))?;
            (path.clone(), format!("Presentation saved to {}", path.display()))
        }
        "doc" | "md" | "markdown" => {
            let (stem, ext) = split_stem_ext(&safe_name, "md");
            let path = unique_output_path(&outputs_dir, &stem, &ext);
            fs::write(&path, content.as_bytes())
                .map_err(|e| format!("Could not write document: {}", e))?;
            (path.clone(), format!("Document saved to {}", path.display()))
        }
        _ => return Err(format!("Unknown deliverable kind: {}. Supported: csv, slides, doc, md", kind)),
    };

    // Open the file
    let opened = open_local_path(file_path.to_string_lossy().to_string()).is_ok();

    Ok(DeliverableResult {
        ok: true,
        kind: safe_kind,
        path: file_path.to_string_lossy().to_string(),
        opened,
        message,
    })
}

/// Generates a standalone HTML presentation from structured content
fn generate_slides_html(content: &str) -> String {
    // Parse content into slides (separated by --- or ## headings)
    let mut slides: Vec<String> = content
        .split("---")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    if slides.is_empty() {
        let fallback = content.trim();
        slides.push(if fallback.is_empty() { "# Slide\n(No content)".to_string() } else { fallback.to_string() });
    }

    let slide_count = slides.len();
    let theme = generate_slide_theme();
    
    let slides_html = slides
        .iter()
        .enumerate()
        .map(|(i, slide)| {
            let slide_num = i + 1;
            // Parse markdown-like headings
            let title = slide
                .lines()
                .find(|line| line.starts_with("#"))
                .map(|line| line.trim_start_matches('#').trim())
                .unwrap_or_else(|| {
                    slide
                        .lines()
                        .next()
                        .map(|l| l.trim())
                        .unwrap_or("Slide")
                });
            let body = slide
                .lines()
                .filter(|line| !line.starts_with("#"))
                .collect::<Vec<_>>()
                .join("\n");
            let safe_title = html_escape(title);
            let safe_body = html_escape(&body);

            let active = if i == 0 { " active" } else { "" };
            format!(
                r#"<div class="slide{}">
  <div class="slide-number">{} / {}</div>
  <h2 class="slide-title">{}</h2>
  <div class="slide-body">{}</div>
</div>"#,
                active, slide_num, slide_count, safe_title, safe_body
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    
    let safe_doc_title = html_escape(&theme.title);
    format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{}</title>
  <style>
    :root {{
      --bg: #1a1a2e;
      --text: #eee;
      --accent: #e94560;
      --slide-bg: #16213e;
    }}
    .light {{
      --bg: #f5f5f5;
      --text: #333;
      --accent: #e94560;
      --slide-bg: #fff;
    }}
    * {{ margin: 0; padding: 0; box-sizing: border-box; }}
    body {{
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      overflow: hidden;
      height: 100vh;
    }}
    .container {{
      position: relative;
      width: 100%;
      height: 100%;
    }}
    .slide {{
      position: absolute;
      top: 0; left: 0;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 60px 80px;
      background: var(--slide-bg);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.3s;
      transform: scale(0.95);
    }}
    .slide.active {{
      opacity: 1;
      pointer-events: all;
      transform: scale(1);
    }}
    .slide-number {{
      position: absolute;
      top: 20px; right: 30px;
      font-size: 14px;
      opacity: 0.6;
    }}
    .slide-title {{
      font-size: 48px;
      margin-bottom: 30px;
      text-align: center;
      text-shadow: 0 2px 10px rgba(0,0,0,0.3);
    }}
    .slide-body {{
      font-size: 22px;
      line-height: 1.6;
      text-align: center;
      max-width: 800px;
      white-space: pre-wrap;
    }}
    .nav {{
      position: absolute;
      bottom: 30px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      gap: 20px;
      z-index: 100;
    }}
    .nav button {{
      padding: 12px 30px;
      border: none;
      border-radius: 8px;
      background: var(--accent);
      color: white;
      font-size: 16px;
      cursor: pointer;
      transition: transform 0.1s;
    }}
    .nav button:hover {{ transform: scale(1.05); }}
    .dots {{
      position: absolute;
      bottom: 30px;
      right: 30px;
      display: flex;
      gap: 8px;
    }}
    .dot {{
      width: 12px; height: 12px;
      border-radius: 50%;
      background: var(--text);
      opacity: 0.3;
      cursor: pointer;
    }}
    .dot.active {{ opacity: 1; background: var(--accent); }}
    .theme-toggle {{
      position: absolute;
      top: 20px; left: 30px;
      padding: 8px 16px;
      border: 1px solid var(--text);
      border-radius: 6px;
      background: transparent;
      color: var(--text);
      cursor: pointer;
      font-size: 14px;
    }}
  </style>
</head>
<body>
  <div class="container">
    <button class="theme-toggle" onclick="toggleTheme()">Toggle Theme</button>
    {}
    <div class="nav">
      <button onclick="prevSlide()">← Prev</button>
      <button onclick="nextSlide()">Next →</button>
    </div>
    <div class="dots" id="dots"></div>
  </div>
  <script>
    let currentSlide = 0;
    const slides = document.querySelectorAll('.slide');
    const dotsContainer = document.getElementById('dots');
    
    // Create navigation dots
    slides.forEach((_, i) => {{
      const dot = document.createElement('div');
      dot.className = 'dot' + (i === 0 ? ' active' : '');
      dot.onclick = () => goToSlide(i);
      dotsContainer.appendChild(dot);
    }});
    
    function updateDots() {{
      dotsContainer.querySelectorAll('.dot').forEach((dot, i) => {{
        dot.className = 'dot' + (i === currentSlide ? ' active' : '');
      }});
    }}
    
    function goToSlide(n) {{
      slides[currentSlide].classList.remove('active');
      currentSlide = (n + slides.length) % slides.length;
      slides[currentSlide].classList.add('active');
      updateDots();
    }}
    
    function nextSlide() {{ goToSlide(currentSlide + 1); }}
    function prevSlide() {{ goToSlide(currentSlide - 1); }}
    
    function toggleTheme() {{
      document.body.classList.toggle('light');
    }}
    
    document.addEventListener('keydown', (e) => {{
      if (e.key === 'ArrowRight' || e.key === ' ') nextSlide();
      if (e.key === 'ArrowLeft') prevSlide();
      if (e.key === 'd' || e.key === 'D') toggleTheme();
    }});
    
    // Touch support
    let touchStartX = 0;
    document.addEventListener('touchstart', (e) => {{ touchStartX = e.touches[0].clientX; }});
    document.addEventListener('touchend', (e) => {{
      const diff = touchStartX - e.changedTouches[0].clientX;
      if (Math.abs(diff) > 50) {{ diff > 0 ? nextSlide() : prevSlide(); }}
    }});
  </script>
</body>
</html>"#,
        safe_doc_title, slides_html
    )
}

fn generate_slide_theme() -> SlideTheme {
    SlideTheme {
        title: "PIXO Presentation".to_string(),
    }
}

#[cfg(test)]
mod routine_tests {
    use super::*;

    fn task(id: &str, schedule: &str, last_run: Option<&str>) -> RoutineTask {
        RoutineTask {
            id: id.to_string(),
            name: id.to_string(),
            schedule: schedule.to_string(),
            prompt: "do it".to_string(),
            enabled: true,
            last_run: last_run.map(|s| s.to_string()),
            last_result: None,
        }
    }

    fn clock(hour: i32, minute: i32, weekday: i32, day_key: i64) -> LocalClock {
        LocalClock { hour, minute, weekday, day_key }
    }

    #[test]
    fn daily_9am_fires_once_per_local_day() {
        let c = clock(9, 5, 1, 20000);
        let slot = schedule_slot_key("every_day_9am", &c).unwrap();
        assert_eq!(slot, "daily@20000@09:00");
        let mut tasks = vec![task("t1", "every_day_9am", None)];
        let due = collect_due_routines(&mut tasks, &c);
        assert_eq!(due.len(), 1);
        assert_eq!(tasks[0].last_run.as_deref(), Some("daily@20000@09:00"));
        // same day, later minute => no duplicate
        let due2 = collect_due_routines(&mut tasks, &clock(9, 30, 1, 20000));
        assert!(due2.is_empty());
        // next day => fires again
        let due3 = collect_due_routines(&mut tasks, &clock(9, 0, 2, 20001));
        assert_eq!(due3.len(), 1);
    }

    #[test]
    fn every_2_hours_fires_on_even_hours_only() {
        let mut tasks = vec![task("t", "every_2_hours", None)];
        assert!(collect_due_routines(&mut tasks, &clock(9, 0, 1, 100)).is_empty());
        let due = collect_due_routines(&mut tasks, &clock(10, 0, 1, 100));
        assert_eq!(due.len(), 1);
        assert!(collect_due_routines(&mut tasks, &clock(10, 30, 1, 100)).is_empty());
    }

    #[test]
    fn every_hour_fires_once_per_hour_slot() {
        let mut tasks = vec![task("t", "every_hour", None)];
        assert_eq!(collect_due_routines(&mut tasks, &clock(14, 0, 1, 100)).len(), 1);
        assert!(collect_due_routines(&mut tasks, &clock(14, 45, 1, 100)).is_empty());
        assert_eq!(collect_due_routines(&mut tasks, &clock(15, 0, 1, 100)).len(), 1);
    }

    #[test]
    fn every_30_minutes_buckets() {
        let mut tasks = vec![task("t", "every_30_minutes", None)];
        assert_eq!(collect_due_routines(&mut tasks, &clock(10, 5, 1, 100)).len(), 1);
        assert!(collect_due_routines(&mut tasks, &clock(10, 20, 1, 100)).is_empty());
        assert_eq!(collect_due_routines(&mut tasks, &clock(10, 30, 1, 100)).len(), 1);
    }

    #[test]
    fn weekly_schedule_respects_local_weekday() {
        let mut tasks = vec![task("t", "every_week_monday", None)];
        // Sunday
        assert!(collect_due_routines(&mut tasks, &clock(9, 0, 0, 100)).is_empty());
        // Monday
        assert_eq!(collect_due_routines(&mut tasks, &clock(9, 0, 1, 100)).len(), 1);
        // same Monday, no duplicate
        assert!(collect_due_routines(&mut tasks, &clock(12, 0, 1, 100)).is_empty());
    }

    #[test]
    fn hhmm_schedule_fires_and_misfire_once() {
        let mut tasks = vec![task("t", "16:30", None)];
        // before time
        assert!(collect_due_routines(&mut tasks, &clock(16, 0, 1, 100)).is_empty());
        // missed exact minute (app was closed) -> misfire once when seen later same day
        let due = collect_due_routines(&mut tasks, &clock(16, 45, 1, 100));
        assert_eq!(due.len(), 1);
        // same day after fire => no duplicate
        assert!(collect_due_routines(&mut tasks, &clock(17, 0, 1, 100)).is_empty());
        // next day => fires
        assert_eq!(collect_due_routines(&mut tasks, &clock(16, 30, 1, 101)).len(), 1);
    }

    #[test]
    fn every_n_min_schedule_buckets() {
        let mut tasks = vec![task("t", "every_15min", None)];
        assert_eq!(collect_due_routines(&mut tasks, &clock(10, 7, 1, 100)).len(), 1); // bucket 0
        assert!(collect_due_routines(&mut tasks, &clock(10, 14, 1, 100)).is_empty());
        assert_eq!(collect_due_routines(&mut tasks, &clock(10, 15, 1, 100)).len(), 1); // bucket 15
    }

    #[test]
    fn disabled_task_never_fires() {
        let mut t = task("t", "every_hour", None);
        t.enabled = false;
        let mut tasks = vec![t];
        assert!(collect_due_routines(&mut tasks, &clock(10, 0, 1, 100)).is_empty());
    }
}

#[derive(Debug, Clone)]
struct SlideTheme {
    title: String,
}

#[allow(dead_code)]
fn fit_window_to_work_area(window: &tauri::WebviewWindow, _width: f64, _height: f64) {
    let _ = window_manager::collapse_window_restore(window);
}

/// Local, protocol-free pet simulation core (Phase 1).
/// The tick is a deterministic state transition over serializable values; I/O is kept
/// at the thin persistence/IPC boundary so the simulation is easy to unit-test.
pub mod pet_state {
    use serde::{Deserialize, Serialize};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::Ordering;
    use std::sync::Mutex;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tauri::Emitter;

    pub const PET_STATE_VERSION: u8 = 1;
    pub const TICK_INTERVAL_SECS: u64 = 3;
    pub const TICK_CATCHUP_CAP_SECS: f32 = 30.0;
    pub const INTERACTION_RECENT_SECS: u64 = 18;
    const PERSIST_EVERY_TICKS: u64 = 5;

    static PET_STATE_LOCK: Mutex<Option<PetState>> = Mutex::new(None);

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct CircadianModifiers {
        pub phase: String,
        pub energy_drain_multiplier: f32,
        pub focus_gain_multiplier: f32,
        pub boredom_gain_multiplier: f32,
        pub mood_bias: f32,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct PetState {
        pub version: u8,
        pub energy: f32,
        pub focus: f32,
        pub mood: f32,
        pub boredom: f32,
        pub activity: String,
        pub mood_label: String,
        pub last_interaction_ms: u64,
        pub last_session_ms: u64,
        pub last_tick_ms: u64,
        pub day_key: i64,
        pub time_of_day: String,
        pub circadian: CircadianModifiers,
    }

    #[derive(Debug, Clone)]
    pub struct PetTickContext {
        pub now_ms: u64,
        pub hour: i32,
        pub day_key: i64,
        pub active_category: String,
        pub agent_active: bool,
    }

    fn current_time_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn clamp_pct(value: f32) -> f32 {
        if value.is_finite() {
            value.clamp(0.0, 100.0)
        } else {
            50.0
        }
    }

    fn is_known_activity(activity: &str) -> bool {
        matches!(
            activity,
            "idle" | "engaged" | "resting" | "sleeping" | "bored" | "listening" | "coding" | "creating"
        )
    }

    pub fn circadian_modifiers(hour: i32) -> CircadianModifiers {
        let h = hour.rem_euclid(24);
        let (phase, energy_drain_multiplier, focus_gain_multiplier, boredom_gain_multiplier, mood_bias) = match h {
            5..=11 => ("morning", 0.88, 1.12, 0.90, 4.0),
            12..=16 => ("afternoon", 1.0, 1.0, 1.0, 0.0),
            17..=21 => ("evening", 1.04, 0.92, 0.95, -1.5),
            _ => ("night", 1.18, 0.74, 0.85, -4.0),
        };
        CircadianModifiers {
            phase: phase.to_string(),
            energy_drain_multiplier,
            focus_gain_multiplier,
            boredom_gain_multiplier,
            mood_bias,
        }
    }

    pub fn default_state(now_ms: u64) -> PetState {
        let circadian = circadian_modifiers(12);
        PetState {
            version: PET_STATE_VERSION,
            energy: 78.0,
            focus: 55.0,
            mood: 65.0,
            boredom: 12.0,
            activity: "idle".to_string(),
            mood_label: "content".to_string(),
            last_interaction_ms: now_ms,
            last_session_ms: now_ms,
            last_tick_ms: now_ms,
            day_key: 0,
            time_of_day: circadian.phase.clone(),
            circadian,
        }
    }

    fn normalize_state(mut state: PetState, now_ms: u64) -> PetState {
        state.version = PET_STATE_VERSION;
        state.energy = clamp_pct(state.energy);
        state.focus = clamp_pct(state.focus);
        state.mood = clamp_pct(state.mood);
        state.boredom = clamp_pct(state.boredom);
        if state.last_interaction_ms == 0 {
            state.last_interaction_ms = now_ms;
        }
        if state.last_session_ms == 0 {
            state.last_session_ms = now_ms;
        }
        if state.last_tick_ms == 0 {
            state.last_tick_ms = now_ms;
        }
        if !is_known_activity(&state.activity) {
            state.activity = "idle".to_string();
        }
        if state.time_of_day.is_empty() {
            state.time_of_day = "afternoon".to_string();
        }
        if state.mood_label.is_empty() {
            state.mood_label = derive_mood_label(&state).to_string();
        }
        state
    }

    fn derive_mood_label(state: &PetState) -> &'static str {
        if state.activity == "sleeping" {
            return "sleepy";
        }
        if state.activity == "bored" || state.boredom >= 68.0 {
            return "bored";
        }
        if state.energy >= 80.0 && state.focus >= 60.0 && state.mood >= 68.0 && state.boredom < 35.0 {
            return "energized";
        }
        if state.mood >= 72.0 && state.energy >= 45.0 {
            return "happy";
        }
        if state.mood >= 56.0 {
            return "content";
        }
        if state.mood >= 40.0 {
            return "calm";
        }
        if state.energy < 32.0 {
            return "tired";
        }
        "weary"
    }

    /// Pure simulation step. Updates every 3s in the background timer, with elapsed
    /// clamped so a suspended/laptop-sleep gap cannot spike or underflow the state.
    pub fn run_tick(state: &PetState, context: &PetTickContext, elapsed_secs: f32) -> PetState {
        let elapsed = if elapsed_secs.is_finite() {
            elapsed_secs.clamp(0.0, TICK_CATCHUP_CAP_SECS)
        } else {
            0.0
        };

        let circadian = circadian_modifiers(context.hour);
        let mut next = normalize_state(state.clone(), context.now_ms);
        let was_sleeping = next.activity == "sleeping";

        next.last_session_ms = context.now_ms;
        next.last_tick_ms = context.now_ms;
        next.day_key = context.day_key;
        next.time_of_day = circadian.phase.clone();
        next.circadian = circadian.clone();

        let idle_seconds = context.now_ms.saturating_sub(next.last_interaction_ms) / 1000;
        let interaction_recent =
            next.last_interaction_ms > 0 && idle_seconds <= INTERACTION_RECENT_SECS;
        let category = context.active_category.trim().to_lowercase();
        let is_coding = category == "coding" || (context.agent_active && category != "design");
        let is_creating = category == "design";
        let is_listening = category == "listening";
        let productive = is_coding || is_creating;

        let low_energy = next.energy < 18.0;
        let night_sleepy = circadian.phase == "night"
            && !productive
            && !interaction_recent
            && idle_seconds >= 120;
        let long_idle_sleepy = !productive
            && !interaction_recent
            && idle_seconds >= 1800
            && next.energy < 35.0;
        let critical_fatigue = next.energy <= 8.0 && !interaction_recent;
        let stay_asleep = was_sleeping && next.energy < 30.0 && !interaction_recent;
        let sleeping = critical_fatigue
            || stay_asleep
            || low_energy
            || night_sleepy
            || long_idle_sleepy;

        let activity = if productive && !critical_fatigue && !stay_asleep {
            if is_coding {
                "coding"
            } else {
                "creating"
            }
        } else if interaction_recent {
            "engaged"
        } else if sleeping {
            "sleeping"
        } else if is_listening {
            "listening"
        } else if next.boredom >= 64.0 && idle_seconds >= 45 {
            "bored"
        } else if idle_seconds >= 150 && !productive {
            "resting"
        } else {
            "idle"
        };
        next.activity = activity.to_string();

        let energy_rate = match activity {
            "sleeping" => 0.19,
            "resting" => 0.075,
            "engaged" => 0.02,
            "listening" => -0.012,
            "coding" => -0.045,
            "creating" => -0.032,
            "bored" => -0.018,
            _ => -0.006,
        };
        let energy_delta = if energy_rate < 0.0 {
            energy_rate * circadian.energy_drain_multiplier
        } else {
            energy_rate
        };
        next.energy = clamp_pct(next.energy + energy_delta * elapsed);

        let focus_rate = match activity {
            "sleeping" => -0.035,
            "resting" => -0.018,
            "engaged" => 0.01,
            "listening" => 0.012,
            "coding" => 0.085 * circadian.focus_gain_multiplier,
            "creating" => 0.07 * circadian.focus_gain_multiplier,
            "bored" => -0.03,
            _ => -0.012,
        };
        next.focus = clamp_pct(next.focus + focus_rate * elapsed);

        let boredom_rate = match activity {
            "sleeping" => 0.004,
            "resting" => 0.015,
            "engaged" => -0.22,
            "listening" => -0.065,
            "coding" => -0.06,
            "creating" => -0.055,
            "bored" => 0.055,
            _ => 0.03,
        };
        let boredom_delta = if boredom_rate > 0.0 {
            boredom_rate * circadian.boredom_gain_multiplier
        } else {
            boredom_rate
        };
        next.boredom = clamp_pct(next.boredom + boredom_delta * elapsed);

        let mut mood_target = 50.0
            + (next.energy - 50.0) * 0.20
            + (next.focus - 50.0) * 0.12
            - next.boredom * 0.30
            + circadian.mood_bias;
        if activity == "listening" {
            mood_target += 6.0;
        }
        if activity == "engaged" || interaction_recent {
            mood_target += 8.0;
        }
        if activity == "sleeping" {
            mood_target += 2.0;
        }
        let mood_target = clamp_pct(mood_target);
        let mood_alpha = 1.0 - (-elapsed * 0.06).exp();
        next.mood = clamp_pct(next.mood + (mood_target - next.mood) * mood_alpha);

        next.mood_label = derive_mood_label(&next).to_string();
        next
    }

    pub fn apply_interaction(state: &PetState, now_ms: u64) -> PetState {
        let mut next = normalize_state(state.clone(), now_ms);
        next.last_interaction_ms = now_ms;
        next.energy = clamp_pct(next.energy + 1.5);
        next.focus = clamp_pct(next.focus + 0.5);
        next.mood = clamp_pct(next.mood + 4.0);
        next.boredom = clamp_pct(next.boredom - 14.0);
        if matches!(next.activity.as_str(), "idle" | "resting" | "sleeping" | "bored") {
            next.activity = "engaged".to_string();
        }
        next.mood_label = derive_mood_label(&next).to_string();
        next
    }

    fn pet_state_path() -> Option<PathBuf> {
        crate::user_home_dir().map(|home| home.join(".pixo").join("pet_state.json"))
    }

    fn load_state_from_path(path: &Path, now_ms: u64) -> PetState {
        if let Ok(raw) = fs::read_to_string(path) {
            if let Ok(parsed) = serde_json::from_str::<PetState>(&raw) {
                return normalize_state(parsed, now_ms);
            }
        }
        default_state(now_ms)
    }

    fn save_state_to_path(path: &Path, state: &PetState) -> Result<(), String> {
        let parent = path.parent().unwrap_or(path);
        fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create pet state directory: {}", e))?;
        let json = serde_json::to_string_pretty(state)
            .map_err(|e| format!("Could not serialize pet state: {}", e))?;

        // Same-directory temp file + rename. On Windows, fall back to a backup swap
        // if replacing an existing target fails.
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, json.as_bytes())
            .map_err(|e| format!("Could not write pet state temp file: {}", e))?;
        if let Err(first_err) = fs::rename(&tmp, path) {
            let backup = path.with_extension("json.bak");
            let _ = fs::remove_file(&backup);
            if path.exists() {
                fs::rename(path, &backup).map_err(|e| {
                    let _ = fs::remove_file(&tmp);
                    format!("Could not stage pet state backup ({}): {}", first_err, e)
                })?;
            }
            if let Err(e) = fs::rename(&tmp, path) {
                let _ = fs::rename(&backup, path);
                let _ = fs::remove_file(&tmp);
                return Err(format!("Could not replace pet state: {}", e));
            }
            let _ = fs::remove_file(&backup);
        }
        Ok(())
    }

    fn ensure_state<'a>(guard: &'a mut Option<PetState>, now_ms: u64) -> &'a mut PetState {
        guard.get_or_insert_with(|| match pet_state_path() {
            Some(path) => load_state_from_path(&path, now_ms),
            None => default_state(now_ms),
        })
    }

    pub fn get_pet_state() -> PetState {
        let now_ms = current_time_ms();
        let mut guard = PET_STATE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        ensure_state(&mut guard, now_ms).clone()
    }

    pub fn note_pet_interaction() -> PetState {
        let now_ms = current_time_ms();
        let mut guard = PET_STATE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let next = {
            let current = ensure_state(&mut guard, now_ms);
            apply_interaction(current, now_ms)
        };
        if let Some(path) = pet_state_path() {
            let _ = save_state_to_path(&path, &next);
        }
        *guard = Some(next.clone());
        next
    }

    fn current_context(now_ms: u64) -> PetTickContext {
        let clock = crate::local_clock_now();
        let active_category = crate::active_window::poll_active_app().category;
        let agent_active = crate::AGENT_STATE.load(Ordering::SeqCst) != 0;
        PetTickContext {
            now_ms,
            hour: clock.hour,
            day_key: clock.day_key,
            active_category,
            agent_active,
        }
    }

    pub fn tick_pet_state(
        context: &PetTickContext,
        elapsed_secs: f32,
        persist: bool,
    ) -> PetState {
        let mut guard = PET_STATE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let next = {
            let current = ensure_state(&mut guard, context.now_ms);
            run_tick(current, context, elapsed_secs)
        };
        if persist {
            if let Some(path) = pet_state_path() {
                let _ = save_state_to_path(&path, &next);
            }
        }
        *guard = Some(next.clone());
        next
    }

    /// Lightweight 3-second timer separate from the 30-second routine scheduler.
    /// Emits read-only `pixo://pet-state` snapshots; no network or LLM calls.
    pub fn start_loop(app: tauri::AppHandle) {
        let _ = std::thread::Builder::new()
            .name("pixo-pet-state".to_string())
            .spawn(move || {
                let mut last = std::time::Instant::now();
                let mut tick_count: u64 = 0;
                loop {
                    let elapsed = last.elapsed().as_secs_f32();
                    last = std::time::Instant::now();
                    let now_ms = current_time_ms();
                    let context = current_context(now_ms);
                    let persist = tick_count % PERSIST_EVERY_TICKS == 0;
                    let next = tick_pet_state(&context, elapsed, persist);
                    let _ = app.emit("pixo://pet-state", &next);
                    tick_count = tick_count.wrapping_add(1);
                    std::thread::sleep(Duration::from_secs(TICK_INTERVAL_SECS));
                }
            });
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn ctx(now_ms: u64, hour: i32, category: &str) -> PetTickContext {
            PetTickContext {
                now_ms,
                hour,
                day_key: 20_000,
                active_category: category.to_string(),
                agent_active: false,
            }
        }

        #[test]
        fn circadian_phases_and_modifiers_cover_the_day() {
            assert_eq!(circadian_modifiers(8).phase, "morning");
            assert_eq!(circadian_modifiers(14).phase, "afternoon");
            assert_eq!(circadian_modifiers(19).phase, "evening");
            assert_eq!(circadian_modifiers(23).phase, "night");
            assert_eq!(circadian_modifiers(-1).phase, "night");
            let morning = circadian_modifiers(8);
            let night = circadian_modifiers(23);
            assert!(night.energy_drain_multiplier > morning.energy_drain_multiplier);
            assert!(night.focus_gain_multiplier < morning.focus_gain_multiplier);
            assert!(morning.mood_bias > night.mood_bias);
        }

        #[test]
        fn coding_increases_focus_and_reduces_boredom() {
            let now = 1_700_000_000_000;
            let mut state = default_state(now);
            state.energy = 80.0;
            state.focus = 40.0;
            state.boredom = 60.0;
            state.last_interaction_ms = now - 120_000;
            state.last_tick_ms = now - 3_000;
            let next = run_tick(&state, &ctx(now, 14, "coding"), 10.0);
            assert_eq!(next.activity, "coding");
            assert!(next.focus > 40.0);
            assert!(next.boredom < 60.0);
            assert!(next.energy < 80.0);
            assert_eq!(next.last_session_ms, now);
            assert_eq!(next.day_key, 20_000);
        }

        #[test]
        fn low_energy_sleeps_and_recovers() {
            let now = 1_700_000_000_000;
            let mut state = default_state(now);
            state.energy = 10.0;
            state.focus = 45.0;
            state.boredom = 20.0;
            state.last_interaction_ms = now - 300_000;
            let next = run_tick(&state, &ctx(now, 14, "neutral"), 10.0);
            assert_eq!(next.activity, "sleeping");
            assert!(next.energy > 10.0);
            assert_eq!(next.mood_label, "sleepy");
        }

        #[test]
        fn recent_interaction_wakes_and_engages() {
            let now = 1_700_000_000_000;
            let mut state = default_state(now);
            state.energy = 70.0;
            state.boredom = 80.0;
            state.activity = "sleeping".to_string();
            state.last_interaction_ms = now - 1_000;
            let next = run_tick(&state, &ctx(now, 14, "neutral"), 3.0);
            assert_eq!(next.activity, "engaged");
            assert!(next.boredom < 80.0);
            assert_eq!(next.last_interaction_ms, now - 1_000);
        }

        #[test]
        fn apply_interaction_updates_context_and_state() {
            let now = 1_700_000_000_000;
            let mut state = default_state(now);
            state.energy = 40.0;
            state.mood = 40.0;
            state.boredom = 70.0;
            state.activity = "sleeping".to_string();
            let next = apply_interaction(&state, now + 5_000);
            assert_eq!(next.last_interaction_ms, now + 5_000);
            assert!(next.energy > 40.0);
            assert!(next.mood > 40.0);
            assert!(next.boredom < 70.0);
            assert_eq!(next.activity, "engaged");
        }

        #[test]
        fn run_tick_clamps_elapsed_and_values() {
            let now = 1_700_000_000_000;
            let mut state = default_state(now);
            state.energy = 99.9;
            state.focus = 99.9;
            state.mood = 99.9;
            state.boredom = 0.1;
            let next = run_tick(&state, &ctx(now + 3_000, 12, "coding"), f32::INFINITY);
            assert!(next.energy.is_finite());
            assert!(next.focus.is_finite());
            assert!(next.mood.is_finite());
            assert!(next.boredom.is_finite());
            assert!(next.energy >= 0.0 && next.energy <= 100.0);
            assert!(next.focus >= 0.0 && next.focus <= 100.0);
            assert!(next.mood >= 0.0 && next.mood <= 100.0);
            assert!(next.boredom >= 0.0 && next.boredom <= 100.0);
        }

        #[test]
        fn serialization_roundtrip_uses_camel_case() {
            let now = 1_700_000_000_000;
            let state = default_state(now);
            let json = serde_json::to_string(&state).unwrap();
            assert!(json.contains("\"lastInteractionMs\""));
            assert!(json.contains("\"energyDrainMultiplier\""));
            assert!(json.contains("\"timeOfDay\""));
            let parsed: PetState = serde_json::from_str(&json).unwrap();
            assert_eq!(parsed, state);
        }

        #[test]
        fn atomic_persistence_roundtrip_and_corrupt_fallback() {
            let now = 1_700_000_000_000;
            let dir = std::env::temp_dir().join(format!(
                "pixo_pet_state_test_{}_{}",
                std::process::id(),
                current_time_ms()
            ));
            let path = dir.join("pet_state.json");

            let mut state = default_state(now);
            state.energy = 42.5;
            state.boredom = 71.0;
            state.activity = "bored".to_string();
            state.last_interaction_ms = now - 90_000;
            save_state_to_path(&path, &state).unwrap();

            let loaded = load_state_from_path(&path, now);
            assert!((loaded.energy - 42.5).abs() < 0.001);
            assert!((loaded.boredom - 71.0).abs() < 0.001);
            assert_eq!(loaded.activity, "bored");
            assert_eq!(loaded.last_interaction_ms, now - 90_000);

            fs::write(&path, "{ not valid json").unwrap();
            let fallback = load_state_from_path(&path, now);
            assert_eq!(fallback.version, PET_STATE_VERSION);
            assert!((fallback.energy - 78.0).abs() < 0.001);

            let _ = fs::remove_dir_all(&dir);
        }
    }
}

/// Hosts Tauri command wrappers in a submodule so `#[tauri::command]` macro exports
/// do not collide (E0255) with `pub` functions defined at the crate root.
pub mod commands {
    use serde::{Deserialize, Serialize};
    use std::fs;
    use std::path::PathBuf;
    use crate::user_home_dir;

    #[tauri::command]
    pub fn set_click_through(window: tauri::WebviewWindow, ignore: bool) -> Result<(), String> {
        window
            .set_ignore_cursor_events(ignore)
            .map_err(|e| format!("Failed to update cursor pass-through: {}", e))
    }

    #[tauri::command]
    pub fn get_cursor_client_pos(
        window: tauri::WebviewWindow,
    ) -> Result<super::CursorClientPos, String> {
        let cursor = window
            .cursor_position()
            .map_err(|e| format!("Failed to read cursor position: {}", e))?;
        let win_pos = window
            .inner_position()
            .map_err(|e| format!("Failed to read window position: {}", e))?;
        let scale = window.scale_factor().unwrap_or(1.0).max(0.1);
        Ok(super::CursorClientPos {
            x: (cursor.x - win_pos.x as f64) / scale,
            y: (cursor.y - win_pos.y as f64) / scale,
        })
    }

    #[tauri::command]
    pub fn get_active_app() -> super::active_window::ActiveAppInfo {
        super::active_window::poll_active_app()
    }

    #[tauri::command]
    pub fn get_work_area(window: tauri::WebviewWindow) -> Result<super::WorkAreaMetrics, String> {
        super::window_manager::get_current_work_area(&window)
    }

    #[tauri::command]
    pub fn get_all_monitors(
        window: tauri::WebviewWindow,
    ) -> Vec<super::window_manager::MonitorBounds> {
        super::window_manager::collect_monitors(&window)
    }

    #[tauri::command]
    pub fn get_window_outer_pos(
        window: tauri::WebviewWindow,
    ) -> Result<super::window_manager::WindowOuterBounds, String> {
        let pos = window.outer_position().map_err(|e| e.to_string())?;
        let size = window.outer_size().map_err(|e| e.to_string())?;
        Ok(super::window_manager::WindowOuterBounds {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        })
    }

    #[tauri::command]
    pub fn move_pet_window(
        window: tauri::WebviewWindow,
        x: i32,
        y: i32,
    ) -> Result<super::window_manager::DragStateResult, String> {
        let (cx, cy) = super::window_manager::move_window_physical(&window, x, y)?;
        Ok(super::window_manager::DragStateResult {
            active: false,
            moved: true,
            x: cx,
            y: cy,
        })
    }

    #[tauri::command]
    pub fn begin_pet_drag(
        window: tauri::WebviewWindow,
    ) -> Result<super::window_manager::DragStateResult, String> {
        super::window_manager::begin_drag(&window)
    }

    #[tauri::command]
    pub fn update_pet_drag(
        window: tauri::WebviewWindow,
    ) -> Result<super::window_manager::DragStateResult, String> {
        super::window_manager::update_drag(&window)
    }

    #[tauri::command]
    pub fn end_pet_drag(
        window: tauri::WebviewWindow,
    ) -> Result<super::window_manager::DragStateResult, String> {
        super::window_manager::end_drag(&window)
    }

    #[tauri::command]
    pub fn get_fullscreen_status() -> super::window_manager::FullscreenStatus {
        let st = super::window_manager::state()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        super::window_manager::FullscreenStatus {
            active: st.hidden_by_fullscreen,
            hidden_by_fullscreen: st.hidden_by_fullscreen,
        }
    }

    #[tauri::command]
    pub fn get_exe_filename() -> String {
        super::pet_tools::get_exe_filename()
    }

    #[tauri::command]
    pub fn panic_clean() -> super::pet_tools::PanicCleanResult {
        super::pet_tools::panic_clean()
    }

    #[tauri::command]
    pub fn panic_clean_preview() -> super::pet_tools::PanicCleanPreview {
        super::pet_tools::panic_clean_preview()
    }

    #[tauri::command]
    pub fn get_panic_clean_journal() -> super::pet_tools::PanicCleanJournal {
        super::pet_tools::load_panic_clean_journal()
    }

    #[tauri::command]
    pub fn undo_panic_clean(
        moves: Vec<super::pet_tools::FileMove>,
    ) -> super::pet_tools::ToolResult {
        super::pet_tools::undo_panic_clean(moves)
    }

    #[tauri::command]
    pub fn get_media_status() -> super::pet_tools::MediaStatus {
        super::pet_tools::get_media_status()
    }

    #[tauri::command]
    pub fn open_safe_url(url: String) -> Result<(), String> {
        super::pet_tools::open_url_os(&url)
    }

    #[tauri::command]
    pub fn launch_workspace(mode: String) -> super::pet_tools::ToolResult {
        super::pet_tools::launch_workspace(&mode)
    }

    #[tauri::command]
    pub fn run_safe_macro(macro_id: String) -> super::pet_tools::ToolResult {
        super::pet_tools::run_macro(&macro_id)
    }

    #[tauri::command]
    pub fn read_clipboard_text() -> String {
        let clip = super::pet_tools::read_clipboard_os();
        if clip.is_empty() {
            super::read_clipboard_plain()
        } else {
            clip
        }
    }

    #[tauri::command]
    pub fn write_clipboard_text(text: String) -> bool {
        super::pet_tools::write_clipboard_os(&text)
    }

    #[tauri::command]
    pub fn search_user_files(query: String) -> Vec<super::FileSearchResult> {
        super::search_user_files(query)
    }

    #[tauri::command]
    pub fn cancel_file_search() {
        super::finder::cancel_search();
    }

    #[tauri::command]
    pub fn read_local_document(path: String) -> Result<String, String> {
        super::read_local_document(path)
    }

    #[tauri::command]
    pub fn read_local_document_detailed(
        path: String,
    ) -> Result<super::DetailedDocumentResult, String> {
        super::read_local_document_detailed(path)
    }

    #[tauri::command]
    pub fn open_local_path(path: String) -> Result<(), String> {
        super::open_local_path(path)
    }

    #[tauri::command]
    pub fn reveal_local_path(path: String) -> Result<(), String> {
        super::reveal_local_path(path)
    }

    #[tauri::command]
    pub fn get_default_projects_dir() -> String {
        super::get_default_projects_dir()
    }

    #[tauri::command]
    pub fn open_in_vscode(folder_path: String, file_path: Option<String>) -> Result<String, String> {
        super::open_in_vscode(folder_path, file_path)
    }

    #[tauri::command]
    pub fn stream_write_file(
        file_path: String,
        content: String,
        append: bool,
    ) -> Result<usize, String> {
        super::stream_write_file(file_path, content, append)
    }

    #[tauri::command]
    pub fn open_text_in_editor(
        filename: String,
        content: String,
        overwrite: Option<bool>,
    ) -> Result<String, String> {
        super::open_text_in_editor(filename, content, overwrite)
    }

    #[tauri::command]
    pub fn read_active_screen_text() -> super::ActiveScreenText {
        super::read_active_screen_text()
    }

    #[tauri::command]
    pub fn write_to_notepad(filename: Option<String>, content: String) -> Result<String, String> {
        super::write_to_notepad(filename, content)
    }

    #[tauri::command]
    pub fn open_url_or_app(target: String) -> Result<String, String> {
        super::open_url_or_app(target)
    }

    #[tauri::command]
    pub fn find_local_files(query: String) -> Result<Vec<super::LocalFileResult>, String> {
        super::find_local_files(query)
    }

    #[tauri::command]
    pub fn read_local_file(path: String) -> Result<String, String> {
        super::read_local_file(path)
    }

    #[tauri::command]
    pub fn read_local_file_chunk(
        path: String,
        offset: usize,
    ) -> Result<super::FileChunkResult, String> {
        super::read_local_file_chunk(path, offset)
    }

    #[tauri::command]
    pub fn scaffold_and_open_vscode(project_name: String, files: Vec<(String, String)>) -> Result<String, String> {
        super::scaffold_and_open_vscode(project_name, files)
    }

    #[tauri::command]
    pub fn read_active_screen() -> Result<String, String> {
        super::read_active_screen()
    }

    #[tauri::command]
    pub fn toggle_keep_awake(enabled: bool) -> Result<bool, String> {
        super::toggle_keep_awake(enabled)
    }

    #[tauri::command]
    pub fn compress_image(path: String) -> Result<super::CompressImageResult, String> {
        super::compress_image(path)
    }

    #[tauri::command]
    pub fn check_call_active() -> super::CallStatus {
        super::check_call_active()
    }

    #[derive(Debug, Clone, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct AgentHooksStatus {
        pub listener_active: bool,
        pub claude_code_installed: bool,
        pub cursor_installed: bool,
        pub opencode_installed: bool,
        pub gemini_cli_installed: bool,
        pub hook_script_path: String,
    }

    #[tauri::command]
    pub fn check_agent_hooks() -> AgentHooksStatus {
        let home = user_home_dir().unwrap_or_else(|| PathBuf::from("."));
        let pixo_dir = home.join(".pixo");
        let hook_script_path = pixo_dir.join("pixo-hook.js").to_string_lossy().to_string();
        
        let listener_active = true;
        let claude_dir = home.join(".claude");
        let claude_settings = claude_dir.join("settings.json");
        let claude_code_installed = claude_settings.exists();
        
        let cursor_installed = pixo_dir.join("cursor-hook.txt").exists();
        let opencode_installed = pixo_dir.join("opencode-hook.txt").exists();
        let gemini_cli_installed = pixo_dir.join("gemini-cli-hook.txt").exists();
        
        AgentHooksStatus {
            listener_active,
            claude_code_installed,
            cursor_installed,
            opencode_installed,
            gemini_cli_installed,
            hook_script_path,
        }
    }

    #[tauri::command]
    pub fn install_agent_hooks(agent: String) -> Result<String, String> {
        let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
        let pixo_dir = home.join(".pixo");
        fs::create_dir_all(&pixo_dir).map_err(|e| format!("Could not create .pixo directory: {}", e))?;
        
        let agent_lower = agent.to_lowercase();
        
        match agent_lower.as_str() {
            "claude-code" => {
                let claude_dir = home.join(".claude");
                fs::create_dir_all(&claude_dir).map_err(|e| format!("Could not create .claude directory: {}", e))?;
                let settings_path = claude_dir.join("settings.json");
                
                let existing: Option<serde_json::Value> = if settings_path.exists() {
                    fs::read_to_string(&settings_path)
                        .ok()
                        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                } else {
                    None
                };
                
                let mut settings = existing.unwrap_or(serde_json::json!({
                    "hooks": {}
                }));
                
                let hooks = settings
                    .as_object()
                    .and_then(|obj| obj.get("hooks").and_then(|h| h.as_object()))
                    .cloned()
                    .unwrap_or_else(|| serde_json::Map::new());
                
                let pixo_hooks = serde_json::json!({
                    "UserPromptSubmit": {
                        "command": "curl",
                        "args": ["-s", "-X", "POST", "http://127.0.0.1:47621/react", "-H", "Content-Type: application/json", "-d", "{\"state\": \"running\", \"source\": \"claude-code\"}"]
                    },
                    "PreToolUse": {
                        "command": "curl",
                        "args": ["-s", "-X", "POST", "http://127.0.0.1:47621/react", "-H", "Content-Type: application/json", "-d", "{\"state\": \"editing\", \"source\": \"claude-code\"}"]
                    },
                    "Stop": {
                        "command": "curl",
                        "args": ["-s", "-X", "POST", "http://127.0.0.1:47621/react", "-H", "Content-Type: application/json", "-d", "{\"state\": \"success\", \"source\": \"claude-code\"}"]
                    },
                    "StopFailure": {
                        "command": "curl",
                        "args": ["-s", "-X", "POST", "http://127.0.0.1:47621/react", "-H", "Content-Type: application/json", "-d", "{\"state\": \"failed\", \"source\": \"claude-code\"}"]
                    }
                });
                
                let mut merged_hooks = serde_json::Map::new();
                for (key, value) in hooks {
                    merged_hooks.insert(key, value);
                }
                for (key, value) in pixo_hooks.as_object().unwrap() {
                    merged_hooks.insert(key.clone(), value.clone());
                }
                
                settings["hooks"] = serde_json::Value::Object(merged_hooks);
                
                fs::write(&settings_path, serde_json::to_string_pretty(&settings).unwrap_or_default())
                    .map_err(|e| format!("Could not write Claude settings: {}", e))?;
                
                Ok(format!("Claude Code hooks installed in {}", settings_path.display()))
            },
            "cursor" | "opencode" | "gemini-cli" => {
                let hook_script = pixo_dir.join("pixo-hook.js");
                
                let script_content = r#"#!/usr/bin/env node
const hooks = {
  pixo_react: (state, source) => {
    fetch('http://127.0.0.1:47621/react', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, source })
    }).catch(e => console.error('PIXO hook error:', e));
  },
  pixo_say: (text) => {
    fetch('http://127.0.0.1:47621/say', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    }).catch(e => console.error('PIXO hook error:', e));
  }
};

const input = process.stdin;
input.setEncoding('utf8');
let buffer = '';
input.on('data', chunk => {
  buffer += chunk;
  const lines = buffer.split('\n');
  buffer = lines.pop() || '';
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.method === 'pixo_react') {
        hooks.pixo_react(msg.params?.state || 'running', msg.params?.source || 'unknown');
        process.stdout.write(JSON.stringify({ result: 'ok' }) + '\n');
      } else if (msg.method === 'pixo_say') {
        hooks.pixo_say(msg.params?.text || '');
        process.stdout.write(JSON.stringify({ result: 'ok' }) + '\n');
      }
    } catch (e) {
      process.stderr.write('PIXO parse error: ' + e.message + '\n');
    }
  }
});
process.stdout.write(JSON.stringify({ status: 'ready', port: 47621 }) + '\n');
"#;
                
                fs::write(&hook_script, script_content)
                    .map_err(|e| format!("Could not write hook script: {}", e))?;
                
                let marker = pixo_dir.join(format!("{}-hook.txt", agent_lower));
                fs::write(&marker, "installed")
                    .map_err(|e| format!("Could not write marker: {}", e))?;
                
                Ok(format!(
                    "{} hook configured. Connect via: node {}",
                    agent, hook_script.display()
                ))
            },
            _ => Err(format!("Unknown agent: {}. Supported: claude-code, cursor, opencode, gemini-cli", agent))
        }
    }

    #[tauri::command]
    pub fn expand_window(window: tauri::WebviewWindow) -> Result<(), String> {
        super::window_manager::expand_window_anchored(&window)
    }

    #[tauri::command]
    pub fn collapse_window(window: tauri::WebviewWindow) -> Result<(), String> {
        super::window_manager::collapse_window_restore(&window)
    }

    #[tauri::command]
    pub fn get_agent_status() -> super::AgentStatus {
        super::get_agent_status()
    }

    #[tauri::command]
    pub fn set_agent_state(payload: super::AgentStatePayload) -> Result<(), String> {
        super::set_agent_state(payload)
    }

    #[tauri::command]
    pub fn get_agent_say_text() -> String {
        super::get_agent_say_text()
    }

    #[tauri::command]
    pub fn clear_agent_say_text() -> Result<(), String> {
        super::clear_agent_say_text()
    }

    #[tauri::command]
    pub fn generate_deliverable(kind: String, filename: String, content: String) -> Result<super::DeliverableResult, String> {
        super::generate_deliverable(kind, filename, content)
    }

    #[tauri::command]
    pub fn manage_routine(action: String, task: Option<super::RoutineTask>) -> Result<Vec<super::RoutineTask>, String> {
        super::manage_routine(action, task)
    }

    #[tauri::command]
    pub fn run_routine_task(task_id: String) -> Result<super::RoutineResult, String> {
        super::run_routine_task(task_id)
    }

    #[tauri::command]
    pub fn check_scheduled_tasks() -> Result<Vec<super::RoutineTask>, String> {
        super::check_scheduled_tasks()
    }

    #[tauri::command]
    pub fn start_mcp_server() -> Result<String, String> {
        use std::process::Stdio;
        use std::sync::atomic::Ordering;

        let port: u16 = std::env::var("PIXO_MCP_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(47621);

        // Idempotent start with dead-child cleanup so restarts work cleanly.
        let mut slot = super::MCP_SERVER_LOCK.lock().map_err(|e| e.to_string())?;
        if let Some(child) = slot.as_mut() {
            match child.try_wait() {
                Ok(None) => {
                    return super::mcp_server_url()
                        .ok_or_else(|| "MCP server already running".to_string());
                }
                _ => {
                    *slot = None;
                    super::MCP_RUNNING.store(false, Ordering::SeqCst);
                }
            }
        }

        let exe_path = std::env::current_exe()
            .map_err(|e| format!("Could not locate current executable: {}", e))?;
        let mut cmd = std::process::Command::new(exe_path);
        cmd.arg("--pixo-mcp");
        cmd.arg(port.to_string());
        cmd.stdin(Stdio::piped());
        cmd.stdout(Stdio::null());
        cmd.stderr(Stdio::null());
        let child = cmd
            .spawn()
            .map_err(|e| format!("Could not start MCP server: {}", e))?;
        *slot = Some(child);

        super::record_mcp_state(port)
    }

    #[tauri::command]
    pub fn get_pet_state() -> super::pet_state::PetState {
        super::pet_state::get_pet_state()
    }

    #[tauri::command]
    pub fn note_pet_interaction() -> super::pet_state::PetState {
        super::pet_state::note_pet_interaction()
    }
}

pub fn run() {
    use tauri::{
        menu::{Menu, MenuItem},
        tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
        Emitter, Manager,
    };
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            let _ = app.emit("tray:open-hud", ());
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
                        .plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app.emit("tray:toggle-hud", ());
                    }
                })
                .build(),
        )
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                // Keep small 130x150 independent window; restore saved position or place bottom-right
                window_manager::initialize_window(&win);
                let _ = win.set_ignore_cursor_events(true);

                // Track manual moves, DPI changes, and focus loss without teleporting the pet
                let win_clone = win.clone();
                win.on_window_event(move |event| match event {
                    tauri::WindowEvent::Moved(pos) => {
                        window_manager::handle_window_moved(*pos);
                    }
                    tauri::WindowEvent::ScaleFactorChanged { .. } => {
                        window_manager::handle_scale_factor_changed(&win_clone);
                        let _ = win_clone.emit("display-metrics-changed", ());
                    }
                    tauri::WindowEvent::Focused(focused) => {
                        let _ = win_clone.emit("pixo://focus-changed", *focused);
                        let _ = win_clone.emit("window:focus-changed", *focused);
                        if !*focused {
                            let should_collapse = {
                                let st = window_manager::state()
                                    .lock()
                                    .unwrap_or_else(|e| e.into_inner());
                                st.is_expanded && !st.hidden_by_fullscreen
                            };
                            if should_collapse {
                                let _ = window_manager::collapse_window_restore(&win_clone);
                            }
                        }
                    }
                    _ => {}
                });
            }

            let _ = app.global_shortcut().register("Alt+Space").unwrap_or_else(|_| app.global_shortcut().register("Ctrl+Alt+P").unwrap_or_else(|_| ()));

            let toggle_hud_item =
                MenuItem::with_id(app, "toggle_hud", "Toggle Pet HUD", true, None::<&str>)?;
            let pause_item =
                MenuItem::with_id(app, "pause", "Pause / Resume Pet", true, None::<&str>)?;
            let settings_item = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Pixo", true, None::<&str>)?;
            let menu =
                Menu::with_items(app, &[&toggle_hud_item, &pause_item, &settings_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("Pixo")
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id.as_ref() {
                    "toggle_hud" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app_handle.emit("tray:toggle-hud", ());
                    }
                    "pause" => {
                        let _ = app_handle.emit("tray:toggle-pause", ());
                    }
                    "settings" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app_handle.emit("tray:open-settings", ());
                    }
                    "quit" => {
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app_handle.emit("tray:toggle-hud", ());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            start_os_superpowers(app.handle().clone());

            // Start coding-agent HTTP listener
            start_agent_listener(app.handle().clone());

            // Start local routine scheduler (fires even when HUD is closed)
            start_routine_scheduler(app.handle().clone());

            // Start local pet simulation timer (3s read-only snapshots, no network/LLM)
            pet_state::start_loop(app.handle().clone());

            // Start multi-monitor topology guard & full-screen auto-hide/restore watcher
            window_manager::start_window_watcher(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::set_click_through,
            commands::get_cursor_client_pos,
            commands::get_active_app,
            commands::get_work_area,
            commands::get_all_monitors,
            commands::get_window_outer_pos,
            commands::move_pet_window,
            commands::begin_pet_drag,
            commands::update_pet_drag,
            commands::end_pet_drag,
            commands::get_fullscreen_status,
            commands::get_exe_filename,
            commands::panic_clean,
            commands::panic_clean_preview,
            commands::get_panic_clean_journal,
            commands::undo_panic_clean,
            commands::get_media_status,
            commands::open_safe_url,
            commands::launch_workspace,
            commands::run_safe_macro,
            commands::read_clipboard_text,
            commands::write_clipboard_text,
            commands::search_user_files,
            commands::cancel_file_search,
            commands::read_local_document,
            commands::read_local_document_detailed,
            commands::open_local_path,
            commands::reveal_local_path,
            commands::get_default_projects_dir,
            commands::open_in_vscode,
            commands::stream_write_file,
            commands::open_text_in_editor,
            commands::read_active_screen_text,
            commands::write_to_notepad,
            commands::open_url_or_app,
            commands::find_local_files,
            commands::read_local_file,
            commands::read_local_file_chunk,
            commands::scaffold_and_open_vscode,
            commands::read_active_screen,
            commands::toggle_keep_awake,
            commands::expand_window,
            commands::collapse_window,
            commands::compress_image,
            commands::check_call_active,
            commands::check_agent_hooks,
            commands::install_agent_hooks,
            commands::start_mcp_server,
            commands::get_agent_status,
            commands::set_agent_state,
            commands::get_agent_say_text,
            commands::clear_agent_say_text,
            commands::generate_deliverable,
            commands::manage_routine,
            commands::run_routine_task,
            commands::check_scheduled_tasks,
            commands::get_pet_state,
            commands::note_pet_interaction,
            vitals_engine::get_system_vitals,
            eyedropper::pick_screen_color,
            content_search::search_file_contents
        ])
        .run(tauri::generate_context!())
                .expect("error while running Pixo");
}

