//! Single source of truth for tunable engine and inference parameters.
//! The GUI fetches the same schema that API clients validate against.
use super::*;

fn p(key: &str, label: &str, group: &str, scope: &str, kind: &str, extra: Value) -> Value {
    let mut v = json!({
        "key": key, "label": label, "group": group, "scope": scope, "type": kind,
        "requiresReload": matches!(scope, "load"), "default": Value::Null,
        "evidence": "engine-declared", "advanced": false
    });
    if let (Some(dst), Some(src)) = (v.as_object_mut(), extra.as_object()) {
        for (k, x) in src {
            dst.insert(k.clone(), x.clone());
        }
    }
    v
}

pub fn schema() -> Value {
    let mut list = vec![
        p(
            "ctx",
            "上下文长度",
            "加载",
            "load",
            "integer",
            json!({"min":512,"max":262144,"step":512,"evidence":"verified","description":"llama.cpp 启动参数 -c；需重新加载实例。"}),
        ),
        p(
            "layers",
            "GPU 层数",
            "加载",
            "load",
            "integer",
            json!({"min":0,"max":999,"evidence":"engine-declared","description":"-ngl；0 表示纯 CPU，99 表示全部卸载。"}),
        ),
        p(
            "gpu",
            "GPU 设备",
            "加载",
            "load",
            "integer",
            json!({"min":0,"max":15,"evidence":"engine-declared","advanced":true,"description":"CUDA_VISIBLE_DEVICES；省略时由调度器挑可用卡。"}),
        ),
        p(
            "threads",
            "CPU 线程",
            "加载",
            "load",
            "integer",
            json!({"min":1,"max":512,"evidence":"engine-declared","advanced":true,"description":"llama.cpp -t。"}),
        ),
        p(
            "batch",
            "批大小",
            "加载",
            "load",
            "integer",
            json!({"min":1,"max":8192,"evidence":"engine-declared","advanced":true,"description":"llama.cpp -b。"}),
        ),
        p(
            "ubatch",
            "微批大小",
            "加载",
            "load",
            "integer",
            json!({"min":1,"max":8192,"evidence":"engine-declared","advanced":true,"description":"llama.cpp -ub。"}),
        ),
        p(
            "parallel",
            "并行槽",
            "加载",
            "load",
            "integer",
            json!({"min":1,"max":64,"evidence":"engine-declared","advanced":true,"description":"llama.cpp -np。"}),
        ),
        p(
            "kv",
            "KV 缓存卸载",
            "加载",
            "load",
            "boolean",
            json!({"evidence":"engine-declared","advanced":true}),
        ),
        p(
            "mmap",
            "内存映射",
            "加载",
            "load",
            "boolean",
            json!({"evidence":"engine-declared","advanced":true}),
        ),
        p(
            "flash",
            "Flash Attention",
            "加载",
            "load",
            "enum",
            json!({"options":["on","off"],"evidence":"engine-declared","advanced":true}),
        ),
        p(
            "cacheK",
            "K 缓存类型",
            "加载",
            "load",
            "enum",
            json!({"options":["f16","q8_0","q4_0","bf16"],"evidence":"engine-declared","advanced":true}),
        ),
        p(
            "cacheV",
            "V 缓存类型",
            "加载",
            "load",
            "enum",
            json!({"options":["f16","q8_0","q4_0","bf16"],"evidence":"engine-declared","advanced":true}),
        ),
        p(
            "timeout_s",
            "加载超时",
            "加载",
            "load",
            "integer",
            json!({"min":5,"max":900,"unit":"s","evidence":"engine-declared","advanced":true}),
        ),
        p(
            "temperature",
            "温度",
            "采样",
            "generation",
            "number",
            json!({"min":0,"max":2,"step":0.05,"evidence":"verified"}),
        ),
        p(
            "top_p",
            "Top P",
            "采样",
            "generation",
            "number",
            json!({"min":0,"max":1,"step":0.01,"evidence":"verified"}),
        ),
        p(
            "top_k",
            "Top K",
            "采样",
            "generation",
            "integer",
            json!({"min":0,"max":200,"evidence":"verified"}),
        ),
        p(
            "min_p",
            "Min P",
            "采样",
            "generation",
            "number",
            json!({"min":0,"max":1,"step":0.01,"evidence":"engine-declared"}),
        ),
        p(
            "repeat_penalty",
            "重复惩罚",
            "采样",
            "generation",
            "number",
            json!({"min":0,"max":2,"step":0.05,"evidence":"engine-declared"}),
        ),
        p(
            "presence_penalty",
            "存在惩罚",
            "采样",
            "generation",
            "number",
            json!({"min":-2,"max":2,"step":0.05,"evidence":"verified"}),
        ),
        p(
            "max_tokens",
            "最大输出",
            "输出",
            "generation",
            "integer",
            json!({"min":1,"max":262144,"evidence":"verified","description":"未设置时省略，不附带隐式 2048 默认值。"}),
        ),
        p(
            "stop",
            "停止字符串",
            "输出",
            "generation",
            "string_list",
            json!({"evidence":"verified"}),
        ),
        p(
            "response_format",
            "结构化输出",
            "输出",
            "generation",
            "enum",
            json!({"options":["text","json_object"],"evidence":"verified"}),
        ),
        p(
            "enable_thinking",
            "模型思考",
            "输出",
            "generation",
            "enum",
            json!({"options":["engine","on","off"],"path":"chat_template_kwargs.enable_thinking","evidence":"engine-declared","description":"仅对声明了 chat template thinking 的本地聊天模型显示。"}),
        ),
        p(
            "context_policy",
            "上下文策略",
            "上下文",
            "context",
            "enum",
            json!({"options":["off","basic","smart","custom"],"requiresReload":false,"evidence":"verified","description":"会话可覆盖模型，模型可覆盖全局。"}),
        ),
        p(
            "context_limit",
            "手动上下文上限",
            "上下文",
            "context",
            "integer",
            json!({"min":1,"max":2000000,"requiresReload":false,"evidence":"manual","description":"未知窗口仅影响预算展示，不猜测模型上限。"}),
        ),
        p(
            "reserve_output",
            "输出预留",
            "上下文",
            "context",
            "integer",
            json!({"min":0,"max":262144,"requiresReload":false,"evidence":"manual"}),
        ),
        p(
            "image_max_side",
            "图片发送副本长边",
            "多模态",
            "modality",
            "integer",
            json!({"min":256,"max":8192,"step":64,"requiresReload":false,"evidence":"manual","description":"预算已知时优化发送副本；未知时默认原图。"}),
        ),
    ];
    // Declared adapter parameters are merged here by API handlers via with_adapter_params.
    list.sort_by_key(|v| {
        (
            v["scope"].as_str().unwrap_or("").to_string(),
            v["advanced"].as_bool().unwrap_or(false),
        )
    });
    json!({"schemaVersion":"1.0","appVersion":env!("CARGO_PKG_VERSION"),"scopes":["load","generation","context","modality"],"evidence":["verified","engine-declared","manual","unsupported","unknown"],"params":list})
}

/// Legacy unscoped discovery projection only. Execution never consumes this list.
pub fn with_declared(a: &App, mut schema: Value) -> Value {
    let mut params = schema["params"].as_array().cloned().unwrap_or_default();
    let builtin: std::collections::HashSet<String> = params
        .iter()
        .filter_map(|x| x["key"].as_str().map(str::to_string))
        .collect();
    let mut sources: Vec<(String, Value)> = Vec::new();
    for ad in a.list("adapters").unwrap_or_default() {
        sources.push(("adapter".to_string(), ad));
    }
    for e in a.list("engines").unwrap_or_default() {
        if e["manifest"].is_object() {
            let mut m = e["manifest"].clone();
            m["id"] = e["id"].clone();
            sources.push(("engine".to_string(), m));
        }
    }
    let mut declared_index: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();
    for (source, eng) in sources {
        let Some(list) = eng["parameters"].as_array() else {
            continue;
        };
        for raw in list {
            let key = s(raw, "key").to_string();
            if key.is_empty() || builtin.contains(&key) {
                continue;
            }
            let mut x = raw.clone();
            if x.get("evidence").is_none() {
                x["evidence"] = json!("engine-declared");
            }
            x["declaredBy"] = eng["id"].clone();
            x["source"] = json!(source);
            // Same key in both manifests: the engine manifest overrides the adapter entry.
            // Preserve distinct engine rows even for legacy discovery.
            if let Some(&i) = declared_index
                .get(key.as_str())
                .filter(|&&i| params[i]["source"] == "adapter" && source == "engine")
            {
                params[i] = x;
            } else {
                declared_index.insert(key.clone(), params.len());
                params.push(x);
            }
        }
    }
    schema["params"] = json!(params);
    schema
}

fn lookup<'a>(v: &'a Value, path: &str) -> Option<&'a Value> {
    let mut cur = v;
    for k in path.split('.') {
        cur = cur.get(k)?;
    }
    Some(cur)
}

pub fn validate(schema: &Value, values: &Value) -> Value {
    let checked = schema["params"].as_array().map_or(0, |x| x.len());
    let Some(_) = values.as_object() else {
        return json!({
            "valid": false,
            "errors": [{"key": "", "path": "", "message": "参数值必须是 JSON 对象"}],
            "checked": checked
        });
    };
    let mut errors = Vec::new();
    for d in schema["params"].as_array().cloned().unwrap_or_default() {
        let key = s(&d, "key");
        let path = d["path"].as_str().unwrap_or(key);
        let Some(v) = values.get(key).or_else(|| lookup(values, path)) else {
            continue;
        };
        if v.is_null() {
            continue;
        }
        let kind = s(&d, "type");
        let mut ok = match kind {
            "integer" => v.as_i64().is_some(),
            "number" => v.as_f64().is_some(),
            "boolean" => v.is_boolean(),
            "enum" => d["options"]
                .as_array()
                .is_some_and(|o| o.iter().any(|x| x == v)),
            "string" => v.is_string(),
            "string_list" => {
                v.is_string()
                    || v.as_array()
                        .is_some_and(|arr| arr.iter().all(Value::is_string))
            }
            _ => true,
        };
        if let Some(x) = v.as_f64() {
            if let Some(min) = d["min"].as_f64() {
                ok &= x >= min
            }
            if let Some(max) = d["max"].as_f64() {
                ok &= x <= max
            }
        }
        if !ok {
            errors.push(json!({"key":key,"path":path,"message":format!("{} 的值无效或超出范围", d["label"].as_str().unwrap_or(key))}));
        }
    }
    json!({"valid":errors.is_empty(),"errors":errors,"checked":checked})
}

pub fn resolve(target: &Value, defs: &[Value], defaults: &Value, layers: &Value) -> Result<Value> {
    let mut params = vec![];
    let mut values = json!({});
    let mut keys = std::collections::HashSet::new();
    for def in defs {
        let key = def["key"].as_str().context("缺少参数键")?.to_owned();
        ensure!(keys.insert(key.clone()), "重复参数 {key}");
        let mut d = def.clone();
        let phase = match d["appliesAt"].as_str().unwrap_or(s(&d, "scope")) {
            "startup" | "start" => "startup",
            "load" => "load",
            "generation" => "generation",
            "context" => "context",
            _ => "request",
        };
        d["appliesAt"] = json!(phase);
        d["requiresReload"] =
            json!(matches!(phase, "load" | "startup") || def["requiresReload"] == true);
        if d["evidence"].is_null() {
            d["evidence"] = json!("engine-declared")
        }
        let mut chain = vec![];
        for (source, value) in [
            ("engineDefault", &def["default"]),
            ("modelDefault", &defaults[&key]),
            ("userPreset", &layers["userPreset"][&key]),
            ("sessionOverride", &layers["sessionOverride"][&key]),
            ("requestOverride", &layers["requestOverride"][&key]),
        ] {
            if !value.is_null() {
                chain.push(json!({"source":source,"value":value}));
            }
        }
        let last = chain
            .pop()
            .unwrap_or(json!({"source":"unset","value":null}));
        d["source"] = last["source"].clone();
        d["effective"] = last["value"].clone();
        d["overridden"] = json!(chain);
        d["status"] = json!("unknown");
        if !d["effective"].is_null() {
            values[&key] = d["effective"].clone();
        }
        params.push(d);
    }
    for layer in ["userPreset", "sessionOverride", "requestOverride"] {
        if let Some(v) = layers.get(layer) {
            for key in v.as_object().context("参数层必须是对象")?.keys() {
                ensure!(keys.contains(key), "当前目标未声明参数 {key}");
            }
        }
    }
    let check = validate(&json!({"params":params}), &values);
    ensure!(check["valid"] == true, "{}", check["errors"][0]["message"]);
    Ok(json!({"target":target,"params":params,"values":values}))
}
pub fn scoped(a: &App, req: &Value) -> Result<Value> {
    let m = a.model(s(req, "model"))?;
    let target = runtime::parameter_target(&m);
    if let Some(t) = req.get("target") {
        ensure!(*t == target, "模型绑定已变更，请重新打开参数中心")
    }
    let mut defs = schema()["params"].as_array().unwrap().clone();
    if let Ok(e) = a.engine(s(&m, "engineId")) {
        let mf = &e["manifest"];
        let adapter = a.get("adapters", s(mf, "id")).unwrap_or_default();
        for src in [mf, &adapter] {
            for p in src["parameters"].as_array().into_iter().flatten() {
                if !defs.iter().any(|d| d["key"] == p["key"]) {
                    let mut d = p.clone();
                    d["declaredBy"] = e["id"].clone();
                    defs.push(d);
                }
            }
        }
    }
    resolve(&target, &defs, &m["parameterDefaults"], req)
}

#[test]
fn precedence() -> Result<()> {
    let defs = json!([{"key":"n","type":"number","min":0,"max":1,"default":1},{"key":"flag","type":"boolean","default":true},{"key":"text","type":"string"}]);
    let r = resolve(
        &json!({}),
        defs.as_array().unwrap(),
        &json!({"n":0.8}),
        &json!({"userPreset":{"n":0.6},"sessionOverride":{"n":0.5,"flag":false,"text":""},"requestOverride":{"n":0}}),
    )?;
    assert_eq!(r["values"], json!({"flag":false,"text":"","n":0}));
    assert_eq!(r["params"][0]["overridden"].as_array().unwrap().len(), 4);
    Ok(())
}
