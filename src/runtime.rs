//! Model / engine / runtime instance separation, hosting modes and adapter registry.
use super::*;
use std::hash::{Hash, Hasher};

fn hosting(m: &Value, eng: Option<&Value>) -> &'static str {
    if m.get("remote").is_some() || s(m, "source") == "http" {
        return "connect";
    }
    if let Some(e) = eng {
        let h = e["hosting"].as_str().unwrap_or("");
        if h == "connect" {
            return "connect";
        }
        if h == "partial" || e["manifest"]["hosting"].as_str() == Some("partial") {
            return "partial";
        }
    }
    "hosted"
}

/// A declarative `protocol:"exec"` engine runs one short-lived process per request.
/// It has no resident instance to load/unload; the model is ready on demand.
pub fn is_stateless_engine(e: &Value) -> bool {
    s(e, "adapter") == "declarative" && s(&e["manifest"], "protocol") == "exec"
}

/// Declarative local HTTP adapters are bound to a loopback port allocated for the model,
/// regardless of the model file extension. Their manifest declares the hosting mode; the
/// extension (previously only `.gguf`) must not decide whether a port exists.
pub fn needs_local_port(e: &Value) -> bool {
    if s(e, "adapter") != "declarative" {
        return false;
    }
    let proto = e["manifest"]["protocol"].as_str().unwrap_or("http");
    let host = e["hosting"]
        .as_str()
        .filter(|x| !x.is_empty())
        .or_else(|| e["manifest"]["hosting"].as_str())
        .unwrap_or("partial");
    proto == "http" && host != "connect"
}

fn fingerprint(m: &Value, eng: Option<&Value>, opts: &Value) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    s(m, "id").hash(&mut h);
    s(m, "path").hash(&mut h);
    s(m, "base").hash(&mut h);
    s(m, "remote").hash(&mut h);
    eng.map(|e| s(e, "id")).unwrap_or("").hash(&mut h);
    eng.map(|e| s(e, "exe")).unwrap_or("").hash(&mut h);
    eng.map(|e| s(e, "path")).unwrap_or("").hash(&mut h);
    if let Ok(t) = serde_json::to_string(opts) {
        t.hash(&mut h);
    }
    format!("{:016x}", h.finish())
}

/// Instances are derived from live runtime state; they are never persisted as fake models.
pub async fn list(a: &App) -> Result<Vec<Value>> {
    let models = a.models()?;
    let engines = a.engines()?;
    let voice_rows = voice::instance_rows(a);
    let active = a.active_jobs()?;
    let mut out = vec![];
    for m in models {
        let id = s(&m, "id").to_string();
        let eng = engines.iter().find(|e| s(e, "id") == s(&m, "engineId"));
        let adapter = eng.map(|e| s(e, "adapter").to_string()).unwrap_or_default();
        let mode = hosting(&m, eng);
        let stateless = eng.is_some_and(is_stateless_engine);
        let mut options = Value::Null;
        let mut state = "stopped".to_string();
        let mut managed = mode != "connect";
        let mut pid: Option<u32> = None;
        let mut live = false;
        if matches!(s(&m, "kind"), "tts" | "asr") {
            if let Some(v) = voice::primary(voice_rows.iter().filter(|v| s(v, "modelId") == id)) {
                state = s(v, "state").to_string();
                managed = v["managed"].as_bool().unwrap_or(true);
                pid = v["pid"].as_u64().map(|x| x as u32);
                options = json!({"device": v["device"], "dtype": v["dtype"]});
                live = v["reusable"] == true;
            } else if mode == "connect" {
                state = "external".into();
            }
        } else if mode == "connect" {
            managed = false;
            let p = engines::remote_probe(a, &m).await;
            state = if p["status"] == "match" {
                "listed".into()
            } else {
                p["status"].as_str().unwrap_or("unreachable").into()
            };
            live = state == "listed";
        } else if stateless {
            state = "ready".into();
            managed = false;
        } else {
            if let Some(c) = a.children.lock().await.get(&id) {
                state = "running".into();
                managed = true;
                options = c.options.clone();
                pid = c.child.id();
                live = true;
            } else if engines::online(a, &m).await {
                state = "connected".into();
                managed = false;
                live = true;
            }
            if !live {
                state = "stopped".into();
            }
        }
        let busy = a.scheduler.in_use(&id) || active.iter().any(|j| s(&j["input"], "model") == id);
        let actions: Vec<&str> = if stateless {
            vec![]
        } else {
            match mode {
                "connect" => vec!["connect", "cancel"],
                _ if state == "loading" || state == "unloading" => vec!["cancel"],
                _ if state == "running" || live => vec!["unload", "cancel"],
                _ => vec!["load", "start", "cancel"],
            }
        };
        out.push(json!({
            "id": id, "object": "instance", "kind": m["kind"], "modelId": id,
            "modelName": m["name"], "engineId": m["engineId"],
            "adapter": adapter, "hosting": mode, "managed": managed,
            "state": state, "ready": if stateless { true } else { live }, "stateless": stateless,
            "busy": busy, "pid": pid,
            "options": options, "fingerprint": fingerprint(&m, eng, &options),
            "reusable": managed && live, "actions": actions,
            "path": m["path"], "base": m["base"]
        }));
    }
    Ok(out)
}

pub async fn unload_model(a: &App, id: &str) -> Result<()> {
    let op = tokio::time::timeout(Duration::from_secs(2), a.operations.lock())
        .await
        .context("模型操作繁忙，请稍后重试")?;
    ensure!(!a.scheduler.closing.load(Ordering::Acquire), "正在退出");
    let m = a.model(id)?;
    ensure!(
        !a.active_jobs()?
            .iter()
            .any(|j| s(&j["input"], "model") == id),
        "仍有任务使用此模型，请先取消或等候完成"
    );
    ensure!(!a.scheduler.in_use(id), "仍有 API 请求正在使用此模型");
    let gate = a.scheduler.gate(id);
    let _guard = gate.try_lock().context("模型操作进行中，请稍后重试")?;
    let _lease = scheduler::stream(a, id);
    drop(op);
    if matches!(s(&m, "kind"), "tts" | "asr") {
        voice::unload(a, id).await
    } else {
        tokio::time::timeout(Duration::from_secs(11), engines::unload(a, id))
            .await
            .context("卸载引擎超时")?
    }
}

pub async fn action(a: &App, req: &Value) -> Result<Value> {
    let id = s(req, "id");
    let act = s(req, "action");
    let m = a.model(id)?;
    match act {
        "cancel" => {
            let mut n = 0;
            for j in a.active_jobs()? {
                if s(&j["input"], "model") == id {
                    harness::cancel_job(a, s(&j, "id")).await?;
                    n += 1;
                }
            }
            // During approval the model job is already terminal.
            let approvals = harness::cancel_approvals(a, id).await?;
            Ok(json!({"ok":true,"cancelled":n,"approvals":approvals}))
        }
        "unload" | "stop" => {
            unload_model(a, id).await?;
            Ok(json!({"ok":true}))
        }
        "connect" | "probe" => {
            let p = engines::remote_probe(a, &m).await;
            Ok(json!({"ok":p["status"] == "match","probe":p}))
        }
        "load" | "start" => {
            let _op = a.operations.lock().await;
            ensure!(!a.scheduler.closing.load(Ordering::Acquire), "正在退出");
            ensure!(
                !(m.get("remote").is_some() || s(&m, "source") == "http"),
                "外部服务仅连接，ModuHelm 不会加载或停止它；请使用 connect"
            );
            ensure!(
                !a.active_jobs()?
                    .iter()
                    .any(|j| s(&j["input"], "model") == id),
                "已有任务正在使用此模型"
            );
            if let Ok(e) = a.engine(s(&m, "engineId")) {
                if needs_local_port(&e) {
                    ensure!(
                        m["port"].as_u64().is_some_and(|p| p > 0),
                        "hosted HTTP 适配器需要本地端口，但模型「{}」未分配端口。请编辑并保存模型以按 hosting 模式重新分配端口",
                        s(&m, "name")
                    );
                }
            }
            let mut r = json!({"kind":"load","model":id,"session":s(req,"session"),"title":format!("加载 {}", s(&m,"name"))});
            let opts = if req["options"].is_object() {
                &req["options"]
            } else {
                req
            };
            for k in [
                "ctx",
                "layers",
                "gpu",
                "threads",
                "batch",
                "kv",
                "mmap",
                "ubatch",
                "parallel",
                "flash",
                "cacheK",
                "cacheV",
                "reserve",
                "timeout_s",
                "policy",
            ] {
                if !opts[k].is_null() {
                    r[k] = opts[k].clone();
                }
            }
            let job = engines::submit(a.clone(), r, None)?;
            Ok(json!({"ok":true,"job":job}))
        }
        _ => bail!("未知实例操作：{act}"),
    }
}

pub fn validate_manifest(v: &Value) -> Result<()> {
    let id = s(v, "id");
    ensure!(valid(id), "适配器 id 必须仅含字母数字和连字符");
    ensure!(!s(v, "name").trim().is_empty(), "请填写适配器名称");
    publisher::check_reserved_component(id, s(v, "name"))?;
    ensure!(!s(v, "version").trim().is_empty(), "请填写适配器版本");
    ensure!(
        matches!(s(v, "kind"), "chat" | "tts" | "asr" | "multimodal"),
        "kind 必须是 chat / tts / asr / multimodal"
    );
    ensure!(
        matches!(
            s(v, "hosting"),
            "hosted" | "partial" | "connect" | "declarative" | ""
        ),
        "hosting 必须是 hosted / partial / connect / declarative"
    );
    if let Some(list) = v["parameters"].as_array() {
        for p in list {
            ensure!(
                p["key"].is_string() && p["type"].is_string() && p["scope"].is_string(),
                "每个参数需要 key、type、scope"
            );
        }
    } else {
        ensure!(v.get("parameters").is_none(), "parameters 必须是数组");
    }
    if let Some(proto) = v["protocol"].as_str() {
        ensure!(
            matches!(proto, "http" | "exec"),
            "protocol 必须是 http（默认，OpenAI 兼容端点）或 exec（stdin/stdout JSON 脚本）"
        );
    }
    if let Some(cmd) = v.get("command") {
        ensure!(
            cmd.as_array()
                .is_some_and(|c| !c.is_empty() && c.iter().all(Value::is_string)),
            "command 必须是非空字符串数组"
        );
    }
    if s(v, "protocol") == "exec" {
        ensure!(v.get("command").is_some(), "exec 协议需要 command");
    }
    Ok(())
}

pub fn adapters(a: &App) -> Result<Vec<Value>> {
    a.list("adapters")
}

pub fn adapter_action(a: &App, req: &Value) -> Result<Value> {
    let act = s(req, "action");
    if act == "validate" {
        validate_manifest(&req["adapter"])?;
        return Ok(json!({"valid":true,"schemaVersion":"1.0"}));
    }
    if act == "rollback" {
        let id = s(req, "id");
        let history = a.list("adapter_history")?;
        let Some(last) = history.iter().find(|x| s(x, "adapterId") == id).cloned() else {
            bail!("没有可回滚的适配器版本");
        };
        let old = a.get("adapters", id)?;
        let backup = json!({"id":uid(),"adapterId":id,"adapter":old,"at":now()});
        let mut rows = vec![("adapters", &last["adapter"])];
        if old.is_object() {
            rows.push(("adapter_history", &backup));
        }
        a.change_records(&rows, &[("adapter_history", s(&last, "id"))])?;
        return Ok(json!({"ok":true,"adapter":last["adapter"]}));
    }
    let mut m = req["adapter"].clone();
    validate_manifest(&m)?;
    let id = s(&m, "id").to_string();
    let old = a.get("adapters", &id)?;
    if act == "register" {
        ensure!(!old.is_object(), "适配器已存在，请使用 update");
    } else if act == "update" {
        ensure!(old.is_object(), "适配器不存在，请先 register");
    } else {
        bail!("action 必须是 validate / register / update / rollback");
    }
    m["updatedAt"] = json!(now());
    let backup = json!({"id":uid(),"adapterId":id,"adapter":old,"at":now()});
    let mut rows = vec![("adapters", &m)];
    if act == "update" {
        rows.push(("adapter_history", &backup));
    }
    a.save_records(&rows)?;
    Ok(json!({"ok":true,"adapter":m}))
}

pub fn probe_signature(e: &Value) -> String {
    json!([
        s(e, "adapter"),
        s(e, "path"),
        s(e, "exe"),
        s(e, "python"),
        e["manifest"]["version"],
        e["manifest"]["protocol"],
        e["manifest"]["command"],
        e["updatedAt"]
    ])
    .to_string()
}
/// Lightweight, free probe: availability of the configured runtime command/path only.
/// Heavy capability or paid tests stay explicitly user-triggered.
pub fn light_probe(e: &Value) -> Value {
    let ok = engines::engine_ok(e);
    let detail = if ok {
        "运行时路径可用（轻量检查）"
    } else {
        "运行时路径不可用或缺少可执行文件"
    };
    json!({"ok":ok,"at":now(),"detail":detail,"cost":"free"})
}
pub fn probe_engine(a: &App, id: &str) -> Result<Value> {
    let mut e = a.engine(id)?;
    let sig = probe_signature(&e);
    let mut p = light_probe(&e);
    p["signature"] = json!(sig);
    p["stale"] = json!(false);
    e["probe"] = p.clone();
    a.save("engines", &e)?;
    Ok(p)
}
pub fn mark_probe_stale(engines: &mut [Value]) {
    for e in engines.iter_mut() {
        let sig = probe_signature(e);
        let stale = e["probe"]["signature"].as_str() != Some(sig.as_str());
        e["probeStale"] = json!(stale);
        if e.get("probe").is_none() {
            let mut p = light_probe(e);
            p["signature"] = json!(sig);
            p["stale"] = json!(false);
            e["probe"] = p;
        }
    }
}

/// Stable scope for the built-in v1 operations. An HTTP model can have no engine row.
pub fn parameter_target(m: &Value) -> Value {
    let op = match s(m, "kind") {
        "tts" => "synth",
        "asr" => "asr",
        _ => "chat",
    };
    let provider = m["engineId"]
        .as_str()
        .filter(|x| !x.is_empty())
        .or(m["providerId"].as_str())
        .unwrap_or("builtin");
    json!({"contractMajor":format!("moduhelm.{op}@1"),"provider":provider,"model":m["id"],"operation":op})
}
