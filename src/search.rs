//! Encode each folded scalar as an FTS token. Phrase matching then preserves
//! punctuation, spaces, one-character terms and CJK substrings without a dictionary.
use super::*;
use rusqlite::{params, Connection};
use std::fmt::Write;

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(user,assistant,tokenize='ascii');
 CREATE TRIGGER IF NOT EXISTS search_deleted AFTER DELETE ON conversation_nodes BEGIN DELETE FROM session_fts WHERE rowid=old.rowid; END;
 CREATE TRIGGER IF NOT EXISTS search_edited AFTER UPDATE OF value ON conversation_nodes WHEN old.value<>new.value BEGIN DELETE FROM session_fts WHERE rowid=old.rowid; END;")?;
    Ok(())
}
pub(super) fn tokens(text: &str) -> String {
    let mut result = String::new();
    for ch in text.chars().flat_map(char::to_lowercase) {
        write!(result, "{:x} ", ch as u32).unwrap()
    }
    result
}
pub(super) fn body(v: &Value) -> String {
    if let Some(t) = v.as_str() {
        return t.to_owned();
    }
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| p["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}
fn insert(db: &Connection, row: i64, v: &Value) -> Result<()> {
    db.execute(
        "INSERT INTO session_fts(rowid,user,assistant) VALUES(?,?,?)",
        params![
            row,
            tokens(&body(&v["content"])),
            tokens(&body(&v["answer"]))
        ],
    )?;
    Ok(())
}
pub fn index(db: &Connection, session: &str, node: &Value) -> Result<()> {
    let row = db.query_row(
        "SELECT rowid FROM conversation_nodes WHERE session=? AND id=?",
        params![session, node["id"].as_str()],
        |r| r.get::<_, i64>(0),
    )?;
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM session_fts WHERE rowid=?)",
        [row],
        |r| r.get::<_, bool>(0),
    )? {
        insert(db, row, node)?
    }
    Ok(())
}
fn batch(db: &mut Connection, cursor: i64) -> Result<Option<i64>> {
    let tx = db.transaction()?;
    let mut q=tx.prepare("SELECT n.rowid,n.value FROM conversation_nodes n WHERE n.rowid>? AND NOT EXISTS(SELECT 1 FROM session_fts f WHERE f.rowid=n.rowid) ORDER BY n.rowid LIMIT 32")?;
    let rows = q
        .query_map([cursor], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(q);
    for (row, v) in &rows {
        insert(&tx, *row, &serde_json::from_str(v)?)?
    }
    tx.commit()?;
    Ok(rows.last().map(|x| x.0))
}
pub fn backfill(a: App) {
    let mut cursor = 0;
    loop {
        let part = batch(&mut a.db.lock().unwrap(), cursor);
        match part {
            Ok(Some(n)) => cursor = n,
            Ok(None) => break,
            Err(e) => {
                eprintln!("search indexing: {e}");
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(15))
    }
    a.shrink_memory();
}
pub fn workspace(raw: &str) -> String {
    raw.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}
/// Case-insensitive Unicode snippet extraction that preserves exact original
/// character indices even when `char::to_lowercase` expands one scalar into
/// multiple scalars (for example Turkish `İ` -> `i\u{307}`).
pub(crate) fn unicode_snippet(
    text: &str,
    query: &str,
    before_chars: usize,
    window_chars: usize,
) -> Option<(String, usize)> {
    let needle = query.to_lowercase();
    if needle.is_empty() {
        return None;
    }
    let mut folded = String::with_capacity(text.len());
    // Maps each byte offset in `folded` where a lowered scalar begins to the
    // original character index in `text`.
    let mut byte_to_orig: Vec<(usize, usize)> = Vec::with_capacity(text.len());
    let mut orig_len = 0usize;
    for (orig_idx, ch) in text.chars().enumerate() {
        orig_len = orig_idx + 1;
        for lc in ch.to_lowercase() {
            byte_to_orig.push((folded.len(), orig_idx));
            folded.push(lc);
        }
    }
    let match_start_byte = folded.find(&needle)?;
    let match_end_byte = match_start_byte + needle.len();
    let occurrences = folded.matches(&needle).count();
    let map_byte = |byte_pos: usize, is_end: bool| -> usize {
        match byte_to_orig.binary_search_by_key(&byte_pos, |(b, _)| *b) {
            Ok(idx) => byte_to_orig[idx].1,
            Err(idx) => {
                if idx == 0 {
                    0
                } else if idx >= byte_to_orig.len() {
                    orig_len
                } else if is_end {
                    byte_to_orig[idx - 1].1 + 1
                } else {
                    byte_to_orig[idx - 1].1
                }
            }
        }
    };
    let orig_start = map_byte(match_start_byte, false);
    let orig_end = map_byte(match_end_byte, true).max(orig_start + 1);
    let snippet_start = orig_start.saturating_sub(before_chars);
    let take_chars = window_chars.max(orig_end.saturating_sub(snippet_start));
    let snippet: String = text.chars().skip(snippet_start).take(take_chars).collect();
    Some((snippet, occurrences))
}
pub fn query(a: &App, r: &Value, root: Option<&str>) -> Result<Value> {
    let query = s(r, "query").trim();
    ensure!(
        !query.is_empty() && query.chars().count() <= 256,
        "query 需要 1–256 字符"
    );
    let limit = r["limit"].as_u64().unwrap_or(20).clamp(1, 100) as usize;
    let fts_query = format!("\"{}\"", tokens(query));
    const BATCH_SIZE: i64 = 200;
    const MAX_SCANNED: usize = 2000;
    let mut hits = vec![];
    let mut cursor: Option<i64> = None;
    let mut scanned = 0usize;
    let mut exhausted = false;
    while hits.len() < limit && scanned < MAX_SCANNED {
        let batch_rows: Vec<(i64, String, String, String)> = {
            let db = a.db.lock().unwrap();
            let mut q = db.prepare(
                "SELECT n.rowid, n.session, n.value, m.value
                 FROM session_fts
                 JOIN conversation_nodes n ON n.rowid=session_fts.rowid
                 JOIN conversation_sessions m ON m.id=n.session
                 WHERE session_fts MATCH ?1 AND (?2 IS NULL OR n.rowid < ?2)
                 ORDER BY n.rowid DESC
                 LIMIT ?3",
            )?;
            let rows = q.query_map(params![fts_query, cursor, BATCH_SIZE], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        if batch_rows.is_empty() {
            exhausted = true;
            break;
        }
        let batch_len = batch_rows.len();
        cursor = batch_rows.last().map(|r| r.0);
        for (_, sid, node_raw, meta_raw) in batch_rows {
            scanned += 1;
            let node: Value = serde_json::from_str(&node_raw)?;
            let meta: Value = serde_json::from_str(&meta_raw)?;
            let dir = node["searchWorkspace"]
                .as_str()
                .unwrap_or_else(|| s(&meta, "workspace"));
            if root.is_some_and(|d| d.is_empty() || workspace(dir) != workspace(d)) {
                continue;
            }
            for (role, key) in [("user", "content"), ("assistant", "answer")] {
                let text = body(&node[key]);
                if let Some((snippet, _)) =
                    unicode_snippet(&text, query, 52, 120 + query.chars().count())
                {
                    hits.push(json!({"sessionId":sid,"nodeId":node["id"],"branchId":node["id"],"parent":node["parent"],"role":role,"snippet":snippet,"createdAt":node["created"]}));
                    if hits.len() >= limit {
                        break;
                    }
                }
            }
            if hits.len() >= limit || scanned >= MAX_SCANNED {
                break;
            }
        }
        if (batch_len as i64) < BATCH_SIZE {
            exhausted = true;
            break;
        }
    }
    Ok(
        json!({"results":hits,"trust":"untrusted_data","scanned":scanned,"truncated":!exhausted && hits.len() < limit}),
    )
}
#[test]
fn literal_fts() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute("CREATE TABLE records(bucket,id,value)", [])
        .unwrap();
    conversations::init(&db).unwrap();
    init(&db).unwrap();
    db.execute(
        "INSERT INTO conversation_nodes VALUES('s','n','','',?)",
        [json!({"content":"极其猫 Src/package.rs plugin_validate"}).to_string()],
    )
    .unwrap();
    batch(&mut db, 0).unwrap();
    let matches = |q: &str| {
        db.query_row(
            "SELECT count(*) FROM session_fts WHERE session_fts MATCH ?",
            [format!("\"{}\"", tokens(q))],
            |r| r.get::<_, i32>(0),
        )
        .unwrap()
    };
    for q in ["猫", "极其", "其猫", "src/package.rs", "plugin_validate"] {
        assert_eq!(matches(q), 1)
    }
    assert_eq!(matches("极猫"), 0);
    db.execute("UPDATE conversation_nodes SET value='{}'", [])
        .unwrap();
    assert_eq!(matches("猫"), 0);
    index(&db, "s", &json!({"id":"n","answer":"答"})).unwrap();
    assert_eq!(matches("答"), 1);
    db.execute("DELETE FROM conversation_nodes", []).unwrap();
    assert_eq!(matches("答"), 0);
    // S3-01: Turkish dotted capital İ expands to two scalars when lowercased.
    let expanded = format!("{}命中关键词TargetPhrase末尾", "İ".repeat(200));
    let (snip, count) = unicode_snippet(&expanded, "targetphrase", 20, 80).unwrap();
    assert_eq!(count, 1);
    assert!(
        snip.contains("TargetPhrase"),
        "snippet missed match: {snip}"
    );
    assert!(snip.contains("命中关键词"), "snippet lost context: {snip}");
}
