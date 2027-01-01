//! Recompute references from the current projection under the same DB lock as authorization.
//! No secondary store of summaries or recalled text survives removal of its source.
use super::*;
use conversations::{nodes, path, save, session};
use rusqlite::{params, Connection};

pub fn authorized(db: &Connection, m: &Value) -> Result<Vec<Value>> {
    ensure!(
        m["foldAccess"]["epoch"].is_string(),
        "当前会话未授权折叠与召回"
    );
    let rows = path(&nodes(db, s(m, "id"))?, s(m, "tip"))?;
    let scope = search::workspace(s(m, "workspace"));
    Ok(rows
        .into_iter()
        .filter(|n| {
            n["state"] == "done"
                && n["mode"] == m["mode"]
                && search::workspace(s(n, "searchWorkspace")) == scope
        })
        .collect())
}
fn excerpt(n: &Value) -> String {
    let head = |k: &str| search::body(&n[k]).chars().take(32).collect::<String>();
    format!("{} → {}", head("content"), head("answer"))
}
pub fn hierarchy(m: &Value, rows: &[Value]) -> Vec<Value> {
    let mut result = vec![];
    let mut size = 4;
    let mut level = 1;
    while size / 4 < rows.len() {
        for group in rows.chunks(size) {
            if group.len() < 2 || (level > 1 && group.len() <= size / 4) {
                continue;
            }
            let ids = group.iter().map(|n| &n["id"]).collect::<Vec<_>>();
            let branch = ids.last().unwrap();
            let rev = package::sha(serde_json::to_vec(group).unwrap());
            let id = format!(
                "{}:{}",
                package::sha(json!([m["id"], m["foldAccess"]["epoch"], level, rev]).to_string()),
                branch.as_str().unwrap()
            );
            let restored = m["foldAccess"]["restored"]
                .as_array()
                .is_some_and(|v| v.iter().any(|x| ids.contains(&x)));
            let text = group
                .iter()
                .step_by(size / 4)
                .map(excerpt)
                .collect::<Vec<_>>()
                .join("\n");
            result.push(json!({"id":id,"level":level,"branchId":branch,"sourceNodeIds":ids,"sourceRevision":rev,"text":text,"restored":restored,"tokens":context::text_tokens(&text)}));
        }
        size *= 4;
        level += 1;
    }
    result
}
pub fn recall(
    db: &Connection,
    sid: &str,
    rows: &[Value],
    term: &str,
    budget: u64,
) -> Result<Value> {
    let term = term.trim();
    ensure!(
        (1..=128).contains(&term.chars().count()) && budget <= 4096,
        "检索词或预算超限"
    );
    let query = format!("\"{}\"", search::tokens(term));
    let ids = rows.iter().map(|n| &n["id"]).collect::<Vec<_>>();
    let mut q = db.prepare(
        "SELECT n.id FROM session_fts JOIN conversation_nodes n ON n.rowid=session_fts.rowid
 WHERE session_fts MATCH ? AND n.session=? AND n.id IN (SELECT value FROM json_each(?))",
    )?;
    let matches = q
        .query_map(params![query, sid, json!(ids).to_string()], |r| {
            r.get::<_, String>(0)
        })?
        .collect::<rusqlite::Result<std::collections::HashSet<_>>>()?;
    let needle = term.to_lowercase();
    let mut ranked = vec![];
    for (i, n) in rows.iter().enumerate().rev() {
        if !matches.contains(s(n, "id")) {
            continue;
        }
        let text = format!(
            "{}\n{}",
            search::body(&n["content"]),
            search::body(&n["answer"])
        );
        let lower = text.to_lowercase();
        let Some(pos) = lower.find(&needle) else {
            continue;
        };
        let start = lower[..pos].chars().count().saturating_sub(48);
        let part = text.chars().skip(start).take(224).collect::<String>();
        ranked.push((lower.matches(&needle).count(), i, part));
    }
    ranked.sort_by_key(|(n, i, _)| std::cmp::Reverse((*n, *i)));
    let mut seen = std::collections::HashSet::new();
    let mut hits = vec![];
    let mut spent = 0;
    for (score, i, text) in ranked {
        let n = context::text_tokens(&text) + 4;
        if spent + n > budget || !seen.insert(text.to_lowercase()) {
            continue;
        }
        hits.push(json!({"sourceNodeId":ids[i],"text":text,"basis":"fts5-phrase","occurrences":score,"tokens":n,"cost":null}));
        spent += n;
        if hits.len() == 16 {
            break;
        }
    }
    Ok(json!({"hits":hits,"budget":budget,"spent":spent,"cost":null}))
}
pub fn action(a: &App, r: &Value) -> Result<Value> {
    let db = a.db.lock().unwrap();
    let sid = s(r, "session");
    ensure!(!sid.is_empty() && !sid.starts_with("__"), "无效会话");
    let mut m = session(&db, sid)?;
    ensure!(m["createdAt"].is_number(), "请先创建会话");
    let op = s(r, "action");
    if op == "grant" || op == "revoke" {
        if op == "grant" {
            ensure!(r["confirm"] == true, "请确认本会话授权")
        }
        m["foldAccess"] = if op == "grant" {
            json!({"epoch":uid(),"restored":[]})
        } else {
            Value::Null
        };
        save(&db, &m)?;
        return Ok(json!({"authorized":op=="grant"}));
    }
    if op == "status" {
        return Ok(json!({"authorized":m["foldAccess"].is_object()}));
    }
    let rows = authorized(&db, &m)?;
    if op == "recall" {
        return recall(
            &db,
            sid,
            &rows,
            s(r, "query"),
            r["budget"].as_u64().unwrap_or(512),
        );
    }
    let end = if op == "list" {
        rows.len()
    } else {
        let (_, anchor) = s(r, "id").split_once(':').context("引用无效")?;
        rows.iter()
            .position(|n| n["id"] == anchor)
            .context("分支引用已失效")?
            + 1
    };
    let folds = hierarchy(&m, &rows[..end]);
    if op == "list" {
        return Ok(json!({"folds":folds,"tip":m["tip"]}));
    }
    let item = folds
        .iter()
        .find(|x| x["id"] == r["id"])
        .context("引用已失效，请刷新分支")?;
    let ids = item["sourceNodeIds"].as_array().unwrap();
    ensure!(matches!(op, "restore" | "expand"), "未知操作");
    if op == "restore" {
        let pinned = m["foldAccess"]["restored"].as_array_mut().unwrap();
        for id in ids {
            if !pinned.contains(id) {
                pinned.push(id.clone())
            }
        }
        save(&db, &m)?;
    }
    let originals = rows
        .iter()
        .filter(|n| ids.contains(&n["id"]))
        .map(|n| json!({"id":n["id"],"content":n["content"],"answer":n["answer"]}))
        .collect::<Vec<_>>();
    Ok(json!({"originals":originals,"restored":op=="restore"}))
}
