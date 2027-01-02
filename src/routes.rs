use super::*;
pub(super) async fn index(uri: Uri) -> impl IntoResponse {
    let page = if uri.path() == "/recovery" {
        concat!("<!doctype html><html lang='zh-CN'><meta charset='utf-8'><title>ModuHelm · 宿主恢复</title><style>",include_str!("../docs/ui/moduhelm.css"),include_str!("../ui/recovery.html"))
    } else if uri.path() == "/classic" {
        include_str!("../dist/index.html")
    } else {
        include_str!("../dist/desk.html")
    };
    ([("Content-Security-Policy","default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src blob: 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"),("Referrer-Policy","no-referrer"),("Cache-Control","no-store")],Html(page))
}
pub(super) fn js(v: Value) -> Response {
    ([("Cache-Control", "no-store")], Json(v)).into_response()
}
pub(super) fn error(status: StatusCode, code: &str, msg: String) -> Response {
    (
        status,
        js(json!({"error":{"code":code,"message":access::redact(&msg)}})),
    )
        .into_response()
}
// The lengths of both generated secrets are public. Compare every byte.
pub(super) fn secret_matches(expected: &str, supplied: &str) -> bool {
    if expected.len() != supplied.len() {
        return false;
    }
    expected
        .bytes()
        .zip(supplied.bytes())
        .fold(0u8, |diff, (a, b)| diff | std::hint::black_box(a ^ b))
        == 0
}

pub(super) async fn api(
    State(a): State<App>,
    headers: HeaderMap,
    method: Method,
    uri: Uri,
    data: Bytes,
) -> Response {
    let path = uri.path();
    if method == Method::GET && (path.starts_with("/plugin-ui/") || path.starts_with("/widget/")) {
        return bridge::render(&a, path).unwrap_or_else(|_| StatusCode::NOT_FOUND.into_response());
    }
    if path == "/api/bridge" && method == Method::POST {
        if headers.get("origin").is_some_and(|v| v != a.base.as_str()) || data.len() > 131072 {
            return access::denied();
        }
        let Ok(req) = serde_json::from_slice(&data) else {
            return access::denied();
        };
        return bridge::invoke(&a, &req)
            .await
            .unwrap_or_else(|_| access::denied());
    }
    let Some(identity) = access::Principal::identify(&a, &headers) else {
        return error(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "需要本机令牌".into(),
        );
    };
    let manager = matches!(identity, access::Principal::Local { manager: true });
    if method == Method::GET && uri.path() == "/api/events" {
        return events::subscribe(a, identity, &headers, &uri);
    }
    if uri.path() == "/api/clients" {
        if !manager || method != Method::POST {
            return access::denied();
        }
        return match serde_json::from_slice(&data)
            .map_err(anyhow::Error::from)
            .and_then(|r| access::clients(&a, &r))
        {
            Ok(v) => js(v),
            Err(e) => error(
                StatusCode::BAD_REQUEST,
                "INVALID_REQUEST",
                access::redact(&e.to_string()),
            ),
        };
    }
    if method == Method::GET
        && path == "/api/identity"
        && matches!(identity, access::Principal::Local { .. })
    {
        return js(json!({"id":"host","kind":"local","manager":manager}));
    }
    if method == Method::GET && path.starts_with("/api/resources/") {
        let Some(scopes) = identity.scopes(&a) else {
            return access::denied();
        };
        let raw = format!("mh://local/default/{}", &path[15..]);
        if !scopes.iter().any(|x| x == "*" || x == &raw) {
            return access::denied();
        }
        let Some(resource) = platform::Resource::parse(&raw) else {
            return access::denied();
        };
        let bucket = match resource.kind {
            "plugin" => "plugins",
            "job" => "jobs",
            "run" => "harness_runs",
            _ => return access::denied(),
        };
        let Ok(row) = a.get(bucket, resource.id) else {
            return access::denied();
        };
        if !row.is_object() {
            return error(StatusCode::NOT_FOUND, "NOT_FOUND", "资源不存在".into());
        }
        return js(json!({"resource":raw,"state":row["state"],"enabled":row["enabled"]}));
    }
    if let access::Principal::Client(ref id) = identity {
        let Some(scopes) = identity.scopes(&a) else {
            return access::denied();
        };
        if method == Method::GET && uri.path() == "/api/identity" {
            return js(json!({"id":id,"kind":"local","resources":scopes}));
        }
        return access::denied();
    }
    if path == "/api/plugins" || path.starts_with("/api/plugin-dev/") {
        return plugins::route(&a, path, method, data, manager)
            .await
            .unwrap_or_else(|e| {
                if let Ok(v)=serde_json::from_str::<Value>(&e.to_string()){if v["errors"].is_array(){let mut v=v;access::scrub(&mut v);return (StatusCode::BAD_REQUEST,js(json!({"error":{"code":"PLUGIN_ERROR","message":"插件校验失败","errors":v["errors"]}}))).into_response()}}
                error(
                    StatusCode::BAD_REQUEST,
                    "PLUGIN_ERROR",
                    access::redact(&e.to_string()),
                )
            });
    }
    match handle(a, method, uri, data, manager).await {
        Ok(v) => v,
        Err(e) if e.to_string() == conversations::CHANGED => error(
            StatusCode::CONFLICT,
            conversations::CHANGED,
            "对话或尝试次数已变化，请刷新后重试".into(),
        ),
        Err(e) => error(
            StatusCode::BAD_REQUEST,
            "INVALID_REQUEST",
            access::redact(&format!("{e:#}")),
        ),
    }
}
pub(super) fn valid(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}
fn route_methods(path: &[&str]) -> Option<(bool, bool)> {
    let p: Vec<&str> = path.to_vec();
    let get = matches!(
        p.as_slice(),
        ["api", "state"]
            | ["api", "capabilities"]
            | ["api", "hardware"]
            | ["api", "engines"]
            | ["api", "instances"]
            | ["api", "params", "schema"]
            | ["api", "adapters"]
            | ["api", "sdk"]
            | ["api", "conversations"]
            | ["api", "providers"]
            | ["api", "context", "versions"]
            | ["api", "context", "policy"]
            | ["api", "sdk", "schema.json"]
            | ["api", "timeline"]
            | ["api", "jobs"]
            | ["api", "status"]
            | ["api", "exit", "status"]
            | ["v1", "models"]
            | ["api", "harness", ..]
    ) || (p.len() == 3 && p[0] == "api" && p[1] == "jobs")
        || (p.len() == 4 && p[0] == "api" && p[1] == "jobs" && p[3] == "log")
        || (p.len() == 3 && p[0] == "api" && p[1] == "voices")
        || (p.len() == 4 && p[0] == "api" && p[1] == "files");
    let post = matches!(
        p.as_slice(),
        ["api", "timeline"]
            | ["api", "metadata"]
            | ["api", "window"]
            | ["api", "settings"]
            | ["api", "models"]
            | ["api", "sessions", "search"]
            | ["api", "models", "order"]
            | ["api", "reveal"]
            | ["api", "models", "recycle"]
            | ["api", "forget"]
            | ["api", "models", "delete-plan"]
            | ["api", "models", "delete"]
            | ["api", "unload"]
            | ["api", "jobs"]
            | ["api", "picker"]
            | ["api", "ready"]
            | ["api", "show"]
            | ["api", "exit"]
            | ["api", "engines"]
            | ["api", "engines", "forget"]
            | ["api", "engines", "discover"]
            | ["api", "engines", "probe"]
            | ["api", "instances"]
            | ["api", "workbench" | "workbench-ui"]
            | ["api", "services" | "templates" | "recovery" | "scheduler"]
            | ["api", "capability", _]
            | ["api", "params", "resolve"]
            | ["api", "params", "validate"]
            | ["api", "adapters"]
            | ["api", "conversations"]
            | ["api", "providers"]
            | ["api", "context", "versions"]
            | ["api", "images"]
            | ["api", "attachments"]
            | ["api", "local-file"]
            | ["api", "notify"]
            | ["api", "context", "summarize"]
            | ["api", "context", "policy"]
            | ["api", "context", "plan" | "folds" | "engine"]
            | ["v1", "chat", "completions"]
            | ["api", "harness", ..]
    ) || (p.len() == 4
        && p[0] == "api"
        && p[1] == "jobs"
        && matches!(p[3], "cancel" | "retry"))
        || (p.len() == 3 && p[0] == "api" && p[1] == "folder");
    if !get && !post {
        None
    } else {
        Some((get, post))
    }
}
pub(super) fn model_busy(a: &App, id: &str) -> Result<bool> {
    Ok(a.scheduler.in_use(id)
        || voice::resident(a, id)
        || a.active_jobs()?
            .iter()
            .any(|j| s(&j["input"], "model") == id))
}
fn voice_engine_in_use(a: &App, engine_id: &str) -> bool {
    let slots: Vec<_> = a.voice.lock().unwrap().values().cloned().collect();
    slots.iter().any(|s| {
        s.spec.engine_id == engine_id
            && s.info
                .lock()
                .map(|i| {
                    i.pid.is_some()
                        || matches!(
                            i.state.as_str(),
                            "loading" | "running" | "ready" | "idle" | "unloading"
                        )
                })
                .unwrap_or(false)
    })
}
pub(crate) fn url_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(s) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(b) = u8::from_str_radix(s, 16) {
                    out.push(b);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
pub(crate) fn parse_query(query: Option<&str>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Some(q) = query else {
        return map;
    };
    for pair in q.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        map.insert(url_decode(k), url_decode(v));
    }
    map
}
fn clip_preview(text: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut count = 0usize;
    for ch in text.chars() {
        if count >= max_chars {
            out.push('…');
            break;
        }
        out.push(ch);
        count += 1;
    }
    out
}
fn summarize_job(j: Value) -> Value {
    let mut out = json!({
        "id": j["id"],
        "state": j["state"],
        "attempt": j["attempt"],
        "created": j["created"],
        "started": j["started"],
        "ended": j["ended"],
        "progress": j["progress"],
        "error": j["error"],
    });
    if !j["storageError"].is_null() {
        out["storageError"] = j["storageError"].clone();
    }
    if !j["acknowledgedAt"].is_null() {
        out["acknowledgedAt"] = j["acknowledgedAt"].clone();
    }
    if let Some(binding) = j.get("binding") {
        out["binding"] = binding.clone();
    }
    if let Some(inp) = j["input"].as_object() {
        let mut slim = serde_json::Map::new();
        for key in [
            "kind",
            "model",
            "session",
            "title",
            "ownerSession",
            "agentRun",
            "internal",
            "voice",
            "format",
            "checkJob",
            "fast",
            "reasoningLevel",
        ] {
            if let Some(v) = inp.get(key) {
                slim.insert(key.to_string(), v.clone());
            }
        }
        if let Some(msgs) = inp.get("messages").and_then(Value::as_array) {
            slim.insert("messageCount".to_string(), json!(msgs.len()));
        }
        out["input"] = Value::Object(slim);
    }
    if let Some(ctx) = j["context"].as_object() {
        let mut slim = serde_json::Map::new();
        for key in [
            "policy",
            "capacity",
            "capacitySource",
            "beforeTokens",
            "afterTokens",
            "trimmed",
            "removedTurns",
            "over",
            "versionId",
            "reportedInput",
            "offloadedImages",
            "shortenedToolOutputs",
            "summarySource",
        ] {
            if let Some(v) = ctx.get(key) {
                slim.insert(key.to_string(), v.clone());
            }
        }
        out["context"] = Value::Object(slim);
    }
    if let Some(part) = j["partial"].as_object() {
        let text = part.get("text").and_then(Value::as_str).unwrap_or("");
        let reasoning = part.get("reasoning").and_then(Value::as_str).unwrap_or("");
        out["partial"] = json!({
            "textLen": text.len(),
            "textPreview": clip_preview(text, 120),
            "reasoningLen": reasoning.len(),
            "reasoningStarted": part.get("reasoningStarted").cloned().unwrap_or(Value::Null),
            "reasoningEnded": part.get("reasoningEnded").cloned().unwrap_or(Value::Null),
            "reasoningMs": part.get("reasoningMs").cloned().unwrap_or(Value::Null),
        });
    }
    if let Some(res) = j["result"].as_object() {
        let mut slim = serde_json::Map::new();
        for key in [
            "wall_s",
            "first_ms",
            "tokens",
            "tokens_s",
            "chars_s",
            "finish_reason",
            "truncated",
            "diagnosis",
            "usage",
            "duration_s",
            "files",
            "tracks",
            "segments",
            "ready",
            "stateless",
            "voice",
            "blockedToolCalls",
            "reasoningStarted",
            "reasoningEnded",
            "reasoningMs",
        ] {
            if let Some(v) = res.get(key) {
                slim.insert(key.to_string(), v.clone());
            }
        }
        if let Some(t) = res.get("text").and_then(Value::as_str) {
            slim.insert("textLen".to_string(), json!(t.len()));
            slim.insert("textPreview".to_string(), json!(clip_preview(t, 120)));
        }
        if let Some(r) = res.get("reasoning").and_then(Value::as_str) {
            slim.insert("reasoningLen".to_string(), json!(r.len()));
        }
        if let Some(tc) = res.get("tool_calls").and_then(Value::as_array) {
            slim.insert("toolCallCount".to_string(), json!(tc.len()));
        }
        out["result"] = Value::Object(slim);
    }
    out
}
pub(crate) fn read_log_tail(p: &Path, max_chars: usize) -> Result<(bool, bool, String)> {
    use std::io::{Read, Seek, SeekFrom};
    if !p.try_exists()? {
        return Ok((false, false, String::new()));
    }
    let mut f = fs::File::open(p)?;
    let len = f.metadata()?.len();
    const MAX_READ_BYTES: u64 = 64 * 1024;
    let seeked = len > MAX_READ_BYTES;
    if seeked {
        f.seek(SeekFrom::End(-(MAX_READ_BYTES as i64)))?;
    }
    let mut buf = Vec::with_capacity(len.min(MAX_READ_BYTES) as usize);
    f.read_to_end(&mut buf)?;
    let slice = if seeked {
        // Drop any partial leading UTF-8 continuation bytes after mid-file seek.
        let mut start = 0usize;
        while start < buf.len() && (buf[start] & 0b1100_0000) == 0b1000_0000 {
            start += 1;
        }
        &buf[start..]
    } else {
        &buf[..]
    };
    let text = String::from_utf8_lossy(slice);
    let total = text.chars().count();
    let truncated = seeked || total > max_chars;
    let tail = if total > max_chars {
        text.chars().skip(total - max_chars).collect()
    } else {
        text.into_owned()
    };
    Ok((true, truncated, tail))
}
struct ProbeCache {
    entries: HashMap<String, (Instant, Value)>,
    inflight: std::collections::HashSet<String>,
}
fn probe_cache() -> &'static std::sync::Mutex<ProbeCache> {
    static CACHE: OnceLock<std::sync::Mutex<ProbeCache>> = OnceLock::new();
    CACHE.get_or_init(|| {
        std::sync::Mutex::new(ProbeCache {
            entries: HashMap::new(),
            inflight: std::collections::HashSet::new(),
        })
    })
}
pub(super) async fn probe_model(a: &App, m: &Value) -> Value {
    let is_http = s(m, "source") == "http" || m.get("remote").is_some();
    if is_http {
        engines::remote_probe(a, m).await
    } else {
        json!({"online": engines::online(a, m).await})
    }
}
pub(super) fn model_engine(a: &App, m: &Value) -> Option<Value> {
    let eid = s(m, "engineId");
    if !eid.is_empty() {
        if let Ok(e) = a.engine(eid) {
            return Some(e);
        }
    }
    for eid in m["engineIds"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if let Ok(e) = a.engine(eid) {
            return Some(e);
        }
    }
    None
}
/// Allocate a loopback port for local chat engine processes. For declarative HTTP adapters the
/// engine manifest's hosting mode decides this; the model file extension is only a legacy
/// fallback for GGUF/llama.cpp records without an adapter engine.
pub(super) fn ensure_model_port(a: &App, m: &mut Value) -> Result<()> {
    if m.get("remote").is_some() || s(m, "source") == "http" || s(m, "source") != "file" {
        return Ok(());
    }
    if !matches!(s(m, "kind"), "chat" | "unknown") {
        return Ok(());
    }
    let eng = model_engine(a, m);
    let declared_http = eng.as_ref().is_some_and(runtime::needs_local_port);
    let ext = Path::new(s(m, "path"))
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !declared_http && ext != "gguf" {
        return Ok(());
    }
    let list = a.models()?;
    let own = s(m, "id").to_string();
    let used: Vec<u64> = list
        .iter()
        .filter(|x| s(x, "id") != own)
        .filter_map(|x| x["port"].as_u64())
        .collect();
    let current = m["port"].as_u64().filter(|p| *p > 0 && !used.contains(p));
    let port = match current {
        Some(p) => p,
        None => (18101u64..19000)
            .find(|p| !used.contains(p) && loopback_port_free(*p))
            .context("模型端口已满（18101–18999 均已占用）")?,
    };
    m["port"] = json!(port);
    m["base"] = json!(format!("http://127.0.0.1:{port}/v1"));
    Ok(())
}
// Only data-plane calls and the legacy focus command accept a local bearer alone.
// Plugin bridge/client credentials have their own earlier, narrower dispatch.
fn bearer_post(path: &[&str]) -> bool {
    matches!(
        path,
        ["api", "jobs" | "show"]
            | ["api", "jobs", _, "cancel" | "retry"]
            | ["api", "params", "resolve" | "validate"]
            | ["api", "context", "plan"]
            | ["v1", "chat", "completions"]
    )
}

async fn handle(a: App, method: Method, uri: Uri, data: Bytes, manager: bool) -> Result<Response> {
    let path = uri.path().trim_matches('/').split('/').collect::<Vec<_>>();
    let req: Value = if data.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(&data)?
    };
    let post = method == Method::POST;
    let Some((get_ok, post_ok)) = route_methods(&path) else {
        return Ok(error(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            "找不到接口".into(),
        ));
    };
    if !((post && post_ok) || (method == Method::GET && get_ok)) {
        return Ok(error(
            StatusCode::METHOD_NOT_ALLOWED,
            "METHOD_NOT_ALLOWED",
            "该接口不支持此请求方法".into(),
        ));
    }
    if post && !manager && !bearer_post(&path) {
        return Ok(error(
            StatusCode::FORBIDDEN,
            "MANAGEMENT_REQUIRED",
            "此操作需要桌面端或本机管理客户端授权".into(),
        ));
    }
    if let ["api", "jobs", id, ..] = path.as_slice() {
        if a.get("jobs", id)?["binding"].is_object() {
            return Ok(access::denied());
        }
    }
    let out = match (path.as_slice(), post) {
        (["api", "workbench"], true) => workbench::request(&a, &req)?,
        (["api", "workbench-ui"], true) => workbench::desktop_action(&a, &req)?,
        (["api", "scheduler"], true) => scheduler::bind(&a, &req)?,
        (["api", "recovery"], true) => recovery::action(&a, &req).await?,
        (["api", "templates"], true) => templates::action(&a, &req)?,
        (["api", "services"], true) => services::manage(&a, &req).await?,
        (["api", "capability", op], true) => capabilities::action(&a, op, &req).await?,
        (["api", "state"], false) => {
            if uri.query() == Some("refresh") {
                refresh_gpu(&a).await;
            }
            let mut models = a.models()?;
            let mut engines = a.engines()?;
            runtime::mark_probe_stale(&mut engines);
            let g = a.gpu.lock().unwrap().clone();
            let c = a.config();
            let jobs = a.active_jobs()?;
            let force_probe = uri.query() == Some("refresh");
            let keys: Vec<String> = models
                .iter()
                .map(|m| {
                    format!(
                        "{}|{}|{}|{}|{}|{}|{}",
                        s(m, "id"),
                        s(m, "base"),
                        s(m, "remote"),
                        s(m, "source"),
                        s(m, "engineId"),
                        m["updatedAt"].as_u64().unwrap_or(0),
                        s(m, "revision")
                    )
                })
                .collect();
            let mut probes: Vec<Value> = vec![Value::Null; models.len()];
            let mut fresh_indices = vec![];
            let probing_placeholder = || {
                json!({
                    "status": "probing",
                    "reachable": Value::Null,
                    "listed": false,
                    "detail": "正在后台探测外部服务..."
                })
            };
            for (i, m) in models.iter().enumerate() {
                if m["cloud"] == true {
                    continue;
                }
                let is_http_probe = s(m, "source") == "http" || m.get("remote").is_some();
                let (hit, inflight) = if force_probe {
                    (None, false)
                } else {
                    let cache = probe_cache().lock().unwrap();
                    (
                        cache
                            .entries
                            .get(&keys[i])
                            .map(|(t, v)| (t.elapsed(), v.clone())),
                        cache.inflight.contains(&keys[i]),
                    )
                };
                match hit {
                    Some((age, v)) => {
                        probes[i] = v.clone();
                        let stale_ms = if is_http_probe && v["status"] == "unreachable" {
                            4000
                        } else {
                            1800
                        };
                        if age >= Duration::from_millis(stale_ms) {
                            let mut cache = probe_cache().lock().unwrap();
                            if cache.inflight.insert(keys[i].clone()) {
                                drop(cache);
                                let a2 = a.clone();
                                let m2 = m.clone();
                                let key = keys[i].clone();
                                tokio::spawn(async move {
                                    let p = probe_model(&a2, &m2).await;
                                    let mut c = probe_cache().lock().unwrap();
                                    c.entries.insert(key.clone(), (Instant::now(), p));
                                    c.inflight.remove(&key);
                                });
                            }
                        }
                    }
                    None if !force_probe && is_http_probe && inflight => {
                        probes[i] = probing_placeholder();
                    }
                    None => fresh_indices.push((i, is_http_probe)),
                }
            }
            let probes_fresh =
                futures_util::future::join_all(fresh_indices.iter().map(|&(i, is_http_probe)| {
                    let a2 = a.clone();
                    let m2 = models[i].clone();
                    let key = keys[i].clone();
                    async move {
                        if !force_probe && is_http_probe {
                            match tokio::time::timeout(
                                Duration::from_millis(120),
                                probe_model(&a2, &m2),
                            )
                            .await
                            {
                                Ok(p) => (i, p, true),
                                Err(_) => {
                                    let mut cache = probe_cache().lock().unwrap();
                                    if cache.inflight.insert(key.clone()) {
                                        drop(cache);
                                        tokio::spawn(async move {
                                            let p = probe_model(&a2, &m2).await;
                                            let mut c = probe_cache().lock().unwrap();
                                            c.entries.insert(key.clone(), (Instant::now(), p));
                                            c.inflight.remove(&key);
                                        });
                                    }
                                    (i, probing_placeholder(), false)
                                }
                            }
                        } else {
                            (i, probe_model(&a2, &m2).await, true)
                        }
                    }
                }))
                .await;
            for (i, p, cacheable) in probes_fresh {
                if cacheable {
                    probe_cache()
                        .lock()
                        .unwrap()
                        .entries
                        .insert(keys[i].clone(), (Instant::now(), p.clone()));
                    probes[i] = p;
                } else {
                    // Never overwrite or persist synthetic probing state into the shared cache.
                    let existing = probe_cache()
                        .lock()
                        .unwrap()
                        .entries
                        .get(&keys[i])
                        .map(|(_, v)| v.clone());
                    probes[i] = existing.unwrap_or(p);
                }
            }
            for (mi, m) in models.iter_mut().enumerate() {
                // Legacy registrations could have captured a private directory.
                // An ordinary state snapshot never needs ownership file lists.
                if !manager {
                    if let Some(fields) = m.as_object_mut() {
                        fields.remove("manifest");
                    }
                }
                let src = s(m, "source").to_string();
                let is_http = src == "http" || m.get("remote").is_some();
                let eng = engines
                    .iter()
                    .find(|e| !s(m, "engineId").is_empty() && s(e, "id") == s(m, "engineId"))
                    .cloned();
                let supported = eng
                    .as_ref()
                    .is_some_and(|e| engines::adapter_supported(s(e, "adapter")));
                let basalt_ctx = eng.as_ref().and_then(|e| basalt::context_for(e, m));
                let avail = if is_http {
                    true
                } else {
                    eng.as_ref()
                        .is_some_and(|e| e["available"].as_bool() == Some(true) && supported)
                };
                m["source"] = json!(if is_http {
                    "http"
                } else if src.is_empty() {
                    "unknown"
                } else {
                    src.as_str()
                });
                let path_missing = (src == "file" || src == "dir")
                    && !s(m, "path").is_empty()
                    && !Path::new(s(m, "path")).exists();
                m["pathMissing"] = json!(path_missing);
                m["engineIds"] = json!(m["engineIds"].as_array().cloned().unwrap_or_default());
                let knd = s(m, "kind").to_string();
                m["engine"] = json!(match &eng {
                    Some(e) => s(e, "name").to_string(),
                    None if is_http => "OpenAI 兼容 · 外部服务".into(),
                    None if knd == "unknown" => "未配置引擎".into(),
                    None if src == "file" => "未选择引擎".into(),
                    None if src == "dir" => "未选择语音引擎".into(),
                    None => "未配置引擎".into(),
                });
                m["stateless"] = json!(eng.as_ref().is_some_and(runtime::is_stateless_engine));
                m["engineAvailable"] = json!(avail);
                m["engineNote"] = json!(if is_http {
                    "由外部程序启动和管理，ModuHelm 只连接，不加载或卸载权重。".to_string()
                } else if s(m, "kind") == "unknown" {
                    "模型格式或用途未知，需要合适的引擎或适配器；不会当作对话模型使用。".to_string()
                } else if path_missing {
                    format!(
                        "模型路径不存在：{}。请重新选择文件或目录后保存。",
                        s(m, "path")
                    )
                } else if let Some(e) = &eng {
                    if !supported {
                        format!(
                            "引擎「{}」的适配器「{}」尚未支持，请更换兼容引擎",
                            s(e, "name"),
                            s(e, "adapter")
                        )
                    } else if !avail {
                        format!("引擎「{}」当前不可用，请检查路径或重新选择", s(e, "name"))
                    } else {
                        String::new()
                    }
                } else {
                    "尚未选择可用引擎：请在模型坞编辑模型信息选择引擎，或到设置添加引擎。"
                        .to_string()
                });
                if let Ok(info) = fs::metadata(s(m, "path")) {
                    if info.is_file() {
                        m["sizeMiB"] = json!(info.len() / 1048576);
                    }
                }
                m["metadata"] = a.get("metadata", s(m, "id"))?;
                models::describe(m);
                m["lastUsed"] = a.get("recent", s(m, "id"))?["at"].clone();
                let up;
                let probe = &probes[mi];
                if m["cloud"] == true {
                    m["engine"] = json!(format!("云端 · {}", s(m, "provider")));
                    m["statusLabel"] = json!("云端 · 已配置");
                    m["serviceStatus"] = json!("configured");
                    m["serviceDetail"] = json!("发送时连接云端 API");
                    m["external"] = json!(true);
                    up = false;
                } else if is_http {
                    m["serviceStatus"] = probe["status"].clone();
                    m["serviceDetail"] = probe["detail"].clone();
                    m["remoteListed"] = json!(probe["status"] == "match");
                    m["loadedKnown"] = json!(false);
                    m["external"] = json!(true);
                    m["statusLabel"] = json!(engines::remote_status_label(s(&probe, "status")));
                    up = probe["status"] == "match";
                } else {
                    up = probe["online"].as_bool().unwrap_or(false);
                }
                recommend(m, &g, &c);
                m["online"] = json!(up);
                if m["kind"] == "chat" {
                    let mut children = a.children.lock().await;
                    let id = s(m, "id").to_owned();
                    if children
                        .get_mut(&id)
                        .is_some_and(|p| p.child.try_wait().ok().flatten().is_some())
                    {
                        children.remove(&id);
                    }
                    m["managed"] = json!(!is_http && children.contains_key(&id));
                    m["activeOptions"] = json!(if is_http {
                        Value::Null
                    } else {
                        children
                            .get(&id)
                            .map(|p| p.options.clone())
                            .unwrap_or(Value::Null)
                    });
                    m["apiBusy"] = json!(a.scheduler.in_use(&id));
                    if let Some(configured) = basalt_ctx {
                        m["basaltContext"] = json!(configured);
                        m["basaltContextSource"] = json!("basalt_config.json max-context");
                    }
                    drop(children);
                    context::window(&a, m, None);
                } else if matches!(s(m, "kind"), "tts" | "asr") {
                    let vs = voice::model_state(&a, m);
                    m["online"] = vs["online"].clone();
                    m["managed"] = vs["managed"].clone();
                    m["batch"] = json!(vs["mode"] == "batch");
                    m["voice"] = vs;
                    let task = jobs.iter().find(|j| {
                        j["input"]["model"] == m["id"]
                            && j["state"] == "running"
                            && matches!(s(&j["input"], "kind"), "synth" | "design" | "asr")
                    });
                    let stage = task
                        .and_then(|j| j["progress"]["stage"].as_str())
                        .map(str::to_string)
                        .unwrap_or_else(|| s(&m["voice"], "state").to_string());
                    m["stage"] = json!(stage);
                } else {
                    m["batch"] = json!(true);
                    m["online"] = json!(false);
                    m["stage"] = json!(Value::Null);
                }
            }
            let mut candidates = engines::discover(&a);
            for cnd in candidates.iter_mut() {
                let exe = s(cnd, "exe").to_string();
                let path = s(cnd, "path").to_string();
                let py = s(cnd, "python").to_string();
                cnd["registered"] = json!(engines.iter().any(|e| s(e, "adapter")
                    == s(cnd, "adapter")
                    && ((!exe.is_empty() && s(e, "exe") == exe)
                        || (exe.is_empty()
                            && !path.is_empty()
                            && s(e, "path") == path
                            && (s(e, "python").is_empty()
                                || py.is_empty()
                                || s(e, "python") == py)))));
            }
            let server_available = engines
                .iter()
                .any(|e| s(e, "adapter") == "llama.cpp" && e["available"] == true);
            let workspace_default = a.root.join("workspace");
            let _ = std::fs::create_dir_all(&workspace_default);
            let pending = a.pending_jobs.lock().unwrap().len();
            json!({"pendingJobWrites":pending,"safeMode":a.plugins.safe,"elevationGuard":platform::sandbox::elevation_guard(),"models":models,"engines":engines,"engineCandidates":candidates,"serverAvailable":server_available,"localServers":lm_backends(),"gpu":g,"system":a.system.lock().unwrap().clone(),"config":c,"voices":a.voices()?,"adapters":runtime::adapters(&a).unwrap_or_default(),"context":a.get("settings","context").unwrap_or(Value::Null),"root":a.root,"workspaceDefault":workspace_default.to_string_lossy(),"version":env!("CARGO_PKG_VERSION")})
        }
        (["api", "sessions", "search"], true) => {
            search::query(&a, &req, req["workspace"].as_str())?
        }
        (["api", "conversations"], _) => conversations::handle(&a, &req, post, uri.query()).await?,
        (["api", "local-file"], true) => {
            let app = a.clone();
            tokio::task::spawn_blocking(move || platform::files::action(&app, &req)).await??
        }
        (["api", "attachments"], true) => {
            let app = a.clone();
            tokio::task::spawn_blocking(move || platform::files::attachments(&app, &req)).await??
        }
        (["api", "images"], true) => {
            let app = a.clone();
            let input = req.clone();
            tokio::task::spawn_blocking(move || images::api(&app, &input)).await??
        }
        (["api", "providers"], _) => cloud::handle(&a, post, &req).await?,
        (["api", "context", "versions"], false) => {
            let session = uri
                .query()
                .and_then(|q| q.strip_prefix("session="))
                .unwrap_or("");
            json!({"versions":context::versions(&a, session, false)?,"policy":a.get("settings","context").unwrap_or(Value::Null)})
        }
        (["api", "context", "policy"], false) => {
            let q = uri.query().unwrap_or("");
            let session = q
                .split('&')
                .find_map(|kv| kv.strip_prefix("session="))
                .unwrap_or("");
            let model_id = q
                .split('&')
                .find_map(|kv| kv.strip_prefix("model="))
                .unwrap_or("");
            let model = if model_id.is_empty() {
                Value::Null
            } else {
                a.model(model_id).unwrap_or(Value::Null)
            };
            json!({"policy": context::resolve_policy(&a, session, &model)})
        }
        (["api", "context", "versions"], true) => context::version_action(&a, &req)?,
        (["api", "context", "summarize"], true) => context::summarize(&a, &req).await?,
        (["api", "context", "policy"], true) => context::set_policy(&a, &req)?,
        (["api", "context", "engine"], true) => {
            let _op = a.operations.lock().await;
            context_engine::action(&a, &req)?
        }
        (["api", "context", "folds"], true) => folds::action(&a, &req)?,
        (["api", "context", "plan"], true) => {
            let mut r = if req["request"].is_object() {
                req["request"].clone()
            } else {
                req.clone()
            };
            let _ = engines::configure(&a, &mut r)?;
            r["contextPreview"] = json!(true);
            let plan = context::prepare(&a, &mut r);
            plan
        }
        (["api", "sdk"], false) => {
            json!({"schemaVersion":"1.0","appVersion":env!("CARGO_PKG_VERSION"),"start":"SDK/START-HERE.md","schema":"/api/sdk/schema.json","examples":["SDK/examples/inspect.cjs"]})
        }
        (["api", "sdk", "schema.json"], false) => {
            serde_json::from_str::<Value>(include_str!("../SDK/schema/agent-api.v1.json"))?
        }
        (["api", "instances"], false) => json!({"instances":runtime::list(&a).await?}),
        (["api", "instances"], true) => runtime::action(&a, &req).await?,
        (["api", "params", "schema"], false) => params::with_declared(&a, params::schema()),
        (["api", "params", "resolve"], true) => params::scoped(&a, &req)?,
        (["api", "params", "validate"], true) => params::validate(
            &params::with_declared(&a, params::schema()),
            if req.get("values").is_some() {
                &req["values"]
            } else {
                &req
            },
        ),
        (["api", "adapters"], false) => json!({"adapters":runtime::adapters(&a)?}),
        (["api", "adapters"], true) => {
            let _op = a.operations.lock().await;
            runtime::adapter_action(&a, &req)?
        }
        (["api", "capabilities"], false) => platform::discovery(&a),
        (["api", "hardware"], false) => {
            json!({"gpu":a.gpu.lock().unwrap().clone(),"system":a.system.lock().unwrap().clone()})
        }
        (["api", "timeline"], false) => a.get("desktop", "timeline")?,
        (["api", "timeline"], true) => desktop::timeline(&a, &req)?,
        (["api", "metadata"], true) => desktop::metadata(&a, &req)?,
        (["api", "notify"], true) => {
            platform::notifications::validate_notification(&req)?;
            if !platform::has_window() {
                return proxy_window(&a, &json!({"action":"nativeNotification","payload":req}))
                    .await;
            }
            platform::notifications::notify(&a.base, &req).await?
        }
        (["api", "window"], true) => {
            let act = s(&req, "action");
            if act == "detach" {
                if !manager {
                    return Ok(error(
                        StatusCode::FORBIDDEN,
                        "MANAGEMENT_REQUIRED",
                        "需要本机管理权限".into(),
                    ));
                }
                ensure!(!platform::has_window(), "仅可关闭独立附着的桌面");
                let response = proxy_window(&a, &req).await?;
                if response.status().is_success() {
                    workbench::disconnect(&a);
                }
                return Ok(response);
            }
            ensure!(act != "nativeNotification", "请使用通知接口");
            if act == "setTheme" {
                let theme = s(&req, "themeId");
                let bg = viewer::parse_bg_rgb(&req["bg"]);
                let rgb = viewer::save_theme_surface(&a.root, theme, bg)?;
                if !platform::has_window() && viewer::display_pid(&a).is_some() {
                    let _ = proxy_window(&a, &req).await;
                }
                return Ok(js(
                    json!({"ok":true,"themeId":theme,"bg":[rgb[0],rgb[1],rgb[2]]}),
                ));
            }
            if act == "geometry" {
                let key = s(&req, "key");
                if req["op"] == "save" {
                    ensure!(!key.is_empty(), "缺少几何键 key");
                    let geo: viewer::WindowGeometry =
                        serde_json::from_value(req["geometry"].clone())?;
                    viewer::save_geometry_entry(&a.root, key, geo.clone())?;
                    return Ok(js(json!({"ok":true,"key":key,"geometry":geo})));
                }
                if req["op"] == "resolve" {
                    let geo: viewer::WindowGeometry =
                        serde_json::from_value(req["geometry"].clone())?;
                    let monitors: Vec<viewer::MonitorWorkArea> = req["monitors"]
                        .as_array()
                        .context("需要 monitors 数组")?
                        .iter()
                        .map(|m| {
                            Ok(viewer::MonitorWorkArea {
                                name: s(m, "name").to_owned(),
                                x: m["x"].as_i64().context("x")? as i32,
                                y: m["y"].as_i64().context("y")? as i32,
                                width: m["width"].as_u64().context("width")? as u32,
                                height: m["height"].as_u64().context("height")? as u32,
                                scale: m["scale"].as_f64().unwrap_or(1.0),
                            })
                        })
                        .collect::<Result<_>>()?;
                    let fallback = req["fallbackMonitor"].as_str();
                    let min_w = req["minWidthDip"].as_f64().unwrap_or(360.0);
                    let min_h = req["minHeightDip"].as_f64().unwrap_or(260.0);
                    let placed =
                        viewer::resolve_dip_geometry(&geo, &monitors, fallback, (min_w, min_h))
                            .context("没有可用显示器")?;
                    return Ok(js(json!({
                        "monitor": placed.monitor,
                        "xPx": placed.x_px,
                        "yPx": placed.y_px,
                        "widthPx": placed.width_px,
                        "heightPx": placed.height_px,
                        "maximized": placed.maximized,
                        "alwaysOnTop": placed.always_on_top,
                        "migrated": placed.migrated
                    })));
                }
                return Ok(js(json!({"geometry":viewer::load_geometry_map(&a.root)})));
            }
            if act == "childClosed" {
                let label = s(&req, "label");
                let panel = s(&req, "panel");
                let kind = s(&req, "kind");
                ensure!(viewer::is_child_label(label), "子窗口 ID 无效");
                viewer::validate_child_panel(panel)?;
                viewer::validate_child_kind(kind)?;
                a.events.emit(
                    "window.closed",
                    "window",
                    &Value::Null,
                    &Value::Null,
                    json!({"label": label, "panel": panel, "kind": kind}),
                );
                return Ok(js(json!({"ok": true})));
            }
            if act == "openChild" {
                let panel = if !s(&req, "panel").is_empty() {
                    s(&req, "panel")
                } else {
                    s(&req, "child")
                };
                let kind = s(&req, "kind");
                viewer::validate_child_panel(panel)?;
                viewer::validate_child_kind(kind)?;
                if req["dryRun"] == true {
                    let label = viewer::child_label(panel);
                    let url = viewer::child_url(&a.base, "TOKEN", panel, &label, kind, None);
                    return Ok(js(
                        json!({"ok":true,"panel":panel,"kind":kind,"label":label,"url":url,"maxChildren":viewer::MAX_CHILD_WINDOWS}),
                    ));
                }
            }
            if platform::has_window() {
                window_action(&Viewer::local(&a), &req)?
            } else {
                return proxy_window(&a, &req).await;
            }
        }
        (["api", "settings"], true) => {
            let _op = a.operations.lock().await;
            let mut c = a.config();
            for key in ["reserve", "policy"] {
                if req.get(key).is_some() {
                    c[key] = req[key].clone();
                }
            }
            ensure!(
                matches!(s(&c, "policy"), "ask" | "queue" | "force"),
                "无效的策略"
            );
            if req.get("voicePolicy").is_some() {
                ensure!(
                    matches!(s(&req, "voicePolicy"), "auto" | "always" | "idle" | "task"),
                    "无效的语音驻留策略"
                );
                c["voicePolicy"] = req["voicePolicy"].clone();
            }
            if req.get("voiceIdleMinutes").is_some() {
                let n = req["voiceIdleMinutes"]
                    .as_f64()
                    .context("语音空闲时间必须是数字")?;
                ensure!(
                    (0.0..=1440.0).contains(&n),
                    "语音空闲时间范围 0 到 1440 分钟"
                );
                c["voiceIdleMinutes"] = json!(n);
            }
            if req.get("voiceTimeoutSeconds").is_some() {
                let n = req["voiceTimeoutSeconds"]
                    .as_f64()
                    .context("语音超时必须是数字")?;
                ensure!(
                    (0.05..=voice::MAX_TIMEOUT_SECS).contains(&n),
                    "语音超时范围 0.05 到 {} 秒",
                    voice::MAX_TIMEOUT_SECS
                );
                c["voiceTimeoutSeconds"] = json!(n);
            }
            if req.get("themeId").is_some() || req.get("themeBg").is_some() {
                let theme = req["themeId"].as_str().unwrap_or_else(|| s(&c, "themeId"));
                let bg = viewer::parse_bg_rgb(&req["themeBg"]);
                let rgb = viewer::save_theme_surface(&a.root, theme, bg)?;
                c["themeId"] = json!(theme);
                c["themeBg"] = json!([rgb[0], rgb[1], rgb[2]]);
            }
            a.save("settings", &c)?;
            c
        }
        (["api", "models"], true) => {
            let _op = a.operations.lock().await;
            let ext_key = req["externalKey"]
                .as_str()
                .map(str::trim)
                .filter(|x| !x.is_empty())
                .map(str::to_string);
            let updating = req["id"]
                .as_str()
                .filter(|x| !x.is_empty())
                .map(str::to_string)
                .or_else(|| {
                    ext_key.as_ref().and_then(|key| {
                        a.models().ok()?.into_iter().find_map(|m| {
                            (s(&m, "externalKey") == key.as_str()).then(|| s(&m, "id").to_string())
                        })
                    })
                });
            let mut model = if let Some(id) = updating.clone() {
                let m = a.model(&id)?;
                ensure!(m["cloud"] != true, "请在设置中管理云端模型");
                m
            } else {
                let name = s(&req, "name").trim().to_string();
                ensure!(!name.is_empty(), "请填写模型名称");
                let order = a.models()?.len() as u64;
                let mut m = json!({"id":uid(),"name":name,"origin":"manual","custom":true,"createdAt":now(),"order":order,"caps":[]});
                let has_path = req["path"].as_str().is_some_and(|p| !p.trim().is_empty());
                let has_base = req["base"].as_str().is_some_and(|p| !p.trim().is_empty());
                if has_path {
                    let file = req["path"]
                        .as_str()
                        .unwrap()
                        .trim()
                        .trim_matches('"')
                        .to_string();
                    let p = Path::new(&file);
                    ensure!(p.exists(), "路径不存在：{file}");
                    models::check_private(&a, p)?;
                    let is_dir = p.is_dir();
                    let ext = p
                        .extension()
                        .and_then(|x| x.to_str())
                        .unwrap_or("")
                        .to_lowercase();
                    let mut kind = if is_dir || ext != "gguf" {
                        s(&req, "kind").trim().to_string()
                    } else {
                        "chat".into()
                    };
                    if kind.is_empty() {
                        if let Some(eid) = req["engineId"].as_str().filter(|x| !x.is_empty()) {
                            if let Ok(e) = a.engine(eid) {
                                kind = engines::adapter_kind(s(&e, "adapter")).to_string();
                            }
                        }
                    }
                    if kind.is_empty() {
                        kind = "unknown".into();
                    }
                    ensure!(
                        matches!(kind.as_str(), "chat" | "tts" | "asr" | "unknown"),
                        "无效的模型用途"
                    );
                    m["source"] = json!(if is_dir { "dir" } else { "file" });
                    m["path"] = json!(file);
                    m["kind"] = json!(kind);
                    if is_dir {
                        m["manifest"] = match models::manifest(p) {
                            Ok(v) => v,
                            Err(e) => json!({"error": access::redact(&format!("{e:#}"))}),
                        };
                    }
                    m["format"] = json!(if is_dir {
                        "目录".to_string()
                    } else if ext.is_empty() {
                        "unknown".into()
                    } else {
                        ext.to_uppercase()
                    });
                    if ext == "gguf" && !is_dir {
                        let list = a.models()?;
                        let port = (18101u16..19000)
                            .find(|p| {
                                !list.iter().any(|m| m["port"] == *p)
                                    && loopback_port_free(*p as u64)
                            })
                            .context("模型端口已满")?;
                        m["port"] = json!(port);
                        m["base"] = json!(format!("http://127.0.0.1:{port}/v1"));
                        let size = p.metadata().map(|x| x.len() / 1048576).unwrap_or(0);
                        m["need"] = json!(size + 1024);
                        // GGUF registration alone does not establish a running window.
                    }
                    m["caps"] = json!(match kind.as_str() {
                        "chat" => vec!["对话"],
                        "tts" => vec!["配音", "音色设计"],
                        "asr" => vec!["转写", "字幕"],
                        _ => vec![],
                    });
                    if is_dir
                        && matches!(kind.as_str(), "tts" | "asr")
                        && m["need"].as_u64().unwrap_or(0) == 0
                    {
                        let adapter = req["engineId"]
                            .as_str()
                            .and_then(|eid| a.engine(eid).ok())
                            .map(|e| s(&e, "adapter").to_string())
                            .unwrap_or_default();
                        let (need, basis) = match (kind.as_str(), adapter.as_str()) {
                            ("tts", "voxcpm") => (
                                5650,
                                "旧版 VoxCPM2 实测口径的保守估算，可在模型 need 字段覆盖",
                            ),
                            ("tts", _) => (
                                4250,
                                "旧版 Qwen3-TTS 实测口径的保守估算，可在模型 need 字段覆盖",
                            ),
                            ("asr", _) => (
                                4608,
                                "旧版 Qwen3-ASR 实测口径的保守估算，可在模型 need 字段覆盖",
                            ),
                            _ => (0, "未知"),
                        };
                        if need > 0 {
                            m["need"] = json!(need);
                            m["needSource"] = json!("estimated");
                            m["needBasis"] = json!(basis);
                        }
                    }
                } else if has_base {
                    let base = s(&req, "base").trim().trim_end_matches('/').to_string();
                    let url = reqwest::Url::parse(&base)?;
                    ensure!(
                        url.scheme() == "http"
                            && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
                            && url.port_or_known_default()
                                != reqwest::Url::parse(&a.base)?.port_or_known_default()
                            && url.path().ends_with("/v1")
                            && !s(&req, "remote").is_empty(),
                        "填写本机 http://127.0.0.1:端口/v1 和模型 ID"
                    );
                    m["source"] = json!("http");
                    m["kind"] = json!("chat");
                    m["format"] = json!("http");
                    m["base"] = json!(base);
                    m["remote"] = req["remote"].clone();
                    m["caps"] = json!(["对话"]);
                    m["need"] = json!(0);
                } else {
                    bail!(
                        "请填写存在的 GGUF/模型目录路径，或本机 http://127.0.0.1:端口/v1 与模型 ID"
                    );
                }
                m
            };
            if updating.is_some() {
                if ["engineId", "engineIds", "path", "need", "ctx", "layers"]
                    .iter()
                    .any(|k| req.get(*k).is_some())
                {
                    let mid = s(&model, "id").to_string();
                    ensure!(
                        !model_busy(&a, &mid)? && !a.children.lock().await.contains_key(&mid),
                        "该模型仍有运行中任务、常驻语音进程或加载中的实例，请先停止任务并卸载后再修改运行配置"
                    );
                }
                if let Some(name) = req["name"].as_str() {
                    let name = name.trim();
                    ensure!(!name.is_empty(), "请填写模型名称");
                    model["name"] = json!(name);
                }
                if let Some(path) = req["path"].as_str() {
                    let path = path.trim().trim_matches('"');
                    ensure!(Path::new(path).exists(), "路径不存在：{path}");
                    models::check_private(&a, Path::new(path))?;
                    model["path"] = json!(path);
                    if Path::new(path).is_dir() {
                        model["source"] = json!("dir");
                        model["manifest"] = match models::manifest(Path::new(path)) {
                            Ok(v) => v,
                            Err(e) => json!({"error": access::redact(&format!("{e:#}"))}),
                        };
                    } else {
                        let ext = Path::new(path)
                            .extension()
                            .and_then(|x| x.to_str())
                            .unwrap_or("")
                            .to_lowercase();
                        model["source"] = json!("file");
                        model["format"] = json!(if ext.is_empty() {
                            "unknown".to_string()
                        } else {
                            ext.to_uppercase()
                        });
                    }
                }
                if req.get("base").is_some() || req.get("remote").is_some() {
                    let base = if req["base"].is_null() {
                        s(&model, "base").to_string()
                    } else {
                        s(&req, "base").trim().trim_end_matches('/').to_string()
                    };
                    let remote = if req["remote"].is_null() {
                        s(&model, "remote").to_string()
                    } else {
                        s(&req, "remote").trim().to_string()
                    };
                    let url = reqwest::Url::parse(&base)?;
                    ensure!(
                        url.scheme() == "http"
                            && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
                            && url.port_or_known_default()
                                != reqwest::Url::parse(&a.base)?.port_or_known_default()
                            && url.path().ends_with("/v1")
                            && !remote.is_empty(),
                        "填写本机 http://127.0.0.1:端口/v1 和模型 ID"
                    );
                    model["base"] = json!(base);
                    model["remote"] = json!(remote);
                }
            }
            if let Some(key) = &ext_key {
                ensure!(
                    a.models()?
                        .iter()
                        .all(|x| s(x, "id") == s(&model, "id")
                            || s(x, "externalKey") != key.as_str()),
                    "externalKey「{key}」已被其他模型使用"
                );
                model["externalKey"] = json!(key);
            }
            if req["parameterDefaults"].is_object() {
                model["parameterDefaults"] = req["parameterDefaults"].clone();
            }
            let source = s(&model, "source").to_string();
            let kind = s(&model, "kind").to_string();
            if let Some(arr) = req["engineIds"].as_array() {
                ensure!(
                    source != "http",
                    "外部 HTTP 服务由外部程序管理，不需要选择引擎"
                );
                let mut ids: Vec<String> = vec![];
                for v in arr {
                    let eid = v.as_str().unwrap_or("");
                    if eid.is_empty() {
                        continue;
                    }
                    let e = a.engine(eid)?;
                    ensure!(
                        engines::adapter_supported(s(&e, "adapter")),
                        "引擎「{}」的适配器尚未支持",
                        s(&e, "name")
                    );
                    let engine_kind = if s(&e, "adapter") == "declarative" {
                        s(&e, "kind")
                    } else {
                        engines::adapter_kind(s(&e, "adapter"))
                    };
                    ensure!(
                        engine_kind == kind,
                        "引擎「{}」适用于 {}，与模型用途 {} 不匹配",
                        s(&e, "name"),
                        engine_kind,
                        kind
                    );
                    if !ids.contains(&eid.to_string()) {
                        ids.push(eid.to_string());
                    }
                }
                model["engineIds"] = json!(ids);
            }
            if req.get("engineId").is_some() {
                let eid = s(&req, "engineId").to_string();
                if eid.is_empty() {
                    model["engineId"] = json!("");
                } else {
                    ensure!(
                        source != "http",
                        "外部 HTTP 服务由外部程序管理，不需要选择引擎"
                    );
                    let e = a.engine(&eid)?;
                    ensure!(
                        engines::adapter_supported(s(&e, "adapter")),
                        "引擎「{}」的适配器尚未支持",
                        s(&e, "name")
                    );
                    let ek = if s(&e, "adapter") == "declarative" {
                        s(&e, "kind")
                    } else {
                        engines::adapter_kind(s(&e, "adapter"))
                    };
                    ensure!(
                        ek == kind,
                        "引擎「{}」适用于 {}，与模型用途 {} 不匹配",
                        s(&e, "name"),
                        ek,
                        kind
                    );
                    if s(&model, "engineId") != eid {
                        ensure!(
                            e["available"] == true,
                            "引擎「{}」当前不可用，请检查路径后重试",
                            s(&e, "name")
                        );
                    }
                    model["engineId"] = json!(eid);
                    let mut ids: Vec<String> = model["engineIds"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect();
                    if !ids.contains(&eid) {
                        ids.push(eid.clone());
                    }
                    model["engineIds"] = json!(ids);
                }
            }
            if let Some(v) = req.get("voicePolicy") {
                let value = v.as_str().context("voicePolicy 必须是字符串")?;
                ensure!(
                    matches!(value, "inherit" | "auto" | "always" | "idle" | "task"),
                    "无效的逐模型语音驻留策略"
                );
                if value == "inherit" {
                    if let Some(obj) = model.as_object_mut() {
                        obj.remove("voicePolicy");
                    }
                } else {
                    model["voicePolicy"] = json!(value);
                }
            }
            if let Some(v) = req.get("locked") {
                ensure!(v.is_boolean(), "locked 必须是布尔值");
                model["locked"] = v.clone();
            }
            if let Some(v) = req.get("need") {
                ensure!(v.is_u64(), "need 必须是非负整数（MiB）");
                model["need"] = v.clone();
            }
            if let Some(revision) = req.get("revision") {
                ensure!(
                    revision
                        .as_str()
                        .is_some_and(|v| !v.trim().is_empty() && v.len() <= 256),
                    "revision 必须是非空字符串"
                );
                model["revision"] = revision.clone();
            }
            ensure_model_port(&a, &mut model)?;
            model["updatedAt"] = json!(now());
            a.save("models", &model)?;
            if let Ok(cp) = Path::new(s(&model, "path")).canonicalize() {
                let _ = a.remove("ignored", &format!("model:{}", models::clean_path(&cp)));
            }
            model
        }
        (["api", "models", "order"], true) => {
            let _op = a.operations.lock().await;
            let ids = req["ids"].as_array().context("请提供模型 ID 列表 ids")?;
            let mut ordered = Vec::new();
            for (i, id) in ids.iter().enumerate() {
                let mut m = a.model(s(&json!({"id":id}), "id"))?;
                m["order"] = json!(i as u64);
                ordered.push(m);
            }
            a.save_records(&ordered.iter().map(|v| ("models", v)).collect::<Vec<_>>())?;
            json!({"ok":true,"models":a.models()?})
        }
        (["api", "engines", "probe"], true) => runtime::probe_engine(&a, s(&req, "id"))?,
        (["api", "engines"], false) => {
            let engines = a.engines()?;
            let mut candidates = engines::discover(&a);
            for cnd in candidates.iter_mut() {
                let exe = s(cnd, "exe").to_string();
                let path = s(cnd, "path").to_string();
                cnd["registered"] = json!(engines.iter().any(|e| s(e, "adapter")
                    == s(cnd, "adapter")
                    && ((!exe.is_empty() && s(e, "exe") == exe)
                        || (exe.is_empty()
                            && !path.is_empty()
                            && s(e, "path") == path
                            && (s(e, "python").is_empty()
                                || s(e, "python") == s(cnd, "python"))))));
            }
            json!({"engines":engines,"candidates":candidates})
        }
        (["api", "engines"], true) => {
            let _op = a.operations.lock().await;
            let name = s(&req, "name").trim().to_string();
            ensure!(!name.is_empty(), "请填写引擎名称");
            let adapter = s(&req, "adapter").trim().to_string();
            ensure!(!adapter.is_empty(), "请选择适配器类型");
            let mut e = if let Some(id) = req["id"].as_str().filter(|x| !x.is_empty()) {
                a.engine(id)?
            } else {
                let list = a.engines()?;
                json!({"id":format!("e_{}",uid()),"order":list.len() as u64,"origin":"manual","createdAt":now()})
            };
            e["name"] = json!(name);
            e["adapter"] = json!(adapter);
            e["kind"] = json!(engines::adapter_kind(&adapter));
            for k in ["exe", "path", "python", "notes"] {
                if req.get(k).is_some() {
                    e[k] = req[k].clone();
                }
            }
            if s(&e, "exe").is_empty() && !s(&e, "path").is_empty() && adapter == "llama.cpp" {
                let p = Path::new(s(&e, "path"));
                if p.is_file() {
                    e["exe"] = json!(p.to_string_lossy().to_string());
                }
            }
            if s(&e, "path").is_empty() && adapter == "llama.cpp" && !s(&e, "exe").is_empty() {
                if let Some(p) = Path::new(s(&e, "exe")).parent() {
                    e["path"] = json!(p.to_string_lossy().to_string());
                }
            }
            if adapter == "declarative" {
                let mf = req["manifest"]
                    .as_object()
                    .context("声明式引擎需要 manifest")?;
                let mv = Value::Object(mf.clone());
                runtime::validate_manifest(&mv)?;
                e["manifest"] = mv.clone();
                e["kind"] = json!(if s(&mv, "kind") == "multimodal" {
                    "chat"
                } else {
                    s(&mv, "kind")
                });
                e["hosting"] = json!(if s(&mv, "hosting").is_empty() {
                    "partial"
                } else {
                    s(&mv, "hosting")
                });
                let sig = runtime::probe_signature(&e);
                let mut p = runtime::light_probe(&e);
                p["signature"] = json!(sig);
                p["stale"] = json!(false);
                e["probe"] = p;
            } else if req.get("hosting").is_some() {
                e["hosting"] = req["hosting"].clone();
            }
            e["updatedAt"] = json!(now());
            a.save("engines", &e)?;
            // Explicitly (re-)registering an engine clears a previous "forget" ignore
            // so discovery may show it again as registered.
            if let Ok(ignored) = a.list("ignored") {
                for ig in ignored.iter().filter(|v| s(v, "kind") == "engine") {
                    if engines::discover_all(&a)
                        .iter()
                        .any(|c| s(c, "key") == s(ig, "id") && engines::signature_match(c, &e))
                    {
                        let _ = a.remove("ignored", s(ig, "id"));
                    }
                }
            }
            json!({"engine":e,"available":engines::engine_ok(&e),"supported":engines::adapter_supported(s(&e,"adapter"))})
        }
        (["api", "engines", "forget"], true) => {
            let _op = a.operations.lock().await;
            let id = s(&req, "id");
            let old_engine = a.engine(id)?;
            let existing = a.models()?;
            let mut cleared = 0;
            let mut spare = 0;
            // Validate everything before touching the model records or the ignore list.
            for m in &existing {
                let uses_spare = m["engineIds"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|x| x.as_str() == Some(id));
                if s(m, "engineId") == id {
                    let mid = s(m, "id");
                    let child_busy = a.children.lock().await.contains_key(mid);
                    ensure!(
                        !model_busy(&a, mid)? && !child_busy,
                        "模型「{}」仍有任务、常驻进程或加载中的实例正在使用此引擎，请先停止任务并卸载模型",
                        s(m, "name")
                    );
                } else if uses_spare {
                    spare += 1;
                }
            }
            ensure!(
                !voice_engine_in_use(&a, id),
                "仍有语音常驻进程正在使用此引擎，请先卸载相关模型"
            );
            let mut changed = vec![];
            for mut m in existing {
                let primary = s(&m, "engineId") == id;
                if primary {
                    m["engineId"] = json!("");
                    cleared += 1;
                }
                let rest: Vec<Value> = m["engineIds"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|x| x.as_str() != Some(id))
                    .cloned()
                    .collect();
                if primary || rest.len() != m["engineIds"].as_array().map(|x| x.len()).unwrap_or(0)
                {
                    m["engineIds"] = json!(rest);
                    m["updatedAt"] = json!(now());
                    changed.push(m);
                }
            }
            let remaining = a.engines()?;
            let mut ignores = vec![];
            for c in engines::discover_all(&a) {
                if engines::signature_match(&c, &old_engine)
                    && !remaining
                        .iter()
                        .any(|e| s(e, "id") != id && engines::signature_match(&c, e))
                {
                    ignores.push(json!({"id":s(&c,"key"),"kind":"engine","at":now()}));
                }
            }
            let rows = changed
                .iter()
                .map(|v| ("models", v))
                .chain(ignores.iter().map(|v| ("ignored", v)))
                .collect::<Vec<_>>();
            a.change_records(&rows, &[("engines", id)])?;
            json!({"ok":true,"modelsCleared":cleared,"spareReferencesCleared":spare})
        }
        (["api", "engines", "discover"], true) => json!({"candidates":engines::discover(&a)}),
        (["api", "reveal"], true) => {
            let m = a.model(s(&req, "id"))?;
            let file = Path::new(s(&m, "path")).canonicalize()?;
            let dir = if file.is_dir() {
                file.as_path()
            } else {
                file.parent().context("未找到模型目录")?
            };
            command("explorer.exe")
                .kill_on_drop(false)
                .arg(dir)
                .spawn()?;
            json!({"ok":true})
        }
        (["api", "models", "recycle"], true) => {
            let _op = a.operations.lock().await;
            models::delete(&a, &req).await?
        }
        (["api", "models", "delete-plan"], true) => {
            let _op = a.operations.lock().await;
            models::delete_plan(&a, s(&req, "id")).await?
        }
        (["api", "models", "delete"], true) => {
            let _op = a.operations.lock().await;
            models::delete(&a, &req).await?
        }
        (["api", "forget"], true) => {
            let _op = a.operations.lock().await;
            let id = s(&req, "id");
            a.model(id)?;
            ensure!(
                !model_busy(&a, id)? && !a.children.lock().await.contains_key(id),
                "请先卸载或等待任务结束"
            );
            let old = a.model(id)?;
            ensure!(old["cloud"] != true, "请在设置中管理云端模型");
            a.remove("models", id)?;
            if let Ok(cp) = Path::new(s(&old, "path")).canonicalize() {
                let _ = a.save("ignored", &json!({"id":format!("model:{}", models::clean_path(&cp)),"kind":"model","path":models::clean_path(&cp),"at":now()}));
            }
            if s(&old, "source") == "http" {
                let _ = a.save("ignored", &json!({"id":format!("http:{}#{}", s(&old,"base"), s(&old,"remote")),"kind":"http","at":now()}));
            }
            json!({"ok":true})
        }
        (["api", "unload"], true) => {
            runtime::unload_model(&a, s(&req, "id")).await?;
            json!({"ok":true})
        }
        (["api", "jobs"], true) => {
            let _op = a.operations.lock().await;
            ensure!(
                req.get("ownerSession").is_none(),
                "ownerSession 仅限内部任务"
            );
            submit(a.clone(), req, None)?
        }
        (["api", "jobs"], false) => {
            // Capture the cursor before reading. A racing write is visible in the snapshot,
            // the replay ring, or both. Events only invalidate state, so duplicates are safe.
            let cursor = a.events.cursor();
            let q = parse_query(uri.query());
            let view = q.get("view").map(String::as_str).unwrap_or("");
            let snapshot = q.get("snapshot").map(String::as_str) == Some("1");
            match view {
                "summary" => {
                    let limit = match q.get("limit") {
                        Some(raw) if !raw.is_empty() => raw
                            .parse::<usize>()
                            .context("limit 必须是正整数")?
                            .clamp(1, 200),
                        _ => 50,
                    };
                    let before = match q.get("before") {
                        Some(raw) if !raw.is_empty() => {
                            Some(raw.parse::<i64>().context("无效分页游标 before")?)
                        }
                        _ => None,
                    };
                    let (jobs, next_cursor, has_more) = a.list_jobs_page(limit, before)?;
                    let summarized: Vec<Value> = jobs.into_iter().map(summarize_job).collect();
                    json!({
                        "instance": a.instance,
                        "cursor": cursor.to_string(),
                        "jobs": summarized,
                        "nextCursor": next_cursor,
                        "hasMore": has_more
                    })
                }
                "active" => {
                    let jobs = a
                        .active_jobs()?
                        .into_iter()
                        .filter(|j| j["binding"].is_null())
                        .collect::<Vec<_>>();
                    if snapshot {
                        json!({"instance":a.instance,"cursor":cursor.to_string(),"jobs":jobs})
                    } else {
                        json!(jobs)
                    }
                }
                "" => {
                    let jobs = a
                        .list("jobs")?
                        .into_iter()
                        .filter(|j| j["binding"].is_null())
                        .map(|mut j| {
                            a.live.overlay_job(&mut j);
                            j
                        })
                        .collect::<Vec<_>>();
                    if snapshot {
                        json!({"instance":a.instance,"cursor":cursor.to_string(),"jobs":jobs})
                    } else {
                        json!(jobs)
                    }
                }
                other => bail!("不支持的视图参数 view={other}"),
            }
        }
        (["api", "jobs", id, "log"], false) => {
            let j = a.get("jobs", id)?;
            ensure!(j.is_object(), "任务不存在");
            let fallback = a.root.join(format!("{id}.log"));
            let p = j["progress"]["log"]
                .as_str()
                .map(PathBuf::from)
                .filter(|p| p.starts_with(&a.root))
                .unwrap_or(fallback);
            let (exists, truncated, tail) = read_log_tail(&p, 16000)?;
            json!({"id":id,"path":p.to_string_lossy(),"exists":exists,"truncated":truncated,"text":tail})
        }
        (["api", "jobs", id], false) => {
            let j = a.get("jobs", id)?;
            ensure!(j.is_object(), "任务不存在");
            j
        }
        (["api", "jobs", id, "cancel"], true) => {
            ensure!(valid(id), "无效 id");
            harness::cancel_job(&a, id).await?;
            json!({"ok":true})
        }
        (["api", "jobs", id, "retry"], true) => {
            let _op = a.operations.lock().await;
            let old = a.get("jobs", id)?;
            ensure!(
                old.is_object()
                    && req
                        .get("expectedAttempt")
                        .is_none_or(|v| v.as_u64() == Some(conversations::attempt(&old)))
                    && req
                        .get("expected")
                        .is_none_or(|v| *v == format!("jobs/{id}")),
                conversations::CHANGED
            );
            let mut r = old["input"].clone();
            for k in [
                "policy",
                "layers",
                "ctx",
                "threads",
                "batch",
                "gpu",
                "reserve",
                "timeout_s",
                "mmap",
                "kv",
                "flash",
                "ubatch",
                "parallel",
                "cacheK",
                "cacheV",
            ] {
                if !req[k].is_null() {
                    r[k] = req[k].clone()
                }
            }
            submit(a.clone(), r, Some(id.to_string()))?
        }
        (["api", "voices", id], false) => {
            let v = a
                .voices()?
                .into_iter()
                .find(|v| s(v, "id") == *id)
                .context("音色不存在")?;
            return file(PathBuf::from(s(&v, "ref_wav"))).await;
        }
        (["api", "files", id, name], false) => {
            ensure!(
                valid(id)
                    && name
                        .bytes()
                        .all(|x| x.is_ascii_alphanumeric() || b".-_".contains(&x))
                    && !name.contains(".."),
                "无效文件名"
            );
            return file(a.jobdir(id).join(name)).await;
        }
        (["api", "folder", id], true) => {
            ensure!(valid(id) && a.jobdir(id).is_dir(), "尚未生成目录");
            command("explorer.exe")
                .kill_on_drop(false)
                .arg(a.jobdir(id))
                .spawn()?;
            json!({"ok":true})
        }
        (["v1", "models"], false) => {
            json!({"object":"list","data":a.models()?.iter().filter(|m|m["kind"]=="chat"&&m["cloud"]!=true).map(|m|json!({"id":m["id"],"object":"model","owned_by":"moduhelm"})).collect::<Vec<_>>()})
        }
        (["v1", "chat", "completions"], true) => {
            let lease = {
                let _op = a.operations.lock().await;
                ensure!(!a.scheduler.closing.load(Ordering::Acquire), "正在退出");
                scheduler::stream(&a, s(&req, "model"))
            };
            let m = a.model(s(&req, "model"))?;
            ensure!(
                m["kind"] == "chat" && online(&a, &m).await,
                "请先通过 load 任务加载模型"
            );
            let r = upstream(&a, &m, req).await?;
            let mut response = Response::builder().status(r.status());
            if let Some(v) = r.headers().get("content-type") {
                response = response.header("content-type", v)
            }
            use futures_util::StreamExt;
            let body = r.bytes_stream().map(move |chunk| {
                let _ = &lease;
                chunk
            });
            return Ok(response.body(Body::from_stream(body))?);
        }
        (["api", "picker"], true) => {
            if viewer::display_pid(&a).is_none() {
                return Ok(viewer::no_display());
            }
            let script = if req["folder"] == true {
                "$d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog($w) -eq 'OK'){[Console]::Write($d.SelectedPath)}"
            } else if req["gguf"] == true {
                "$d=New-Object System.Windows.Forms.OpenFileDialog; $d.Filter='GGUF 模型 (*.gguf)|*.gguf|所有文件 (*.*)|*.*'; if($d.ShowDialog($w) -eq 'OK'){[Console]::Write($d.FileName)}"
            } else if req["multiple"] == true {
                "$d=New-Object System.Windows.Forms.OpenFileDialog; $d.Multiselect=$true; if($d.ShowDialog($w) -eq 'OK'){[Console]::Write(($d.FileNames -join [char]10))}"
            } else {
                "$d=New-Object System.Windows.Forms.OpenFileDialog; if($d.ShowDialog($w) -eq 'OK'){[Console]::Write($d.FileName)}"
            };
            let code=format!("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $w=New-Object System.Windows.Forms.Form; $w.TopMost=$true; {script}");
            let out = command("powershell.exe")
                .args(["-NoProfile", "-STA", "-Command", &code])
                .output()
                .await?;
            ensure!(out.status.success(), "无法打开选择器，请粘贴路径");
            if req["multiple"] == true {
                let paths: Vec<String> = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .collect();
                json!({"paths":paths,"path":paths.first().cloned().unwrap_or_default()})
            } else {
                json!({"path":String::from_utf8_lossy(&out.stdout).trim()})
            }
        }
        (["api", "ready"], true) => {
            if let Some(pid) = viewer::display_pid(&a) {
                a.ui_ready.store(pid, Ordering::Relaxed);
            }
            json!({"ok":true})
        }
        (["api", "status"], false) => {
            let pending = a.pending_jobs.lock().unwrap().len();
            json!({"pendingJobWrites":pending,"safeMode":a.plugins.safe,"elevationGuard":platform::sandbox::elevation_guard(),"instance":a.instance,"ui":viewer::display_pid(&a)==Some(a.ui_ready.load(Ordering::Relaxed)),"revision":a.revision()})
        }
        (["api", "show"], true) => {
            if !platform::has_window()
                && viewer::display_pid(&a).is_none()
                && a.ui_starting.load(Ordering::Acquire)
            {
                let deadline = Instant::now() + Duration::from_millis(2000);
                while !platform::has_window()
                    && viewer::display_pid(&a).is_none()
                    && a.ui_starting.load(Ordering::Acquire)
                {
                    let Some(rem) = deadline.checked_duration_since(Instant::now()) else {
                        break;
                    };
                    if rem.is_zero() {
                        break;
                    }
                    let notified = a.ui_window_notify.notified();
                    let _ =
                        tokio::time::timeout(rem.min(Duration::from_millis(50)), notified).await;
                }
            }
            if platform::has_window() {
                window_action(&Viewer::local(&a), &json!({"action":"activate"}))?;
                json!({"ok":true})
            } else if viewer::display_pid(&a).is_some() {
                return proxy_window(&a, &json!({"action":"activate"})).await;
            } else {
                json!({"ok":false,"status":"no_ui"})
            }
        }
        (["api", "exit", "status"], false) => service::exit_status(&a).await?,
        (["api", "exit"], true) => match service::request_exit(&a, &req).await? {
            service::ExitDecision::Proceeding(v) => v,
            service::ExitDecision::Conflict(status) => {
                return Ok((
                    StatusCode::CONFLICT,
                    js(json!({
                        "error": {
                            "code": "EXIT_STATE_CHANGED",
                            "message": "退出前活动模型或任务状态已变化，请重新确认",
                            "status": status
                        }
                    })),
                )
                    .into_response());
            }
            service::ExitDecision::PersistencePending(status) => {
                return Ok((
                    StatusCode::CONFLICT,
                    js(json!({
                        "error": {
                            "code": "PERSISTENCE_PENDING",
                            "message": "仍有未落盘且未写入恢复日志的任务终态，为避免丢失结果已拒绝安全退出。请检查磁盘空间/权限后重试，或使用强制退出放弃结果。",
                            "status": status
                        }
                    })),
                )
                    .into_response());
            }
        },
        (["api", "harness", ..], post) => {
            harness::handle(&a, &path[2..], post, &req, uri.query()).await?
        }
        _ => {
            return Ok(error(
                StatusCode::NOT_FOUND,
                "NOT_FOUND",
                "找不到接口".into(),
            ))
        }
    };
    Ok(js(out))
}
async fn file(p: PathBuf) -> Result<Response> {
    let mime = match p.extension().and_then(|x| x.to_str()).unwrap_or("") {
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "srt" | "txt" | "log" => "text/plain;charset=utf-8",
        _ => bail!("不支持该文件类型"),
    };
    Ok((
        [("Content-Type", mime), ("Cache-Control", "no-store")],
        tokio::fs::read(p).await?,
    )
        .into_response())
}

#[test]
fn cp1_bearer_post_allowlist() {
    for route in [
        "api/jobs",
        "api/jobs/id/cancel",
        "api/jobs/id/retry",
        "api/show",
        "api/params/resolve",
        "api/params/validate",
        "api/context/plan",
        "v1/chat/completions",
    ] {
        let path = route.split('/').collect::<Vec<_>>();
        assert!(route_methods(&path).is_some_and(|(_, post)| post) && bearer_post(&path));
    }
    for route in [
        "api/jobs/id/retry/extra",
        "api/unknown",
        "api/engines",
        "api/models",
        "api/exit",
        "api/harness/runs",
        "api/ready",
        "api/instances",
        "api/providers",
        "api/adapters",
        "api/settings",
        "api/window",
        "api/attachments",
        "api/unload",
    ] {
        assert!(!bearer_post(&route.split('/').collect::<Vec<_>>()));
    }
}
