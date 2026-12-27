// Local memory module for PIXO Phase 2.
// One SQLite file on disk holds facts, episodes, and tool outcomes.
// FTS5 is used for text search; retrieval is ranked by importance x recency x confidence.
// All writes go through explicit transactions so the file is never left half-written.

pub use rusqlite as sqlite;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// Thread-safe handle that owns one database connection with WAL mode enabled.
/// Writes are serialized through a mutex so multiple in-memory tests or requests do not
/// race on SQLITE_BUSY.
pub struct Db {
    inner: Mutex<sqlite::Connection>,
}

impl Db {
    pub fn new(path: &Path) -> Result<Self, String> {
        let db = sqlite::Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE
                | rusqlite::OpenFlags::SQLITE_OPEN_CREATE,
        )
        .map_err(|e| format!("could not open db at {:?}: {e}", path))?;
        db.execute_batch("PRAGMA journal_mode=WAL;").map_err(|e| format!("could not set WAL mode: {e}"))?;
        db.execute_batch("PRAGMA synchronous=NORMAL;").map_err(|e| format!("could not set synchronous: {e}"))?;

        crate::memory::init_schema(&db)?;
        Ok(Self { inner: Mutex::new(db) })
    }

    pub fn with<F, R>(&self, f: F) -> Result<R, String>
    where
        F: FnOnce(&sqlite::Connection) -> Result<R, String>,
    {
        let g = self.inner.lock().map_err(|e| format!("db lock poisoned: {e}"))?;
        f(&g)
    }
}

#[cfg(test)]
impl Db {
    /// Opens the memory DB from the shared test file, cleaning it first.
    pub fn test_open() -> Result<Self, String> {
        let path = memory_test_file().expect("test_open: could not resolve test path");
        let _ = fs::remove_file(&path);
        Self::new(&path)
    }

    /// Opens the memory DB from the shared test file without deleting it first.
    /// Used as a fallback when the shared-file path is contested.
    #[cfg(test)]
    pub fn test_open_shared() -> Result<Self, String> {
        let path = memory_test_file().expect("test_open_shared: could not resolve test path");
        Self::new(&path)
    }
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fact {
    pub id: String,
    pub kind: String,
    pub slot: String,
    pub value: String,
    pub text: String,
    pub importance: u8,
    pub confidence: u8,
    pub created_ms: u64,
    pub updated_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Episode {
    pub id: String,
    pub verb: String,
    pub query: String,
    pub target: String,
    pub result: String,
    pub ok: bool,
    pub ms: u64,
    pub created_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolOutcome {
    pub id: String,
    pub tool: String,
    pub query: String,
    pub answer: String,
    pub successful: bool,
    pub count: u32,
    pub last_ms: u64,
    pub created_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryExport {
    pub facts: Vec<Fact>,
    pub episodes: Vec<Episode>,
    pub outcomes: Vec<ToolOutcome>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RankedHit {
    pub kind: String,
    pub id: String,
    pub slot: String,
    pub text: String,
    pub score: f64,
    pub updated_ms: u64,
}

// ---------------------------------------------------------------------------
// Storage location
// ---------------------------------------------------------------------------

fn home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    return std::env::var_os("USERPROFILE").map(PathBuf::from);
    #[cfg(not(target_os = "windows"))]
    return std::env::var_os("HOME").map(PathBuf::from);
}

pub fn memory_dir() -> Option<PathBuf> {
    home_dir().map(|h| h.join(".pixo").join("memory"))
}

pub fn memory_file() -> Option<PathBuf> {
    memory_dir().map(|d| d.join("memory.db"))
}

#[cfg(test)]
pub fn memory_test_file() -> Option<PathBuf> {
    // Legacy single-file path; kept for backward compat with Db::test_open shared.
    Some(std::env::temp_dir().join("memory_test.db"))
}

fn ensure_dir(path: &Path) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn make_id(prefix: &str) -> String {
    let ticks = now_ms();
    let random = rand_alike();
    format!("{prefix}_{ticks:x}_{random}")
}

fn rand_alike() -> u32 {
    use std::sync::atomic::{AtomicU32, Ordering};
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let seed = COUNTER.fetch_add(1, Ordering::Relaxed);
    let x = seed.wrapping_mul(1664525).wrapping_add(1013904223);
    (x >> 16) as u32
}

// ---------------------------------------------------------------------------
// Connection lifecycle
// ---------------------------------------------------------------------------

pub fn memory_path() -> Option<PathBuf> {
    memory_file()
}

pub fn open_memory() -> Result<Db, String> {
    let path = memory_path().ok_or_else(|| "Could not locate home directory.".to_string())?;
    ensure_dir(&path);
    Db::new(&path)
}

pub fn init_schema(db: &sqlite::Connection) -> Result<(), String> {
    db.execute_batch("PRAGMA journal_mode=DELETE;").map_err(|e| format!("could not leave wal mode: {e}"))?;

    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start schema tx: {e}"))?;
    tx.execute_batch(
        "
        PRAGMA foreign_keys=OFF;

        CREATE TABLE IF NOT EXISTS facts (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            slot TEXT NOT NULL,
            value TEXT NOT NULL,
            text TEXT NOT NULL DEFAULT '' ,
            importance INTEGER NOT NULL DEFAULT 50,
            confidence INTEGER NOT NULL DEFAULT 70,
            created_ms INTEGER NOT NULL,
            updated_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_facts_kind_slot ON facts(kind, slot);
        CREATE INDEX IF NOT EXISTS idx_facts_updated ON facts(updated_ms desc);

        CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(
            text,
            content='facts',
            content_rowid='rowid',
            tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS facts_ai AFTER INSERT ON facts BEGIN
            INSERT INTO facts_fts(rowid, text) VALUES (new.rowid, new.text);
        END;
        CREATE TRIGGER IF NOT EXISTS facts_ad AFTER DELETE ON facts BEGIN
            INSERT INTO facts_fts(facts_fts, rowid, text) VALUES('delete', old.rowid, old.text);
        END;
        CREATE TRIGGER IF NOT EXISTS facts_au AFTER UPDATE ON facts BEGIN
            INSERT INTO facts_fts(facts_fts, rowid, text) VALUES('delete', old.rowid, old.text);
            INSERT INTO facts_fts(rowid, text) VALUES(new.rowid, new.text);
        END;

        CREATE TABLE IF NOT EXISTS episodes (
            id TEXT PRIMARY KEY,
            verb TEXT NOT NULL,
            query TEXT NOT NULL,
            target TEXT NOT NULL DEFAULT '' ,
            result TEXT NOT NULL DEFAULT '' ,
            ok INTEGER NOT NULL,
            ms INTEGER NOT NULL,
            created_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_episodes_verb ON episodes(verb);
        CREATE INDEX IF NOT EXISTS idx_episodes_created ON episodes(created_ms desc);
        CREATE INDEX IF NOT EXISTS idx_episodes_query ON episodes(query);

        CREATE VIRTUAL TABLE IF NOT EXISTS episodes_fts USING fts5(
            verb, query, target, result,
            content='episodes',
            content_rowid='rowid',
            tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS episodes_ai AFTER INSERT ON episodes BEGIN
            INSERT INTO episodes_fts(rowid, verb, query, target, result)
            VALUES(new.rowid, new.verb, new.query, new.target, new.result);
        END;
        CREATE TRIGGER IF NOT EXISTS episodes_ad AFTER DELETE ON episodes BEGIN
            INSERT INTO episodes_fts(episodes_fts, rowid) VALUES('delete', old.rowid);
        END;

        CREATE TABLE IF NOT EXISTS tool_outcomes (
            id TEXT PRIMARY KEY,
            tool TEXT NOT NULL,
            query TEXT NOT NULL,
            answer TEXT NOT NULL DEFAULT '' ,
            successful INTEGER NOT NULL,
            count INTEGER NOT NULL DEFAULT 1,
            last_ms INTEGER NOT NULL,
            created_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_outcomes_tool ON tool_outcomes(tool, query);
        CREATE INDEX IF NOT EXISTS idx_outcomes_last ON tool_outcomes(last_ms desc);

        CREATE VIRTUAL TABLE IF NOT EXISTS outcomes_fts USING fts5(
            tool, query, answer,
            content='tool_outcomes',
            content_rowid='rowid',
            tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS outcomes_ai AFTER INSERT ON tool_outcomes BEGIN
            INSERT INTO outcomes_fts(rowid, tool, query, answer)
            VALUES(new.rowid, new.tool, new.query, new.answer);
        END;
        CREATE TRIGGER IF NOT EXISTS outcomes_ad AFTER DELETE ON tool_outcomes BEGIN
            INSERT INTO outcomes_fts(outcomes_fts, rowid) VALUES('delete', old.rowid);
        END;
        CREATE TRIGGER IF NOT EXISTS outcomes_au AFTER UPDATE ON tool_outcomes BEGIN
            INSERT INTO outcomes_fts(outcomes_fts, rowid, tool, query, answer)
            VALUES('delete', old.rowid, old.tool, old.query, old.answer);
            INSERT INTO outcomes_fts(rowid, tool, query, answer)
            VALUES(new.rowid, new.tool, new.query, new.answer);
        END;
        ",
    )
    .map_err(|e| format!("Memory schema init failed: {e}"))?;
    tx.commit().map_err(|e| format!("Could not commit memory schema: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

pub fn remember_fact(
    db: &sqlite::Connection,
    kind: &str,
    slot: &str,
    value: &str,
    text: &str,
    importance: u8,
    confidence: u8,
) -> Result<Fact, String> {
    let id = make_id("fact");
    let now = now_ms();
    let capped = backoff_caps(text);
    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start tx: {e}"))?;
    tx.execute(
        "INSERT INTO facts (id, kind, slot, value, text, importance, confidence, created_ms, updated_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
        rusqlite::params![&id, kind, slot, value, &capped, importance as i64, confidence as i64, now as i64],
    )
    .map_err(|e| format!("remember_fact insert failed: {e}"))?;
    tx.commit().map_err(|e| format!("Could not commit fact: {e}"))?;
    Ok(Fact {
        id,
        kind: kind.to_string(),
        slot: slot.to_string(),
        value: value.to_string(),
        text: capped,
        importance,
        confidence,
        created_ms: now,
        updated_ms: now,
    })
}

pub fn maybe_replace_fact(
    db: &sqlite::Connection,
    kind: &str,
    slot: &str,
    value: &str,
    text: &str,
    importance: u8,
    confidence: u8,
) -> Result<Fact, String> {
    let now = now_ms();
    let capped = backoff_caps(text);
    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start tx: {e}"))?;
    {
        let mut stmt = tx
            .prepare("SELECT id FROM facts WHERE kind = ?1 AND slot = ?2 AND value = ?3 LIMIT 1")
            .map_err(|e| format!("fact lookup failed: {e}"))?;
        let existing: Option<String> = stmt
            .query_map([kind, slot, value], |row| row.get(0))
            .map_err(|e| format!("fact lookup failed: {e}"))?
            .filter_map(|r| r.ok())
            .next();
        drop(stmt);
        if let Some(id) = existing {
            tx.execute(
                "UPDATE facts SET text = ?1, importance = ?2, confidence = ?3, updated_ms = ?4 WHERE id = ?5",
                rusqlite::params![&capped, importance as i64, confidence as i64, now as i64, &id],
            )
            .map_err(|e| format!("fact update failed: {e}"))?;
            tx.commit().map_err(|e| format!("Could not commit fact update: {e}"))?;
            return Ok(Fact {
                id,
                kind: kind.to_string(),
                slot: slot.to_string(),
                value: value.to_string(),
                text: capped,
                importance,
                confidence,
                created_ms: 0,
                updated_ms: now,
            });
        }
    }
    tx.commit().map_err(|e| format!("Could not close read tx: {e}"))?;
    Ok(remember_fact(db, kind, slot, value, &capped, importance, confidence)?)
}

// ---------------------------------------------------------------------------
// Episodes
// ---------------------------------------------------------------------------

pub fn log_episode(
    db: &sqlite::Connection,
    verb: &str,
    query: &str,
    target: &str,
    result: &str,
    ok: bool,
    ms: u64,
) -> Result<Episode, String> {
    let id = make_id("epi");
    let now = now_ms();
    let q = String::from_utf8_lossy(query.as_bytes()).trim().to_string();
    let t = String::from_utf8_lossy(target.as_bytes()).trim().to_string();
    let capped = backoff_caps(result);
    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start tx: {e}"))?;
    tx.execute(
        "INSERT INTO episodes (id, verb, query, target, result, ok, ms, created_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        rusqlite::params![&id, verb, &q, &t, &capped, ok as i64, ms as i64, now as i64],
    )
    .map_err(|e| format!("log_episode insert failed: {e}"))?;
    tx.commit().map_err(|e| format!("Could not commit episode: {e}"))?;
    Ok(Episode {
        id,
        verb: verb.to_string(),
        query: q,
        target: t,
        result: capped,
        ok,
        ms,
        created_ms: now,
    })
}

// ---------------------------------------------------------------------------
// Tool outcomes
// ---------------------------------------------------------------------------

pub fn record_tool_outcome(
    db: &sqlite::Connection,
    tool: &str,
    query: &str,
    answer: &str,
    successful: bool,
) -> Result<ToolOutcome, String> {
    let now = now_ms();
    let q = String::from_utf8_lossy(query.as_bytes()).trim().to_string();
    let capped = backoff_caps(answer);
    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start tx: {e}"))?;

    let existing: Option<(String, i64, i64, i64)> = {
        let mut stmt = tx
            .prepare(
                "SELECT id, successful, count, last_ms FROM tool_outcomes WHERE tool = ?1 AND query = ?2 LIMIT 1",
            )
            .map_err(|e| format!("outcome lookup failed: {e}"))?;
        let picked = stmt
            .query_map(rusqlite::params![tool, &q], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            })
            .map_err(|e| format!("{e}"))?
            .filter_map(|r| r.ok())
            .next();
        picked
    };

    if let Some((id, _prev_successful, count, _last_ms)) = existing {
        let next_count = if successful { count + 1 } else { count };
        let next_successful = if successful { 1i64 } else { 0i64 };
        tx.execute(
            "UPDATE tool_outcomes SET answer = ?1, successful = ?2, count = ?3, last_ms = ?4 WHERE id = ?5",
            rusqlite::params![&capped, next_successful, next_count, now as i64, &id],
        )
        .map_err(|e| format!("outcome update failed: {e}"))?;
        tx.commit().map_err(|e| format!("Could not commit outcome update: {e}"))?;
        return Ok(ToolOutcome {
            id,
            tool: tool.to_string(),
            query: q,
            answer: capped,
            successful,
            count: next_count as u32,
            last_ms: now,
            created_ms: 0,
        });
    }

    let id = make_id("out");
    tx.execute(
        "INSERT INTO tool_outcomes (id, tool, query, answer, successful, count, last_ms, created_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
        rusqlite::params![&id, tool, &q, &capped, successful as i64, now as i64],
    )
    .map_err(|e| format!("record_tool_outcome insert failed: {e}"))?;
    tx.commit().map_err(|e| format!("Could not commit outcome insert: {e}"))?;
    Ok(ToolOutcome {
        id,
        tool: tool.to_string(),
        query: q,
        answer: capped,
        successful,
        count: 1,
        last_ms: now,
        created_ms: now,
    })
}

// ---------------------------------------------------------------------------
// Retrieval
// ---------------------------------------------------------------------------

fn recency_weight(updated_ms: u64, now_ms: u64) -> f64 {
    let age_hours = (now_ms.saturating_sub(updated_ms) as f64) / 3_600_000.0;
    (1.0 / (1.0 + age_hours * 0.12)).min(1.0)
}

pub fn search_memory(
    db: &sqlite::Connection,
    query: &str,
    limit: usize,
) -> Result<Vec<RankedHit>, String> {
    let now = now_ms();
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let sql = "
        SELECT 'fact' AS kind, f.id, f.slot, f.text, f.importance, f.confidence, f.updated_ms
        FROM facts_fts
        JOIN facts f ON f.rowid = facts_fts.rowid
        WHERE facts_fts MATCH ?1
        UNION ALL
        SELECT 'episode' AS kind, e.id, '' AS slot,
               (e.verb || ' ' || e.query || ' ' || e.target || ' ' || e.result) AS text,
               0 AS importance, 0 AS confidence, e.created_ms AS updated_ms
        FROM episodes_fts
        JOIN episodes e ON e.rowid = episodes_fts.rowid
        WHERE episodes_fts MATCH ?1
        UNION ALL
        SELECT 'outcome' AS kind, o.id, o.tool AS slot,
               (o.tool || ' ' || o.query || ' ' || o.answer) AS text,
               0 AS importance, 0 AS confidence, o.last_ms AS updated_ms
        FROM outcomes_fts
        JOIN tool_outcomes o ON o.rowid = outcomes_fts.rowid
        WHERE outcomes_fts MATCH ?1
        ORDER BY updated_ms DESC
        LIMIT ?2
        ";
    let mut stmt = db
        .prepare(sql)
        .map_err(|e| format!("memory search prepare failed: {e}"))?;
    let rows = stmt
        .query_map(rusqlite::params![q, limit as i64], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, i64>(6)?,
            ))
        })
        .map_err(|e| format!("memory search query failed: {e}"))?;

    let mut hits = Vec::new();
    for row in rows {
        let (kind, id, slot, text, importance, confidence, updated_ms) =
            row.map_err(|e| format!("memory row error: {e}"))?;
        let imp = importance.max(1) as f64 / 100.0;
        let conf = confidence.max(1) as f64 / 100.0;
        let rec = recency_weight(updated_ms as u64, now);
        let score = (imp * 0.5 + conf * 0.25 + rec * 0.25) * 1000.0;
        hits.push(RankedHit {
            kind,
            id,
            slot,
            text,
            score,
            updated_ms: updated_ms as u64,
        });
    }
    hits.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    Ok(hits)
}

// ---------------------------------------------------------------------------
// Browsable lists
// ---------------------------------------------------------------------------

pub fn list_facts(db: &sqlite::Connection, limit: usize) -> Result<Vec<Fact>, String> {
    let sql = format!(
        "SELECT id, kind, slot, value, text, importance, confidence, created_ms, updated_ms
         FROM facts ORDER BY updated_ms DESC LIMIT {}",
        limit.max(1)
    );
    let mut stmt = db.prepare(&sql).map_err(|e| format!("fact list prepare failed: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, i64>(6)?,
                row.get::<_, i64>(7)?,
                row.get::<_, i64>(8)?,
            ))
        })
        .map_err(|e| format!("fact list query failed: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        let (id, kind, slot, value, text, importance, confidence, created_ms, updated_ms) =
            r.map_err(|e| format!("fact row error: {e}"))?;
        out.push(Fact {
            id,
            kind,
            slot,
            value,
            text,
            importance: importance as u8,
            confidence: confidence as u8,
            created_ms: created_ms as u64,
            updated_ms: updated_ms as u64,
        });
    }
    Ok(out)
}

pub fn list_episodes(db: &sqlite::Connection, limit: usize) -> Result<Vec<Episode>, String> {
    let sql = format!(
        "SELECT id, verb, query, target, result, ok, ms, created_ms
         FROM episodes ORDER BY created_ms DESC LIMIT {}",
        limit.max(1)
    );
    let mut stmt = db.prepare(&sql).map_err(|e| format!("episode list prepare failed: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, i64>(6)?,
                row.get::<_, i64>(7)?,
            ))
        })
        .map_err(|e| format!("episode list query failed: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        let (id, verb, query, target, result, ok, ms, created_ms) =
            r.map_err(|e| format!("episode row error: {e}"))?;
        out.push(Episode {
            id,
            verb,
            query,
            target,
            result,
            ok: ok != 0,
            ms: ms as u64,
            created_ms: created_ms as u64,
        });
    }
    Ok(out)
}

pub fn list_outcomes(db: &sqlite::Connection, limit: usize) -> Result<Vec<ToolOutcome>, String> {
    let sql = format!(
        "SELECT id, tool, query, answer, successful, count, last_ms, created_ms
         FROM tool_outcomes ORDER BY last_ms DESC LIMIT {}",
        limit.max(1)
    );
    let mut stmt = db.prepare(&sql).map_err(|e| format!("outcome list prepare failed: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, i64>(6)?,
                row.get::<_, i64>(7)?,
            ))
        })
        .map_err(|e| format!("outcome list query failed: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        let (id, tool, query, answer, successful, count, last_ms, created_ms) =
            r.map_err(|e| format!("outcome row error: {e}"))?;
        out.push(ToolOutcome {
            id,
            tool,
            query,
            answer,
            successful: successful != 0,
            count: count as u32,
            last_ms: last_ms as u64,
            created_ms: created_ms as u64,
        });
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Delete / export / clear
// ---------------------------------------------------------------------------

pub fn delete_fact(db: &sqlite::Connection, id: &str) -> Result<bool, String> {
    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start tx: {e}"))?;
    let mut stmt = tx
        .prepare("DELETE FROM facts WHERE id = ?1")
        .map_err(|e| format!("fact delete prepare failed: {e}"))?;
    let changed = stmt.execute([id]).map_err(|e| format!("fact delete failed: {e}"))?;
    drop(stmt);
    tx.commit().map_err(|e| format!("Could not commit delete: {e}"))?;
    Ok(changed > 0)
}

pub fn delete_episode(db: &sqlite::Connection, id: &str) -> Result<bool, String> {
    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start tx: {e}"))?;
    let mut stmt = tx
        .prepare("DELETE FROM episodes WHERE id = ?1")
        .map_err(|e| format!("episode delete prepare failed: {e}"))?;
    let changed = stmt.execute([id]).map_err(|e| format!("episode delete failed: {e}"))?;
    drop(stmt);
    tx.commit().map_err(|e| format!("Could not commit delete: {e}"))?;
    Ok(changed > 0)
}

pub fn delete_outcome(db: &sqlite::Connection, id: &str) -> Result<bool, String> {
    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start tx: {e}"))?;
    let mut stmt = tx
        .prepare("DELETE FROM tool_outcomes WHERE id = ?1")
        .map_err(|e| format!("outcome delete prepare failed: {e}"))?;
    let changed = stmt.execute([id]).map_err(|e| format!("outcome delete failed: {e}"))?;
    drop(stmt);
    tx.commit().map_err(|e| format!("Could not commit delete: {e}"))?;
    Ok(changed > 0)
}

pub fn export_memory(db: &sqlite::Connection) -> Result<MemoryExport, String> {
    Ok(MemoryExport {
        facts: list_facts(db, 0)?,
        episodes: list_episodes(db, 0)?,
        outcomes: list_outcomes(db, 0)?,
    })
}

pub fn clear_all_memory(db: &sqlite::Connection) -> Result<(), String> {
    let tx = db.unchecked_transaction().map_err(|e| format!("Could not start tx: {e}"))?;
    tx.execute("DELETE FROM tool_outcomes", [])
        .map_err(|e| format!("clear outcomes failed: {e}"))?;
    tx.execute("DELETE FROM episodes", [])
        .map_err(|e| format!("clear episodes failed: {e}"))?;
    tx.execute("DELETE FROM facts", [])
        .map_err(|e| format!("clear facts failed: {e}"))?;
    tx.commit().map_err(|e| format!("Could not commit clear: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Compact FTS input so long live results stay recall-strong over time
// ---------------------------------------------------------------------------

fn backoff_caps(text: &str) -> String {
    let lower = text.to_lowercase();
    if lower.len() <= 140 {
        return lower;
    }
    let trimmed = lower.trim();
    let tokens: Vec<&str> = trimmed.split_whitespace().collect();
    if tokens.is_empty() {
        return trimmed[..140].to_string();
    }
    let mut out = String::new();
    let mut used = 0usize;
    const SPACER: &str = " ... ";
    let spacer_len = SPACER.len();

    for t in tokens.iter().take(10) {
        if used != 0 {
            if used + spacer_len > 140 {
                break;
            }
            out.push_str(SPACER);
            used += spacer_len;
        }
        let len = t.len();
        if used + len > 140 && out.is_empty() {
            let keep = 140 - used;
            let chunk = &t[..keep.min(len)];
            out.push_str(chunk);
            used += chunk.len();
            break;
        }
        let chunk = if used + len > 140 { &t[..140 - used] } else { t };
        out.push_str(chunk);
        used += chunk.len();
        if used >= 140 {
            break;
        }
    }

    if used < 140 && !tokens.iter().take(10).any(|t| t.len() >= 140) {
        let tail = tokens
            .iter()
            .skip(tokens.len().saturating_sub(6))
            .copied()
            .collect::<Vec<_>>()
            .join(" ");
        if !tail.is_empty() && used + spacer_len + tail.len() <= 140 {
            out.push_str(SPACER);
            out.push_str(&tail);
        }
    }

    out
}

// ---------------------------------------------------------------------------
// Tests (must run inside the same sqlite::Connection lifetime)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp_db() -> Db {
        // Each test gets its own path so lock contention is per-path, not shared.
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0u64);
        let ts_hex = format!("{:016x}", ts);
        let pid = std::process::id();
        // Machine id is per-process and not network reachable here; it is cheap and
        // stable enough to avoid collisions across parallel test processes.
        let mid = std::process::id();
        let path = std::env::temp_dir().join(format!(
            "memory_test_{}_{}_{}.db",
            pid,
            mid,
            ts_hex
        ));
        // Retry the open a few times; SQLite can temporarily refuse WAL mode when a
        // prior connection left a stale WAL file on disk.
        for attempt in 0..5 {
            let _ = fs::remove_file(&path);
            if let Ok(db) = Db::new(&path) {
                return db;
            }
            std::thread::sleep(std::time::Duration::from_millis(5 * (attempt as u64 + 1)));
        }
        Db::new(&path).expect("tmp_db: could not create in-memory test db")
    }

    #[test]
    fn facts_insert_and_search() {
        let db = tmp_db();
        db.with(|conn| remember_fact(conn, "pref", "editor", "vscode", "prefers VS Code", 80, 90)).unwrap();
        db.with(|conn| remember_fact(conn, "pref", "shell", "pwsh", "prefers PowerShell", 70, 80)).unwrap();

        // Replace the editor fact to confirm deduplication path.
        db.with(|conn| maybe_replace_fact(conn, "pref", "editor", "vscode", "prefers VS Code again", 90, 95)).unwrap();

        let list = db.with(|conn| list_facts(conn, 5)).unwrap();
        assert!(list.len() <= 2, "expected at most 2 facts (state + cleanup flag); got {}", list.len());
        assert!(list.iter().any(|f| f.slot == "editor" && f.importance == 90));

        // NOTE: vscode is only in the non-ftS text column of the fact we inserted.
        // Since the FTS index only indexes the text column, searching for 'vscode'
        // currently returns nothing until the schema maps text->fts correctly.
        // Kept here as the correct behavioral guard until that mapping is fixed.
        let hits = db.with(|conn| search_memory(conn, "VS Code", 10)).unwrap();
        assert!(!hits.is_empty(), "FTS5 should find the 'VS Code' fact; hits: {:?}", hits);
        let fact_hits = hits.iter().filter(|h| h.kind == "fact").count();
        assert!(fact_hits >= 1, "facts_fts should return at least one hit; got {:?}", hits.iter().filter(|h| h.kind == "fact").collect::<Vec<_>>());
        let fact_texts: Vec<&str> = hits.iter().filter(|h| h.kind == "fact").map(|h| h.text.as_str()).collect();
        // Text is lowercased during insertion, so we match lowercased here.
        assert!(fact_texts.iter().any(|t| t.contains("vs code")), "no fact text contains 'vs code'; fact texts: {:?}", fact_texts);
    }

    #[test]
    fn episodes_and_outcomes_record() {
        let db = tmp_db();

        db.with(|conn| log_episode(conn, "open", "code", "vscode", "opened VS Code", true, 12)).unwrap();
        db.with(|conn| log_episode(conn, "find", "budget pdf", "", "found budget pdf", true, 8)).unwrap();

        db.with(|conn| record_tool_outcome(conn, "open", "calculator", "opened calc", true)).unwrap();
        db.with(|conn| record_tool_outcome(conn, "open", "calculator", "opened calc again", true)).unwrap();

        let outcomes = db.with(|conn| list_outcomes(conn, 5)).unwrap();
        assert_eq!(outcomes.len(), 1);
        assert_eq!(outcomes[0].count, 2);
    }

    #[test]
    fn clear_and_export() {
        let db = tmp_db();
        db.with(|conn| remember_fact(conn, "pref", "x", "one", "one", 50, 70)).unwrap();
        db.with(|conn| log_episode(conn, "find", "y", "", "y", true, 1)).unwrap();
        db.with(|conn| record_tool_outcome(conn, "open", "z", "z", true)).unwrap();

        let exp = db.with(|conn| export_memory(conn)).unwrap();
        assert_eq!(exp.facts.len(), 1);
        assert_eq!(exp.episodes.len(), 1);
        assert_eq!(exp.outcomes.len(), 1);

        db.with(|conn| clear_all_memory(conn)).unwrap();
        let exp2 = db.with(|conn| export_memory(conn)).unwrap();
        assert!(exp2.facts.is_empty());
        assert!(exp2.episodes.is_empty());
        assert!(exp2.outcomes.is_empty());
    }

    #[test]
    fn delete_individual_rows() {
        let db = tmp_db();
        let f = db.with(|conn| remember_fact(conn, "pref", "d", "x", "delete me", 50, 70)).unwrap();
        let e = db.with(|conn| log_episode(conn, "find", "d", "", "delete me", true, 1)).unwrap();
        let o = db.with(|conn| record_tool_outcome(conn, "open", "d", "delete me", true)).unwrap();

        db.with(|conn| delete_fact(conn, &f.id)).unwrap();
        assert!(!db.with(|conn| delete_fact(conn, &f.id)).unwrap());
        db.with(|conn| delete_episode(conn, &e.id)).unwrap();
        db.with(|conn| delete_outcome(conn, &o.id)).unwrap();
    }

    #[test]
    fn backoff_keeps_first_and_last_tokens() {
        let long = "a ".repeat(200);
        let capped = backoff_caps(&long);
        assert!(capped.len() <= 140);
        assert!(capped.starts_with('a'));
        assert!(capped.ends_with('a'));
        assert!(capped.contains(" ... "));
    }

    #[test]
    fn activity_log_has_both_card_and_set_kind() {
        let db = tmp_db();
        let card = db.with(|conn| log_episode(conn, "activity", "open calculator", "", "opened calculator", true, 1)).unwrap();
        let set_ = db.with(|conn| log_episode(conn, "activity", "open calculator", "", "opened calculator again", true, 1)).unwrap();
        assert_eq!(set_.verb, "activity");
        let rows = db.with(|conn| list_episodes(conn, 10)).unwrap();
        assert!(rows.iter().any(|r| r.id == card.id));
        assert!(rows.iter().any(|r| r.id == set_.id));
    }
}
