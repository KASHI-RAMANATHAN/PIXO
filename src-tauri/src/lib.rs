use serde::Serialize;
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
pub mod vitals_engine;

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
pub fn open_text_in_editor(filename: String, content: String) -> Result<String, String> {
    let home = user_home_dir().ok_or_else(|| "Could not locate home directory.".to_string())?;
    let notes_dir = home.join("Desktop").join("DeskPet-Notes");
    fs::create_dir_all(&notes_dir)
        .map_err(|e| format!("Could not create DeskPet-Notes folder: {}", e))?;

    let safe_stem = sanitize_note_filename(&filename);
    let safe_path = notes_dir.join(format!("{}.txt", safe_stem));
    if has_parent_traversal(&safe_path) || !safe_path.starts_with(&notes_dir) {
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

/// Reads plain text from a local `.pdf`, `.docx`, `.txt`, or `.md` file
/// (used by compound commands such as `find X and summarize it`).
pub fn read_local_document(path: String) -> Result<String, String> {
    let safe_path = validate_allowed_user_path(&path)?;
    if !safe_path.is_file() {
        return Err("File not found.".to_string());
    }
    let ext = safe_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let raw = match ext.as_str() {
        "pdf" => extract_pdf_plain_text(&safe_path).0,
        "docx" => extract_docx_plain_text(&safe_path),
        "txt" | "md" | "markdown" => {
            let bytes = fs::read(&safe_path).unwrap_or_default();
            let capped = if bytes.len() > 512 * 1024 {
                &bytes[..512 * 1024]
            } else {
                &bytes[..]
            };
            String::from_utf8_lossy(capped).to_string()
        }
        _ => return Err("Only .pdf, .docx, .txt, and .md files can be read.".to_string()),
    };
    let (normalized, _truncated) = normalize_plain_text(&raw, MAX_SCREEN_TEXT_CHARS);
    if normalized.is_empty() {
        return Err("Could not extract text from this file.".to_string());
    }
    Ok(normalized)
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

fn fit_window_to_work_area(window: &tauri::WebviewWindow) {
    if let Ok(Some(monitor)) = window.primary_monitor() {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let _ = window.set_position(tauri::LogicalPosition::new(
            area.position.x as f64 / scale,
            area.position.y as f64 / scale,
        ));
        let _ = window.set_size(tauri::LogicalSize::new(
            area.size.width as f64 / scale,
            area.size.height as f64 / scale,
        ));
    }
}

/// Hosts Tauri command wrappers in a submodule so `#[tauri::command]` macro exports
/// do not collide (E0255) with `pub` functions defined at the crate root.
pub mod commands {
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
        let monitor = window
            .primary_monitor()
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "No primary monitor detected".to_string())?;
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        Ok(super::WorkAreaMetrics {
            x: area.position.x as f64 / scale,
            y: area.position.y as f64 / scale,
            width: area.size.width as f64 / scale,
            height: area.size.height as f64 / scale,
            scale_factor: scale,
        })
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
    pub fn search_user_files(query: String) -> Vec<super::FileSearchResult> {
        super::search_user_files(query)
    }

    #[tauri::command]
    pub fn read_local_document(path: String) -> Result<String, String> {
        super::read_local_document(path)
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
    pub fn open_text_in_editor(filename: String, content: String) -> Result<String, String> {
        super::open_text_in_editor(filename, content)
    }

    #[tauri::command]
    pub fn read_active_screen_text() -> super::ActiveScreenText {
        super::read_active_screen_text()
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
                fit_window_to_work_area(&win);
                let _ = win.set_ignore_cursor_events(true);
            }

            let _ = app.global_shortcut().register("CommandOrControl+Shift+P");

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

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::set_click_through,
            commands::get_cursor_client_pos,
            commands::get_active_app,
            commands::get_work_area,
            commands::get_exe_filename,
            commands::panic_clean,
            commands::undo_panic_clean,
            commands::get_media_status,
            commands::open_safe_url,
            commands::launch_workspace,
            commands::run_safe_macro,
            commands::read_clipboard_text,
            commands::search_user_files,
            commands::read_local_document,
            commands::open_local_path,
            commands::reveal_local_path,
            commands::get_default_projects_dir,
            commands::open_in_vscode,
            commands::stream_write_file,
            commands::read_active_screen_text,
            commands::open_text_in_editor,
            commands::toggle_keep_awake,
            commands::compress_image,
            commands::check_call_active,
            vitals_engine::get_system_vitals,
            eyedropper::pick_screen_color,
            content_search::search_file_contents
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pixo");
}




