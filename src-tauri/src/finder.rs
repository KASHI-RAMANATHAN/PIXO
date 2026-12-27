use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const ROOT_TIMEOUT_MS: u64 = 2500;
const CACHE_TTL_SECS: u64 = 300;
const CACHE_MAX_QUERIES: usize = 128;

static SEARCH_CANCELLED: AtomicBool = AtomicBool::new(false);
static CACHE_GENERATION: AtomicU64 = AtomicU64::new(0);
static CACHE_LOCK: Mutex<()> = Mutex::new(());

/// Resets the cancellation token before a new search starts.
pub fn begin_search() {
    SEARCH_CANCELLED.store(false, Ordering::SeqCst);
}

/// Requests that the current search stops as soon as possible.
pub fn cancel_search() {
    SEARCH_CANCELLED.store(true, Ordering::SeqCst);
}

pub fn is_cancelled() -> bool {
    SEARCH_CANCELLED.load(Ordering::Relaxed)
}

/// Returns the per-root deadline (protects against dead network drives).
pub fn root_deadline() -> Instant {
    Instant::now() + Duration::from_millis(ROOT_TIMEOUT_MS)
}

pub fn should_stop(deadline: Instant) -> bool {
    is_cancelled() || Instant::now() >= deadline
}

#[cfg(target_os = "windows")]
fn drive_type(letter: char) -> u32 {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    let root = format!("{}:\\", letter);
    let wide: Vec<u16> = OsStr::new(&root)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe { GetDriveTypeW(wide.as_ptr()) }
}

/// Returns true for local fixed/removable drives; remote drives are skipped so
/// a dead network mapping cannot stall a search.
#[cfg(target_os = "windows")]
pub fn is_probeable_drive(letter: char) -> bool {
    const DRIVE_REMOVABLE: u32 = 2;
    const DRIVE_FIXED: u32 = 3;
    const DRIVE_REMOTE: u32 = 4;
    let t = drive_type(letter);
    t != DRIVE_REMOTE && (t == DRIVE_FIXED || t == DRIVE_REMOVABLE)
}

#[cfg(not(target_os = "windows"))]
pub fn is_probeable_drive(_letter: char) -> bool {
    true
}

// === Lightweight .gitignore support ===

#[derive(Debug, Clone)]
pub struct GitIgnoreRule {
    base: PathBuf,
    regex: Regex,
    negated: bool,
    dir_only: bool,
}

fn glob_pattern_to_regex(pattern: &str, anchored: bool) -> Option<Regex> {
    let mut out = String::new();
    let mut chars = pattern.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '*' => {
                if chars.peek() == Some(&'*') {
                    chars.next();
                    out.push_str(".*");
                } else {
                    out.push_str("[^/]*");
                }
            }
            '?' => out.push_str("[^/]"),
            '.' | '+' | '(' | ')' | '|' | '^' | '$' | '{' | '}' | '[' | ']' | '\\' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    let full = if anchored {
        format!("^{}$", out)
    } else {
        format!("^(?:.*/)?{}$", out)
    };
    Regex::new(&full).ok()
}

/// Clones parent rules and appends rules from `dir/.gitignore` if present.
pub fn extend_ignore_rules(parent: &[GitIgnoreRule], dir: &Path) -> Vec<GitIgnoreRule> {
    let mut rules = parent.to_vec();
    let gitignore = dir.join(".gitignore");
    let Ok(content) = fs::read_to_string(&gitignore) else {
        return rules;
    };
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (negated, rest) = if let Some(stripped) = line.strip_prefix('!') {
            (true, stripped)
        } else {
            (false, line)
        };
        let (dir_only, rest) = if let Some(stripped) = rest.strip_suffix('/') {
            (true, stripped)
        } else {
            (false, rest)
        };
        let pat = rest.trim().trim_start_matches("./");
        if pat.is_empty() {
            continue;
        }
        let anchored = pat.starts_with('/') || pat.contains('/');
        let clean_pat = pat.trim_start_matches('/');
        if let Some(regex) = glob_pattern_to_regex(clean_pat, anchored) {
            rules.push(GitIgnoreRule {
                base: dir.to_path_buf(),
                regex,
                negated,
                dir_only,
            });
        }
    }
    rules
}

pub fn is_ignored(rules: &[GitIgnoreRule], path: &Path, is_dir: bool) -> bool {
    let mut ignored = false;
    for rule in rules {
        if rule.dir_only && !is_dir {
            continue;
        }
        let Ok(rel) = path.strip_prefix(&rule.base) else {
            continue;
        };
        if rel.as_os_str().is_empty() {
            continue;
        }
        let rel_norm = rel.to_string_lossy().replace('\\', "/");
        if rule.dir_only {
            // Directory-only rules match the directory path itself.
            if rule.regex.is_match(&rel_norm) {
                ignored = !rule.negated;
            }
        } else if rule.regex.is_match(&rel_norm) {
            ignored = !rule.negated;
        }
    }
    ignored
}

// === Persisted relevance cache (query -> previously matched paths) ===

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CacheEntry {
    saved_at: u64,
    paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct CacheFile {
    version: u32,
    generation: u64,
    queries: HashMap<String, CacheEntry>,
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    return std::env::var_os("USERPROFILE").map(PathBuf::from);
    #[cfg(not(target_os = "windows"))]
    return std::env::var_os("HOME").map(PathBuf::from);
}

fn cache_path() -> Option<PathBuf> {
    home_dir().map(|h| h.join(".pixo").join("finder_relevance_cache.json"))
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn memory_db_path() -> Option<PathBuf> {
    home_dir().map(|d| d.join(".pixo").join("memory").join("memory.db"))
}

fn load_cache() -> CacheFile {
    let Some(path) = cache_path() else {
        return CacheFile::default();
    };
    let Ok(bytes) = fs::read(path) else {
        return CacheFile::default();
    };
    let file: CacheFile = serde_json::from_slice(&bytes).unwrap_or_default();
    if file.version != 1 || file.generation != CACHE_GENERATION.load(Ordering::Relaxed) {
        return CacheFile {
            version: 1,
            generation: CACHE_GENERATION.load(Ordering::Relaxed),
            queries: HashMap::new(),
        };
    }
    file
}

fn save_cache(file: &CacheFile) {
    let Some(path) = cache_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_vec_pretty(file) {
        let _ = fs::write(path, json);
    }
}

/// Returns persisted relevant paths for a query (empty when stale/invalidated).
pub fn cache_get(key: &str) -> HashSet<String> {
    let _guard = CACHE_LOCK.lock().ok();
    let file = load_cache();
    let Some(entry) = file.queries.get(key) else {
        return HashSet::new();
    };
    if now_secs().saturating_sub(entry.saved_at) > CACHE_TTL_SECS {
        return HashSet::new();
    }
    entry.paths.iter().cloned().collect()
}

/// Stores relevant paths for a query in the persisted cache.
pub fn cache_store(key: &str, paths: &[String]) {
    let _guard = CACHE_LOCK.lock().ok();
    let mut file = load_cache();
    if file.queries.len() >= CACHE_MAX_QUERIES && !file.queries.contains_key(key) {
        file.queries.clear();
    }
    file.version = 1;
    file.generation = CACHE_GENERATION.load(Ordering::Relaxed);
    file.queries.insert(
        key.to_string(),
        CacheEntry {
            saved_at: now_secs(),
            paths: paths.to_vec(),
        },
    );
    save_cache(&file);
}

/// Returns mock user file results for preview/browser mode.
/// In the desktop build this would walk the filesystem.
#[derive(Debug, Clone, Serialize)]
pub struct SearchUserFile {
    pub name: String,
    pub path: String,
    pub folder: String,
    pub ext: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

pub fn search_user_files(query: &str) -> Vec<SearchUserFile> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    // Same preview corpus as the frontend tauriBridge.js
    let preview_files = [
        ("Q4_Budget_Summary.pdf", "~/Documents/Finance/Q4_Budget_Summary.pdf", "Documents", "pdf", 482304u64),
        ("resume_2026_final.pdf", "~/Documents/Career/resume_2026_final.pdf", "Documents", "pdf", 214016u64),
        ("deskpet_roadmap.md", "~/Desktop/deskpet_roadmap.md", "Desktop", "md", 18432u64),
        ("hackathon_pitch_deck.pptx", "~/Desktop/hackathon_pitch_deck.pptx", "Desktop", "pptx", 3420160u64),
        ("lofi_mix_cover.png", "~/Downloads/lofi_mix_cover.png", "Downloads", "png", 1249280u64),
        ("cat_sprite_sheet.png", "~/Downloads/sprites/cat_sprite_sheet.png", "Downloads", "png", 65536u64),
        ("invoice_template.xlsx", "~/Downloads/invoice_template.xlsx", "Downloads", "xlsx", 94208u64),
        ("project_proposal.pdf", "~/Documents/project_proposal.pdf", "Documents", "pdf", 612352u64),
        ("api_notes.txt", "~/Desktop/notes/api_notes.txt", "Desktop", "txt", 8192u64),
        ("sprint_retro.docx", "~/Documents/Work/sprint_retro.docx", "Documents", "docx", 151552u64),
        ("tax_receipts_2026.zip", "~/Downloads/tax_receipts_2026.zip", "Downloads", "zip", 4194304u64),
        ("screenshot_2026-12-18.png", "~/Desktop/screenshot_2026-12-18.png", "Desktop", "png", 892928u64),
        ("study_guide_os.md", "~/Documents/School/study_guide_os.md", "Documents", "md", 43008u64),
        ("design_tokens.json", "~/Downloads/design_tokens.json", "Downloads", "json", 12288u64),
    ];
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let mut results: Vec<SearchUserFile> = preview_files
        .into_iter()
        .map(|(name, path, folder, ext, size)| {
            let stem = name.rsplit('.').next().unwrap_or(&name).to_lowercase();
            let score = if name.to_lowercase() == q {
                4
            } else if name.to_lowercase().starts_with(&q) || stem == q || stem.starts_with(&q) {
                3
            } else if name.to_lowercase().contains(&q) {
                2
            } else {
                0
            };
            (name, path, folder, ext, size, score)
        })
        .filter(|r| r.5 > 0)
        .map(|(name, path, folder, ext, size, _score)| SearchUserFile {
            name: name.to_string(),
            path: path.to_string(),
            folder: folder.to_string(),
            ext: ext.to_string(),
            size_bytes: size,
            modified_ms: now - (size % 100_000),
        })
        .collect();
    results.sort_by(|a, b| b.name.cmp(&a.name));
    results
}

#[derive(Debug, Clone, Serialize)]
pub struct FindLocalFile {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub ext: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

pub fn find_local_files(query: &str) -> Vec<FindLocalFile> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    // Reuse the user file search as the find results
    search_user_files(&q)
        .into_iter()
        .map(|f| FindLocalFile {
            path: f.path,
            name: f.name,
            folder: f.folder,
            ext: f.ext,
            size_bytes: f.size_bytes,
            modified_ms: f.modified_ms,
        })
        .collect()
}

/// Clears the relevance cache and bumps its generation. Called by the downloads/fs watcher.
pub fn invalidate_cache() {
    let _guard = CACHE_LOCK.lock().ok();
    let next = CACHE_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let cleared = CacheFile {
        version: 1,
        generation: next,
        queries: HashMap::new(),
    };
    save_cache(&cleared);
}
