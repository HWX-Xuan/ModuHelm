//! Projection of execution evidence. One user turn + final reply per node.
//! Never replay an execution record or include tool JSON while reconstructing a chat.
use super::*;
use rusqlite::{params, Connection, OptionalExtension};

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS conversation_sessions(id TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS conversation_nodes(session TEXT NOT NULL,id TEXT NOT NULL,parent TEXT NOT NULL,source TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(session,id));
 CREATE INDEX IF NOT EXISTS node_source ON conversation_nodes(source);
 CREATE TABLE IF NOT EXISTS conversation_deletions(id TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS conversation_usage(session TEXT NOT NULL,node TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(session,node));")?;
    let mut q=db.prepare("SELECT bucket,value FROM records WHERE bucket IN ('jobs','harness_runs') AND NOT EXISTS(SELECT 1 FROM conversation_nodes WHERE source=records.bucket||'/'||records.id) ORDER BY json_extract(value,'$.created'),rowid")?;
    let rows = q
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let tx = db.unchecked_transaction()?;
    for (b, v) in rows {
        project(&tx, &b, &serde_json::from_str(&v)?, true)?;
    }
    tx.commit()?;
    Ok(())
}
pub(super) fn session(db: &Connection, id: &str) -> Result<Value> {
    let row = db
        .query_row(
            "SELECT value FROM conversation_sessions WHERE id=?",
            [id],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    Ok(match row {
        Some(s) => serde_json::from_str(&s)?,
        None => {
            json!({"id":id,"tip":"","selected":{},"pinnedAt":null,"archivedAt":null,"lastReadAt":null,"manualUnread":false,"workspace":""})
        }
    })
}
pub(super) fn save(db: &Connection, m: &Value) -> Result<()> {
    db.execute(
        "INSERT OR REPLACE INTO conversation_sessions VALUES(?,?)",
        params![s(m, "id"), m.to_string()],
    )?;
    Ok(())
}
pub(super) fn nodes(db: &Connection, id: &str) -> Result<Vec<Value>> {
    let mut q =
        db.prepare("SELECT value FROM conversation_nodes WHERE session=? ORDER BY rowid")?;
    let rows = q.query_map([id], |r| r.get::<_, String>(0))?;
    rows.map(|v| Ok(serde_json::from_str(&v?)?)).collect()
}
pub(super) fn path(all: &[Value], tip: &str) -> Result<Vec<Value>> {
    let mut out = vec![];
    let mut next = tip.to_string();
    let map: HashMap<_, _> = all.iter().map(|n| (s(n, "id"), n)).collect();
    while !next.is_empty() {
        ensure!(out.len() < all.len(), "对话树存在循环");
        let n = *map.get(next.as_str()).context("对话分支不存在")?;
        next = s(n, "parent").into();
        out.push(n.clone());
    }
    out.reverse();
    Ok(out)
}
fn history(nodes: &[Value], mode: &str) -> Vec<Value> {
    let mut result = vec![];
    for n in nodes {
        if s(n, "mode") != mode || n["state"] != "done" {
            continue;
        }
        result.push(json!({"role":"user","content":n["content"]}));
        result.push(json!({"role":"assistant","content":n["answer"]}));
    }
    result
}
fn busy(state: &str) -> bool {
    matches!(
        state,
        "queued"
            | "running"
            | "waiting"
            | "waiting_resource"
            | "waiting_approval"
            | "cancelling"
            | "interrupted"
            | "unknown"
    )
}
fn idle(all: &[Value]) -> Result<()> {
    ensure!(
        !all.iter().any(|n| busy(s(n, "state"))),
        "运行、审批或核实尚未完成"
    );
    Ok(())
}
fn content(v: &Value) -> Value {
    if let Some(parts) = v.as_array() {
        json!(parts
            .iter()
            .filter(|p| !s(p, "text").starts_with("<system-reminder>Original user images"))
            .collect::<Vec<_>>())
    } else {
        v.clone()
    }
}
fn rounds(v: &Value, agent: bool) -> Vec<(Value, Value)> {
    if !agent {
        return vec![(
            v["input"]["messages"]
                .as_array()
                .and_then(|x| x.last())
                .map(|m| m["content"].clone())
                .unwrap_or_default(),
            v["result"]["text"].clone(),
        )];
    }
    let mut out = vec![];
    let mut user = None;
    let msgs = v["messages"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let start = v["historyStart"]
        .as_u64()
        .map(|n| n as usize)
        .or_else(|| msgs.iter().rposition(|m| m["role"] == "user"))
        .unwrap_or(0);
    for (i, m) in msgs.iter().enumerate().skip(start) {
        if ["continuationIndices", "visualIndices"]
            .iter()
            .any(|k| v[*k].as_array().is_some_and(|xs| xs.contains(&json!(i))))
        {
            continue;
        }
        if m["role"] == "user" {
            let mut c = if i == start && !v["userContent"].is_null() {
                v["userContent"].clone()
            } else {
                content(&m["content"])
            };
            if let Some(old) = user.take() {
                let mut batch = vec![];
                for val in [old, c] {
                    if let Some(arr) = val.as_array() {
                        batch.extend(arr.clone())
                    } else {
                        batch.push(json!({"type":"text","text":val}))
                    }
                }
                c = json!(batch)
            }
            user = Some(c);
        } else if m["role"] == "assistant" && m["tool_calls"].is_null() {
            if let Some(c) = user.take() {
                out.push((c, m["content"].clone()))
            }
        }
    }
    if let Some(c) = user {
        out.push((c, v["result"]["text"].clone()))
    }
    if out.is_empty() {
        out.push((v["prompt"].clone(), v["result"]["text"].clone()))
    }
    out
}
pub fn project(db: &Connection, b: &str, v: &Value, migrating: bool) -> Result<()> {
    let agent = b == "harness_runs";
    if !agent && b != "jobs" {
        return Ok(());
    }
    let input = if agent { v } else { &v["input"] };
    let sid = s(input, "session");
    if sid.is_empty()
        || sid.starts_with("__")
        || (!agent
            && (input["kind"] != "chat"
                || input["internal"] == true
                || !s(input, "agentRun").is_empty()
                || s(input, "title").starts_with("Harness ·")
                || sid.ends_with("/harness")))
    {
        return Ok(());
    }
    ensure!(
        !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM conversation_deletions WHERE id=?)",
            [sid],
            |row| row.get::<_, bool>(0)
        )?,
        "该会话已经删除"
    );
    let source = format!("{b}/{}", s(v, "id"));
    let first=db.query_row("SELECT parent,json_extract(value,'$.state') FROM conversation_nodes WHERE session=? AND id=?",params![sid,source],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()?;
    let state = s(v, "state");
    if first
        .as_ref()
        .is_some_and(|(_, old)| old == state && busy(state) && state != "interrupted")
    {
        return Ok(());
    }
    let mut meta = session(db, sid)?;
    let opts = &input["conversation"];
    let mode = if agent { s(input, "mode") } else { "chat" };
    if first.is_none() && opts.is_object() && !migrating {
        let all = nodes(db, sid)?;
        idle(&all)?;
        ensure!(opts["expected"] == meta["tip"], "对话已变化，请刷新后重试");
    }
    let mut parent = first.as_ref().map(|(p, _)| p.clone()).unwrap_or_else(|| {
        opts["parent"]
            .as_str()
            .unwrap_or(s(&meta, "tip"))
            .to_owned()
    });
    if meta["createdAt"].is_null() {
        meta["createdAt"] = v["created"].clone();
        meta["title"] = input["title"].clone();
        meta["lastReadAt"] = v["created"].clone();
    }
    let stamp = v["ended"]
        .as_u64()
        .or_else(|| v["created"].as_u64())
        .unwrap_or_default();
    meta["lastActivityAt"] = json!(stamp.max(meta["lastActivityAt"].as_u64().unwrap_or(0)));
    if migrating {
        meta["lastReadAt"] = meta["lastActivityAt"].clone()
    }
    if !s(input, "title").is_empty() {
        meta["title"] = input["title"].clone();
    }
    meta["mode"] = json!(mode);
    for key in ["model", "preset", "reasoningLevel", "fast"] {
        meta[key] = input[key].clone()
    }
    if opts.is_object() {
        meta["managed"] = json!(true);
        meta["system"] = opts["system"].clone();
        bind(&mut meta, &opts["workspace"]);
        meta["reviewDisk"] = json!(false)
    }
    if s(&meta, "workspace").is_empty() && input["permission"]["directories"].is_array() {
        bind(&mut meta, &input["permission"]["directories"]);
    }
    let list = rounds(v, agent);
    for (index, (user, answer)) in list.iter().enumerate() {
        let id = if index == 0 {
            source.clone()
        } else {
            format!("{source}@{index}")
        };
        let status = if index + 1 < list.len() {
            "done"
        } else {
            state
        };
        let usage = if agent {
            json!(v["steps"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|st| st["type"] == "model"
                    && st["round"].as_u64().unwrap_or(1) == index as u64 + 1)
                .map(|st| &st["usage"])
                .collect::<Vec<_>>())
        } else {
            json!([v["result"]["usage"]])
        };
        let workspace = input["permission"]["directories"][0]
            .as_str()
            .or_else(|| opts["workspace"].as_str())
            .unwrap_or_else(|| s(&meta, "workspace"));
        let node = json!({"searchWorkspace":workspace,"id":id,"parent":parent,"source":source,"index":index,"mode":mode,"state":status,"model":input["model"],"content":user,"answer":answer,"created":v["created"],"ended":v["ended"]});
        db.execute("INSERT INTO conversation_nodes VALUES(?,?,?,?,?) ON CONFLICT(session,id) DO UPDATE SET value=excluded.value",params![sid,id,parent,source,node.to_string()])?;
        if !migrating {
            search::index(db, sid, &node)?
        }
        db.execute(
            "INSERT OR REPLACE INTO conversation_usage VALUES(?,?,?)",
            params![sid, id, usage.to_string()],
        )?;
        if first.is_none()
            || s(&meta, "tip") == source
            || s(&meta, "tip").starts_with(&format!("{source}@"))
        {
            meta["selected"][&parent] = json!(id);
            meta["tip"] = json!(id)
        }
        parent = id;
    }
    save(db, &meta)
}
pub fn rebuild(a: &App, req: &mut Value, mode: &str) -> Result<()> {
    if !req["conversation"].is_object() {
        return Ok(());
    }
    let sid = s(req, "session");
    ensure!(!sid.is_empty() && !sid.starts_with("__"), "无效会话");
    let db = a.db.lock().unwrap();
    let meta = session(&db, sid)?;
    let all = nodes(&db, sid)?;
    idle(&all)?;
    let tip = s(&meta, "tip");
    let opts = &req["conversation"];
    if let Some(expected) = opts["expected"].as_str() {
        ensure!(expected == tip, "对话已在别处变化")
    }
    let parent = if let Some(edit) = opts["edit"].as_str() {
        let active = path(&all, tip)?;
        let n = active
            .iter()
            .find(|n| s(n, "id") == edit)
            .context("编辑目标已不在当前分支")?;
        s(n, "parent").to_owned()
    } else {
        tip.to_owned()
    };
    let mut messages = vec![];
    let system = s(opts, "system").to_owned();
    if !system.is_empty() {
        messages.push(json!({"role":"system","content":system}))
    }
    messages.extend(history(&path(&all, &parent)?, mode));
    if mode != "chat" && (meta["reviewDisk"] == true || opts["edit"].is_string()) {
        messages.push(json!({"role":"system","content":"Conversation branch changed. Files on disk were NOT rolled back. Verify current files before acting."}));
    }
    let current = req["messages"]
        .as_array()
        .and_then(|m| m.last())
        .context("缺少用户输入")?;
    ensure!(current["role"] == "user", "最后一条须为用户消息");
    messages.push(current.clone());
    let binding = opts
        .get("workspaces")
        .or_else(|| opts.get("workspace"))
        .or_else(|| meta.get("workspaces"))
        .unwrap_or(&meta["workspace"]);
    req["conversation"] =
        json!({"expected":tip,"parent":parent,"system":system,"workspace":binding});
    req["messages"] = json!(messages);
    Ok(())
}
pub fn current(a: &App, sid: &str) -> Option<Vec<Value>> {
    let db = a.db.lock().ok()?;
    let meta = session(&db, sid).ok()?;
    if meta["managed"] != true {
        return None;
    }
    let rows = path(&nodes(&db, sid).ok()?, s(&meta, "tip")).ok()?;
    Some(history(&rows, s(&meta, "mode")))
}
pub fn branch(a: &App, sid: &str) -> String {
    let db = a.db.lock().unwrap();
    let Ok(m) = session(&db, sid) else {
        return String::new();
    };
    if m["managed"] != true {
        return String::new();
    }
    s(&m, "tip").into()
}
pub fn applies(a: &App, sid: &str, v: &Value, parent: Option<&str>) -> bool {
    let db = a.db.lock().unwrap();
    let Ok(m) = session(&db, sid) else {
        return false;
    };
    if m["managed"] != true && parent.is_none() {
        return true;
    }
    let branch = s(v, "branch");
    if branch.is_empty() {
        return false;
    }
    let Ok(rows) = nodes(&db, sid) else {
        return false;
    };
    path(&rows, parent.unwrap_or(s(&m, "tip")))
        .is_ok_and(|p| p.iter().any(|n| s(n, "id") == branch))
}
fn view(db: &Connection, mut meta: Value) -> Result<Value> {
    let all = nodes(db, s(&meta, "id"))?;
    let mut active = path(&all, s(&meta, "tip"))?;
    for n in &mut active {
        n["siblings"] = json!(all
            .iter()
            .filter(|x| x["parent"] == n["parent"])
            .map(|x| &x["id"])
            .collect::<Vec<_>>());
    }
    meta.as_object_mut().unwrap().remove("foldAccess");
    meta["path"] = json!(active);
    meta.as_object_mut().unwrap().remove("selected");
    Ok(meta)
}
pub fn api(a: &App, r: &Value, post: bool) -> Result<Value> {
    let mut db = a.db.lock().unwrap();
    if !post {
        let mut q = db.prepare("SELECT value FROM conversation_sessions ORDER BY rowid")?;
        let mut list = vec![];
        for row in q.query_map([], |r| r.get::<_, String>(0))? {
            list.push(view(&db, serde_json::from_str(&row?)?)?)
        }
        let mut q = db.prepare("SELECT id FROM conversation_deletions")?;
        let deleted = q
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(json!({"sessions":list,"deleted":deleted}));
    }
    let tx = db.transaction()?;
    let sid = s(r, "session");
    ensure!(!sid.is_empty() && !sid.starts_with("__"), "无效会话");
    ensure!(
        !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM conversation_deletions WHERE id=?)",
            [sid],
            |row| row.get::<_, bool>(0)
        )?,
        "会话已经删除"
    );
    let mut m = session(&tx, sid)?;
    let all = nodes(&tx, sid)?;
    match s(r, "action") {
        "probe" | "open" => return open_workspace(a, &m, r),
        "meta" => {
            if m["createdAt"].is_null() {
                m["createdAt"] = json!(now());
                m["lastActivityAt"] = m["createdAt"].clone();
                m["lastReadAt"] = m["createdAt"].clone();
                m["title"] = r["title"].clone();
                bind(&mut m, &r["workspace"])
            }
            match s(r, "op") {
                "pin" => m["pinnedAt"] = json!(now()),
                "unpin" => m["pinnedAt"] = Value::Null,
                "archive" => m["archivedAt"] = json!(now()),
                "restore" => m["archivedAt"] = Value::Null,
                "unread" => m["manualUnread"] = json!(true),
                "read" => {
                    m["manualUnread"] = json!(false);
                    m["lastReadAt"] = json!(now());
                }
                "workspace" => bind(&mut m, &r["workspace"]),
                _ => bail!("未知会话属性"),
            }
        }
        "delete" => {
            ensure!(
                r["confirm"] == true && s(r, "expected") == s(&m, "tip"),
                "删除需要确认当前会话"
            );
            idle(&all)?;
            ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM records WHERE bucket='jobs' AND json_extract(value,'$.input.session')=? AND json_extract(value,'$.state') IN ('queued','running','waiting'))",[sid],|row|row.get::<_,bool>(0))?,"请先停止任务");
            tx.execute("DELETE FROM records WHERE (bucket IN ('harness_sessions','session_context','usage_anchor') AND id=?1) OR (bucket IN ('harness_runs','context_versions','harness_approvals') AND json_extract(value,'$.session')=?1) OR (bucket='jobs' AND json_extract(value,'$.input.session')=?1) OR (bucket='harness_memory' AND json_extract(value,'$.scope')='session' AND json_extract(value,'$.owner')=?1)",[sid])?;
            for tbl in [
                "conversation_nodes",
                "conversation_attachments",
                "conversation_usage",
            ] {
                tx.execute(&format!("DELETE FROM {tbl} WHERE session=?"), [sid])?;
            }
            tx.execute("DELETE FROM attachment_blobs WHERE id NOT IN(SELECT blob FROM conversation_attachments)",[])?;
            tx.execute("DELETE FROM conversation_sessions WHERE id=?", [sid])?;
            tx.execute("INSERT INTO conversation_deletions VALUES(?)", [sid])?;
            tx.commit()?;
            drop(db);
            let cleared = images::clear(a, Some(sid)).is_ok();
            return Ok(json!({"deleted":sid,"cleared":cleared}));
        }
        "fork" => {
            idle(&all)?;
            ensure!(r["expected"] == m["tip"], "会话已改变");
            let current = path(&all, s(&m, "tip"))?;
            let end = current
                .iter()
                .position(|n| n["id"] == r["node"] && n["state"] == "done")
                .context("请选择已完成的轮次")?;
            let id = uid();
            let mut fork = session(&tx, &id)?;
            for key in [
                "model",
                "reasoningLevel",
                "fast",
                "system",
                "workspaces",
                "workspace",
                "preset",
                "mode",
            ] {
                fork[key] = m[key].clone();
                if if key == "fast" {
                    r["options"][key].is_boolean()
                } else {
                    r["options"][key].is_string()
                } {
                    fork[key] = r["options"][key].clone()
                }
            }
            let stamp = now();
            for key in ["createdAt", "lastActivityAt", "lastReadAt"] {
                fork[key] = json!(stamp)
            }
            fork["title"] = json!(format!(
                "{} · 分支",
                s(r, "title").chars().take(50).collect::<String>()
            ));
            fork["managed"] = json!(true);
            fork["reviewDisk"] = json!(true);
            let mut parent = String::new();
            for n in &current[..=end] {
                if n["state"] != "done" {
                    continue;
                }
                let mut copy = n.clone();
                let nid = uid();
                copy["id"] = json!(nid);
                copy["parent"] = json!(parent);
                copy["source"] = json!("");
                copy["snapshot"] = json!(true);
                for part in n["content"].as_array().into_iter().flatten() {
                    if let Some(blob) = s(&part["image_url"], "url").strip_prefix("mh-image:") {
                        tx.execute("INSERT OR IGNORE INTO conversation_attachments SELECT ?,blob FROM conversation_attachments WHERE session=? AND blob=?",params![id,sid,blob])?;
                    }
                }
                tx.execute(
                    "INSERT INTO conversation_nodes VALUES(?,?,?,'',?)",
                    params![id, nid, parent, copy.to_string()],
                )?;
                search::index(&tx, &id, &copy)?;
                fork["selected"][&parent] = json!(nid);
                parent = nid;
            }
            fork["tip"] = json!(parent);
            m = fork;
        }
        "switch" => {
            idle(&all)?;
            ensure!(r["expected"] == m["tip"], "会话已改变");
            let target = s(r, "node");
            let n = all
                .iter()
                .find(|n| s(n, "id") == target)
                .context("分支不存在")?;
            ensure!(
                path(&all, s(&m, "tip"))?
                    .iter()
                    .any(|x| x["parent"] == n["parent"]),
                "目标不是可切换的同级分支"
            );
            m["selected"][s(n, "parent")] = json!(target);
            let mut tip = target;
            for _ in 0..all.len() {
                let Some(next) = m["selected"][tip].as_str() else {
                    break;
                };
                tip = next;
            }
            m["tip"] = json!(tip);
            m["reviewDisk"] = json!(true);
        }
        _ => bail!("未知对话操作"),
    }
    save(&tx, &m)?;
    let out = view(&tx, m)?;
    tx.commit()?;
    Ok(out)
}

// Avoid shell parsing, arbitrary executable names, PATH lookups and network paths.
fn open_workspace(a: &App, m: &Value, r: &Value) -> Result<Value> {
    let installed = |env: &str, rel: &str| {
        std::env::var_os(env)
            .map(|x| PathBuf::from(x).join(rel))
            .filter(|p| p.is_absolute() && p.is_file())
    };
    let code = installed("LOCALAPPDATA", r"Programs/Microsoft VS Code/Code.exe")
        .or_else(|| installed("ProgramFiles", r"Microsoft VS Code/Code.exe"));
    let wt = installed("LOCALAPPDATA", r"Microsoft/WindowsApps/wt.exe");
    if r["action"] == "probe" {
        return Ok(json!({"code":code.is_some(),"terminal":wt.is_some()}));
    }
    let binding = s(m, "workspace");
    let default = binding.is_empty();
    let path = if default {
        a.root.join("workspace")
    } else {
        PathBuf::from(binding)
    };
    ensure!(
        path.is_absolute()
            && matches!(path.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
            && path.is_dir(),
        "请绑定存在的本机工作目录"
    );
    let mut cmd = match s(r, "app") {
        "explorer" => std::process::Command::new(
            installed("SystemRoot", "explorer.exe").context("找不到文件资源管理器")?,
        ),
        "code" => std::process::Command::new(code.context("未探测到 VS Code")?),
        "terminal" => {
            ensure!(
                !path.to_string_lossy().contains(';'),
                "终端目录不能包含分号"
            );
            let mut cmd = std::process::Command::new(wt.context("未探测到 Windows Terminal")?);
            cmd.arg("-d");
            cmd
        }
        _ => bail!("未支持的程序"),
    };
    cmd.arg(&path).spawn()?;
    Ok(json!({"fallback":default,"path":path}))
}

pub fn workspaces(v: &Value) -> Vec<String> {
    let mut out = vec![];
    for raw in v
        .as_str()
        .into_iter()
        .chain(v.as_array().into_iter().flatten().filter_map(Value::as_str))
    {
        if !raw.trim().is_empty() && !out.iter().any(|p: &String| p.eq_ignore_ascii_case(raw)) {
            out.push(raw.to_string())
        }
    }
    out
}
fn bind(m: &mut Value, v: &Value) {
    let dirs = workspaces(v);
    if workspaces(&m["workspaces"]) != dirs {
        m["foldAccess"] = Value::Null;
    }
    m["workspace"] = json!(dirs.first().cloned().unwrap_or_default());
    m["workspaces"] = json!(dirs);
}
