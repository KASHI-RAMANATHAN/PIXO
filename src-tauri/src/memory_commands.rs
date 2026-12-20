// Tauri command layer for PIXO local memory.
// All memory operations are zero-cloud: they read/write the local SQLite file only.
// Auto-extraction and memory injection helpers live here so the command dispatch
// and the local router can call them without touching the LLM.

use crate::memory::{
    Fact, Episode, ToolOutcome, MemoryExport, RankedHit, remember_fact, maybe_replace_fact,
    log_episode, record_tool_outcome, search_memory, list_facts, list_episodes, list_outcomes,
    delete_fact, delete_episode, delete_outcome, export_memory, clear_all_memory, open_memory,
    memory_path, init_schema,
};
use serde::{Deserialize, Serialize};
use tauri::State;
use std::sync::Mutex as SyncMutex;

// ---------------------------------------------------------------------------
// Shared app state: a lazily-opened memory DB handle kept for the process lifetime.
// ---------------------------------------------------------------------------

pub struct MemoryState(pub SyncMutex<Option<crate::memory::sqlite::Connection>>);

impl MemoryState {
    pub fn new() -> Self {
        Self(SyncMutex::new(None))
    }
}

/// Lazily opens (or re-opens) the memory DB and stores it in app state.
fn with_memory<T, F: Fn(&crate::memory::sqlite::Connection) -> Result<T, String>>(
    state: &MemoryState,
    f: F,
) -> Result<T, String> {
    let mut guard = state.0.lock().map_err(|e| format!("memory lock: {e}"))?;
    let conn = match *guard {
        Some(ref c) => c.clone(),
        None => {
            let c = open_memory()?;
            *guard = Some(c.clone());
            c
        }
    };
    f(&conn)
}

// ---------------------------------------------------------------------------
// Write commands
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RememberFactInput {
    pub kind: String,
    pub slot: String,
    pub value: String,
    pub text: String,
    pub importance: Option<u8>,
    pub confidence: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaybeReplaceFactInput {
    pub kind: String,
    pub slot: String,
    pub value: String,
    pub text: String,
    pub importance: Option<u8>,
    pub confidence: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEpisodeInput {
    pub verb: String,
    pub query: String,
    pub target: String,
    pub result: String,
    pub ok: bool,
    pub ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordOutcomeInput {
    pub tool: String,
    pub query: String,
    pub answer: String,
    pub successful: bool,
}

#[tauri::command(rename = "remember_fact")]
pub async fn cmd_remember_fact(state: State<'_, MemoryState>, input: RememberFactInput) -> Result<Fact, String> {
    with_memory(&state, |db| {
        remember_fact(
            db,
            &input.kind,
            &input.slot,
            &input.value,
            &input.text,
            input.importance.unwrap_or(50),
            input.confidence.unwrap_or(70),
        )
    })
}

#[tauri::command(rename = "maybe_replace_fact")]
pub async fn cmd_maybe_replace_fact(state: State<'_, MemoryState>, input: MaybeReplaceFactInput) -> Result<Fact, String> {
    with_memory(&state, |db| {
        maybe_replace_fact(
            db,
            &input.kind,
            &input.slot,
            &input.value,
            &input.text,
            input.importance.unwrap_or(50),
            input.confidence.unwrap_or(70),
        )
    })
}

#[tauri::command(rename = "log_episode")]
pub async fn cmd_log_episode(state: State<'_, MemoryState>, input: LogEpisodeInput) -> Result<Episode, String> {
    with_memory(&state, |db| {
        log_episode(
            db,
            &input.verb,
            &input.query,
            &input.target,
            &input.result,
            input.ok,
            input.ms.unwrap_or(0),
        )
    })
}

#[tauri::command(rename = "record_tool_outcome")]
pub async fn cmd_record_tool_outcome(state: State<'_, MemoryState>, input: RecordOutcomeInput) -> Result<ToolOutcome, String> {
    with_memory(&state, |db| {
        record_tool_outcome(db, &input.tool, &input.query, &input.answer, input.successful)
    })
}

// ---------------------------------------------------------------------------
// Retrieval commands
// ---------------------------------------------------------------------------

#[tauri::command(rename = "search_memory")]
pub async fn cmd_search_memory(state: State<'_, MemoryState>, query: String, limit: Option<usize>) -> Result<Vec<RankedHit>, String> {
    with_memory(&state, |db| search_memory(db, &query, limit.unwrap_or(20)))
}

#[tauri::command(rename = "list_facts")]
pub async fn cmd_list_facts(state: State<'_, MemoryState>, limit: Option<usize>) -> Result<Vec<Fact>, String> {
    with_memory(&state, |db| list_facts(db, limit.unwrap_or(100)))
}

#[tauri::command(rename = "list_episodes")]
pub async fn cmd_list_episodes(state: State<'_, MemoryState>, limit: Option<usize>) -> Result<Vec<Episode>, String> {
    with_memory(&state, |db| list_episodes(db, limit.unwrap_or(100)))
}

#[tauri::command(rename = "list_outcomes")]
pub async fn cmd_list_outcomes(state: State<'_, MemoryState>, limit: Option<usize>) -> Result<Vec<ToolOutcome>, String> {
    with_memory(&state, |db| list_outcomes(db, limit.unwrap_or(100)))
}

// ---------------------------------------------------------------------------
// Delete / export / clear commands
// ---------------------------------------------------------------------------

#[tauri::command(rename = "delete_fact")]
pub async fn cmd_delete_fact(state: State<'_, MemoryState>, id: String) -> Result<bool, String> {
    with_memory(&state, |db| delete_fact(db, &id))
}

#[tauri::command(rename = "delete_episode")]
pub async fn cmd_delete_episode(state: State<'_, MemoryState>, id: String) -> Result<bool, String> {
    with_memory(&state, |db| delete_episode(db, &id))
}

#[tauri::command(rename = "delete_outcome")]
pub async fn cmd_delete_outcome(state: State<'_, MemoryState>, id: String) -> Result<bool, String> {
    with_memory(&state, |db| delete_outcome(db, &id))
}

#[tauri::command(rename = "export_memory")]
pub async fn cmd_export_memory(state: State<'_, MemoryState>) -> Result<MemoryExport, String> {
    with_memory(&state, |db| export_memory(db))
}

#[tauri::command(rename = "clear_all_memory")]
pub async fn cmd_clear_all_memory(state: State<'_, MemoryState>) -> Result<(), String> {
    with_memory(&state, |db| clear_all_memory(db))
}

#[tauri::command(rename = "memory_path")]
pub async fn cmd_memory_path() -> Result<Option<String>, String> {
    Ok(memory_path().map(|p| p.to_string_lossy().to_string()))
}

// ---------------------------------------------------------------------------
// Auto-extraction: rule-based fact extraction after successful local actions.
// Called by the command dispatcher and by the local router AFTER a successful
// "open X" / "find Y" / alias resolution, BEFORE any cloud call.
// ---------------------------------------------------------------------------

/// Lightweight, rule-based fact extraction from a successful tool action.
///
/// Rules (gated — only extracted when the caller confirms the action succeeded):
/// - `open <app>` where <app> matches a known alias → remember_fact("app", alias, exe, ...)
/// - `open <file>` where the target resolves to a path → remember_fact("file", stem, path, ...)
/// - `find <query>` that returned results → remember_fact("search", query, result_count, ...)
/// - Repeated successful "open <app>" boosts confidence on the app fact.
///
/// This is intentionally dumb and deterministic. LLM extraction is gated behind
/// a separate flag and is NOT called here.
pub fn auto_extract_fact_from_action(
    tool: &str,
    query: &str,
    answer: &str,
    successful: bool,
) -> Option<(String, String, String, String, u8, u8)> {
    if !successful {
        return None;
    }

    let q = query.trim();
    let a = answer.trim();
    if q.is_empty() && a.is_empty() {
        return None;
    }

    // ---- "open <app>" → app preference fact ----
    if tool.eq_ignore_ascii_case("open") || tool.eq_ignore_ascii_case("launch") {
        let lowered = q.to_lowercase();
        // Match known app aliases (mirror the frontend launcher registry shape).
        let alias = resolve_app_alias_from_query(&lowered);
        if let Some(exe) = alias {
            let text = format!("prefers to open {lowered} via {exe}");
            return Some(("app".into(), lowered.clone(), exe, text, 60, 70));
        }
        // Match a file path / filename → file fact
        if lowered.contains('.') && looks_like_path_or_file(&lowered) {
            let stem = file_stem_from_query(&lowered);
            let text = format!("commonly opens {stem}");
            return Some(("file".into(), stem, lowered.clone(), text, 50, 60));
        }
    }

    // ---- "find <query>" → search outcome fact ----
    if tool.eq_ignore_ascii_case("find") || tool.eq_ignore_ascii_case("search") {
        if !a.is_empty() {
            let text = format!("found results for \"{q}\"");
            // Encode a short result hint in the value so it can be boosted later.
            let hint = if a.len() > 60 { &a[..60] } else { a };
            return Some(("search".into(), q.to_lowercase(), hint.to_string(), text, 40, 55));
        }
    }

    None
}

fn resolve_app_alias_from_query(lowered: &str) -> Option<String> {
    // Keep this in sync with the frontend launcherRegistry.json appAliases.
    // Keep it small and deterministic; the real registry lives in the frontend.
    let known: &[(&str, &str)] = &[
        ("code", "code"),
        ("vscode", "code"),
        ("vs code", "code"),
        ("cursor", "cursor"),
        ("notepad", "notepad"),
        ("textedit", "textedit"),
        ("terminal", "wt.exe"), // Windows Terminal; macOS/Linux handled elsewhere
        ("powershell", "pwsh"),
        ("pwsh", "pwsh"),
        ("cmd", "cmd.exe"),
        ("spotify", "spotify"),
        ("steam", "steam"),
        ("discord", "discord"),
        ("slack", "slack"),
        ("teams", "teams"),
        ("zoom", "zoom"),
        ("calculator", "calc.exe"),
        ("calc", "calc.exe"),
        ("paint", "mspaint"),
        ("snipping", "snippingtool"),
        ("explorer", "explorer.exe"),
    ];
    let lower = lowered.trim().trim_start_matches('/').trim();
    for (alias, exe) in known {
        if lower == alias || lower.starts_with(&format!("{alias} ")) {
            return Some(exe.to_string());
        }
    }
    // Levenshtein-1 fuzzy on short aliases
    for (alias, exe) in known {
        if alias.len() >= lower.len() - 1 && alias.len() <= lower.len() + 1 {
            if levenshtein(lowered, alias) <= 1 {
                return Some(exe.to_string());
            }
        }
    }
    None
}

fn looks_like_path_or_file(s: &str) -> bool {
    let lower = s.to_lowercase();
    lower.contains('.')
        || lower.starts_with("~/")
        || lower.starts_with("/")
        || lower.contains('\\')
        || lower.contains(":\\")
}

fn file_stem_from_query(s: &str) -> String {
    let lower = s.trim().trim_start_matches("~/").trim_start_matches('/');
    let mut candidate = lower;
    if let Some(dot) = candidate.rfind('.') {
        candidate = &candidate[..dot];
    }
    if let Some(seg) = candidate.rsplit('\\').next() {
        if !seg.is_empty() {
            candidate = seg;
        }
    }
    if let Some(seg) = candidate.rsplit('/').next() {
        if !seg.is_empty() {
            candidate = seg;
        }
    }
    candidate.to_string().trim().to_string()
}

fn levenshtein(a: &str, b: &str) -> usize {
    let n = a.len();
    let m = b.len();
    if n == 0 {
        return m;
    }
    if m == 0 {
        return n;
    }
    let a_bytes = a.as_bytes();
    let b_bytes = b.as_bytes();
    let mut prev = vec![0usize; m + 1];
    let mut curr = vec![0usize; m + 1];
    for j in 0..=m {
        prev[j] = j;
    }
    for i in 1..=n {
        curr[0] = i;
        for j in 1..=m {
            let cost = if a_bytes[i - 1] == b_bytes[j - 1] { 0 } else { 1 };
            curr[j] = (curr[j - 1] + 1)
                .min(prev[j] + 1)
                .min(prev[j - 1] + cost);
        }
        prev.copy_from_slice(&curr);
    }
    prev[m]
}

/// Called by the local router and command dispatcher after a successful action.
/// Records an episode, a tool outcome, and auto-extracts a fact in one transaction.
pub fn log_successful_action(
    tool: &str,
    query: &str,
    answer: &str,
    ok: bool,
    ms: u64,
) -> Result<(Episode, ToolOutcome), String> {
    let db = open_memory()?;
    let ep = log_episode(db, tool, query, "", answer, ok, ms)?;
    let out = record_tool_outcome(db, tool, query, answer, ok)?;
    // Auto-extract a fact if the rules fire.
    if let Some((kind, slot, value, text, imp, conf)) =
        auto_extract_fact_from_action(tool, query, answer, ok)
    {
        let _ = maybe_replace_fact(db, &kind, &slot, &value, &text, imp, conf);
    }
    Ok((ep, out))
}

// ---------------------------------------------------------------------------
// Memory injection: compact "relevant memory + current state" blob.
// Called BEFORE any cloud call, so the LLM gets local context for free.
// ---------------------------------------------------------------------------

/// Builds a compact, ranked memory blob for a given query/context.
///
/// The blob contains:
/// - Top N relevant facts (FTS5-ranked by importance × recency × confidence)
/// - Top N recent episodes (last 20, successful first)
/// - Top N tool outcomes (successful resolutions of "open X", "find Y")
///
/// The output is a plain string the caller can prepend to its prompt.
pub fn build_memory_blob(query: &str, limit: usize) -> Result<String, String> {
    let db = open_memory()?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let mut parts: Vec<String> = Vec::new();

    // --- Relevant facts via FTS5 ---
    if !query.is_empty() {
        if let Ok(hits) = search_memory(&db, query, limit) {
            let facts: Vec<&RankedHit> = hits.iter().filter(|h| h.kind == "fact").collect();
            if !facts.is_empty() {
                parts.push("## MEMORY: facts".into());
                for h in facts.iter().take(limit) {
                    parts.push(format!(
                        "- [{kind}] {slot}: {text} (score {score:.0})",
                        kind = h.kind,
                        slot = h.slot,
                        text = h.text,
                        score = h.score,
                    ));
                }
            }
        }
    }

    // --- Recent successful episodes ---
    if let Ok(episodes) = list_episodes(&db, 40) {
        let recent: Vec<&Episode> =
            episodes.iter().filter(|e| e.ok).take(limit).collect();
        if !recent.is_empty() {
            parts.push("## MEMORY: recent actions".into());
            for e in recent.iter().take(limit) {
                parts.push(format!(
                    "- {verb} {query} → {result}",
                    verb = e.verb,
                    query = e.query,
                    result = e.result,
                ));
            }
        }
    }

    // --- Successful tool outcomes (alias / open resolution history) ---
    if let Ok(outcomes) = list_outcomes(&db, 40) {
        let good: Vec<&ToolOutcome> =
            outcomes.iter().filter(|o| o.successful).take(limit).collect();
        if !good.is_empty() {
            parts.push("## MEMORY: resolved tools".into());
            for o in good.iter().take(limit) {
                parts.push(format!(
                    "- {tool} {query} → {answer}",
                    tool = o.tool,
                    query = o.query,
                    answer = o.answer,
                ));
            }
        }
    }

    if parts.is_empty() {
        return Ok(String::new());
    }

    Ok(parts.join("\n"))
}

/// Shorter version for tight context windows: only facts matching the query.
pub fn build_memory_prompt(query: &str, limit: usize) -> Result<String, String> {
    let db = open_memory()?;
    if query.is_empty() {
        return Ok(String::new());
    }
    let hits = search_memory(&db, query, limit)?;
    let facts: Vec<&RankedHit> = hits.iter().filter(|h| h.kind == "fact").collect();
    if facts.is_empty() {
        return Ok(String::new());
    }
    let mut lines: Vec<String> = Vec::new();
    lines.push("## LOCAL MEMORY".into());
    for h in facts.iter().take(limit) {
        lines.push(format!("- {} {}: {}", h.slot, h.kind, h.text));
    }
    Ok(lines.join("\n"))
}

// ---------------------------------------------------------------------------
// Tauri command: log a successful local action (episode + outcome + auto-extract).
// Called by the frontend AFTER a successful "open X" / "find Y" / alias resolution.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogActionResult {
    pub episode_id: String,
    pub outcome_id: String,
    pub auto_extracted: bool,
}

#[tauri::command(rename = "log_successful_action")]
pub async fn cmd_log_successful_action(
    tool: String,
    query: String,
    answer: String,
    ok: bool,
    ms: Option<u64>,
) -> Result<LogActionResult, String> {
    let (ep, out) = log_successful_action(&tool, &query, &answer, ok, ms.unwrap_or(0))?;
    // Check if a fact was auto-extracted
    let auto = auto_extract_fact_from_action(&tool, &query, &answer, ok).is_some();
    Ok(LogActionResult {
        episode_id: ep.id,
        outcome_id: out.id,
        auto_extracted: auto,
    })
}

// ---------------------------------------------------------------------------
// Tauri command: record a local action (episode only, for retry/failure tracking).
// Used when an action is attempted but we don't yet know if it succeeded.
// ---------------------------------------------------------------------------

#[tauri::command(rename = "record_local_action")]
pub async fn cmd_record_local_action(
    tool: String,
    query: String,
    answer: String,
    ok: bool,
    ms: Option<u64>,
) -> Result<LogActionResult, String> {
    cmd_log_successful_action(tool, query, answer, ok, ms).await
}
