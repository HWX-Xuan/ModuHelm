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
}
pub fn workspace(raw: &str) -> String {
    raw.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}
pub fn query(a: &App, r: &Value, root: Option<&str>) -> Result<Value> {
    let query = s(r, "query").trim();
    ensure!(
        !query.is_empty() && query.chars().count() <= 256,
        "query 需要 1–256 字符"
    );
    let limit = r["limit"].as_u64().unwrap_or(20).clamp(1, 100);
    let db = a.db.lock().unwrap();
    let mut q=db.prepare("SELECT n.session,n.value,m.value FROM session_fts JOIN conversation_nodes n ON n.rowid=session_fts.rowid JOIN conversation_sessions m ON m.id=n.session WHERE session_fts MATCH ? ORDER BY n.rowid DESC")?;
    let mut rows = q.query([format!("\"{}\"", tokens(query))])?;
    let mut hits = vec![];
    let needle = query.to_lowercase();
    while let Some(row) = rows.next()? {
        let node: Value = serde_json::from_str(row.get_ref(1)?.as_str()?)?;
        let meta: Value = serde_json::from_str(row.get_ref(2)?.as_str()?)?;
        let dir = node["searchWorkspace"]
            .as_str()
            .unwrap_or_else(|| s(&meta, "workspace"));
        if root.is_some_and(|d| d.is_empty() || workspace(dir) != workspace(d)) {
            continue;
        }
        for (role, key) in [("user", "content"), ("assistant", "answer")] {
            let text = body(&node[key]);
            let folded = text.to_lowercase();
            if let Some(pos) = folded.find(&needle) {
                let offset = folded[..pos].chars().count().saturating_sub(52);
                let snippet = text
                    .chars()
                    .skip(offset)
                    .take(120 + query.chars().count())
                    .collect::<String>();
                hits.push(json!({"sessionId":row.get::<_,String>(0)?,"nodeId":node["id"],"branchId":node["id"],"parent":node["parent"],"role":role,"snippet":snippet,"createdAt":node["created"]}));
                if hits.len() >= limit as usize {
                    break;
                }
            }
        }
        if hits.len() >= limit as usize {
            break;
        }
    }
    Ok(json!({"results":hits,"trust":"untrusted_data"}))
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
    assert_eq!(matches("答"), 0)
}
