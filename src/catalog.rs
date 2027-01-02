//! Public configuration has a closed schema. Credentials only live in the OS
//! environment or DPAPI-protected SQLite rows. Never serialize request objects.
use super::*;
use crate::cloud::{address, label, optional_size};
use std::io::Write;
const CHAT: &str = "openai-completions";
const SOURCES: &[(&str, &str, &str, &str)] = &[
    (
        "openai",
        "OpenAI",
        "https://api.openai.com/v1",
        "OPENAI_API_KEY",
    ),
    (
        "deepseek",
        "DeepSeek",
        "https://api.deepseek.com/v1",
        "DEEPSEEK_API_KEY",
    ),
    (
        "openrouter",
        "OpenRouter",
        "https://openrouter.ai/api/v1",
        "OPENROUTER_API_KEY",
    ),
    (
        "kimi",
        "Kimi",
        "https://api.moonshot.cn/v1",
        "MOONSHOT_API_KEY",
    ),
    (
        "minimax",
        "MiniMax",
        "https://api.minimaxi.com/v1",
        "MINIMAX_API_KEY",
    ),
    (
        "bailian",
        "阿里云百炼",
        "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "DASHSCOPE_API_KEY",
    ),
    (
        "google",
        "Google Gemini",
        "https://generativelanguage.googleapis.com/v1beta/openai",
        "GEMINI_API_KEY",
    ),
];
pub fn directory() -> Value {
    let mut out:Vec<_>=SOURCES.iter().map(|(id,name,base,env)|json!({"id":id,"name":name,"base":base,"env":env,"available":true,"envDetected":std::env::var(env).is_ok_and(|k|!k.trim().is_empty())})).collect();
    for name in [
        "Anthropic Messages",
        "Amazon Bedrock",
        "OpenAI Responses",
        "Azure OpenAI",
    ] {
        out.push(json!({"name":name,"available":false}))
    }
    json!(out)
}
pub fn env_name(p: &Value) -> Result<&'static str> {
    SOURCES
        .iter()
        .find(|(id, _, base, _)| p["preset"] == *id && p["base"] == *base)
        .map(|x| x.3)
        .context("环境密钥仅限目录中对应的官方地址")
}
pub fn profile(m: &Value) -> Result<Value> {
    let e = s(m, "effort");
    let mut profile = m["reasoningProfile"].clone();
    if profile.is_null() {
        if e.is_empty() {
            return Ok(Value::Null);
        }
        profile = json!({"field":"reasoning_effort","levels":{"low":"low","high":"high"}});
    }
    fields(&profile, &["field", "levels", "fast"])?;
    const ORDER: [&str; 8] = [
        "off", "none", "low", "medium", "high", "xhigh", "max", "ultra",
    ];
    if let Some(old) = profile["levels"].as_object() {
        let mut rows: Vec<_> = old
            .iter()
            .map(|(id, v)| json!({"id":id,"label":id,"value":v}))
            .collect();
        rows.sort_by_key(|row| {
            ORDER
                .iter()
                .position(|&key| s(row, "id").eq_ignore_ascii_case(key))
                .unwrap_or(ORDER.len())
        });
        profile["levels"] = json!(rows);
    }
    let levels = profile["levels"].as_array().context("思考档位需要数组")?;
    ensure!((1..=64).contains(&levels.len()), "请配置 1 至 64 个档位");
    let safe = |x: &str| {
        !x.is_empty()
            && x.len() <= 64
            && x.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    };
    let mut ids = std::collections::HashSet::new();
    for row in levels {
        fields(row, &["id", "label", "value"])?;
        let name = s(row, "id");
        let title = s(row, "label");
        let value = &row["value"];
        ensure!(
            safe(name)
                && ids.insert(name)
                && !title.trim().is_empty()
                && title.len() <= 128
                && !title.chars().any(char::is_control)
                && match s(&profile, "field") {
                    "enable_thinking" => value.is_boolean(),
                    "reasoning_effort" | "thinking.type" | "reasoning.effort" =>
                        value.as_str().is_some_and(safe),
                    "thinking_budget" => value.as_u64().is_some_and(|n| n <= 1_000_000),
                    _ => false,
                },
            "思考参数映射无效或档位重复"
        );
    }
    ensure!(
        e.is_empty() || ids.contains(e),
        "默认强度不在模型支持的档位中"
    );
    if let Some(fast) = profile.get("fast") {
        fields(fast, &["field", "value"])?;
        let key = s(fast, "field");
        let v = &fast["value"];
        ensure!(
            safe(key)
                && (matches!(
                    key,
                    "service_tier" | "priority" | "fast" | "fast_mode" | "enable_fast"
                ) || key.starts_with("vendor_")
                    || key.starts_with("x_"))
                && (v.is_boolean() || v.as_str().is_some_and(safe) || v.is_u64()),
            "Fast 参数映射无效"
        );
    }
    Ok(profile)
}
pub fn apply(m: &Value, req: &Value, body: &mut Value) -> Result<()> {
    let profile = profile(m)?;
    ensure!(
        req["fast"].is_null() || req["fast"].is_boolean(),
        "fast 需要布尔值"
    );
    if req["fast"] == true {
        let fast = &profile["fast"];
        ensure!(fast.is_object(), "模型未配置 Fast 映射");
        let key = s(fast, "field");
        ensure!(body.get(key).is_none(), "重复的 Fast 参数");
        body[key] = fast["value"].clone();
    }
    let Some(level) = req["reasoningLevel"].as_str().or_else(|| {
        if body["reasoning_effort"].is_null() && body["enable_thinking"].is_null() {
            m["effort"].as_str()
        } else {
            None
        }
    }) else {
        return Ok(());
    };
    if level.is_empty() {
        return Ok(());
    }
    let v = &profile["levels"]
        .as_array()
        .and_then(|xs| xs.iter().find(|row| row["id"] == level))
        .context("模型不支持所选推理强度")?["value"];
    ensure!(!v.is_null(), "模型不支持所选推理强度");
    ensure!(
        body["reasoning_effort"].is_null() && body["enable_thinking"].is_null(),
        "重复的思考参数"
    );
    match s(&profile, "field") {
        "thinking.type" => body["thinking"] = json!({"type":v}),
        "reasoning.effort" => body["reasoning"] = json!({"effort":v}),
        field => body[field] = v.clone(),
    }
    Ok(())
}
fn fields(v: &Value, keys: &[&str]) -> Result<()> {
    ensure!(
        v.as_object()
            .is_some_and(|obj| obj.keys().all(|k| keys.contains(&k.as_str()))),
        "存在未知字段，配置文件禁止包含密钥"
    );
    Ok(())
}
pub fn normalize(p: &Value) -> Result<Value> {
    for key in ["useEnv", "retry"] {
        ensure!(p.get(key).is_none_or(Value::is_boolean), "{key} 需要布尔值");
    }
    let id = s(p, "id");
    ensure!(
        valid(id)
            && id.len() <= 64
            && id.starts_with(|c: char| c.is_ascii_lowercase())
            && !id.bytes().any(|b| b.is_ascii_uppercase()),
        "提供商 ID 无效"
    );
    let preset = p["preset"].as_str().unwrap_or("custom");
    ensure!(
        preset == "custom" || SOURCES.iter().any(|x| x.0 == preset),
        "未知提供商"
    );
    ensure!(
        p["protocol"].as_str().unwrap_or(CHAT) == CHAT,
        "尚未适配该协议"
    );
    let mut out = json!({"id":id,"preset":preset,"base":address(p)?,"name":label(p,"name")?,"protocol":CHAT,"useEnv":p["useEnv"]==true,"retry":p["retry"]==true});
    if out["useEnv"] == true {
        env_name(&out)?;
    }
    let rows = p["models"].as_array().context("请添加模型")?;
    ensure!((1..=256).contains(&rows.len()), "请添加 1 至 256 个模型");
    let mut entries = vec![];
    for (i, item) in rows.iter().enumerate() {
        let make = || -> Result<Value> {
            fields(
                item,
                &[
                    "remote",
                    "name",
                    "contextWindow",
                    "maxOutput",
                    "vision",
                    "tools",
                    "effort",
                    "reasoningProfile",
                ],
            )?;
            for key in ["vision", "tools"] {
                ensure!(
                    item.get(key).is_none_or(Value::is_boolean),
                    "{key} 需要布尔值"
                );
            }
            let remote = label(item, "remote")?;
            ensure!(
                !entries.iter().any(|m: &Value| m["remote"] == remote),
                "重复模型 ID"
            );
            let name = if s(item, "name").trim().is_empty() {
                remote.clone()
            } else {
                label(item, "name")?
            };
            let capacity = optional_size(item, "contextWindow")?;
            let output = optional_size(item, "maxOutput")?;
            ensure!(
                !matches!((capacity,output),(Some(c),Some(o)) if o>c),
                "最大输出不能大于上下文窗口"
            );
            Ok(
                json!({"name":name,"remote":remote,"contextWindow":capacity,"maxOutput":output,"vision":item["vision"]==true,"tools":item["tools"]!=false,"effort":s(item,"effort"),"reasoningProfile":profile(item)?}),
            )
        };
        entries.push(make().with_context(|| format!("models[{i}]"))?);
    }
    out["models"] = json!(entries);
    Ok(out)
}
fn parse(raw: &str) -> Result<Vec<Value>> {
    let v: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|e| {
        anyhow::anyhow!(
            "cloud.json 第 {} 行，第 {} 列格式错误",
            e.line(),
            e.column()
        )
    })?;
    fields(&v, &["schemaVersion", "providers"])?;
    ensure!(v["schemaVersion"] == 1, "未知配置版本");
    let mut rows = vec![];
    for (i, p) in v["providers"]
        .as_array()
        .context("缺少 providers")?
        .iter()
        .enumerate()
    {
        fields(
            p,
            &[
                "id", "name", "preset", "protocol", "base", "retry", "useEnv", "models",
            ],
        )
        .with_context(|| format!("providers[{i}]"))?;
        let p = normalize(p).with_context(|| format!("providers[{i}]"))?;
        ensure!(
            !rows.iter().any(|r: &Value| r["id"] == p["id"]),
            "providers[{i}] ID 重复"
        );
        rows.push(p);
    }
    Ok(rows)
}
fn atomic(root: &Path, name: &str, rows: &[Value]) -> Result<()> {
    let path = root.join(format!("cfg-{}.tmp", uid()));
    let cleanup;
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)?;
    cleanup = security::Temporary(&path);
    security::secure_file(&path)?;
    serde_json::to_writer_pretty(&mut f, &json!({"schemaVersion":1,"providers":rows}))?;
    f.write_all(b"\n")?;
    f.sync_all()?;
    drop(f);
    fs::rename(&path, root.join(name))?;
    std::mem::forget(cleanup);
    Ok(())
}
#[derive(Default)]
pub struct Snapshot {
    pub providers: Vec<Value>,
    pub error: Option<String>,
    pub backup_warning: Option<String>,
    raw: String,
}
pub fn provider(a: &App, id: &str) -> Result<Value> {
    let state = a.catalog.lock().unwrap();
    let Some(row) = state.providers.iter().find(|p| p["id"] == id) else {
        return Ok(Value::Null);
    };
    let mut p = row.clone();
    let cred = a.get("cloud_providers", id)?;
    p["revision"] = cred["revision"].clone();
    if cred["base"] == p["base"] && p["useEnv"] != true {
        p["secret"] = cred["secret"].clone()
    }
    Ok(p)
}
pub fn expand(rows: &mut Vec<Value>, catalog: &[Value]) {
    rows.retain_mut(|m|{
        if m["cloud"]!=true{return true}
        let Some(p)=catalog.iter().find(|p|p["id"]==m["providerId"])else{return false};
        let Some(entry)=p["models"].as_array().and_then(|l|l.iter().find(|v|v["remote"]==m["remote"]))else{return false};
        let mut caps=vec!["对话"];
        if entry["vision"]==true{caps.push("图片")}
        if entry["tools"]==true{caps.push("工具")}
        m.as_object_mut().unwrap().extend(entry.as_object().unwrap().clone());
        m.as_object_mut().unwrap().extend(json!({"provider":p["name"],"base":p["base"],"kind":"chat","source":"http","format":"API","caps":caps}).as_object().unwrap().clone());
        true
    });
}
pub fn index(m: &Value) -> Value {
    json!({"id":m["id"],"cloud":true,"providerId":m["providerId"],"remote":m["remote"],"order":m["order"],"context":m["context"]})
}
pub fn change(a: &App, id: &str, p: Option<&Value>) -> Result<()> {
    let state = a.catalog.lock().unwrap();
    ensure!(
        state.error.is_none() && fs::read_to_string(a.root.join("cloud.json"))? == state.raw,
        "配置文件已变化，请检查后重新载入"
    );
    let mut rows = state.providers.clone();
    drop(state);
    rows.retain(|q| q["id"] != id);
    if let Some(p) = p {
        rows.push(normalize(p)?)
    }
    install(a, rows, p, true)
}
fn install(a: &App, rows: Vec<Value>, updated: Option<&Value>, write: bool) -> Result<()> {
    let mut state = a.catalog.lock().unwrap();
    let old: Vec<_> = a
        .list("models")?
        .into_iter()
        .filter(|m| m["cloud"] == true)
        .collect();
    let mut creds = vec![];
    let mut models = vec![];
    for p in &rows {
        let mut prev = a.get("cloud_providers", s(p, "id"))?;
        let changed = updated.is_some_and(|u| u["id"] == p["id"]);
        if changed {
            prev = updated.unwrap().clone()
        }
        let secret = if prev["base"] == p["base"] && p["useEnv"] != true {
            prev["secret"].clone()
        } else {
            Value::Null
        };
        let revision = if write && !changed {
            prev["revision"].clone()
        } else {
            json!(uid())
        };
        creds.push(json!({"id":p["id"],"base":p["base"],"secret":secret,"revision":revision}));
        for entry in p["models"].as_array().unwrap() {
            let before = old
                .iter()
                .find(|m| m["providerId"] == p["id"] && m["remote"] == entry["remote"]);
            let mut m = before.map(index).unwrap_or_else(
                || json!({"id":uid(),"cloud":true,"providerId":p["id"],"remote":entry["remote"]}),
            );
            if before.is_none() {
                m["order"] = Value::Null
            }
            models.push(m)
        }
    }
    let file = a.root.join("cloud.json");
    let prior = if write { fs::read(&file).ok() } else { None };
    if write {
        atomic(&a.root, "cloud.json", &rows)?
    }
    let raw = fs::read_to_string(&file)?;
    ensure!(
        parse(&raw)? == rows,
        "读取过程中配置文件发生变化，请重新载入"
    );
    if let Err(e) = a.replace_catalog(&old, &creds, &models) {
        if let Some(prev) = prior {
            atomic(&a.root, "cloud.json", &parse(std::str::from_utf8(&prev)?)?)?
        }
        return Err(e);
    }
    *state = Snapshot {
        providers: rows,
        error: None,
        backup_warning: None,
        raw,
    };
    // Both authoritative stores committed. Do not encourage callers to repeat a write.
    if atomic(&a.root, "cloud.last-good.json", &state.providers).is_err() {
        state.backup_warning = Some("CLOUD_BACKUP_FAILED".into());
    }
    Ok(())
}
pub fn reload(a: &App) -> Result<()> {
    let path = a.root.join("cloud.json");
    security::secure_file(&path)?;
    ensure!(path.metadata()?.len() <= 4_194_304, "配置文件过大");
    let rows = parse(&fs::read_to_string(path)?)?;
    install(a, rows, None, false)
}
pub fn initialize(a: &App) -> Result<()> {
    if !a.root.join("cloud.json").try_exists()? {
        if let Ok(backup) = fs::read_to_string(a.root.join("cloud.last-good.json")) {
            return install(a, parse(&backup)?, None, true);
        }
        let legacy = a.list("cloud_providers")?;
        let rows = legacy.iter().map(normalize).collect::<Result<Vec<_>>>()?;
        return install(a, rows, None, true);
    }
    if let Err(err) = reload(a) {
        let mut state = a.catalog.lock().unwrap();
        state.providers = if let Ok(data) = fs::read_to_string(a.root.join("cloud.last-good.json"))
        {
            parse(&data)?
        } else {
            vec![]
        };
        state.error = Some(format!("{err:#}"));
    }
    Ok(())
}

#[cfg(test)]
mod profile_tests {
    use super::*;
    #[test]
    fn legacy_order_and_explicit_fast() -> Result<()> {
        let m = json!({"reasoningProfile":{"field":"reasoning_effort","levels":{"medium":"medium","high":"high","ultra":"ultra","off":"off","none":"none","low":"low","xhigh":"xhigh","max":"max","custom":"custom"}}});
        let p = profile(&m)?;
        assert_eq!(
            p["levels"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| s(r, "id"))
                .collect::<Vec<_>>(),
            ["off", "none", "low", "medium", "high", "xhigh", "max", "ultra", "custom"]
        );
        assert!(apply(&m, &json!({"fast":true}), &mut json!({})).is_err());
        let mut m = json!({"reasoningProfile":{"field":"reasoning.effort","levels":[{"id":"custom","label":"定制","value":"high"},{"id":"low","label":"低","value":"low"}],"fast":{"field":"service_tier","value":"priority"}}});
        let mut body = json!({});
        apply(
            &m,
            &json!({"fast":true,"reasoningLevel":"custom"}),
            &mut body,
        )?;
        assert_eq!(
            body,
            json!({"service_tier":"priority","reasoning":{"effort":"high"}})
        );
        m["reasoningProfile"]["fast"]["field"] = json!("messages");
        assert!(profile(&m).is_err());
        m["reasoningProfile"]["fast"]["field"] = json!("fast_mode");
        m["reasoningProfile"]["levels"][1]["id"] = json!("custom");
        assert!(profile(&m).is_err());
        Ok(())
    }
}
