use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMove {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanicCleanResult {
    pub ok: bool,
    pub moved_count: usize,
    pub folder_tag: String,
    pub summary: String,
    pub detail: String,
    pub moves: Vec<FileMove>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanicCleanPreview {
    pub ok: bool,
    pub count: usize,
    pub folder_tag: String,
    pub summary: String,
    pub detail: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanicCleanJournal {
    pub moves: Vec<FileMove>,
    pub failed: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolResult {
    pub ok: bool,
    pub action: String,
    pub summary: String,
    pub detail: String,
    pub moved_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaStatus {
    pub playing: bool,
    pub app: String,
    pub title: String,
}

/// Returns the running executable's filename (e.g. "DeskPet-Pookie-mochicat-hype.exe")
/// so the frontend can auto-initialize petName/petType/vibe on first launch with zero prompts.
pub fn get_exe_filename() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string()))
        .unwrap_or_default()
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    return std::env::var_os("USERPROFILE").map(PathBuf::from);
    #[cfg(not(target_os = "windows"))]
    return std::env::var_os("HOME").map(PathBuf::from);
}

fn target_clean_dirs() -> Vec<(&'static str, PathBuf)> {
    let Some(home) = home_dir() else {
        return Vec::new();
    };
    let mut dirs = Vec::new();
    let dl = home.join("Downloads");
    if dl.is_dir() {
        dirs.push(("Downloads", dl));
    }
    let dt = home.join("Desktop");
    if dt.is_dir() {
        dirs.push(("Desktop", dt));
    }
    dirs
}

fn today_folder_tag() -> String {
    // Pure std UTC YYYY-MM-DD (zero external crate bloat)
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", year, m, d)
}

fn category_for_ext(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "pdf" | "doc" | "docx" | "txt" | "md" | "csv" | "xls" | "xlsx" | "ppt" | "pptx" | "rtf" => "Docs",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "heic" => "Images",
        "zip" | "tar" | "gz" | "7z" | "rar" | "bz2" => "Zips",
        "dmg" | "exe" | "msi" | "pkg" | "deb" | "rpm" | "appimage" => "Installers",
        _ => "Other",
    }
}

fn unique_dest(folder: &Path, file_name: &str) -> PathBuf {
    let candidate = folder.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(file_name);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext = path.extension().and_then(|s| s.to_str());
    for i in 1..=999 {
        let next_name = match ext {
            Some(e) if !e.is_empty() => format!("{}_{}.{}", stem, i, e),
            _ => format!("{}_{}", stem, i),
        };
        let next = folder.join(next_name);
        if !next.exists() {
            return next;
        }
    }
    candidate
}

fn journal_file_path() -> Option<PathBuf> {
    home_dir().map(|h| h.join(".pixo").join("panic_clean_journal.json"))
}

pub fn load_panic_clean_journal() -> PanicCleanJournal {
    let Some(path) = journal_file_path() else {
        return PanicCleanJournal::default();
    };
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<PanicCleanJournal>(&s).ok())
        .unwrap_or_default()
}

fn save_panic_clean_journal(journal: &PanicCleanJournal) {
    let Some(path) = journal_file_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(journal) {
        let _ = fs::write(path, json);
    }
}

fn collect_clean_candidates(root_dir: &Path) -> Vec<(PathBuf, String, &'static str)> {
    let mut items = Vec::new();
    let Ok(entries) = fs::read_dir(root_dir) else {
        return items;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.is_file() || meta.file_type().is_symlink() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        // Avoid moving desktop shortcuts
        if matches!(ext.to_lowercase().as_str(), "lnk" | "desktop" | "url") {
            continue;
        }
        let name_owned = name.to_string();
        let category = category_for_ext(ext);
        items.push((path, name_owned, category));
    }
    items
}

fn format_category_detail(counts: HashMap<&'static str, usize>, folder_tag: &str) -> String {
    if counts.is_empty() {
        return String::new();
    }
    let mut parts: Vec<String> = counts
        .into_iter()
        .map(|(k, v)| format!("{}: {}", k, v))
        .collect();
    parts.sort();
    format!("{} ({})", parts.join(" · "), folder_tag)
}

/// Previews top-level loose files in Downloads & Desktop without moving anything.
pub fn panic_clean_preview() -> PanicCleanPreview {
    let dirs = target_clean_dirs();
    if dirs.is_empty() {
        return PanicCleanPreview {
            ok: false,
            count: 0,
            folder_tag: String::new(),
            summary: "Could not locate Downloads or Desktop folders.".to_string(),
            detail: String::new(),
        };
    }

    let folder_tag = today_folder_tag();
    let mut counts: HashMap<&'static str, usize> = HashMap::new();
    let mut count = 0usize;

    for (_label, root_dir) in dirs {
        for (_path, _name, category) in collect_clean_candidates(&root_dir) {
            *counts.entry(category).or_insert(0) += 1;
            count += 1;
        }
    }

    let detail = format_category_detail(counts, &folder_tag);
    PanicCleanPreview {
        ok: true,
        count,
        folder_tag,
        summary: if count == 0 {
            "Already clean.".to_string()
        } else {
            format!("Ready to organize {} files.", count)
        },
        detail,
    }
}

/// Panic Clean: sweeps top-level loose files in Downloads & Desktop into
/// dated subfolders (YYYY-MM-DD/Docs, Images, Zips, Installers, Other).
/// Skips hidden files, directories, symlinks, and .lnk/.desktop shortcuts.
pub fn panic_clean() -> PanicCleanResult {
    let dirs = target_clean_dirs();
    if dirs.is_empty() {
        return PanicCleanResult {
            ok: false,
            moved_count: 0,
            folder_tag: String::new(),
            summary: "Could not locate Downloads or Desktop folders.".to_string(),
            detail: String::new(),
            moves: Vec::new(),
        };
    }

    let folder_tag = today_folder_tag();
    let mut counts: HashMap<&'static str, usize> = HashMap::new();
    let mut moves: Vec<FileMove> = Vec::new();
    let mut failed: Vec<String> = Vec::new();

    for (_label, root_dir) in dirs {
        for (path, name, category) in collect_clean_candidates(&root_dir) {
            let dest_dir = root_dir.join(&folder_tag).join(category);
            if fs::create_dir_all(&dest_dir).is_err() {
                failed.push(name);
                continue;
            }
            let dest_path = unique_dest(&dest_dir, &name);
            if fs::rename(&path, &dest_path).is_ok() {
                *counts.entry(category).or_insert(0) += 1;
                moves.push(FileMove {
                    from: path.to_string_lossy().to_string(),
                    to: dest_path.to_string_lossy().to_string(),
                });
            } else {
                failed.push(name);
            }
        }
    }

    if !moves.is_empty() || !failed.is_empty() {
        save_panic_clean_journal(&PanicCleanJournal {
            moves: moves.clone(),
            failed,
        });
    }

    let moved = moves.len();
    let detail = format_category_detail(counts, &folder_tag);

    PanicCleanResult {
        ok: true,
        moved_count: moved,
        folder_tag,
        summary: if moved == 0 {
            "Already clean.".to_string()
        } else {
            format!("Organized {} files.", moved)
        },
        detail,
        moves,
    }
}

/// Restores files from a prior Panic Clean move list (strictly scoped to home dir, never overwrites).
pub fn undo_panic_clean(moves: Vec<FileMove>) -> ToolResult {
    let Some(home) = home_dir() else {
        return ToolResult {
            ok: false,
            action: "undo_panic_clean".to_string(),
            summary: "Could not locate home directory.".to_string(),
            detail: String::new(),
            moved_count: 0,
        };
    };
    let canonical_home = fs::canonicalize(&home).unwrap_or(home);
    let mut restored = 0usize;
    let mut cleanup_dirs: Vec<PathBuf> = Vec::new();
    let mut remaining: Vec<FileMove> = Vec::new();

    for mv in moves {
        let src = PathBuf::from(&mv.to);
        let orig = PathBuf::from(&mv.from);
        if !src.exists() || orig.exists() {
            continue;
        }
        let Ok(canon_src) = fs::canonicalize(&src) else {
            remaining.push(mv);
            continue;
        };
        if !canon_src.starts_with(&canonical_home) || !orig.starts_with(&canonical_home) {
            continue;
        }
        if let Some(parent) = src.parent() {
            cleanup_dirs.push(parent.to_path_buf());
            if let Some(grandparent) = parent.parent() {
                cleanup_dirs.push(grandparent.to_path_buf());
            }
        }
        if fs::rename(&src, &orig).is_ok() {
            restored += 1;
        } else {
            remaining.push(mv);
        }
    }

    // Best-effort removal of now-empty dated subfolders
    for dir in cleanup_dirs {
        if dir.starts_with(&canonical_home) {
            let _ = fs::remove_dir(&dir);
        }
    }

    save_panic_clean_journal(&PanicCleanJournal {
        moves: remaining,
        failed: Vec::new(),
    });

    ToolResult {
        ok: true,
        action: "undo_panic_clean".to_string(),
        summary: format!("Restored {} files.", restored),
        detail: String::new(),
        moved_count: restored,
    }
}

/// Lightweight now-playing media check (title/app only, zero screenshots).
pub fn get_media_status() -> MediaStatus {
    #[cfg(target_os = "macos")]
    {
        let script = r#"
if application "Spotify" is running then
  tell application "Spotify"
    if player state is playing then
      return "Spotify" & linefeed & (name of current track) & " — " & (artist of current track)
    end if
  end tell
end if
if application "Music" is running then
  tell application "Music"
    if player state is playing then
      return "Apple Music" & linefeed & (name of current track) & " — " & (artist of current track)
    end if
  end tell
end if
return ""
"#;
        if let Ok(out) = Command::new("osascript").arg("-e").arg(script).output() {
            if out.status.success() {
                let txt = String::from_utf8_lossy(&out.stdout);
                let mut lines = txt.lines();
                let app = lines.next().unwrap_or("").trim().to_string();
                let title = lines.next().unwrap_or("").trim().to_string();
                if !app.is_empty() && !title.is_empty() {
                    return MediaStatus {
                        playing: true,
                        app,
                        title,
                    };
                }
            }
        }
    }

    MediaStatus {
        playing: false,
        app: String::new(),
        title: String::new(),
    }
}

/// Safe whitelisted workspace launcher (never interpolates arbitrary shell input).
pub fn launch_workspace(mode: &str) -> ToolResult {
    match mode {
        "code" => {
            let launched = Command::new("code").arg(".").spawn().is_ok();
            ToolResult {
                ok: launched,
                action: "workspace_code".to_string(),
                summary: if launched {
                    "Launched VS Code workspace.".to_string()
                } else {
                    "VS Code CLI ('code') not found in PATH.".to_string()
                },
                detail: String::new(),
                moved_count: 0,
            }
        }
        "study" => {
            let ok = open_url_os("https://developer.mozilla.org/en-US/docs/Web").is_ok();
            ToolResult {
                ok,
                action: "workspace_study".to_string(),
                summary: if ok {
                    "Opened Study mode docs.".to_string()
                } else {
                    "Could not open default browser.".to_string()
                },
                detail: String::new(),
                moved_count: 0,
            }
        }
        _ => ToolResult {
            ok: false,
            action: "workspace".to_string(),
            summary: "Unknown workspace mode.".to_string(),
            detail: String::new(),
            moved_count: 0,
        },
    }
}

/// Strictly allowlisted safe OS macros.
pub fn run_macro(macro_id: &str) -> ToolResult {
    match macro_id {
        "git_status" => match Command::new("git").args(["status", "-sb"]).output() {
            Ok(out) if out.status.success() => {
                let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let preview = text.lines().take(4).collect::<Vec<_>>().join(" | ");
                ToolResult {
                    ok: true,
                    action: "git_status".to_string(),
                    summary: "Git status checked.".to_string(),
                    detail: if preview.is_empty() {
                        "Clean working tree.".to_string()
                    } else {
                        preview
                    },
                    moved_count: 0,
                }
            }
            _ => ToolResult {
                ok: false,
                action: "git_status".to_string(),
                summary: "No active Git repository detected.".to_string(),
                detail: String::new(),
                moved_count: 0,
            },
        },
        "kill_port_3000" => {
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            {
                let pids = Command::new("lsof")
                    .args(["-ti", ":3000"])
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .map(|o| {
                        String::from_utf8_lossy(&o.stdout)
                            .lines()
                            .filter(|l| l.chars().all(|c| c.is_ascii_digit()) && !l.is_empty())
                            .map(String::from)
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                let mut killed = 0usize;
                for pid in pids {
                    if Command::new("kill").args(["-9", &pid]).status().is_ok() {
                        killed += 1;
                    }
                }
                ToolResult {
                    ok: true,
                    action: "kill_port_3000".to_string(),
                    summary: if killed > 0 {
                        format!("Freed port 3000 ({} stopped).", killed)
                    } else {
                        "Port 3000 is already free.".to_string()
                    },
                    detail: String::new(),
                    moved_count: killed,
                }
            }
            #[cfg(target_os = "windows")]
            {
                ToolResult {
                    ok: false,
                    action: "kill_port_3000".to_string(),
                    summary: "Run 'npx kill-port 3000' on Windows.".to_string(),
                    detail: String::new(),
                    moved_count: 0,
                }
            }
        }
        "toggle_dark_mode" => {
            #[cfg(target_os = "macos")]
            let ok = Command::new("osascript")
                .args([
                    "-e",
                    r#"tell app "System Events" to tell appearance preferences to set dark mode to not dark mode"#,
                ])
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            #[cfg(not(target_os = "macos"))]
            let ok = false;
            ToolResult {
                ok,
                action: "toggle_dark_mode".to_string(),
                summary: if ok {
                    "Toggled system appearance.".to_string()
                } else {
                    "Dark mode toggle runs natively on macOS.".to_string()
                },
                detail: String::new(),
                moved_count: 0,
            }
        }
        "toggle_mute" => {
            #[cfg(target_os = "macos")]
            let ok = Command::new("osascript")
                .args([
                    "-e",
                    "set volume output muted not (output muted of (get volume settings))",
                ])
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            #[cfg(not(target_os = "macos"))]
            let ok = false;
            ToolResult {
                ok,
                action: "toggle_mute".to_string(),
                summary: if ok {
                    "Toggled system mute.".to_string()
                } else {
                    "Mute toggle runs natively on macOS.".to_string()
                },
                detail: String::new(),
                moved_count: 0,
            }
        }
        "empty_trash" => {
            #[cfg(target_os = "macos")]
            let ok = Command::new("osascript")
                .args(["-e", r#"tell application "Finder" to empty trash"#])
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            #[cfg(not(target_os = "macos"))]
            let ok = false;
            ToolResult {
                ok,
                action: "empty_trash".to_string(),
                summary: if ok {
                    "Emptied Trash.".to_string()
                } else {
                    "Empty Trash runs natively on macOS Finder.".to_string()
                },
                detail: String::new(),
                moved_count: 0,
            }
        }
        _ => ToolResult {
            ok: false,
            action: macro_id.to_string(),
            summary: "Macro not in allowlist.".to_string(),
            detail: String::new(),
            moved_count: 0,
        },
    }
}

pub fn read_clipboard_os() -> String {
    #[cfg(target_os = "macos")]
    return Command::new("pbpaste")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    #[cfg(target_os = "linux")]
    return Command::new("xclip")
        .args(["-o", "-selection", "clipboard"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default();

    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    String::new()
}

pub fn write_clipboard_os(text: &str) -> bool {
    use std::io::Write;
    use std::process::Stdio;

    #[cfg(target_os = "windows")]
    let mut cmd = Command::new("clip.exe");

    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("pbcopy");

    #[cfg(target_os = "linux")]
    let mut cmd = {
        let mut c = Command::new("xclip");
        c.args(["-selection", "clipboard"]);
        c
    };

    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let Ok(mut child) = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        else {
            return false;
        };
        if let Some(mut stdin) = child.stdin.take() {
            if stdin.write_all(text.as_bytes()).is_err() {
                let _ = child.wait();
                return false;
            }
        } else {
            let _ = child.wait();
            return false;
        }
        return child.wait().map(|s| s.success()).unwrap_or(false);
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = text;
        false
    }
}

pub fn open_url_os(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    let allowed = trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("mailto:");
    if !allowed || trimmed.chars().any(|c| c.is_control()) {
        return Err("Only http://, https://, and mailto: URLs are allowed.".to_string());
    }
    #[cfg(target_os = "macos")]
    Command::new("open").arg(trimmed).spawn().map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", trimmed])
        .spawn()
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    Command::new("xdg-open").arg(trimmed).spawn().map_err(|e| e.to_string())?;
    Ok(())
}
