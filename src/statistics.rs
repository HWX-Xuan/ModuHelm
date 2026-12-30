//! Only emit typed numeric projections. Never forward records or free-form tool names.
use super::*;
use plugins::Instance;
use rusqlite::{Connection, OptionalExtension};

fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn num(v: &Value) -> Option<u64> {
    v.as_u64()
}
fn duration(v: &Value) -> Option<u64> {
    num(&v["durationMs"]).or_else(|| num(&v["ended"])?.checked_sub(num(&v["started"])?))
}
fn record(db: &Connection, b: &str, id: &str) -> Result<Value> {
    let raw: Option<String> = db
        .query_row(
            "SELECT value FROM records WHERE bucket=? AND id=?",
            [b, id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(serde_json::from_str(raw.as_deref().unwrap_or("null"))?)
}
fn metadata(db: &Connection, id: &str) -> Result<Value> {
    let raw: String = db.query_row(
        "SELECT value FROM conversation_sessions WHERE id=?",
        [id],
        |r| r.get(0),
    )?;
    Ok(serde_json::from_str(&raw)?)
}
#[derive(Default)]
struct Facts {
    requests: Vec<Value>,
    tools: Vec<Value>,
    turns: usize,
    elapsed: Vec<u64>,
}
fn sample(f: &mut Facts, j: &Value, step: &Value) {
    let c = &j["context"];
    let a = if c["after"].is_object() {
        &c["after"]
    } else {
        &c["before"]
    };
    let mut parts = json!({});
    for k in [
        "system",
        "template",
        "summary",
        "tools",
        "toolCalls",
        "toolResults",
        "reasoning",
        "current",
        "history",
        "attachments",
    ] {
        parts[k] = json!(num(&a[k]));
    }
    for k in ["reserveOutput", "safetyMargin"] {
        parts[k] = json!(num(&c[k]))
    }
    let u = if step["usage"].is_object() {
        &step["usage"]
    } else {
        &j["result"]["usage"]
    };
    let prompt = num(&u["prompt_tokens"]);
    let completion = num(&u["completion_tokens"]);
    let total = num(&u["total_tokens"]).or_else(|| prompt?.checked_add(completion?));
    let reserve = num(&c["reserveOutput"])
        .unwrap_or(0)
        .saturating_add(num(&c["safetyMargin"]).unwrap_or(0));
    let used = num(&c["reportedInput"])
        .or(num(&c["afterTokens"]))
        .map(|v| v.saturating_add(reserve));
    f.requests.push(json!({"at":num(&step["ended"]).or(num(&j["ended"])).or(num(&j["created"])),"total":used,"limit":num(&c["capacity"]),"estimated":used.is_some()&&c["reportedInput"].is_null(),"breakdown":parts,"trimmed":c["trimmed"].as_bool(),"prompt":prompt,"completion":completion,"tokens":total,"cached":num(&u["cached_tokens"]).filter(|x|prompt.is_some_and(|p|p>=*x)),"modelMs":duration(step).or_else(||duration(j)),"ttftMs":num(&step["floor"]).or(num(&j["result"]["first_ms"]))}));
}
fn collect(db: &Connection, sid: &str, root: Option<&str>) -> Result<Facts> {
    let mut f = Facts::default();
    let mut q=db.prepare("SELECT source,count(*),json_extract(value,'$.searchWorkspace') FROM conversation_nodes WHERE session=? AND source<>'' GROUP BY source,json_extract(value,'$.searchWorkspace')")?;
    let mut cursor = q.query([sid])?;
    while let Some(row) = cursor.next()? {
        let source: String = row.get(0)?;
        let workspace: Option<String> = row.get(2)?;
        if root.is_some_and(|d| {
            workspace
                .as_deref()
                .is_none_or(|x| search::workspace(x) != d)
        }) {
            continue;
        }
        let Some((b, id)) = source.split_once('/') else {
            continue;
        };
        if !matches!(b, "jobs" | "harness_runs") {
            continue;
        }
        let v = record(db, b, id)?;
        f.turns += row.get::<_, usize>(1)?;
        if let Some(ms) = duration(&v) {
            f.elapsed.push(ms)
        }
        if b == "jobs" {
            sample(&mut f, &v, &Value::Null)
        } else {
            for st in rows(&v["steps"]) {
                match s(st, "type") {
                    "model" => sample(&mut f, &record(db, "jobs", s(st, "jobId"))?, st),
                    "tool" => {
                        let category = match s(st, "name") {
                            "read_file" | "list_dir" | "search_files" | "read_image"
                            | "session_search" => "read",
                            "write_file" | "edit_file" => "write",
                            "terminal" | "run_command" | "run_terminal" => "terminal",
                            _ => "other",
                        };
                        f.tools.push(json!({"category":category,"ms":duration(st),"ok":st["status"]=="done","denied":st["status"]=="denied","error":st["status"]=="error"}))
                    }
                    _ => {}
                }
            }
        }
    }
    f.requests.sort_by_key(|r| num(&r["at"]));
    Ok(f)
}
fn sum(xs: impl Iterator<Item = Option<u64>>) -> Option<u64> {
    xs.flatten().reduce(u64::saturating_add)
}
fn dist(xs: impl Iterator<Item = Option<u64>>) -> Value {
    let mut v: Vec<_> = xs.flatten().collect();
    v.sort_unstable();
    let p = |n| {
        v.get((v.len() * n as usize).div_ceil(100).saturating_sub(1))
            .copied()
    };
    json!({"samples":v.len(),"totalMs":sum(v.iter().copied().map(Some)),"p50":p(50),"p95":p(95)})
}
fn summary(f: &Facts) -> Value {
    let rs = &f.requests;
    let latest = rs.last().unwrap_or(&Value::Null);
    let total = |k: &str| sum(rs.iter().map(|x| num(&x[k])));
    let cached = total("cached");
    let covered = sum(rs
        .iter()
        .filter(|x| x["cached"].is_number())
        .map(|x| num(&x["prompt"])));
    let limit = num(&latest["limit"]);
    let used = num(&latest["total"]);
    let model = dist(rs.iter().map(|x| num(&x["modelMs"])));
    let tool = dist(f.tools.iter().map(|x| num(&x["ms"])));
    let ttft = dist(rs.iter().map(|x| num(&x["ttftMs"])));
    let ratio = |a: Option<u64>, b: Option<u64>, scale: f64| -> Option<f64> {
        Some(a? as f64 * scale / b.filter(|x| *x > 0)? as f64)
    };
    let mut stats = vec![];
    for k in ["read", "write", "terminal", "other"] {
        let subset: Vec<_> = f.tools.iter().filter(|x| x["category"] == k).collect();
        if !subset.is_empty() {
            stats.push(json!({"name":k,"count":subset.len(),"ok":subset.iter().filter(|x|x["ok"]==true).count(),"error":subset.iter().filter(|x|x["error"]==true).count(),"denied":subset.iter().filter(|x|x["denied"]==true).count(),"timing":dist(subset.iter().map(|x|num(&x["ms"])))}))
        }
    }
    json!({"turns":f.turns,"used":used,"limit":limit,"pct":ratio(used,limit,100.),"breakdown":latest["breakdown"],
 "tokens":{"requests":rs.len(),"total":total("tokens"),"prompt":total("prompt"),"completion":total("completion"),"cached":cached,"cacheRate":ratio(cached,covered,100.)},
 "toolStats":stats,"timing":{"modelMs":model["totalMs"],"toolMs":tool["totalMs"],"elapsedMs":sum(f.elapsed.iter().copied().map(Some)),"modelSteps":rs.len(),"toolSteps":f.tools.len(),"model":model,"tool":tool,"ttft":ttft,"tps":ratio(total("completion"),num(&model["totalMs"]),1000.)}})
}
fn timeline(f: &Facts, limit: usize) -> Value {
    let mut prev = None;
    let start = f.requests.len().saturating_sub(limit);
    let mut out = vec![];
    for (n, r) in f.requests.iter().enumerate().skip(start) {
        let mut x = r.clone();
        x.as_object_mut().unwrap().remove("at");
        x["seq"] = json!(n + 1);
        let current = num(&r["total"]);
        x["delta"] = json!(current.zip(prev).map(|(a, b)| a as i128 - b as i128));
        prev = current;
        out.push(x)
    }
    json!(out)
}
pub fn get(a: &App, i: &Instance, r: &Value) -> Result<Value> {
    package::keys(r, &["view", "scope", "limit", "days"])?;
    let db = a.db.lock().unwrap();
    let key = package::sha(serde_json::to_vec(&json!([
        i.asset,
        i.session,
        r,
        now() / 86400000
    ]))?);
    let revision = db.total_changes();
    let mut cache = a.plugins.stats_cache.lock().unwrap();
    if cache.0 != revision || cache.1.len() >= 32 {
        cache.0 = revision;
        cache.1.clear()
    }
    if let Some(x) = cache.1.get(&key) {
        return Ok(x.clone());
    }
    let result = query(&db, i, r)?;
    cache.1.insert(key, result.clone());
    Ok(result)
}
fn query(db: &Connection, i: &Instance, r: &Value) -> Result<Value> {
    let _meta = metadata(db, &i.session)?;
    let limit = if r.get("limit").is_some() {
        num(&r["limit"])
            .filter(|v| (1..=128).contains(v))
            .context("limit 1..128")? as usize
    } else {
        24
    };
    if r["scope"] == "workspace" {
        return workspace(db, i, &_meta, r, limit);
    }
    ensure!(r.get("days").is_none(), "days 仅适用于工作区");
    ensure!(
        r.get("scope").is_none() || r["scope"] == "session",
        "仅当前会话"
    );
    let f = collect(db, &i.session, None)?;
    let data = match s(r, "view") {
        "session" => summary(&f),
        "timeline" => timeline(&f, limit),
        "timing" => summary(&f)["timing"].take(),
        _ => bail!("无效统计视图"),
    };
    let quality = json!({"samples":f.requests.len(),"estimated":f.requests.iter().any(|x|x["estimated"]==true),"partial":f.requests.iter().any(|x|x["tokens"].is_null())});
    Ok(json!({"schemaVersion":1,"scope":"session","quality":quality,"data":data}))
}

#[test]
fn numeric_only() {
    let mut f = Facts::default();
    for n in [100, 120, 70] {
        sample(
            &mut f,
            &json!({"context":{"capacity":200,"afterTokens":n,"after":{"tools":12,"system":"private"}},"result":{"usage":{"completion_tokens":4,"prompt_tokens":10}}}),
            &Value::Null,
        )
    }
    let t = timeline(&f, 2);
    assert!(t[0]["delta"].is_null());
    assert_eq!(t[1]["delta"], -50);
    assert_eq!(summary(&f)["tokens"]["total"], 42);
    assert!(!t.to_string().contains("private"));
}

const META: &str = "sessions.metadata.read";
const STATS: &str = "statistics.workspace.read";
fn mask(raw: &str) -> String {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let re=RE.get_or_init(||regex::Regex::new(r#"(?ix)
 (?:^|[\s：:])(?:powershell(?:\.exe)?|pwsh|cmd(?:\.exe)?|bash|curl(?:\.exe)?|git|npm|python3?|node|ssh)\s+[a-z0-9_./\\$@~"'-].*
 |(?:^|[\s：:])(?:get|set|remove|copy|move|invoke|start|stop|new)-[a-z]+\s+.+
 |(?:token|password|secret|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*')
 |(?:--?(?:api[-_]?key|password|passwd|token|secret|authorization|access[-_]?token|p|u|h)|/password)(?:\s+|[=:])(?:"[^"]*"|'[^']*'|\S+)
 |(?:[a-z]:[\\/]|\\\\|//|(?:^|[\s"'(：])/)[^\r\n，。；、"']+
 |(?:gh[pousr]_|github_pat_|sk-)[a-z0-9_-]{8,}
 "#).unwrap());
    access::redact(&re.replace_all(raw, " [掩码]"))
        .chars()
        .filter(|x| !x.is_control())
        .take(120)
        .collect::<String>()
        .trim()
        .into()
}
fn root(m: &Value) -> Result<String> {
    let path = s(m, "workspace");
    ensure!(Path::new(path).is_absolute(), "缺少工作区");
    Ok(search::workspace(path))
}
pub fn authorize(a: &App, p: &mut Value, r: &Value) -> Result<()> {
    ensure!(r["digest"] == p["digest"], "插件已变化");
    let scope = s(r, "permission");
    ensure!(
        matches!(scope, META | STATS)
            && rows(&p["manifest"]["permissions"]).contains(&r["permission"]),
        "未声明"
    );
    let dir = root(&metadata(&a.db.lock().unwrap(), s(r, "sessionId"))?)?;
    ensure!(
        search::workspace(s(r, "workspace")) == dir,
        "授权工作区已变化，请重新确认"
    );
    let key = package::sha(dir);
    p["workspaceGrants"][key][scope] = if r["action"] == "workspace.grant" {
        json!(uid())
    } else {
        Value::Null
    };
    p["pendingActivation"] = json!(false);
    Ok(())
}
fn workspace(db: &Connection, i: &Instance, m: &Value, r: &Value, limit: usize) -> Result<Value> {
    let view = s(r, "view");
    let permission = if view == "sessions" { META } else { STATS };
    ensure!(
        matches!(view, "usage" | "activity" | "sessions") && r["scope"] == "workspace",
        "无效视图"
    );
    let dir = root(m)?;
    let p = record(db, "plugins", &i.plugin)?;
    let nonce = p["workspaceGrants"][package::sha(&dir)][permission]
        .as_str()
        .context("未授权")?;
    let days = if r.get("days").is_some() {
        num(&r["days"])
            .filter(|x| (1..=28).contains(x))
            .context("days")?
    } else if view == "usage" {
        7
    } else {
        28
    };
    let today = now() / 86400000;
    let mut count = 0;
    let mut partial = false;
    let mut cards = vec![];
    let mut buckets = vec![[0u64; 9]; days as usize];
    let mut hours = vec![[0u32; 24]; days as usize];
    let mut q=db.prepare("SELECT value FROM conversation_sessions ORDER BY json_extract(value,'$.lastActivityAt') DESC,id")?;
    let mut cursor = q.query([])?;
    while let Some(row) = cursor.next()? {
        let meta: Value = serde_json::from_str(&row.get::<_, String>(0)?)?;
        if root(&meta).ok().as_ref() != Some(&dir) {
            continue;
        }
        let sid = s(&meta, "id");
        let f = collect(db, sid, Some(&dir))?;
        if view == "sessions" {
            let x = summary(&f);
            let model = record(db, "models", s(&meta, "model"))?;
            let name = mask(s(&model, "name"));
            let title = mask(s(&meta, "title"));
            let mode = match s(&meta, "mode") {
                "chat" => "chat",
                "agent" => "agent",
                "preset" => "preset",
                _ => "unknown",
            };
            cards.push(json!({"sessionRef":package::sha(format!("{nonce}:{}:{sid}",i.asset)),"title":if title.is_empty(){"未命名会话"}else{&title},"model":if name.is_empty(){None}else{Some(name)},"mode":mode,"turns":f.turns,"steps":f.requests.len()+f.tools.len(),"totalTokens":x["tokens"]["total"],"contextUsed":x["used"],"contextLimit":x["limit"],"contextPct":x["pct"],"updatedAt":num(&meta["lastActivityAt"]),"archived":meta["archivedAt"].is_number(),"partial":f.requests.iter().any(|x|x["tokens"].is_null())}));
            partial |= f.requests.iter().any(|x| x["tokens"].is_null());
            count += 1;
            if cards.len() >= limit {
                break;
            }
        } else {
            for x in f.requests {
                let Some(at) = num(&x["at"]) else {
                    partial = true;
                    continue;
                };
                let day = at / 86400000;
                if day > today || today - day >= days {
                    continue;
                }
                let idx = (days - 1 - (today - day)) as usize;
                hours[idx][(at / 3600000 % 24) as usize] += 1;
                let b = &mut buckets[idx];
                b[0] += 1;
                count += 1;
                for (n, k) in ["tokens", "prompt", "completion", "cached"]
                    .iter()
                    .enumerate()
                {
                    if let Some(v) = num(&x[k]) {
                        b[n + 1] = b[n + 1].saturating_add(v);
                        b[n + 5] += 1
                    } else {
                        partial = true
                    }
                }
            }
        }
    }
    let data = if view == "sessions" {
        json!(cards)
    } else {
        json!(buckets.iter().enumerate().map(|(n,b)|{
 let day=(today+1-days+n as u64)*86400000;
 if view=="activity"{json!({"day":day,"hours":hours[n]})}else{json!({"day":day,"requests":b[0],"tokens":(b[5]>0).then_some(b[1]),"prompt":(b[6]>0).then_some(b[2]),"completion":(b[7]>0).then_some(b[3]),"cached":(b[8]>0).then_some(b[4])})}
 }).collect::<Vec<_>>())
    };
    Ok(
        json!({"schemaVersion":1,"scope":"workspace","timeZone":"UTC","quality":{"partial":partial,"samples":count},"data":data}),
    )
}
#[test]
fn titles() {
    assert_eq!(mask("ModuHelm 架构讨论"), "ModuHelm 架构讨论");
    assert_eq!(mask("论文校对"), "论文校对");
    assert_eq!(mask("Python 架构讨论"), "Python 架构讨论");
    for t in [
        r#"错误 C:\Projects\private\doc.md"#,
        "--token private",
        "token=private",
        "处理 /home/private/file",
        "curl private",
    ] {
        assert!(!mask(t).contains("private"))
    }
}

pub fn permissions(a: &App, p: &Value, r: &Value) -> Result<Value> {
    let dir = root(&metadata(&a.db.lock().unwrap(), s(r, "sessionId"))?)?;
    let grants = &p["workspaceGrants"][package::sha(&dir)];
    Ok(
        json!({"workspace":dir,"permissions":([META,STATS].into_iter().filter(|k|grants[*k].is_string()).collect::<Vec<_>>())}),
    )
}
