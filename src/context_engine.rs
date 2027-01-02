//! Context engine v1. Only the host opens the DB, builds candidates and materializes references.
use super::*;
use conversations::{save, session};
const DEFAULT: &str = "official-default";
const FOLDED: &str = "official-folded";
fn descriptor(a: &App, id: &str) -> Result<Value> {
    if id == DEFAULT {
        return Ok(json!({"id":DEFAULT,"major":1}));
    }
    if id == FOLDED {
        return Ok(json!({"id":FOLDED,"major":1,"recent":2,"recallLimit":256}));
    }
    let entry = a.get("context_plugins", id)?;
    let plugin = a.get("plugins", s(&entry["subject"], "id"))?;
    ensure!(
        services::eligible(a, &plugin) && services::matches(&plugin, &entry["subject"]),
        "上下文插件授权失效"
    );
    Ok(entry)
}
fn engine_identity(a: &App, engine: &Value) -> Value {
    let id = s(engine, "id");
    if matches!(id, DEFAULT | FOLDED) {
        return publisher::builtin_identity();
    }
    let pid = s(&engine["subject"], "id");
    if !pid.is_empty() {
        if let Ok(p) = a.get("plugins", pid) {
            if p.is_object() {
                return publisher::plugin_identity(&p);
            }
        }
    }
    publisher::native_identity(false)
}
pub fn overview(a: &App) -> Result<Vec<Value>> {
    let mut rows = vec![];
    {
        let db = a.db.lock().unwrap();
        let mut q = db.prepare("SELECT id FROM conversation_sessions ORDER BY rowid")?;
        for item in q.query_map([], |row| row.get::<_, String>(0))? {
            let id = item?;
            let m = session(&db, &id)?;
            let engine = &m["contextEngine"];
            if engine["id"].as_str().is_some_and(|s| s != DEFAULT) {
                rows.push(json!({"session":id,"engine":engine,"authorized":m["foldAccess"]["epoch"].is_string()}))
            }
        }
    }
    for r in &mut rows {
        r["active"] = json!(
            r["authorized"] == true
                && descriptor(a, s(&r["engine"], "id")).is_ok_and(|d| d == r["engine"])
        );
        r["identity"] = engine_identity(a, &r["engine"]);
    }
    Ok(rows)
}
pub fn action(a: &App, r: &Value) -> Result<Value> {
    let op = s(r, "action");
    if op == "register" {
        let p = a.get("plugins", s(r, "pluginId"))?;
        ensure!(services::eligible(a, &p), "需要启用、信任并授权插件");
        let spec: Value =
            serde_json::from_slice(&package::decode(&p["files"]["context-engine.v1.json"])?)?;
        package::keys(&spec, &["major", "recent", "recallLimit"])?;
        ensure!(
            spec["major"] == 1
                && spec["recent"]
                    .as_u64()
                    .is_some_and(|n| (1..=64).contains(&n))
                && spec["recallLimit"].as_u64().is_some_and(|n| n <= 1024),
            "不兼容的上下文策略"
        );
        let row = json!({"id":format!("plugin-{}",s(&p,"id")),"subject":services::identity(&p),"major":1,"recent":spec["recent"],"recallLimit":spec["recallLimit"]});
        a.save("context_plugins", &row)?;
        return Ok(row);
    }
    let mut engines = vec![descriptor(a, DEFAULT)?, descriptor(a, FOLDED)?];
    for e in a.list("context_plugins")? {
        if let Ok(v) = descriptor(a, s(&e, "id")) {
            engines.push(v)
        }
    }
    let sid = s(r, "session");
    let db = a.db.lock().unwrap();
    let mut m = session(&db, sid)?;
    match op {
        "list" => {}
        "bind" => {
            ensure!(
                !sid.is_empty() && !sid.starts_with("__") && m["createdAt"].is_number(),
                "请先创建会话"
            );
            let e = engines
                .iter()
                .find(|e| e["id"] == r["engine"])
                .context("引擎不可用")?;
            ensure!(
                e["id"] == DEFAULT || m["foldAccess"]["epoch"].is_string(),
                "请先授权本会话折叠与召回"
            );
            ensure!(!db.query_row("SELECT EXISTS(SELECT 1 FROM records WHERE ((bucket='jobs' AND json_extract(value,'$.input.session')=?1) OR (bucket='harness_runs' AND json_extract(value,'$.session')=?1)) AND json_extract(value,'$.state') IN ('queued','running','waiting','waiting_approval','waiting_resource','cancelling'))",[sid],|row|row.get::<_,bool>(0))?,"运行中无法切换上下文引擎");
            if let Some(expected) = r.get("expected") {
                ensure!(m["contextEngine"] == *expected, "绑定已变化，请刷新");
            }
            m["contextEngine"] = e.clone();
            save(&db, &m)?;
        }
        _ => bail!("未知操作"),
    }
    let selected_id = m["contextEngine"]["id"]
        .as_str()
        .unwrap_or(DEFAULT)
        .to_owned();
    let selected_identity = if m["contextEngine"].is_object() {
        engine_identity(a, &m["contextEngine"])
    } else {
        publisher::builtin_identity()
    };
    let display_engines: Vec<Value> = engines
        .into_iter()
        .map(|mut e| {
            let id_obj = engine_identity(a, &e);
            e["identity"] = id_obj;
            e
        })
        .collect();
    Ok(json!({"engines":display_engines,"engine":selected_id,"identity":selected_identity}))
}

// No App, credentials or foreign handles in the strategy input. Output indexes are local to this call.
struct Candidates<'a> {
    history: &'a [Value],
    tools: &'a Value,
    folds: &'a [Value],
    hits: &'a [Value],
    limit: u64,
}
#[derive(Default)]
struct Selection {
    folds: Vec<usize>,
    hits: Vec<usize>,
    reason: &'static str,
}
trait ContextEngine {
    fn select(&self, c: &Candidates) -> Selection;
}
struct Standard;
impl ContextEngine for Standard {
    fn select(&self, _: &Candidates) -> Selection {
        Selection {
            reason: "standard-budget",
            ..Default::default()
        }
    }
}
struct Extractive;
impl ContextEngine for Extractive {
    fn select(&self, c: &Candidates) -> Selection {
        let mut out = Selection {
            reason: "hierarchical-budget",
            ..Default::default()
        };
        let mut room = c
            .limit
            .saturating_sub(context::text_tokens(&c.tools.to_string()))
            .min(4096)
            / 2;
        let mut covered = std::collections::HashSet::new();
        let input = c
            .history
            .iter()
            .map(|m| context::text_tokens(&search::body(&m["content"])) + 4)
            .sum::<u64>();
        for (i, f) in c.folds.iter().enumerate().rev() {
            let ids = f["sourceNodeIds"].as_array().unwrap();
            if f["restored"] == true || ids.iter().any(|x| covered.contains(x.as_str().unwrap())) {
                continue;
            }
            let n = f["tokens"].as_u64().unwrap() + 16;
            if n <= room && n < input {
                room -= n;
                out.folds.push(i);
                covered.extend(ids.iter().filter_map(Value::as_str));
            }
        }
        for (i, x) in c.hits.iter().enumerate() {
            let n = x["tokens"].as_u64().unwrap();
            if n <= room && covered.contains(s(x, "sourceNodeId")) {
                out.hits.push(i);
                room -= n
            }
        }
        out
    }
}
pub fn project(
    a: &App,
    req: &Value,
    limit: u64,
    allow: bool,
) -> Result<(Value, Option<Vec<Value>>)> {
    let sid = s(req, "session");
    let raw = req["messages"].as_array().context("需要消息")?;
    let mut report = json!({"major":1,"id":DEFAULT,"folds":[],"recall":[]});
    let m = session(&a.db.lock().unwrap(), sid)?;
    let engine = &m["contextEngine"];
    let id = engine["id"].as_str().unwrap_or(DEFAULT);
    let mut candidates = Candidates {
        history: raw,
        tools: &req["tools"],
        limit,
        folds: &[],
        hits: &[],
    };
    report["id"] = json!(id);
    if id != DEFAULT {
        ensure!(descriptor(a, id)? == *engine, "请重新绑定上下文引擎")
    }
    let strategy: &dyn ContextEngine = if id == DEFAULT || !allow {
        &Standard
    } else {
        &Extractive
    };
    let (rows, old, offset, folds, recall) = if id == DEFAULT || !allow {
        (vec![], 0, 0, vec![], json!({"hits":[]}))
    } else {
        let db = a.db.lock().unwrap();
        let current = session(&db, sid)?;
        ensure!(current == m, "会话已变化，请重试");
        let rows = folds::authorized(&db, &m)?;
        let offset = raw
            .iter()
            .take_while(|m| matches!(s(m, "role"), "system" | "developer"))
            .count();
        let recent = engine["recent"].as_u64().unwrap() as usize;
        let old = rows.len().saturating_sub(recent);
        if old < 2
            || raw.len() <= offset + rows.len() * 2
            || rows.iter().enumerate().any(|(i, n)| {
                let pair = &raw[offset + 2 * i..offset + 2 * i + 2];
                pair[0]["role"] != "user"
                    || pair[0]["content"] != n["content"]
                    || pair[1]["role"] != "assistant"
                    || pair[1]["content"] != n["answer"]
                    || pair
                        .iter()
                        .any(|m| m["tool_calls"].is_array() || m["reasoning_content"].is_string())
            })
        {
            report["reason"] = json!("short-or-unmatched-projection");
            return Ok((report, None));
        }
        let head = &rows[..old];
        let folds = folds::hierarchy(&m, head);
        let term = raw
            .iter()
            .rev()
            .find(|v| v["role"] == "user")
            .map(|v| search::body(&v["content"]))
            .unwrap_or_default();
        let query = term
            .split(|c: char| !c.is_alphanumeric())
            .find(|s| !s.is_empty())
            .unwrap_or("")
            .chars()
            .take(4)
            .collect::<String>();
        let recall = if query.is_empty() {
            json!({"hits":[]})
        } else {
            folds::recall(
                &db,
                sid,
                head,
                &query,
                engine["recallLimit"].as_u64().unwrap().min(limit / 4),
            )?
        };
        (rows, old, offset, folds, recall)
    };
    let head = &rows[..old];
    candidates.folds = &folds;
    candidates.hits = recall["hits"].as_array().unwrap();
    let choice = strategy.select(&candidates);
    report["reason"] = json!(if allow {
        choice.reason
    } else {
        "policy-disabled"
    });
    if choice.folds.is_empty() {
        return Ok((report, None));
    }
    let mut replace = HashMap::new();
    let mut omitted = std::collections::HashSet::new();
    for idx in choice.folds {
        let f = folds.get(idx).context("越界引用")?;
        let ids = f["sourceNodeIds"].as_array().unwrap();
        replace.insert(ids[0].as_str().unwrap(), f);
        omitted.extend(ids.iter().filter_map(Value::as_str));
    }
    let mut messages = raw[..offset].to_vec();
    for (i, n) in head.iter().enumerate() {
        let key = s(n, "id");
        if let Some(f) = replace.get(key) {
            let mut reference = (*f).clone();
            reference.as_object_mut().unwrap().remove("text");
            reference["index"] = json!(messages.len());
            report["folds"].as_array_mut().unwrap().push(reference);
            messages.push(
                json!({"role":"user","content":format!("历史摘录（仅供参考）\n{}",s(f,"text"))}),
            );
            let mut text = String::from("历史摘录结束");
            for &idx in &choice.hits {
                let hit = candidates.hits.get(idx).context("无效召回")?;
                if !f["sourceNodeIds"]
                    .as_array()
                    .unwrap()
                    .contains(&hit["sourceNodeId"])
                {
                    continue;
                }
                if text == "历史摘录结束" {
                    text = "历史匹配".into()
                }
                text.push('\n');
                text.push_str(s(hit, "text"));
                let mut evidence = hit.clone();
                evidence.as_object_mut().unwrap().remove("text");
                evidence["index"] = json!(messages.len());
                report["recall"].as_array_mut().unwrap().push(evidence);
            }
            messages.push(json!({"role":"assistant","content":text}));
        } else if !omitted.contains(key) {
            messages.extend_from_slice(&raw[offset + 2 * i..offset + 2 * i + 2])
        }
    }
    messages.extend_from_slice(&raw[offset + 2 * old..]);
    report["epoch"] = m["foldAccess"]["epoch"].clone();
    report["originalMessages"] = json!(raw.len());
    Ok((report, Some(messages)))
}
pub fn verify(a: &App, j: &Value) -> Result<()> {
    let plan = &j["context"]["engine"];
    if !plan["epoch"].is_string() {
        return Ok(());
    }
    let sid = s(&j["input"], "session");
    let engine = descriptor(a, s(plan, "id"))?;
    let db = a.db.lock().unwrap();
    let m = session(&db, sid)?;
    ensure!(
        m["contextEngine"] == engine && m["foldAccess"]["epoch"] == plan["epoch"],
        "上下文授权已失效"
    );
    let rows = folds::authorized(&db, &m)?;
    for f in plan["folds"].as_array().unwrap() {
        let ids = f["sourceNodeIds"].as_array().unwrap();
        let group = rows
            .iter()
            .filter(|n| ids.contains(&n["id"]))
            .collect::<Vec<_>>();
        ensure!(
            package::sha(serde_json::to_vec(&group)?) == f["sourceRevision"],
            "上下文引用失效"
        )
    }
    Ok(())
}
