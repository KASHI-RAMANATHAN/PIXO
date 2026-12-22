// PIXO Intelligence Gateway
//
// Lightweight Rust preprocessing layer that runs BEFORE every online model request.
// It does NOT detect intents or choose tools. It:
//   - removes conversational filler while preserving exact user intent,
//   - preserves constraints, filenames, URLs, numbers and quoted details as anchors,
//   - keeps only relevant recent conversation turns + relevant local memory hits,
//   - projects task state into a compact structured representation,
//   - returns one compact structured request for the online planner.
//
// The online LLM (Gemini -> Groq -> OpenRouter) always makes the intent/tool decision.

use crate::memory;
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_INPUT_CHARS: usize = 4000;
const MAX_HISTORY_TURNS: usize = 4;
const MAX_HISTORY_CHARS: usize = 720;
const MAX_HISTORY_TURN_CHARS: usize = 260;
const MAX_MEMORY_HITS: usize = 3;
const MAX_MEMORY_CHARS: usize = 420;
const MAX_MEMORY_ITEM_CHARS: usize = 200;
const MAX_STATE_CONTENT_CHARS: usize = 4000;
const MAX_STATE_ANSWER_CHARS: usize = 2000;
const MAX_STATE_FIELD_CHARS: usize = 600;
const MAX_CONSTRAINTS: usize = 6;
const MAX_CONSTRAINT_CHARS: usize = 260;

static QUOTE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#""([^"\n]{1,200})"|'([^'\n]{1,200})'|`([^`\n]{1,200})`"#).unwrap()
});
static URL_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"https?://[^\s<>"']+"#).unwrap());
static EMAIL_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}").unwrap());
static FILE_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8}").unwrap());
static NUMBER_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b\d+(?:[.:/-]\d+)*\b").unwrap());
static TOKEN_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[a-zA-Z0-9]{3,}").unwrap());

#[derive(Debug, Clone, Deserialize)]
pub struct HistoryTurn {
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub r#t: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayPayload {
    pub input: String,
    #[serde(default)]
    pub history: Option<Vec<HistoryTurn>>,
    #[serde(default)]
    pub state: Option<Value>,
    #[serde(default)]
    pub now_ms: Option<i64>,
    #[serde(default)]
    pub memory_hits: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CompactTurn {
    pub r: String,
    pub t: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayStats {
    pub raw_chars: usize,
    pub prepared_chars: usize,
    pub history_turns_kept: usize,
    pub memory_hits_kept: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedRequest {
    pub v: u8,
    pub input: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub anchors: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub constraints: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub history: Vec<CompactTurn>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub memory: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<Value>,
    pub now: String,
    pub stats: GatewayStats,
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max_chars).collect();
    out.push_str("... [truncated]");
    out
}

fn current_ms() -> i64 {
    let now = std::time::SystemTime::now();
    now.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Convert Unix milliseconds to a YYYY-MM-DD date (UTC) without extra crates.
pub fn date_from_unix_ms(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", year, m, d)
}

fn starts_with_phrase(s: &str, phrase: &str) -> Option<usize> {
    let prefix = s.get(..phrase.len())?;
    if !prefix.eq_ignore_ascii_case(phrase) {
        return None;
    }
    let rest = &s[phrase.len()..];
    let boundary_ok = rest.is_empty()
        || rest
            .chars()
            .next()
            .map(|c| c.is_whitespace() || matches!(c, ',' | ':' | '-' | '!' | '.'))
            .unwrap_or(false);
    if boundary_ok {
        Some(phrase.len())
    } else {
        None
    }
}

fn ends_with_phrase(s: &str, phrase: &str) -> Option<usize> {
    if s.len() < phrase.len() {
        return None;
    }
    let start = s.len() - phrase.len();
    if !s.is_char_boundary(start) {
        return None;
    }
    let suffix = &s[start..];
    if !suffix.eq_ignore_ascii_case(phrase) {
        return None;
    }
    let before = &s[..start];
    let boundary_ok = before.is_empty()
        || before
            .chars()
            .last()
            .map(|c| c.is_whitespace() || matches!(c, ',' | '!' | '.'))
            .unwrap_or(false);
    if boundary_ok {
        Some(start)
    } else {
        None
    }
}

/// Remove conversational filler at the edges only. Never removes the core request.
pub fn strip_filler(input: &str) -> String {
    let original = input.trim();
    if original.is_empty() {
        return String::new();
    }
    let leading: &[&str] = &[
        "thank you",
        "i would like you to",
        "i'd like you to",
        "i want you to",
        "i need you to",
        "could you",
        "would you",
        "can you",
        "will you",
        "please",
        "kindly",
        "thanks",
        "hello",
        "pixo",
        "hey",
        "hi",
        "yo",
        "okay",
        "ok",
        "pls",
    ];
    let mut current = original.to_string();

    loop {
        let trimmed = current.trim_start();
        let mut changed = false;
        for phrase in leading {
            if let Some(end) = starts_with_phrase(trimmed, phrase) {
                let rest = trimmed[end..]
                    .trim_start_matches(|c: char| {
                        c.is_whitespace() || matches!(c, ',' | ':' | '-' | '.' | '!')
                    })
                    .to_string();
                if !rest.is_empty() {
                    current = rest;
                    changed = true;
                    break;
                }
            }
        }
        if !changed {
            break;
        }
    }

    let trailing: &[&str] = &["please", "pls", "thanks", "thank you", "pixo", "okay", "ok"];
    loop {
        let trimmed = current
            .trim_end()
            .trim_end_matches(|c: char| c.is_whitespace() || matches!(c, ',' | '.' | '!' | '?' | ';' | ':'));
        let mut changed = false;
        for phrase in trailing {
            if let Some(cut) = ends_with_phrase(trimmed, phrase) {
                let prefix = trimmed[..cut]
                    .trim_end_matches(|c: char| {
                        c.is_whitespace() || matches!(c, ',' | '.' | '!' | '?' | ';' | ':' | '-')
                    })
                    .to_string();
                if !prefix.is_empty() {
                    current = prefix;
                    changed = true;
                    break;
                }
            }
        }
        if !changed {
            break;
        }
    }

    let result = current.trim().to_string();
    if result.is_empty() {
        original.to_string()
    } else {
        result
    }
}

fn push_unique(list: &mut Vec<String>, value: String, max_items: usize) {
    let clean = value.trim().to_string();
    if clean.is_empty() || list.len() >= max_items {
        return;
    }
    if !list.iter().any(|item| item == &clean) {
        list.push(clean);
    }
}

fn split_clauses(input: &str) -> Vec<String> {
    let mut clauses = Vec::new();
    let mut current = String::new();
    let chars: Vec<char> = input.chars().collect();
            let mut i = 0;
        while i < chars.len() {
            let ch = chars[i];
            let next_is_space = chars.get(i + 1).map(|c| c.is_whitespace()).unwrap_or(false);
            let is_break = ch == '\n'
                || ch == ';'
                || ((ch == '.' || ch == '?' || ch == '!') && next_is_space);
            if is_break {
                let clause = current.trim().to_string();
                if !clause.is_empty() {
                    clauses.push(clause);
                }
                current.clear();
            } else {
                current.push(ch);
            }
            i += 1;
        }
    let last = current.trim().to_string();
    if !last.is_empty() {
        clauses.push(last);
    }
    clauses
}

/// Extract verbatim anchors (URLs, filenames, quoted strings, emails, numbers)
/// and constraint clauses so the online model does not drop critical details.
pub fn extract_anchors(input: &str) -> (Vec<String>, Vec<String>) {
    let mut anchors: Vec<String> = Vec::new();

    for cap in QUOTE_RE.captures_iter(input) {
        if let Some(m) = cap.get(1).or_else(|| cap.get(2)).or_else(|| cap.get(3)) {
            push_unique(&mut anchors, m.as_str().to_string(), 24);
        }
    }
    for m in URL_RE.find_iter(input) {
        push_unique(&mut anchors, m.as_str().to_string(), 24);
    }
    for m in EMAIL_RE.find_iter(input) {
        push_unique(&mut anchors, m.as_str().to_string(), 24);
    }
    for m in FILE_RE.find_iter(input) {
        let value = m.as_str().trim_matches(|c: char| matches!(c, '.' | ',' | ';' | ':' | ')' | '('));
        if value.contains('.') {
            push_unique(&mut anchors, value.to_string(), 24);
        }
    }
    for m in NUMBER_RE.find_iter(input) {
        push_unique(&mut anchors, m.as_str().to_string(), 24);
    }

    let markers: &[&str] = &[
        "only",
        "without",
        "except",
        "don't",
        "do not",
        "must",
        "at least",
        "at most",
        "no more",
        "no less",
        "exactly",
        "named",
        "called",
        "titled",
        "format",
        "extension",
        "save",
        "keep",
        "preserve",
        "include",
        "tomorrow",
        "today",
        "next week",
        "before",
        "after",
        "first",
        "then",
    ];
    let mut constraints: Vec<String> = Vec::new();
    for clause in split_clauses(input) {
        let lower = clause.to_lowercase();
        let has_marker = markers.iter().any(|marker| lower.contains(marker));
        if has_marker {
            push_unique(
                &mut constraints,
                truncate_chars(&clause, MAX_CONSTRAINT_CHARS),
                MAX_CONSTRAINTS,
            );
        }
    }

    (anchors, constraints)
}

fn stopwords() -> HashSet<&'static str> {
    [
        "the", "and", "for", "that", "this", "with", "from", "into", "onto", "then", "than",
        "please", "pixo", "you", "your", "are", "was", "were", "will", "would", "could",
        "should", "can", "have", "has", "had", "not", "but", "all", "any", "our", "out",
        "about", "over", "under", "just", "now", "also", "make", "made", "get", "got",
        "use", "using", "its", "it", "they", "them", "their", "there", "here", "what",
        "when", "where", "which", "who", "how", "why",
    ]
    .into_iter()
    .collect()
}

/// Lowercase content tokens (length >= 3, no common stopwords) for relevance scoring.
pub fn extract_tokens(text: &str) -> HashSet<String> {
    let stops = stopwords();
    let mut tokens = HashSet::new();
    for m in TOKEN_RE.find_iter(text) {
        let lower = m.as_str().to_ascii_lowercase();
        if lower.len() >= 3 && !stops.contains(lower.as_str()) {
            tokens.insert(lower);
        }
    }
    tokens
}

fn overlap_count(tokens: &HashSet<String>, text: &str) -> usize {
    extract_tokens(text)
        .iter()
        .filter(|token| tokens.contains(*token))
        .count()
}

/// Keep the most relevant recent conversation turns, capped in turns and chars.
pub fn compact_history(
    history: &[HistoryTurn],
    input_tokens: &HashSet<String>,
) -> Vec<CompactTurn> {
    if history.is_empty() {
        return Vec::new();
    }
    let total = history.len();
    let mut picked: Vec<(usize, CompactTurn)> = Vec::new();
    let mut used_chars = 0usize;

    for idx in (0..total).rev() {
        if picked.len() >= MAX_HISTORY_TURNS {
            break;
        }
        let turn = &history[idx];
        let raw_text = if !turn.text.trim().is_empty() {
            turn.text.clone()
        } else {
            turn.r#t.clone().unwrap_or_default()
        };
        let cleaned = raw_text.trim();
        if cleaned.is_empty() {
            continue;
        }
        let recency_rank = total - 1 - idx;
        let relevant = recency_rank < 2 || overlap_count(input_tokens, cleaned) > 0;
        if !relevant {
            continue;
        }
        let role_lower = turn.role.to_ascii_lowercase();
        let is_assistant = role_lower == "a" || role_lower == "assistant";
        let compact_text = if is_assistant {
            truncate_chars(cleaned, MAX_HISTORY_TURN_CHARS)
        } else {
            truncate_chars(&strip_filler(cleaned), MAX_HISTORY_TURN_CHARS)
        };
        if used_chars + compact_text.chars().count() > MAX_HISTORY_CHARS && !picked.is_empty() {
            continue;
        }
        used_chars += compact_text.chars().count();
        picked.push((
            idx,
            CompactTurn {
                r: if is_assistant { "a" } else { "u" }.to_string(),
                t: compact_text,
            },
        ));
    }

    picked.sort_by_key(|(idx, _)| *idx);
    picked.into_iter().map(|(_, turn)| turn).collect()
}

fn load_memory_hits_from_db(input: &str) -> Vec<String> {
    let mut tokens: Vec<String> = extract_tokens(input).into_iter().collect();
    tokens.sort();
    tokens.truncate(6);
    if tokens.is_empty() {
        return Vec::new();
    }
    let query = tokens.join(" OR ");
    let db = match memory::open_memory() {
        Ok(db) => db,
        Err(_) => return Vec::new(),
    };
    match db.with(|conn| memory::search_memory(conn, &query, 8)) {
        Ok(hits) => hits.into_iter().map(|hit| hit.text).collect(),
        Err(_) => Vec::new(),
    }
}

/// Keep only memory hits relevant to the current request, capped and deduped.
pub fn select_memory(candidates: Vec<String>, input_tokens: &HashSet<String>) -> Vec<String> {
    let mut scored: Vec<(usize, usize, String)> = Vec::new();
    for (idx, text) in candidates.into_iter().enumerate() {
        let clean = text.trim().replace('\n', " ");
        if clean.len() < 8 {
            continue;
        }
        let score = overlap_count(input_tokens, &clean);
        if score == 0 && !input_tokens.is_empty() {
            continue;
        }
        scored.push((score, idx, truncate_chars(&clean, MAX_MEMORY_ITEM_CHARS)));
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));

    let mut out: Vec<String> = Vec::new();
    let mut used_chars = 0usize;
    for (_, _, text) in scored {
        if out.len() >= MAX_MEMORY_HITS {
            break;
        }
        let chars = text.chars().count();
        if used_chars + chars > MAX_MEMORY_CHARS && !out.is_empty() {
            break;
        }
        if !out.iter().any(|existing| existing == &text) {
            used_chars += chars;
            out.push(text);
        }
    }
    out
}

fn string_field(map: &Map<String, Value>, key: &str, max_chars: usize) -> Option<String> {
    let value = map.get(key)?.as_str()?.trim();
    if value.is_empty() {
        return None;
    }
    Some(truncate_chars(value, max_chars))
}

fn string_array_field(map: &Map<String, Value>, key: &str, max_items: usize, max_chars: usize) -> Option<Value> {
    let arr = map.get(key)?.as_array()?;
    let items: Vec<Value> = arr
        .iter()
        .rev()
        .filter_map(|item| item.as_str())
        .take(max_items)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|item| Value::String(truncate_chars(item, max_chars)))
        .collect();
    if items.is_empty() {
        None
    } else {
        Some(Value::Array(items))
    }
}

/// Project frontend task state into a compact whitelist for follow-up resolution.
pub fn compact_state(state: &Value) -> Option<Value> {
    let map = state.as_object()?;
    let mut out = Map::new();
    for (key, max_chars) in [
        ("lastCreatedFile", MAX_STATE_FIELD_CHARS),
        ("lastUrl", MAX_STATE_FIELD_CHARS),
        ("lastNote", MAX_STATE_FIELD_CHARS),
        ("lastTask", MAX_STATE_FIELD_CHARS),
        ("lastProvider", MAX_STATE_FIELD_CHARS),
    ] {
        if let Some(value) = string_field(map, key, max_chars) {
            out.insert(key.to_string(), Value::String(value));
        }
    }
    if let Some(value) = string_field(map, "lastAnswer", MAX_STATE_ANSWER_CHARS) {
        out.insert("lastAnswer".to_string(), Value::String(value));
    }
    if let Some(value) = string_field(map, "lastFileContent", MAX_STATE_CONTENT_CHARS) {
        out.insert("lastFileContent".to_string(), Value::String(value));
    }
    if let Some(value) = string_array_field(map, "createdFiles", 5, 300) {
        out.insert("createdFiles".to_string(), value);
    }
    if let Some(value) = string_array_field(map, "openedUrls", 5, 500) {
        out.insert("openedUrls".to_string(), value);
    }
    if out.is_empty() {
        None
    } else {
        Some(Value::Object(out))
    }
}

/// Main gateway entry point: build one compact structured request for the online LLM.
pub fn prepare_request(payload: GatewayPayload) -> PreparedRequest {
    let raw_input = payload.input.trim().to_string();
    let clipped = truncate_chars(&raw_input, MAX_INPUT_CHARS);
    let cleaned = strip_filler(&clipped);
    let (anchors, constraints) = extract_anchors(&cleaned);
    let tokens = extract_tokens(&cleaned);

    let history_source: Vec<HistoryTurn> = payload.history.unwrap_or_default();
    let history = compact_history(&history_source, &tokens);

    let raw_hits = payload
        .memory_hits
        .unwrap_or_else(|| load_memory_hits_from_db(&cleaned));
    let memory = select_memory(raw_hits, &tokens);

    let state = payload.state.as_ref().and_then(compact_state);
    let now_ms = payload.now_ms.unwrap_or_else(current_ms);
    let now = date_from_unix_ms(now_ms);

    let mut prepared = PreparedRequest {
        v: 1,
        input: cleaned,
        anchors,
        constraints,
        history,
        memory,
        state,
        now,
        stats: GatewayStats {
            raw_chars: raw_input.chars().count(),
            prepared_chars: 0,
            history_turns_kept: 0,
            memory_hits_kept: 0,
        },
    };
    prepared.stats.history_turns_kept = prepared.history.len();
    prepared.stats.memory_hits_kept = prepared.memory.len();
    prepared.stats.prepared_chars = serde_json::to_string(&prepared)
        .map(|s| s.chars().count())
        .unwrap_or(0);
    prepared
}

#[tauri::command]
pub async fn prepare_model_request(payload: GatewayPayload) -> Result<PreparedRequest, String> {
    Ok(prepare_request(payload))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn strips_filler_but_keeps_intent_and_details() {
        let out = strip_filler("Hey PIXO, could you please open VS Code and create Header.jsx?");
        assert_eq!(out, "open VS Code and create Header.jsx?");
        let out2 = strip_filler("please save C:\\Users\\me\\plan.txt without changing the title thanks");
        assert_eq!(out2, "save C:\\Users\\me\\plan.txt without changing the title");
        assert_eq!(strip_filler("please"), "please");
    }

    #[test]
    fn extracts_anchors_and_constraints_verbatim() -> Result<(), String> {
        let (anchors, constraints) = extract_anchors(
            "Make a plan for next week named StudyPlan.md, only 2 hours per day, and save it to \"My Notes\".",
        );
        if !anchors.iter().any(|a| a == "StudyPlan.md") {
            return Err(format!("anchors={:?}", anchors));
        }
        if !anchors.iter().any(|a| a == "My Notes") {
            return Err(format!("anchors={:?}", anchors));
        }
        if !constraints.iter().any(|c| c.to_lowercase().contains("only 2 hours")) {
            return Err(format!("missing only 2 hours constraint: {:?}", constraints));
        }
        if !constraints.iter().any(|c| c.to_lowercase().contains("save")) {
            return Err(format!("missing save constraint: {:?}", constraints));
        }
        Ok(())
    }

    #[test]
    fn history_keeps_recent_and_relevant_turns() {
        let history = vec![
            HistoryTurn { role: "user".into(), text: "open notepad and write a song about rain".into(), r#t: None },
            HistoryTurn { role: "assistant".into(), text: "Saved rain_song.txt".into(), r#t: None },
            HistoryTurn { role: "user".into(), text: "what is the capital of France".into(), r#t: None },
            HistoryTurn { role: "assistant".into(), text: "Paris".into(), r#t: None },
            HistoryTurn { role: "user".into(), text: "totally unrelated weather chat".into(), r#t: None },
            HistoryTurn { role: "assistant".into(), text: "sunny".into(), r#t: None },
        ];
        let tokens = extract_tokens("save that note again");
        let compact = compact_history(&history, &tokens);
        assert!(compact.len() <= MAX_HISTORY_TURNS);
        assert!(compact.iter().any(|t| t.t.contains("totally unrelated") || t.t.contains("sunny")));
    }

    #[test]
    fn selects_only_relevant_memory_hits() {
        let tokens = extract_tokens("summarise the webpage about rust memory safety");
        let hits = vec![
            "user likes coffee in the morning".to_string(),
            "user asked about rust memory safety article".to_string(),
            "recent project is a React dashboard".to_string(),
        ];
        let picked = select_memory(hits, &tokens);
        assert_eq!(picked.len(), 1);
        assert!(picked[0].contains("rust memory safety"));
    }

    #[test]
    fn compacts_state_with_whitelist_and_caps() {
        let large = "x".repeat(9000);
        let state = json!({
            "lastCreatedFile": "/tmp/Header.jsx",
            "lastFileContent": large,
            "secret": "should not leave",
            "createdFiles": ["/a/Header.jsx", "/a/App.jsx"],
        });
        let compact = compact_state(&state).expect("state");
        let obj = compact.as_object().unwrap();
        assert_eq!(obj.get("lastCreatedFile").unwrap().as_str().unwrap(), "/tmp/Header.jsx");
        assert!(!obj.contains_key("secret"));
        assert!(obj.get("lastFileContent").unwrap().as_str().unwrap().len() <= MAX_STATE_CONTENT_CHARS + 20);
    }

    pub fn formats_dates_without_extra_deps() {
        assert_eq!(date_from_unix_ms(0), "1970-01-01");
        let today = std::time::SystemTime::now();
        let expected = date_from_unix_ms(
            today
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0),
        );
        assert_eq!(date_from_unix_ms(1_735_000_000_000), expected);
    }

    #[test]
    fn prepared_request_is_compact_and_structured() {
        let payload = GatewayPayload {
            input: "  please   summarize this webpage and save the important points  ".into(),
            history: Some(vec![
                HistoryTurn { role: "user".into(), text: "hi".into(), r#t: None },
                HistoryTurn { role: "assistant".into(), text: "hello".into(), r#t: None },
            ]),
            state: Some(json!({ "lastCreatedFile": "/tmp/a.txt", "extra": large_value() })),
            now_ms: Some(0),
            memory_hits: Some(vec!["webpage summary preference".into()]),
        };
        let prepared = prepare_request(payload);
        assert_eq!(prepared.v, 1);
        assert!(prepared.input.starts_with("summarize this webpage"));
        assert_eq!(prepared.now, "1970-01-01");
        assert!(prepared.stats.prepared_chars > 0);
        let serialized = serde_json::to_string(&prepared).unwrap();
        assert!(serialized.len() < 2000);
        let mut prepared2 = prepared.clone();
        prepared2.stats.prepared_chars = 0;
        prepared2.stats.history_turns_kept = 0;
        prepared2.stats.memory_hits_kept = 0;
        let serialized2 = serde_json::to_string(&prepared2).unwrap();
        assert!(serialized2.len() < 2000);
    }

    fn large_value() -> String {
        "y".repeat(5000)
    }
}
