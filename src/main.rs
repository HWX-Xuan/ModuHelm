#![cfg_attr(windows, windows_subsystem = "windows")]
mod basalt;
mod catalog;
mod cloud;
mod context;
mod conversations;
mod desktop;
mod engines;
mod harness;
mod images;
mod local;
mod managed;
mod models;
mod native;
mod params;
mod pixels;
mod runtime;
mod scheduler;
mod security;
mod store;
mod voice;
#[cfg(windows)]
mod wsandbox;
use anyhow::{bail, ensure, Context, Result};
use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, Method, StatusCode, Uri},
    response::{Html, IntoResponse, Response},
    Json, Router,
};
use engines::*;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    net::TcpListener,
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc, OnceLock},
    time::{Duration, Instant},
};
use store::*;

fn loopback_port_free(port: u64) -> bool {
    if port == 0 || port > u16::MAX as u64 {
        return false;
    }
    TcpListener::bind(("127.0.0.1", port as u16)).is_ok()
}
use tauri::Manager;

async fn index(uri: Uri) -> impl IntoResponse {
    let page = if uri.path() == "/classic" {
        include_str!("../dist/index.html")
    } else {
        include_str!("../dist/desk.html")
    };
    ([("Content-Security-Policy","default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src blob: 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"),("Referrer-Policy","no-referrer"),("Cache-Control","no-store")],Html(page))
}
fn js(v: Value) -> Response {
    Json(v).into_response()
}
fn error(status: StatusCode, code: &str, msg: String) -> Response {
    (status, Json(json!({"error":{"code":code,"message":msg}}))).into_response()
}
// The lengths of both generated secrets are public. Compare every byte.
fn secret_matches(expected: &str, supplied: &str) -> bool {
    if expected.len() != supplied.len() {
        return false;
    }
    expected
        .bytes()
        .zip(supplied.bytes())
        .fold(0u8, |diff, (a, b)| diff | std::hint::black_box(a ^ b))
        == 0
}

async fn api(
    State(a): State<App>,
    headers: HeaderMap,
    method: Method,
    uri: Uri,
    data: Bytes,
) -> Response {
    if !secret_matches(
        &format!("Bearer {}", a.token),
        headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default(),
    ) || headers.get("origin").is_some_and(|v| v != a.base.as_str())
    {
        return error(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "需要本机令牌".into(),
        );
    }
    let manager = headers
        .get("x-moduhelm-management")
        .and_then(|s| s.to_str().ok())
        .is_some_and(|v| secret_matches(&a.management, v));
    match handle(a, method, uri, data, manager).await {
        Ok(v) => v,
        Err(e) => error(StatusCode::BAD_REQUEST, "INVALID_REQUEST", format!("{e:#}")),
    }
}
fn valid(id: &str) -> bool {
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
            | ["api", "context", "plan"]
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
fn model_busy(a: &App, id: &str) -> Result<bool> {
    Ok(a.scheduler.in_use(id)
        || voice::resident(a, id)
        || a.active_jobs()?
            .iter()
            .any(|j| s(&j["input"], "model") == id))
}
fn voice_engine_in_use(a: &App, engine_id: &str) -> bool {
    let hub = a.voice.lock().unwrap();
    hub.values().any(|s| {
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
fn probe_cache() -> &'static std::sync::Mutex<HashMap<String, (Instant, Value)>> {
    static CACHE: OnceLock<std::sync::Mutex<HashMap<String, (Instant, Value)>>> = OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}
async fn probe_model(a: &App, m: &Value) -> Value {
    let is_http = s(m, "source") == "http" || m.get("remote").is_some();
    if is_http {
        engines::remote_probe(a, m).await
    } else {
        json!({"online": engines::online(a, m).await})
    }
}
fn model_engine(a: &App, m: &Value) -> Option<Value> {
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
fn ensure_model_port(a: &App, m: &mut Value) -> Result<()> {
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
    if post
        && !manager
        && matches!(
            path.as_slice(),
            ["api", "conversations"]
                | ["api", "attachments"]
                | ["api", "local-file"]
                | ["api", "notify"]
                | ["api", "harness", "approvals", _]
                | ["api", "harness", "config"]
                | ["api", "harness", "runs"]
                | [
                    "api",
                    "harness",
                    "runs",
                    _,
                    "resume" | "messages" | "inbox" | "toolsets"
                ]
                | ["api", "harness", "presets", ..]
        )
    {
        return Ok(error(
            StatusCode::FORBIDDEN,
            "MANAGEMENT_REQUIRED",
            "此操作需要桌面端或本机管理客户端授权".into(),
        ));
    }
    if !manager
        && post
        && path == ["api", "providers"]
        && matches!(s(&req, "action"), "open" | "reload")
    {
        return Ok(error(
            StatusCode::FORBIDDEN,
            "MANAGEMENT_REQUIRED",
            "请从桌面设置中操作".into(),
        ));
    }
    let out = match (path.as_slice(), post) {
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
                        "{}|{}|{}|{}|{}|{}",
                        s(m, "id"),
                        s(m, "base"),
                        s(m, "remote"),
                        s(m, "source"),
                        s(m, "engineId"),
                        s(m, "updatedAt")
                    )
                })
                .collect();
            let mut probes: Vec<Value> = vec![Value::Null; models.len()];
            let mut fresh_indices = vec![];
            for (i, m) in models.iter().enumerate() {
                if m["cloud"] == true {
                    continue;
                }
                let is_http_probe = s(m, "source") == "http" || m.get("remote").is_some();
                // External services can change state independently at any moment; always probe
                // them synchronously. Local unreachable ports are the common slow case, so their
                // last result is served immediately and refreshed in the background.
                let hit = if force_probe || is_http_probe {
                    None
                } else {
                    probe_cache()
                        .lock()
                        .unwrap()
                        .get(&keys[i])
                        .map(|(t, v)| (t.elapsed(), v.clone()))
                };
                match hit {
                    Some((age, v)) => {
                        probes[i] = v;
                        if age >= Duration::from_millis(1800) {
                            let a2 = a.clone();
                            let m2 = m.clone();
                            let key = keys[i].clone();
                            tokio::spawn(async move {
                                let p = probe_model(&a2, &m2).await;
                                probe_cache()
                                    .lock()
                                    .unwrap()
                                    .insert(key, (Instant::now(), p));
                            });
                        }
                    }
                    None => fresh_indices.push(i),
                }
            }
            let probes_fresh = futures_util::future::join_all(fresh_indices.iter().map(|&i| {
                let a2 = a.clone();
                let m2 = models[i].clone();
                async move { (i, probe_model(&a2, &m2).await) }
            }))
            .await;
            for (i, p) in probes_fresh {
                probe_cache()
                    .lock()
                    .unwrap()
                    .insert(keys[i].clone(), (Instant::now(), p.clone()));
                probes[i] = p;
            }
            for (mi, m) in models.iter_mut().enumerate() {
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
            json!({"elevationGuard":wsandbox::elevation_guard(),"models":models,"engines":engines,"engineCandidates":candidates,"serverAvailable":server_available,"localServers":lm_backends(),"gpu":g,"system":a.system.lock().unwrap().clone(),"config":c,"voices":a.voices()?,"adapters":runtime::adapters(&a).unwrap_or_default(),"context":a.get("settings","context").unwrap_or(Value::Null),"root":a.root,"workspaceDefault":workspace_default.to_string_lossy(),"version":env!("CARGO_PKG_VERSION")})
        }
        (["api", "conversations"], _) => conversations::api(&a, &req, post)?,
        (["api", "local-file"], true) => {
            let app = a.clone();
            tokio::task::spawn_blocking(move || local::action(&app, &req)).await??
        }
        (["api", "attachments"], true) => {
            let app = a.clone();
            tokio::task::spawn_blocking(move || local::attachments(&app, &req)).await??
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
        (["api", "context", "plan"], true) => {
            let mut r = if req["request"].is_object() {
                req["request"].clone()
            } else {
                req.clone()
            };
            r["contextPreview"] = json!(true);
            context::prepare(&a, &mut r)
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
        (["api", "params", "validate"], true) => params::validate(
            &params::with_declared(&a, params::schema()),
            if req.get("values").is_some() {
                &req["values"]
            } else {
                &req
            },
        ),
        (["api", "adapters"], false) => json!({"adapters":runtime::adapters(&a)?}),
        (["api", "adapters"], true) => runtime::adapter_action(&a, &req)?,
        (["api", "capabilities"], false) => {
            json!({"version":3,"jobs":["chat","benchmark","load","synth","asr","design","reference","audio","timeline"],"policies":["queue","force","ask"],"api":["GET /api/state","GET/POST /api/providers","GET /api/capabilities","GET /api/hardware","GET /api/engines","POST /api/engines","POST /api/engines/forget","POST /api/engines/discover","GET /api/sdk","GET /api/sdk/schema.json","GET/POST /api/context/versions","POST /api/context/policy","POST /api/context/plan","POST /api/context/summarize","GET /api/instances","POST /api/instances","GET /api/params/schema","POST /api/params/validate","GET /api/adapters","POST /api/adapters","GET /api/status","GET /api/timeline","POST /api/timeline","POST /api/metadata","POST /api/window","POST /api/attachments","POST /api/local-file","POST /api/notify","POST /api/settings","POST /api/models","POST /api/models/order","POST /api/models/recycle","POST /api/models/delete-plan","POST /api/models/delete","POST /api/forget","POST /api/reveal","POST /api/unload","GET /api/jobs","POST /api/jobs","GET /api/jobs/{id}","GET /api/jobs/{id}/log","POST /api/jobs/{id}/cancel","POST /api/jobs/{id}/retry","GET /api/voices/{id}","GET /api/files/{id}/{name}","POST /api/folder/{id}","POST /api/picker","POST /api/ready","POST /api/show","POST /api/exit","GET /v1/models","POST /v1/chat/completions"]})
        }
        (["api", "hardware"], false) => {
            json!({"gpu":a.gpu.lock().unwrap().clone(),"system":a.system.lock().unwrap().clone()})
        }
        (["api", "timeline"], false) => a.get("desktop", "timeline")?,
        (["api", "timeline"], true) => desktop::timeline(&a, &req)?,
        (["api", "metadata"], true) => desktop::metadata(&a, &req)?,
        (["api", "notify"], true) => {
            native::validate_notification(&req)?;
            if a.window.lock().unwrap().is_none() {
                return proxy_window(&a, &json!({"action":"nativeNotification","payload":req}))
                    .await;
            }
            native::notify(&a, &req).await?
        }
        (["api", "window"], true) => {
            ensure!(s(&req, "action") != "nativeNotification", "请使用通知接口");
            if a.window.lock().unwrap().is_some() {
                window_action(&a, &req)?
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
                ensure!((0.05..=3600.0).contains(&n), "语音超时范围 0.05 到 3600 秒");
                c["voiceTimeoutSeconds"] = json!(n);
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
                            Err(e) => json!({"error": format!("{e:#}")}),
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
                    model["path"] = json!(path);
                    if Path::new(path).is_dir() {
                        model["source"] = json!("dir");
                        model["manifest"] = match models::manifest(Path::new(path)) {
                            Ok(v) => v,
                            Err(e) => json!({"error": format!("{e:#}")}),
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
            for (i, id) in ids.iter().enumerate() {
                let mut m = a.model(s(&json!({"id":id}), "id"))?;
                m["order"] = json!(i as u64);
                a.save("models", &m)?;
            }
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
                    a.save("models", &m)?;
                }
            }
            a.remove("engines", id)?;
            // Only now record forget ignores, and never shadow another still-registered engine.
            let remaining = a.engines()?;
            for c in engines::discover_all(&a) {
                if engines::signature_match(&c, &old_engine)
                    && !remaining.iter().any(|e| engines::signature_match(&c, e))
                {
                    let _ = a.save(
                        "ignored",
                        &json!({"id":s(&c,"key"),"kind":"engine","at":now()}),
                    );
                }
            }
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
            let _op = a.operations.lock().await;
            let id = s(&req, "id");
            ensure!(
                !a.active_jobs()?
                    .iter()
                    .any(|j| s(&j["input"], "model") == id),
                "仍有任务使用此模型，请先取消或等候完成"
            );
            ensure!(!a.scheduler.in_use(id), "仍有 API 请求正在使用此模型");
            let um = a.model(id)?;
            if matches!(s(&um, "kind"), "tts" | "asr") {
                voice::unload(&a, id).await?;
            } else {
                unload(&a, id).await?;
            }
            json!({"ok":true})
        }
        (["api", "jobs"], true) => {
            let _op = a.operations.lock().await;
            submit(a.clone(), req, None)?
        }
        (["api", "jobs"], false) => json!(a.list("jobs")?),
        (["api", "jobs", id, "log"], false) => {
            let j = a.get("jobs", id)?;
            ensure!(j.is_object(), "任务不存在");
            let fallback = a.root.join(format!("{id}.log"));
            let p = j["progress"]["log"]
                .as_str()
                .map(PathBuf::from)
                .filter(|p| p.starts_with(&a.root))
                .unwrap_or(fallback);
            let text = std::fs::read_to_string(&p).unwrap_or_default();
            let total = text.chars().count();
            let tail: String = if total > 16000 {
                text.chars().skip(total - 16000).collect()
            } else {
                text.clone()
            };
            json!({"id":id,"path":p.to_string_lossy(),"exists":p.exists(),"truncated":total>16000,"text":tail})
        }
        (["api", "jobs", id], false) => {
            let j = a.get("jobs", id)?;
            ensure!(j.is_object(), "任务不存在");
            j
        }
        (["api", "jobs", id, "cancel"], true) => {
            ensure!(valid(id), "无效 id");
            a.save("cancel", &json!({"id":id}))?;
            json!({"ok":true})
        }
        (["api", "jobs", id, "retry"], true) => {
            let _op = a.operations.lock().await;
            let old = a.get("jobs", id)?;
            ensure!(
                matches!(s(&old, "state"), "failed" | "cancelled" | "interrupted"),
                "仅可恢复失败或中断的任务"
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
            let script = if req["folder"] == true {
                "$d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog($w) -eq 'OK'){[Console]::Write($d.SelectedPath)}"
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
            a.ui_ready.store(true, Ordering::Relaxed);
            json!({"ok":true})
        }
        (["api", "status"], false) => {
            json!({"elevationGuard":wsandbox::elevation_guard(),"ui":a.ui_ready.load(Ordering::Relaxed),"revision":a.revision()})
        }
        (["api", "show"], true) => {
            a.show.store(true, Ordering::Relaxed);
            json!({"ok":true})
        }
        (["api", "exit"], true) => {
            ensure!(begin_exit(&a).await, "还有任务执行中，请先等待完成或取消");
            // A viewer attached to this core watches for this intent marker. Without it an
            // intentional Agent shutdown would look like a crash and be restarted forever.
            let _ = fs::write(
                a.root.join("core.exiting"),
                json!({"at": now(), "pid": std::process::id()}).to_string(),
            );
            a.show.store(false, Ordering::Relaxed);
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(250)).await;
                cleanup(&a).await;
                std::process::exit(0);
            });
            json!({"ok":true})
        }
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
async fn begin_exit(a: &App) -> bool {
    let _op = a.operations.lock().await;
    !busy(a) && !a.scheduler.closing.swap(true, Ordering::AcqRel)
}
fn busy(a: &App) -> bool {
    a.scheduler.streaming()
        || a.active_jobs().map_or(true, |jobs| !jobs.is_empty())
        || harness::active(a)
}
async fn cleanup(a: &App) {
    let ids = a.children.lock().await.keys().cloned().collect::<Vec<_>>();
    for id in ids {
        let _ = unload(a, &id).await;
    }
    voice::shutdown_all(a).await;
    let _ = images::clear(a, None);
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
fn reveal_window(w: &tauri::WebviewWindow) {
    let _ = w.show();
    let _ = w.unminimize();
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, IsIconic,
            SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
        };
        if let Ok(h) = w.hwnd() {
            let hwnd = h.0 as windows_sys::Win32::Foundation::HWND;
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            } else {
                ShowWindow(hwnd, SW_SHOW);
            }
            let fg = GetForegroundWindow();
            let fg_tid = if fg.is_null() {
                0
            } else {
                GetWindowThreadProcessId(fg, std::ptr::null_mut())
            };
            let cur = GetCurrentThreadId();
            let attached = fg_tid != 0 && fg_tid != cur && AttachThreadInput(cur, fg_tid, 1) != 0;
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            SetFocus(hwnd);
            if attached {
                AttachThreadInput(cur, fg_tid, 0);
            }
        }
    }
    let _ = w.set_focus();
}
fn show(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        reveal_window(&w);
    }
}
/// Window chrome operations. Runs in the process that owns the Tauri window; when the
/// GUI is attached to a headless core, the core forwards /api/window to this local endpoint.
fn window_action(a: &App, req: &Value) -> Result<Value> {
    let main = a.window.lock().unwrap().clone().context("不在桌面应用中")?;
    let handle = main.app_handle().clone();
    let label = s(&req, "label");
    if s(&req, "action") == "activate" {
        reveal_window(&main);
        return Ok(json!({"ok":true,"pid":std::process::id()}));
    }
    if s(&req, "action") == "state" {
        #[cfg(windows)]
        let foreground = {
            use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
            main.hwnd()
                .map(|h| {
                    let raw = h.0 as windows_sys::Win32::Foundation::HWND;
                    unsafe { GetForegroundWindow() == raw }
                })
                .unwrap_or(false)
        };
        #[cfg(not(windows))]
        let foreground = main.is_focused().unwrap_or(false);
        return Ok(json!({
            "pid":std::process::id(),
            "visible":main.is_visible().unwrap_or(false),
            "focused":main.is_focused().unwrap_or(false),
            "minimized":main.is_minimized().unwrap_or(false),
            "foreground":foreground
        }));
    }
    if s(&req, "action") == "children" {
        let panels = handle
            .webview_windows()
            .into_keys()
            .filter_map(|k| k.strip_prefix("child_").map(|x| x.to_string()))
            .collect::<Vec<_>>();
        return Ok(json!({"panels":panels}));
    }
    if s(&req, "action") == "closeOrphans" {
        for (k, win) in handle.webview_windows() {
            if k.starts_with("child_") {
                let _ = win.close();
            }
        }
        return Ok(json!({"ok":true}));
    }
    if s(&req, "action") == "openChild" {
        let panel = s(&req, "panel");
        ensure!(
            !panel.is_empty()
                && panel.len() < 96
                && panel
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
            "面板 ID 无效"
        );
        let label = format!("child_{panel}");
        if let Some(existing) = handle.get_webview_window(&label) {
            let _ = existing.show();
            let _ = existing.unminimize();
            let _ = existing.set_focus();
            return Ok(json!({"label":label}));
        }
        let url = format!("{}/#{}?child={}&label={}", a.base, a.token, panel, label);
        let origin = a.base.clone();
        let management_origin = origin.clone();
        let bwin = tauri::WebviewWindowBuilder::new(
            &handle,
            &label,
            tauri::WebviewUrl::External(url.parse()?),
        )
        .on_navigation(move |u| u.origin().ascii_serialization() == origin)
        .data_directory(a.root.join("webview"))
        .title("ModuHelm 独立面板")
        .decorations(false)

        .initialization_script("if(window.top===window){window.moduHelmNative=true;window.__mhAdmin=new Promise(resolve=>{window.__mhAuthorize=k=>{delete window.__mhAuthorize;resolve(k)}})}")
        .on_page_load(move |w,event|{if event.event()==tauri::webview::PageLoadEvent::Finished{security::inject(&w,&management_origin)}})
        .inner_size(820., 630.)
        .min_inner_size(360., 260.)
        .build()?;
        native::bridge(&bwin, a.base.clone());
        let _ = bwin.show();
        let _ = bwin.set_focus();
        return Ok(json!({"label":label}));
    }
    if s(&req, "action") == "closeChild" {
        ensure!(
            label.starts_with("child_")
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
            "子窗口 ID 无效"
        );
        if let Some(win) = handle.get_webview_window(&label) {
            let _ = win.close();
        }
        let _ = main.show();
        let _ = main.set_focus();
        return Ok(json!({"ok":true}));
    }
    if s(&req, "action") == "focusChild" {
        ensure!(
            label.starts_with("child_")
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
            "子窗口 ID 无效"
        );
        if let Some(win) = handle.get_webview_window(&label) {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
        return Ok(json!({"ok":true}));
    }
    let w = if label.is_empty() || label == "main" {
        main.clone()
    } else {
        ensure!(
            label.starts_with("child_")
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
            "子窗口 ID 无效"
        );
        handle.get_webview_window(&label).context("子窗口不存在")?
    };
    match s(&req, "action") {
        "min" => w.minimize()?,
        "max" => {
            if w.is_maximized()? {
                w.unmaximize()?
            } else {
                w.maximize()?
            }
        }
        "hide" => w.hide()?,
        "drag" => w.start_dragging()?,
        "top" => w.set_always_on_top(req.get("on").and_then(|v| v.as_bool()).unwrap_or(false))?,
        _ => bail!("未知窗口操作"),
    }
    Ok(json!({"ok":true}))
}

async fn local_window(
    State(st): State<(App, String)>,
    axum::extract::Path(given): axum::extract::Path<String>,
    body: String,
) -> Response {
    if !secret_matches(&st.1, &given) {
        return error(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "无效的窗口控制令牌".into(),
        );
    }
    let req: Value = serde_json::from_str(&body).unwrap_or(json!({}));
    let result = if s(&req, "action") == "nativeNotification" {
        native::notify(&st.0, &req["payload"]).await
    } else {
        window_action(&st.0, &req)
    };
    match result {
        Ok(v) => js(v),
        Err(e) => error(StatusCode::BAD_REQUEST, "INVALID_REQUEST", format!("{e:#}")),
    }
}

/// Start a loopback-only helper endpoint inside the viewer process. No frontend or CSP
/// changes are needed: the core proxies /api/window here when it has no window itself.
fn start_window_server(a: &App) -> Option<String> {
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0").ok()?;
    std_listener.set_nonblocking(true).ok()?;
    let port = std_listener.local_addr().ok()?.port();
    let secret = uid() + &uid();
    let state = (a.clone(), secret.clone());
    std::thread::spawn(move || {
        let Ok(rt) = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        else {
            return;
        };
        rt.block_on(async move {
            let Ok(listener) = tokio::net::TcpListener::from_std(std_listener) else {
                return;
            };
            let router = Router::new()
                .route("/w/{secret}", axum::routing::post(local_window))
                .with_state(state);
            let _ = axum::serve(listener, router).await;
        });
    });
    Some(format!("http://127.0.0.1:{port}/w/{secret}"))
}

/// Used by the headless core (or any core without a window handle): forward the window
/// operation to the attached GUI process registered in viewer-window.json.
async fn proxy_window(a: &App, req: &Value) -> Result<Response> {
    let file = a.root.join("viewer-window.json");
    let v: Value =
        serde_json::from_str(&fs::read_to_string(&file).unwrap_or_default()).unwrap_or(Value::Null);
    let ep = v["endpoint"]
        .as_str()
        .filter(|x| x.starts_with("http://127.0.0.1:"))
        .context("窗口控制尚未就绪，请重新启动应用")?;
    let r = a
        .http
        .post(ep)
        .json(req)
        .send()
        .await
        .context("桌面窗口已关闭或无法连接，请重新打开 ModuHelm")?;
    let status = r.status();
    let body: Value = r.json().await.unwrap_or_else(
        |_| json!({"error":{"code":"WINDOW_CONTROL","message":"窗口控制回复无效"}}),
    );
    let code = StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    Ok((code, Json(body)).into_response())
}

fn desktop(a: App, hidden: bool, supervise: bool) -> Result<()> {
    use tauri::{menu::MenuBuilder, tray::TrayIconBuilder, WebviewUrl, WebviewWindowBuilder};
    // The viewer process exposes its own window controls; the core proxies to this file.
    let window_endpoint = start_window_server(&a);
    tauri::Builder::default()
        .setup(move |app| {
            let origin = a.base.clone();let management_origin=origin.clone();
            let w = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::External(format!("{}/#{}", a.base, a.token).parse()?),
            )
            .on_navigation(move |u| u.origin().ascii_serialization() == origin)
            .data_directory(a.root.join("webview"))
            .title("ModuHelm 万象坞")
            .decorations(false)

            .initialization_script("if(window.top===window){window.moduHelmNative=true;window.__mhAdmin=new Promise(resolve=>{window.__mhAuthorize=k=>{delete window.__mhAuthorize;resolve(k)}})}")
        .on_page_load(move |w,event|{if event.event()==tauri::webview::PageLoadEvent::Finished{security::inject(&w,&management_origin)}})
            .inner_size(1320., 840.)
            .min_inner_size(900., 600.)
            .visible(!hidden)
            .build()?;
            native::bridge(&w,a.base.clone());
            *a.window.lock().unwrap() = Some(w.clone());
            if let Some(ep) = window_endpoint.as_ref() {
                let _ = fs::write(
                    a.root.join("viewer-window.json"),
                    json!({"endpoint": ep, "pid": std::process::id(), "at": now()}).to_string(),
                );
            }
            let win = w.clone();
            w.on_window_event(move |e| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = win.hide();
                }
            });
            let menu = MenuBuilder::new(app)
                .text("show", "打开 ModuHelm")
                .text("exit", "退出（任务运行时请先取消）")
                .build()?;
            let b = a.clone();
            TrayIconBuilder::new()
                .tooltip("ModuHelm 万象坞")
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        tauri::tray::TrayIconEvent::Click {
                            button: tauri::tray::MouseButton::Left,
                            ..
                        }
                    ) {
                        show(tray.app_handle())
                    }
                })
                .on_menu_event(move |app, event| {
                    if event.id.as_ref() == "exit" && !busy(&b) {
                        let core = b.clone();
                        let h = app.clone();
                        tauri::async_runtime::spawn(async move {
                            if !begin_exit(&core).await {
                                show(&h);
                                return;
                            }
                            cleanup(&core).await;
                            h.exit(0);
                        });
                    } else {
                        show(app)
                    }
                })
                .build(app)?;
            let h = app.handle().clone();
            if supervise {
                let watched = a.clone();
                std::thread::spawn(move || supervise_backend(watched));
            }
            std::thread::spawn(move || loop {
                if a.show.swap(false, Ordering::Relaxed)
                    || fs::remove_file(a.root.join("show.request")).is_ok()
                {
                    show(&h)
                }
                std::thread::sleep(Duration::from_millis(300));
            });
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}
fn core_alive(addr: &str, root: &Path) -> bool {
    use std::io::{Read, Write};
    let Ok(token) = fs::read_to_string(root.join("token")) else {
        return false;
    };
    let Ok(mut stream) = std::net::TcpStream::connect_timeout(
        &match addr.parse() {
            Ok(a) => a,
            Err(_) => return false,
        },
        Duration::from_millis(400),
    ) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
    let req = format!("GET /api/status HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 256];
    match stream.read(&mut buf) {
        Ok(n) => String::from_utf8_lossy(&buf[..n]).contains(" 200 "),
        Err(_) => false,
    }
}
fn recovery_log(root: &Path, msg: &str) {
    use std::io::Write as _;
    if let Ok(mut f) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(root.join("core-recovery.log"))
    {
        let _ = writeln!(f, "[{}] {}", now(), msg);
    }
}
/// Reload every viewer window against the recovered core. Child WebViews must get their
/// child/label query back because their hash is stripped by the frontend after boot.
fn reload_viewer_windows(a: &App) {
    let main = match a.window.lock().unwrap().clone() {
        Some(w) => w,
        None => return,
    };
    let handle = main.app_handle().clone();
    for (label, win) in handle.webview_windows() {
        // The query makes this a real document load; a hash-only navigate to `/#token`
        // is same-document and would leave the broken frontend in place after a core crash.
        let url = if label == "main" {
            format!("{}/?recover={}#{}", a.base, now(), a.token)
        } else if let Some(panel) = label.strip_prefix("child_") {
            format!(
                "{}/?recover={}#{}?child={}&label={}",
                a.base,
                now(),
                a.token,
                panel,
                label
            )
        } else {
            continue;
        };
        match url.parse::<tauri::Url>() {
            Ok(u) => {
                if let Err(e) = win.navigate(u) {
                    recovery_log(&a.root, &format!("reload {label} failed: {e:#}"));
                }
            }
            Err(e) => recovery_log(&a.root, &format!("reload {label} URL invalid: {e}")),
        }
    }
}
/// Attached-viewer supervisor. The core remains an independent process and keeps its port,
/// token and job database. If that core disappears *unexpectedly*, this GUI restarts a
/// headless core and reloads its own windows; a graceful `/api/exit` writes `core.exiting`
/// and closes this viewer instead, so an intentional Agent shutdown is never resurrected.
fn supervise_backend(a: App) {
    let addr = a
        .base
        .strip_prefix("http://")
        .unwrap_or(&a.base)
        .trim_end_matches('/')
        .to_string();
    let Some(port) = addr.rsplit(':').next().and_then(|x| x.parse::<u16>().ok()) else {
        recovery_log(&a.root, &format!("cannot parse core address {}", a.base));
        return;
    };
    let Ok(exe) = std::env::current_exe() else {
        recovery_log(&a.root, "cannot locate ModuHelm executable for recovery");
        return;
    };
    let mut missing = 0u32;
    let mut recovering = false;
    let mut last_spawn: Option<Instant> = None;
    loop {
        if core_alive(&addr, &a.root) {
            if recovering {
                // New core is serving the same persistent home/token. Re-open all windows.
                recovery_log(
                    &a.root,
                    "background core recovered; reloading viewer windows",
                );
                reload_viewer_windows(&a);
                recovering = false;
            }
            missing = 0;
            std::thread::sleep(Duration::from_millis(700));
            continue;
        }
        if a.root.join("core.exiting").exists() {
            recovery_log(
                &a.root,
                "background core requested graceful exit; closing viewer",
            );
            if let Some(w) = a.window.lock().unwrap().clone() {
                let _ = w.app_handle().exit(0);
            }
            break;
        }
        missing += 1;
        if missing < 2 {
            std::thread::sleep(Duration::from_millis(350));
            continue;
        }
        if last_spawn
            .map(|t| t.elapsed() >= Duration::from_secs(3))
            .unwrap_or(true)
        {
            last_spawn = Some(Instant::now());
            let mut cmd = std::process::Command::new(&exe);
            cmd.arg("--serve")
                .env("MODUHELM_HOME", &a.root)
                .env("MODUHELM_PORT", port.to_string())
                .stdin(std::process::Stdio::null());
            match fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(a.root.join("core-recovery.log"))
            {
                Ok(f) => {
                    let err = f.try_clone().ok();
                    cmd.stdout(f);
                    if let Some(err) = err {
                        cmd.stderr(err);
                    } else {
                        cmd.stderr(std::process::Stdio::null());
                    }
                }
                Err(_) => {
                    cmd.stdout(std::process::Stdio::null());
                    cmd.stderr(std::process::Stdio::null());
                }
            }
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }
            match cmd.spawn() {
                Ok(child) => {
                    recovery_log(
                        &a.root,
                        &format!(
                            "background core lost; started replacement pid {}",
                            child.id()
                        ),
                    );
                    recovering = true;
                    drop(child);
                }
                Err(e) => recovery_log(&a.root, &format!("could not start replacement core: {e}")),
            }
        }
        std::thread::sleep(Duration::from_millis(450));
    }
}
#[cfg(windows)]
fn single_instance_claim(root: &Path, port: u16) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::CreateMutexW;
    let mut hash = 0xcbf29ce484222325u64;
    for &b in root
        .to_string_lossy()
        .as_bytes()
        .iter()
        .chain(port.to_le_bytes().iter())
    {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    let name = format!("Local\\ModuHelm.SingleInstance.{hash:016x}");
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let handle = unsafe { CreateMutexW(std::ptr::null(), 0, wide.as_ptr()) };
    if handle.is_null() {
        return true;
    }
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        unsafe {
            CloseHandle(handle);
        }
        false
    } else {
        true
    }
}

#[cfg(not(windows))]
fn single_instance_claim(_root: &Path, _port: u16) -> bool {
    true
}

/// A second launch never creates another viewer (or another core). It asks the
/// process that owns the window helper to reveal + focus its existing window.
async fn activate_existing_viewer(root: &Path, timeout: Duration) -> bool {
    let deadline = std::time::Instant::now() + timeout;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(1200))
        .build()
        .ok();
    loop {
        let v: Value = serde_json::from_str(
            &fs::read_to_string(root.join("viewer-window.json")).unwrap_or_default(),
        )
        .unwrap_or(Value::Null);
        let ep = v["endpoint"]
            .as_str()
            .filter(|x| x.starts_with("http://127.0.0.1:"));
        if let (Some(ep), Some(c)) = (ep, client.as_ref()) {
            #[cfg(windows)]
            if let Some(pid) = v["pid"].as_u64() {
                unsafe {
                    windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(
                        pid as u32,
                    );
                }
            }
            if let Ok(r) = c.post(ep).json(&json!({"action":"activate"})).send().await {
                if r.status().is_success() {
                    let body: Value = r.json().await.unwrap_or(Value::Null);
                    if body["ok"].as_bool() == Some(true) {
                        return true;
                    }
                }
            }
        }
        if std::time::Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
}

fn main() {
    let root = std::env::var_os("MODUHELM_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_else(|| ".".into()))
                .join("ModuHelm")
        });
    if let Err(e) = start(root.clone()) {
        let _ = fs::create_dir_all(&root);
        let _ = fs::write(root.join("startup.log"), format!("{e:#}"));
    }
}
fn start(root: PathBuf) -> Result<()> {
    let rt = tokio::runtime::Runtime::new()?;
    let port = std::env::var("MODUHELM_PORT")
        .unwrap_or_else(|_| "17846".into())
        .parse::<u16>()?;
    let addr = format!("127.0.0.1:{port}");
    let base = format!("http://{addr}");
    let hidden = std::env::args().any(|s| s == "--background");
    let headless = std::env::args().any(|s| s == "--serve");
    // One interactive viewer per home/port. A headless --serve core does not take
    // this lock, so the first desktop launch may still attach to it.
    if !hidden && !headless && !single_instance_claim(&root, port) {
        if rt.block_on(activate_existing_viewer(&root, Duration::from_secs(3))) {
            return Ok(());
        }
        if !single_instance_claim(&root, port) {
            return Err(anyhow::anyhow!(
                "已有另一个 ModuHelm 实例正在运行，但无法唤起它的窗口"
            ));
        }
    }
    let listener = match rt.block_on(tokio::net::TcpListener::bind(&addr)) {
        Ok(l) => l,
        Err(e) => {
            if hidden || headless {
                return Err(e.into());
            }
            // A background core started by an Agent owns the port. Attach a GUI window to
            // that same core/token instead of starting a second server or interrupting jobs.
            if core_alive(&addr, &root) {
                if rt.block_on(activate_existing_viewer(&root, Duration::from_millis(0))) {
                    return Ok(());
                }
                let viewer = Core::attach(root.clone(), base.clone())?;
                return desktop(viewer, false, true);
            }
            fs::write(root.join("show.request"), "show")?;
            return Ok(());
        }
    };
    // A fresh core (normal start or the supervisor restarting a crashed background core)
    // clears any graceful-exit marker before it starts serving again.
    let _ = fs::remove_file(root.join("core.exiting"));
    let a = Core::open(root, base)?;
    rt.block_on(security::listen(port, a.management.clone()))?;
    rt.spawn(monitor(a.clone()));
    rt.spawn(desktop::monitor_system(a.clone()));
    let routes = Router::new()
        .route("/", axum::routing::get(index))
        .route("/classic", axum::routing::get(index))
        .fallback(api)
        .layer(DefaultBodyLimit::max(24 * 1024 * 1024))
        .with_state(a.clone());
    rt.spawn(async move {
        let _ = axum::serve(listener, routes).await;
    });
    if headless {
        rt.block_on(std::future::pending::<()>())
    } else {
        desktop(a, hidden, false)?
    }
    Ok(())
}
