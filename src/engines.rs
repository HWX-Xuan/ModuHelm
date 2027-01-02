use super::*;
use crate::managed::Managed;
use futures_util::StreamExt;
use std::{fs, process::Stdio};
use tokio::time::{sleep, timeout, Instant};

pub fn adapter_kind(adapter: &str) -> &'static str {
    match adapter {
        "llama.cpp" | "kintsugi" | "openai-http" | "declarative" => "chat",
        "voxcpm" | "qwen3tts" => "tts",
        "qwen3asr" => "asr",
        _ => "unknown",
    }
}
pub fn adapter_supported(adapter: &str) -> bool {
    matches!(
        adapter,
        "llama.cpp"
            | "kintsugi"
            | "voxcpm"
            | "qwen3tts"
            | "qwen3asr"
            | "openai-http"
            | "declarative"
    )
}
pub fn engine_ok(e: &Value) -> bool {
    match s(e, "adapter") {
        "llama.cpp" => Path::new(s(e, "exe")).is_file(),
        "kintsugi" => Path::new(s(e, "path")).join("start-server.ps1").is_file(),
        "voxcpm" | "qwen3tts" | "qwen3asr" => {
            let py = s(e, "python");
            if !py.is_empty() {
                Path::new(py).is_file()
            } else {
                Path::new(s(e, "path")).is_dir()
            }
        }
        "openai-http" => true,
        "declarative" => e["manifest"]["command"]
            .as_array()
            .is_some_and(|c| !c.is_empty() && c.iter().all(Value::is_string)),
        _ => false,
    }
}
/// Whether a registered engine is the same executable/environment as a discovery candidate.
pub fn signature_match(cnd: &Value, e: &Value) -> bool {
    let exe = s(cnd, "exe");
    let path = s(cnd, "path");
    s(e, "adapter") == s(cnd, "adapter")
        && ((!exe.is_empty() && s(e, "exe") == exe)
            || (exe.is_empty()
                && !path.is_empty()
                && s(e, "path") == path
                && (s(e, "python").is_empty() || s(e, "python") == s(cnd, "python"))))
}
pub fn discover_all(a: &App) -> Vec<Value> {
    let mut out = vec![];
    for p in lm_backends() {
        let dir = p
            .parent()
            .and_then(|x| x.file_name())
            .map(|x| x.to_string_lossy().to_string())
            .unwrap_or_default();
        let version = dir.rsplit('-').next().unwrap_or("").to_string();
        out.push(json!({"key":format!("llama:{}",p.display()),"name":if version.is_empty(){"llama.cpp · 本机引擎".into()}else{format!("llama.cpp {version} · 本机引擎")},"adapter":"llama.cpp","kind":"chat","exe":p.to_string_lossy(),"path":p.parent().map(|x|x.to_string_lossy().to_string()),"source":"本机已发现 · LM Studio 后端","available":p.is_file()}));
    }
    let c = a.config();
    let root = PathBuf::from(s(&c, "studio"));
    if root.is_dir() {
        for (dir, adapter, kind, name) in [
            ("VoxCPM2", "voxcpm", "tts", "VoxCPM2 · 本地语音环境"),
            (
                "Qwen3-TTS-12Hz-1.7B-Base",
                "qwen3tts",
                "tts",
                "Qwen3 TTS · 本地语音环境",
            ),
            (
                "Qwen3-ASR-1.7B",
                "qwen3asr",
                "asr",
                "Qwen3 ASR · 本地语音环境",
            ),
        ] {
            if root.join("models").join(dir).is_dir() {
                let venv = if kind == "asr" {
                    ".venv-asr"
                } else {
                    ".venv-tts"
                };
                let py = root.join(venv).join("Scripts/python.exe");
                out.push(json!({"key":format!("voice:{}:{}",adapter,root.display()),"name":name,"adapter":adapter,"kind":kind,"path":root.to_string_lossy(),"python":py.to_string_lossy(),"source":"本机已发现 · 语音工作目录","available":py.is_file()}));
            }
        }
    }
    out
}
pub fn discover(a: &App) -> Vec<Value> {
    let ignored: Vec<String> = a
        .list("ignored")
        .unwrap_or_default()
        .into_iter()
        .filter(|v| s(v, "kind") == "engine")
        .map(|v| s(&v, "id").to_string())
        .collect();
    discover_all(a)
        .into_iter()
        .filter(|c| !ignored.contains(&s(c, "key").to_string()))
        .collect()
}
// External HTTP services are managed by their own launcher. A successful model
// listing only proves the model is advertised; it never proves the weights are
// resident or that inference will succeed. Keep those states separate.
pub async fn remote_probe(a: &App, m: &Value) -> Value {
    if m["cloud"] == true {
        return json!({"status":"configured"});
    }
    let base = s(m, "base");
    if base.is_empty() {
        return json!({"status":"unconfigured","reachable":false,"listed":false,"detail":"未填写本机服务地址"});
    }
    let response = match a
        .http
        .get(format!("{base}/models"))
        .timeout(Duration::from_millis(900))
        .send()
        .await
    {
        Err(e) => {
            return json!({"status":"unreachable","reachable":false,"listed":false,"detail":format!("无法连接 {base} · {}", e.without_url().to_string().chars().take(160).collect::<String>())})
        }
        Ok(r) => r,
    };
    if !response.status().is_success() {
        return json!({"status":"http-error","reachable":true,"listed":false,"detail":format!("服务返回 HTTP {}", response.status().as_u16())});
    }
    let body: Value = match response.json().await {
        Ok(v) => v,
        Err(_) => {
            return json!({"status":"invalid-response","reachable":true,"listed":false,"detail":"服务可达，但 /models 返回的不是有效 JSON 模型列表"})
        }
    };
    let Some(rows) = body["data"].as_array() else {
        return json!({"status":"invalid-response","reachable":true,"listed":false,"detail":"服务可达，但 /models 缺少 data 数组"});
    };
    let target = if s(m, "remote").is_empty() {
        s(m, "id")
    } else {
        s(m, "remote")
    };
    let found = rows.iter().any(|x| s(x, "id") == target);
    let ids: Vec<String> = rows
        .iter()
        .take(4)
        .map(|x| s(x, "id").to_string())
        .filter(|x| !x.is_empty())
        .collect();
    if rows.is_empty() {
        json!({"status":"empty","reachable":true,"listed":false,"detail":"服务可达，但 /models 返回空列表，无法确认目标模型"})
    } else if found {
        json!({"status":"match","reachable":true,"listed":true,"detail":format!("服务可达，/models 列出了目标模型「{target}」。是否已加载权重由外部程序管理，ModuHelm 无法确认。")})
    } else {
        json!({"status":"other-models","reachable":true,"listed":false,"detail":format!("服务可达，但 /models 未列出目标模型「{target}」（共 {} 个：{}）", rows.len(), ids.join("、"))})
    }
}
pub fn remote_status_label(status: &str) -> &'static str {
    match status {
        "match" => "外部服务 · 已列出模型（加载状态由外部程序管理）",
        "probing" => "外部服务 · 探测中",
        "unreachable" => "外部服务不可达",
        "http-error" => "外部服务可达但返回错误",
        "invalid-response" => "外部服务响应无效",
        "empty" => "外部服务在线但模型列表为空",
        "other-models" => "外部服务可达但未列出目标模型",
        _ => "尚未填写服务地址",
    }
}
pub async fn online(a: &App, m: &Value) -> bool {
    if m.get("remote").is_some() || s(m, "source") == "http" {
        return remote_probe(a, m).await["status"] == "match";
    }
    if s(m, "base").is_empty() {
        return false;
    }
    let Ok(response) = a
        .http
        .get(format!("{}/models", s(m, "base")))
        .timeout(Duration::from_millis(650))
        .send()
        .await
    else {
        return false;
    };
    if !response.status().is_success() {
        return false;
    }
    let Ok(body) = response.json::<Value>().await else {
        return false;
    };
    let kint = m["id"] == "kintsugi"
        || a.engine(s(m, "engineId"))
            .ok()
            .is_some_and(|e| s(&e, "adapter") == "kintsugi");
    body["data"].as_array().is_some_and(|items| {
        items.iter().any(|v| {
            let name = s(v, "id");
            name == s(m, "id") || (kint && name.to_lowercase().contains("kintsugi"))
        })
    })
}
pub async fn unload(a: &App, id: &str) -> Result<()> {
    let mut proc = a
        .children
        .lock()
        .await
        .remove(id)
        .context("未由本程序启动，无法卸载外部服务")?;
    let child = &mut proc.child;
    if child.try_wait()?.is_some() {
        return Ok(());
    }
    if id == "kintsugi" {
        drop(child.stdin.take());
        if timeout(Duration::from_secs(10), child.wait())
            .await
            .is_err()
        {
            bail!("等待引擎退出超时")
        }
    } else {
        child.kill().await?;
    }
    drop(proc);
    Ok(())
}
fn load_options(req: &Value) -> Value {
    let mut out = json!({});
    for k in [
        "ctx", "layers", "gpu", "threads", "batch", "kv", "mmap", "ubatch", "parallel", "flash",
        "cacheK", "cacheV",
    ] {
        if !req[k].is_null() {
            out[k] = req[k].clone()
        }
    }
    out
}
fn log_tail(p: &Path) -> String {
    routes::read_log_tail(p, 4000)
        .ok()
        .filter(|(exists, _, _)| *exists)
        .map(|(_, _, s)| {
            let lines: Vec<&str> = s.lines().filter(|l| !l.trim().is_empty()).collect();
            let start = lines.len().saturating_sub(3);
            lines[start..].join(" | ").chars().take(260).collect()
        })
        .filter(|s: &String| !s.is_empty())
        .unwrap_or_else(|| "日志为空".into())
}
/// Human-readable phase derived from the engine's own log. This is a diagnosis aid:
/// a live process with a matching service is still the only readiness criterion.
fn launch_stage(p: &Path) -> &'static str {
    let text = fs::read_to_string(p)
        .unwrap_or_default()
        .to_ascii_lowercase();
    if text.contains("server is listening") || text.contains("http server listening") {
        "等待健康检查"
    } else if text.contains("model loaded") {
        "校验服务身份"
    } else if text.contains("initializing, n_slots") {
        "初始化推理槽位"
    } else if text.contains("load_model: loading model") {
        "加载模型权重"
    } else {
        "启动引擎进程"
    }
}
pub async fn launch(a: &App, m: &Value, cfg: &Value, mut job: Option<&mut Value>) -> Result<()> {
    let started_at = Instant::now();
    if online(a, m).await {
        return Ok(());
    }
    let id = s(m, "id");
    // A slow health check must never cause replacement of a running child.
    {
        let mut children = a.children.lock().await;
        if let Some(existing) = children.get_mut(id) {
            ensure!(
                existing.child.try_wait()?.is_some(),
                "已有受管实例正在运行但暂未响应，请等待或手动卸载"
            );
            children.remove(id);
        }
    }
    let logpath = a.root.join(format!("{id}.log"));
    let log = fs::File::create(&logpath)?;
    let eid = s(m, "engineId");
    ensure!(!eid.is_empty(), "模型「{}」尚未选择引擎：请在模型坞编辑模型信息选择兼容引擎，或到设置 → 引擎与路径添加 llama.cpp 引擎。", s(m, "name"));
    let eng = a.engine(eid)?;
    let adapter = s(&eng, "adapter").to_string();
    ensure!(
        adapter_supported(&adapter),
        "引擎「{}」使用尚未支持的适配器「{adapter}」，请更换为该模型类型可用的引擎",
        s(&eng, "name")
    );
    ensure!(
        engine_ok(&eng),
        "引擎「{}」不可用：未找到 {}。请到设置 → 引擎与路径检查路径，或为模型选择其他引擎。",
        s(&eng, "name"),
        if adapter == "llama.cpp" {
            s(&eng, "exe")
        } else {
            s(&eng, "path")
        }
    );
    let mut cmd = if adapter == "kintsugi" {
        ensure!(
            tokio::net::TcpStream::connect("127.0.0.1:8080")
                .await
                .is_err()
                && tokio::net::TcpStream::connect("127.0.0.1:18080")
                    .await
                    .is_err(),
            "Kintsugi 端口已被占用"
        );
        let mut cmd = command("powershell.exe");
        cmd.args(["-NoProfile","-NonInteractive","-Command",r#"$ErrorActionPreference='Stop'; $p=$null;$lp=$null;try{. .start-server.ps1 -Port 8080;if($p){[Console]::ReadLine() | Out-Null}}finally{foreach($proc in @($lp,$p)){if($proc -and !$proc.HasExited){$proc.Kill()}}}"#])
            .current_dir(s(&eng, "path"))
            .env("KINTSUGI_HOST", "127.0.0.1")
            .stdin(Stdio::piped());
        cmd
    } else if adapter == "llama.cpp" {
        ensure!(
            m["port"].is_number(),
            "该模型没有分配本地端口，请重新登记 GGUF 文件"
        );
        ensure!(
            tokio::net::TcpStream::connect(format!("127.0.0.1:{}", m["port"]))
                .await
                .is_err(),
            "模型端口 {} 已被占用，服务身份未验证",
            m["port"]
        );
        let server = PathBuf::from(s(&eng, "exe"));
        let mut cmd = command(&server);
        if lm_backends().iter().any(|p| p == &server) {
            let dir = server.parent().unwrap();
            let vendor = dir.parent().unwrap().join("vendor");
            let mut dirs = vec![];
            for (dll, folder) in [
                ("ggml-cuda.dll", "win-llama-cuda-vendor-v2"),
                ("ggml-vulkan.dll", "win-llama-vulkan-vendor-v2"),
            ] {
                if dir.join(dll).is_file() && vendor.join(folder).is_dir() {
                    dirs.push(vendor.join(folder));
                }
            }
            dirs.extend(std::env::split_paths(
                &std::env::var_os("PATH").unwrap_or_default(),
            ));
            cmd.env("PATH", std::env::join_paths(dirs)?);
        }
        if cfg["layers"].as_u64() == Some(0) {
            cmd.args(["--device", "none", "--no-warmup"]);
        }
        let ctx = cfg["ctx"]
            .as_u64()
            .or(m["suggested"]["ctx"].as_u64())
            .unwrap_or(4096)
            .clamp(512, 262144);
        let layers = cfg.get("layers").unwrap_or(&m["suggested"]["layers"]);
        let layers = match layers.as_str() {
            Some("all") => "99".into(),
            _ => layers
                .as_u64()
                .map(|x| x.min(999).to_string())
                .unwrap_or("auto".into()),
        };
        cmd.arg("-m").arg(s(m, "path")).args([
            "--host",
            "127.0.0.1",
            "--port",
            &m["port"].to_string(),
            "-c",
            &ctx.to_string(),
            "-ngl",
            &layers,
            "--alias",
            id,
            "--jinja",
        ]);
        cmd
    } else if adapter == "declarative" {
        let mf = &eng["manifest"];
        let cmdv = mf["command"]
            .as_array()
            .context("声明式适配器缺少 command")?;
        let exe = cmdv[0].as_str().context("command[0] 必须是可执行程序")?;
        let port = m["port"]
            .as_u64()
            .or_else(|| cfg["port"].as_u64())
            .unwrap_or(0);
        let proto = mf["protocol"].as_str().unwrap_or("http");
        if proto != "exec" && s(&eng, "hosting") != "connect" {
            ensure!(
                port > 0 && port < 65536,
                "hosted HTTP 适配器「{}」需要本地端口，但模型「{}」的 port 为 0 或缺失。请编辑并保存模型，让 ModuHelm 按 hosting 模式分配端口",
                s(&eng, "name"),
                s(m, "name")
            );
        }
        if let Some(ctx) = cfg["ctx"].as_u64() {
            if let Some(meta) = basalt::apply_context(&eng, m, ctx)? {
                if let Some(j) = job.as_deref_mut() {
                    j["basaltConfig"] = meta;
                }
            }
        }
        let sub = |x: &str| {
            x.replace("{port}", &port.to_string())
                .replace("{model}", s(m, "path"))
                .replace("{model_id}", id)
                .replace("{ctx}", &cfg["ctx"].as_u64().unwrap_or(4096).to_string())
        };
        let mut cmd = command(sub(exe));
        for arg in cmdv.iter().skip(1).filter_map(Value::as_str) {
            cmd.arg(sub(arg));
        }
        if let Some(dir) = mf["cwd"].as_str().filter(|x| !x.is_empty()) {
            cmd.current_dir(dir);
        }
        if let Some(env) = mf["env"].as_object() {
            for (k, v) in env {
                if let Some(v) = v.as_str() {
                    cmd.env(k, sub(v));
                }
            }
        }
        cmd.env("MODUHELM_MODEL_ID", id)
            .env("MODUHELM_MODEL_PATH", s(m, "path"))
            .env("MODUHELM_PORT", port.to_string())
            .env("MODUHELM_ENGINE_ID", s(&eng, "id"));
        cmd
    } else {
        bail!("引擎「{}」的适配器 {adapter} 不能用于本地加载，请为该模型选择 llama.cpp 或对应适配器引擎", s(&eng, "name"));
    };
    if m["port"].is_number() && adapter == "llama.cpp" {
        if let Some(v) = cfg["ubatch"].as_u64() {
            cmd.arg("-ub").arg(v.clamp(1, 8192).to_string());
        }
        if let Some(v) = cfg["parallel"].as_u64() {
            cmd.arg("-np").arg(v.clamp(1, 64).to_string());
        }
        if let Some(v @ ("on" | "off")) = cfg["flash"].as_str() {
            cmd.args(["-fa", v]);
        }
        for (key, flag) in [("cacheK", "-ctk"), ("cacheV", "-ctv")] {
            if let Some(v @ ("f16" | "q8_0" | "q4_0" | "bf16")) = cfg[key].as_str() {
                cmd.args([flag, v]);
            }
        }
        if let Some(threads) = cfg["threads"].as_u64() {
            cmd.arg("-t").arg(threads.clamp(1, 512).to_string());
        }
        if let Some(b) = cfg["batch"].as_u64() {
            cmd.arg("-b").arg(b.clamp(1, 8192).to_string());
        }
        if cfg["kv"] == false {
            cmd.arg("--no-kv-offload");
        }
        if cfg["mmap"] == false {
            cmd.arg("--no-mmap");
        }
        if let Some(dev) = cfg["gpu"].as_u64() {
            cmd.env("CUDA_VISIBLE_DEVICES", dev.to_string());
        }
    }
    let timeout_s = cfg["timeout_s"].as_u64().unwrap_or(90).clamp(5, 900);
    let mut proc = Managed::start(cmd.stdout(log.try_clone()?).stderr(log), load_options(cfg))?;
    let mut exited = None;
    let deadline = Duration::from_secs(timeout_s);
    let mut tick = 0u64;
    while started_at.elapsed() < deadline {
        if let Some(status) = proc.child.try_wait()? {
            exited = Some(status);
            break;
        }
        if tick % 2 == 0 {
            if let Some(j) = job.as_deref_mut() {
                j["progress"] = json!({
                    "stage": launch_stage(&logpath),
                    "elapsed_ms": started_at.elapsed().as_millis() as u64,
                    "timeout_ms": timeout_s * 1000,
                    "log": logpath.to_string_lossy(),
                });
                let _ = a.save("jobs", j);
            }
        }
        if online(a, m).await {
            a.children.lock().await.insert(id.to_string(), proc);
            return Ok(());
        }
        tick += 1;
        let remaining = deadline.saturating_sub(started_at.elapsed());
        sleep(remaining.min(Duration::from_millis(250))).await;
    }
    let elapsed = started_at.elapsed().as_secs_f32();
    let stage = launch_stage(&logpath);
    if let Some(status) = exited {
        bail!(
            "引擎进程已退出 {status}（已用 {elapsed:.1} 秒，阶段：{stage}）：{}。日志：{}",
            log_tail(&logpath),
            logpath.display()
        );
    }
    bail!(
        "模型加载超时（实际等待 {elapsed:.1} 秒，上限 {timeout_s} 秒，阶段：{stage}，尚未就绪）：{}。日志：{}",
        log_tail(&logpath),
        logpath.display()
    );
}
pub async fn upstream(a: &App, m: &Value, mut request: Value) -> Result<reqwest::Response> {
    ensure!(m["cloud"] != true, "云端模型请通过聊天任务使用");
    request["model"] = json!(m
        .get("remote")
        .and_then(Value::as_str)
        .unwrap_or(s(m, "id")));
    let mut resp = None;
    for retry in 0..=3 {
        let r = a
            .http
            .post(format!("{}/chat/completions", s(m, "base")))
            .timeout(Duration::from_secs(900))
            .json(&request)
            .send()
            .await;
        match r {
            Ok(v) if v.status().as_u16() == 503 && retry < 3 => {}
            Ok(v) => {
                resp = Some(v);
                break;
            }
            Err(e) if e.is_connect() && retry < 3 => {}
            Err(e) => return Err(e.into()),
        }
        sleep(Duration::from_millis(500 << retry)).await;
    }
    resp.context("服务暂不可用")
}
fn normalized_usage(
    prompt_tokens: Option<u64>,
    cached_tokens: Option<u64>,
    count: Option<u64>,
    usage_raw: &Value,
    stats: &Value,
) -> Value {
    let prompt = prompt_tokens
        .or(stats["prompt_n"].as_u64())
        .or(stats["prompt_eval_count"].as_u64())
        .or(stats["input_tokens"].as_u64());
    let completion = usage_raw["completion_tokens"]
        .as_u64()
        .or(count)
        .or(stats["predicted_n"].as_u64())
        .or(stats["eval_count"].as_u64())
        .or(stats["output_tokens"].as_u64());
    let cached = cached_tokens
        .or(stats["cache_n"].as_u64())
        .or(stats["cache_read_input_tokens"].as_u64())
        .filter(|&n| prompt.is_none_or(|p| n <= p));
    let total = usage_raw["total_tokens"]
        .as_u64()
        .or_else(|| match (prompt, completion) {
            (Some(p), Some(c)) => p.checked_add(c),
            _ => None,
        });
    let uncached = match (prompt, cached) {
        (Some(p), Some(c)) => Some(p.saturating_sub(c)),
        _ => None,
    };
    json!({
        "reportedBy": if usage_raw.is_object() { "engine-usage" } else if stats.is_object() { "engine-timings" } else { "unavailable" },
        "prompt_tokens": prompt, "completion_tokens": completion, "total_tokens": total,
        "reasoning_tokens":usage_raw["completion_tokens_details"]["reasoning_tokens"].as_u64(), "cached_tokens": cached, "uncached_tokens": uncached,
        "cache_hit_rate": match (prompt, cached) { (Some(p), Some(c)) if p > 0 => Some(c as f64 / p as f64), _ => None },
        "completion_estimated": usage_raw["completion_tokens"].is_null() && completion.is_some()
    })
}
fn tool_argument_text(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}
/// Keep every tool call in a stable slot while an OpenAI-compatible stream may send
/// its id/name/arguments in separate chunks. Multiple calls in one assistant turn are
/// intentionally not flattened: the Harness needs both ids and all argument slices.
fn merge_tool_deltas(acc: &mut Vec<Value>, incoming: &Value) -> Result<()> {
    let Some(list) = incoming.as_array() else {
        return Ok(());
    };
    for (pos, tc) in list.iter().enumerate() {
        let id = s(tc, "id");
        ensure!(
            tc["index"].is_null() || tc["index"].as_u64().is_some_and(|i| i < 128),
            "工具调用索引越界"
        );
        let idx = if let Some(index) = tc["index"].as_u64() {
            index as usize
        } else if !id.is_empty() {
            acc.iter()
                .position(|x| s(x, "id") == id)
                .unwrap_or(acc.len())
        } else if acc.is_empty() {
            0
        } else if listing_has_multiple_tool_calls(list) {
            pos
        } else {
            acc.len() - 1
        };
        ensure!(idx < 128, "工具调用数量过多");
        while acc.len() <= idx {
            acc.push(json!({
                "id": "", "type": "function",
                "function": {"name": "", "arguments": ""}
            }));
        }
        let slot = &mut acc[idx];
        if !id.is_empty() {
            slot["id"] = json!(id);
        }
        let kind = s(tc, "type");
        if !kind.is_empty() {
            slot["type"] = json!(kind);
        }
        let f = &tc["function"];
        if let Some(name) = f["name"].as_str() {
            if !name.is_empty() {
                let current = s(&slot["function"], "name").to_string();
                slot["function"]["name"] = json!(format!("{current}{name}"));
            }
        }
        if !f["arguments"].is_null() {
            let delta = tool_argument_text(&f["arguments"]);
            let current = s(&slot["function"], "arguments").to_string();
            slot["function"]["arguments"] = json!(format!("{current}{delta}"));
        }
    }
    Ok(())
}
fn listing_has_multiple_tool_calls(list: &[Value]) -> bool {
    list.iter().any(|x| x["index"].is_u64())
}
fn normalized_tool_calls(v: &Value) -> Vec<Value> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|tc| {
            let f = &tc["function"];
            let name = s(f, "name");
            if name.is_empty() && s(tc, "id").is_empty() {
                return None;
            }
            Some(json!({
                "id": s(tc, "id"),
                "type": if s(tc, "type").is_empty() { "function" } else { s(tc, "type") },
                "function": {"name": name, "arguments": tool_argument_text(&f["arguments"])}
            }))
        })
        .collect()
}
async fn chat(a: &App, m: &Value, j: &mut Value) -> Result<Value> {
    let bench = j["input"]["kind"] == "benchmark";
    let eng = a.engine(s(m, "engineId")).ok();
    let kint = eng.as_ref().is_some_and(|e| s(e, "adapter") == "kintsugi") || m["id"] == "kintsugi";
    context_engine::verify(a, j)?;
    let mut body = j["input"].clone();
    if body["context"]["messages"].is_array() {
        body["messages"] = body["context"]["messages"].clone();
    }
    if bench {
        body = json!({"max_tokens":128,"temperature":0.0,"messages":[{"role":"user","content":"按顺序列出从一到五十的中文数字。"}]});
        if (m["port"].is_number() || kint) && s(m, "source") != "http" {
            body["chat_template_kwargs"] = json!({"enable_thinking":false});
        }
    }
    if !images::vision(m) {
        images::strip_unsupported_history(&mut body["messages"], true);
    }
    images::resolve(a, s(&j["input"], "session"), &mut body["messages"])?;
    ensure!(body["messages"].is_array(), "缺少 messages");
    for k in [
        "kind",
        "context",
        "branchParent",
        "conversation",
        "contextPreview",
        "internal",
        "agentRun",
        "ownerSession",
        "policy",
        "session",
        "ctx",
        "layers",
        "title",
        "threads",
        "kv",
        "batch",
        "mmap",
        "gpu",
        "reserve",
        "ramReserve",
        "ubatch",
        "parallel",
        "flash",
        "cacheK",
        "cacheV",
    ] {
        body.as_object_mut().unwrap().remove(k);
    }
    body["stream"] = json!(true);
    let declarative = eng
        .as_ref()
        .is_some_and(|e| s(e, "adapter") == "declarative");
    if m["cloud"] != true {
        body.as_object_mut().unwrap().remove("reasoningLevel");
        body.as_object_mut().unwrap().remove("fast");
    }
    if declarative {
        if let Some(stream) = eng.as_ref().and_then(|e| e["manifest"]["stream"].as_bool()) {
            body["stream"] = json!(stream);
        }
        if body["stream"].as_bool() == Some(true) && body.get("stream_options").is_none() {
            body["stream_options"] = json!({"include_usage": true});
        }
    }
    if kint {
        body["cache_prompt"] = json!(false);
    }
    let start = Instant::now();
    let response = if m["cloud"] == true {
        cloud::send(a, m, &body, j).await?
    } else {
        j["modelRequested"] = json!(true);
        upstream(a, m, body).await?
    };
    if !response.status().is_success() {
        bail!(
            "模型返回 {} {}",
            response.status(),
            response.text().await?.chars().take(400).collect::<String>()
        )
    }
    let is_sse = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().contains("text/event-stream"));
    if !is_sse {
        // Some small / non-LLM adapters answer with one ordinary chat.completion JSON object
        // (ignoring stream=true). Parse its message and usage instead of treating it as empty SSE.
        let v: Value = response.json().await?;
        if m["cloud"] == true && !v["error"].is_null() {
            bail!("云端返回错误，请核对模型与请求参数")
        }
        if v["error"].is_object() {
            bail!("{}", v["error"])
        }
        let msg = &v["choices"][0]["message"];
        let content_raw = s(msg, "content");
        let tool_calls = normalized_tool_calls(&msg["tool_calls"]);
        let reasoning_raw = if !s(msg, "reasoning_content").is_empty() {
            s(msg, "reasoning_content")
        } else {
            s(msg, "reasoning")
        };
        let (tag_reason, text) = split_think(&content_raw);
        let reasoning = if reasoning_raw.is_empty() {
            tag_reason.to_string()
        } else if tag_reason.is_empty() {
            reasoning_raw.to_string()
        } else {
            format!("{}{}", reasoning_raw, tag_reason)
        };
        ensure!(
            v["choices"][0]["finish_reason"] == "length"
                || !text.trim().is_empty()
                || !reasoning.is_empty()
                || !tool_calls.is_empty(),
            "模型未返回可显示的内容，请检查聊天模板和输出上限"
        );
        let wall = start.elapsed().as_secs_f64();
        let stats = if v["timings"].is_object() {
            v["timings"].clone()
        } else {
            Value::Null
        };
        let usage_raw = if v["usage"].is_object() {
            v["usage"].clone()
        } else {
            Value::Null
        };
        let prompt_tokens = usage_raw["prompt_tokens"].as_u64();
        let cached_tokens = usage_raw["prompt_tokens_details"]["cached_tokens"]
            .as_u64()
            .or_else(|| usage_raw["prompt_cache_hit_tokens"].as_u64());
        let count = usage_raw["completion_tokens"].as_u64();
        let usage = normalized_usage(prompt_tokens, cached_tokens, count, &usage_raw, &stats);
        let completion = usage["completion_tokens"].as_u64();
        let rate = stats["predicted_per_second"]
            .as_f64()
            .or_else(|| completion.map(|n| n as f64 / wall));
        let finish_reason = s(&v["choices"][0], "finish_reason");
        return Ok(json!({
            "text": text, "reasoning": reasoning, "wall_s": wall,
            "first_ms": Some((wall * 1000.0).round() as u64), "tokens": completion,
            "tokens_s": rate, "chars_s": text.chars().count() as f64 / wall,
            "timings": stats, "finish_reason": finish_reason,
            "truncated": finish_reason == "length", "usage": usage,
            "tool_calls": tool_calls
        }));
    }
    let mut stream = response.bytes_stream();
    let mut pending = Vec::new();
    let mut text = String::new();
    let mut reasoning = String::new();
    let mut content_raw = String::new();
    let mut finish_reason = String::new();
    let mut first = None;
    let mut last = Instant::now();
    let mut stats = Value::Null;
    let mut count = None;
    let mut usage_raw = Value::Null;
    let mut prompt_tokens: Option<u64> = None;
    let mut cached_tokens: Option<u64> = None;
    let mut tool_calls_acc: Vec<Value> = Vec::new();
    let mut done = false;
    let mut started = None::<u64>;
    let mut ended = None::<u64>;
    let mut final_reason = String::new();
    let mut closed = false;
    let mut eof = false;
    'outer: while !eof {
        match stream.next().await {
            Some(Ok(bytes)) => pending.extend(bytes),
            Some(Err(_)) => bail!("STREAM_INCOMPLETE"),
            None if pending.is_empty() => break,
            None => {
                eof = true;
                pending.push(b'\n')
            }
        }
        while let Some(pos) = pending.iter().position(|x| *x == b'\n') {
            let line =
                String::from_utf8(pending.drain(..=pos).collect()).context("STREAM_INCOMPLETE")?;
            let Some(line) = line.strip_prefix("data:") else {
                continue;
            };
            if line.trim() == "[DONE]" {
                done = true;
                break 'outer;
            }
            if line.trim().is_empty() {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(line.trim()) else {
                bail!("STREAM_INCOMPLETE")
            };
            if m["cloud"] == true && !v["error"].is_null() {
                bail!("云端返回错误，请核对模型与请求参数")
            }
            if v["error"].is_object() {
                bail!("{}", v["error"])
            }
            let d = &v["choices"][0]["delta"];
            let rc = s(d, "reasoning_content");
            let rr = s(d, "reasoning");
            if !rc.is_empty() {
                reasoning.push_str(rc);
            } else if !rr.is_empty() {
                reasoning.push_str(rr);
            }
            content_raw.push_str(s(d, "content"));
            if d["tool_calls"].is_array() {
                merge_tool_deltas(&mut tool_calls_acc, &d["tool_calls"])?;
            }
            if let Some(fr) = v["choices"][0]["finish_reason"].as_str() {
                if !fr.is_empty() {
                    finish_reason = fr.to_string();
                }
            }
            let (tag_reason, body) = split_think(&content_raw);
            text.clear();
            text.push_str(body);
            let combined_reason = if tag_reason.is_empty() {
                reasoning.clone()
            } else {
                format!("{}{}", reasoning, tag_reason)
            };
            let at = now();
            if !closed && !combined_reason.is_empty() && started.is_none() {
                started = Some(at);
            }
            let freeze = !closed
                && (!text.trim().is_empty()
                    || !tool_calls_acc.is_empty()
                    || !finish_reason.is_empty()
                    || content_raw.trim_start().starts_with("<think>")
                        && content_raw.contains("</think>"));
            if freeze {
                closed = true;
                ended = started.map(|t| at.max(t));
            }
            if first.is_none() && (!text.is_empty() || !combined_reason.is_empty()) {
                first = Some(start.elapsed().as_millis() as u64)
            }
            if v["timings"].is_object() {
                stats = v["timings"].clone()
            }
            if v["usage"].is_object() {
                usage_raw = v["usage"].clone();
                prompt_tokens = usage_raw["prompt_tokens"].as_u64().or(prompt_tokens);
                cached_tokens = usage_raw["prompt_tokens_details"]["cached_tokens"]
                    .as_u64()
                    .or(usage_raw["prompt_cache_hit_tokens"].as_u64())
                    .or(cached_tokens);
            }
            count = usage_raw["completion_tokens"]
                .as_u64()
                .or(v["usage"]["completion_tokens"].as_u64())
                .or(count);
            final_reason = combined_reason;
            let initial = !j["partial"].is_object();
            let part = json!({"text":text,"reasoning":final_reason,"reasoningStarted":started,"reasoningEnded":ended,"reasoningMs":started.zip(ended).map(|(a,b)|b-a)});
            a.live
                .update_job_partial(s(j, "id"), conversations::attempt(j), part.clone());
            j["partial"] = part;
            if initial || freeze || last.elapsed() >= Duration::from_millis(1000) {
                a.save("jobs", j)?;
                last = Instant::now()
            }
        }
    }
    if (!done && finish_reason.is_empty())
        || (!tool_calls_acc.is_empty()
            && !matches!(finish_reason.as_str(), "tool_calls" | "stop" | "length"))
    {
        bail!("STREAM_INCOMPLETE")
    }
    let tool_calls: Vec<Value> = tool_calls_acc
        .into_iter()
        .filter(|x| !s(&x["function"], "name").is_empty() || !s(x, "id").is_empty())
        .collect();
    ensure!(
        finish_reason == "length"
            || !text.trim().is_empty()
            || !final_reason.is_empty()
            || !tool_calls.is_empty(),
        "模型未返回可显示的内容，请检查聊天模板和输出上限"
    );
    let wall = start.elapsed().as_secs_f64();
    let rate = stats["predicted_per_second"]
        .as_f64()
        .or_else(|| count.map(|n| n as f64 / wall));
    if ended.is_none() {
        ended = started.map(|t| now().max(t));
    }
    let usage = normalized_usage(prompt_tokens, cached_tokens, count, &usage_raw, &stats);
    let completion = usage["completion_tokens"].as_u64();
    Ok(
        json!({"text":text,"reasoning":final_reason,"reasoningStarted":started,"reasoningEnded":ended,"reasoningMs":started.zip(ended).map(|(a,b)|b-a),"wall_s":wall,"first_ms":first,"tokens":completion,"tokens_s":rate,"chars_s":text.chars().count() as f64/wall,"timings":stats,"finish_reason":finish_reason,"truncated":finish_reason=="length","usage":usage,"tool_calls":tool_calls}),
    )
}

/// Split a leading `<think>...</think>` block returned as visible content by some templates.
/// Only a tag at the very start of the answer is structural; literal tags inside code/body stay text.
fn split_think(raw: &str) -> (&str, &str) {
    let trimmed = raw.trim_start();
    if let Some(rest) = trimmed.strip_prefix("<think>") {
        if let Some(pos) = rest.find("</think>") {
            return (&rest[..pos], rest[pos + "</think>".len()..].trim_start());
        }
        // Hold a split closing tag until it can be classified. Published
        // reasoning remains append-only for the incremental stream.
        for n in (1.."</think>".len()).rev() {
            if let Some(prefix) = rest.strip_suffix(&"</think>"[..n]) {
                return (prefix, "");
            }
        }
        return (rest, "");
    }
    let low = trimmed.to_ascii_lowercase();
    if !trimmed.is_empty() && trimmed.len() < "<think>".len() && "<think>".starts_with(&low) {
        return ("", "");
    }
    ("", raw)
}

async fn media(a: &App, j: &mut Value) -> Result<Value> {
    let id = s(j, "id").to_string();
    let dir = a.jobdir(&id);
    fs::create_dir_all(&dir)?;
    let mut input = j["input"].clone();
    if input["kind"] == "asr" && input["checkJob"].is_string() {
        let source = s(&input, "checkJob");
        ensure!(
            valid(source) && a.get("jobs", source)?["input"]["kind"] == "synth",
            "找不到源配音"
        );
        input["file"] = json!(a.jobdir(source).join("speech.wav"));
    }
    let c = a.config();
    let kind_name = s(&input, "kind").to_string();
    let mut root = PathBuf::from(s(&c, "studio"));
    let mut py_path = PathBuf::new();
    let mut voice_model: Option<Value> = None;
    let mut voice_adapter = String::new();
    if let Some(mid) = input["model"].as_str().filter(|x| !x.is_empty()) {
        let m = a.model(mid)?;
        let eid = s(&m, "engineId");
        ensure!(
            !eid.is_empty(),
            "语音模型「{}」尚未选择引擎：请在模型坞编辑模型信息选择兼容引擎",
            s(&m, "name")
        );
        let eng = a.engine(eid)?;
        let adapter = s(&eng, "adapter").to_string();
        ensure!(
            adapter_supported(&adapter),
            "引擎「{}」的适配器「{adapter}」尚未支持，无法运行语音任务",
            s(&eng, "name")
        );
        ensure!(
            engine_ok(&eng),
            "引擎「{}」不可用，请到设置 → 引擎与路径检查路径",
            s(&eng, "name")
        );
        if !s(&eng, "path").is_empty() {
            root = PathBuf::from(s(&eng, "path"));
        }
        let wanted = if kind_name == "asr" { "asr" } else { "tts" };
        ensure!(
            adapter_kind(&adapter) == wanted,
            "模型「{}」与引擎「{}」的适配器不匹配：该任务需要 {wanted} 引擎",
            s(&m, "name"),
            s(&eng, "name")
        );
        if !s(&eng, "python").is_empty() {
            py_path = PathBuf::from(s(&eng, "python"));
        }
        voice_model = Some(m.clone());
        voice_adapter = adapter;
    }
    if py_path.as_os_str().is_empty() {
        py_path = root
            .join(if kind_name == "asr" {
                ".venv-asr"
            } else {
                ".venv-tts"
            })
            .join("Scripts/python.exe");
    }
    ensure!(
        py_path.is_file(),
        "未找到语音环境 {}：请在设置 → 引擎与路径添加语音引擎并填写 Python 环境可执行文件",
        py_path.display()
    );
    input["studio"] = json!(root.to_string_lossy().to_string());
    if input["kind"] == "timeline" {
        let clips = input["timeline"]["clips"].as_array().context("缺少片段")?;
        ensure!(
            !clips.is_empty() && clips.len() <= 500,
            "请选择 1 至 500 个片段"
        );
        let mut sources = json!({});
        for clip in clips {
            if let Some(job) = clip["job"].as_str() {
                ensure!(valid(job), "无效的源任务");
                let record = a.get("jobs", job)?;
                ensure!(
                    record["state"] == "done"
                        && matches!(
                            s(&record["input"], "kind"),
                            "synth" | "design" | "reference" | "audio"
                        ),
                    "请使用已完成的音频任务"
                );
                let file = if record["input"]["kind"] == "synth" {
                    "speech.wav"
                } else {
                    "voice.wav"
                };
                let path = a.jobdir(job).join(file);
                ensure!(path.is_file(), "源音频文件不存在");
                sources[job] = json!(path);
            }
        }
        input["sources"] = sources;
    }
    let mut refs = json!({});
    if input["kind"] == "synth" {
        let saved = read(dir.join("request.json"));
        if saved["refs"].is_object() {
            refs = saved["refs"].clone();
        } else {
            let mut ids = vec![s(&input, "voice")];
            if let Some(rows) = input["lines"].as_array() {
                ids.extend(rows.iter().map(|x| s(x, "voice")))
            }
            for v in a.voices()? {
                let key = s(&v, "id").to_owned();
                if ids.contains(&key.as_str()) {
                    refs[key] = v;
                }
            }
            ensure!(
                !ids.iter().any(|k| !k.is_empty() && !refs[*k].is_object()),
                "找不到所选音色，请重新选择"
            );
        }
    }
    input["refs"] = refs;
    fs::write(dir.join("request.json"), serde_json::to_vec(&input)?)?;
    fs::write(dir.join("progress.json"), b"null")?;
    if matches!(kind_name.as_str(), "synth" | "design" | "asr") {
        if let (Some(m), true) = (&voice_model, voice::supported(&voice_adapter)) {
            let timeout_s = voice::timeout_seconds(&input, &c);
            j["progress"] = json!({"stage":"载入语音模型","ready":false});
            a.save("jobs", j)?;
            let mut rx = voice::spawn_request(
                a,
                m,
                &kind_name,
                &voice_adapter,
                &root,
                &py_path,
                &id,
                &dir,
                timeout_s,
                false,
                None,
            )?;
            let mut last_progress_save = Instant::now();
            loop {
                tokio::select! {
                    r = &mut rx => {
                        let result = match r {
                            Ok(Ok(v)) => v,
                            Ok(Err(e)) => bail!("{e}"),
                            Err(_) => bail!("语音工作进程管理器已退出"),
                        };
                        if kind_name == "design" {
                            a.save("voices", &json!({"id":id,"name":input["name"],"ref_text":input["text"],"description":input["description"],"engine":input["model"],"ref_wav":dir.join("voice.wav"),"seed":input["seed"]}))?;
                        }
                        return Ok(result);
                    }
                    _ = sleep(Duration::from_millis(250)) => {
                        let p = read(dir.join("progress.json"));
                        if !p.is_null() && p != j["progress"] {
                            let stage_changed = p["stage"] != j["progress"]["stage"] || p["ready"] != j["progress"]["ready"];
                            a.live.update_job_progress(&id, conversations::attempt(j), p.clone());
                            j["progress"] = p;
                            if stage_changed || last_progress_save.elapsed() >= Duration::from_millis(1000) {
                                a.save("jobs", j)?;
                                last_progress_save = Instant::now();
                            }
                        }
                    }
                }
            }
        }
    }
    fs::write(dir.join("worker.py"), include_str!("media.py"))?;
    let log = fs::File::create(dir.join("worker.log"))?;
    let mut proc = Managed::start(
        command(&py_path)
            .args(["-B", "-u", "worker.py"])
            .current_dir(&dir)
            .envs([
                ("HF_HUB_OFFLINE", "1"),
                ("TRANSFORMERS_OFFLINE", "1"),
                ("PYTHONUTF8", "1"),
                ("PYTHONIOENCODING", "utf-8"),
            ])
            .stderr(log.try_clone()?)
            .stdout(log),
        Value::Null,
    )?;
    loop {
        if let Some(status) = proc.child.try_wait()? {
            let result = read(dir.join("result.json"));
            refresh_gpu(a).await;
            if !status.success() || result.is_null() {
                let log = fs::read_to_string(dir.join("worker.log")).unwrap_or_default();
                bail!(
                    "{} · 详情见 {}",
                    log.lines().last().unwrap_or("推理进程退出"),
                    dir.join("worker.log").display()
                );
            }
            if matches!(s(&input, "kind"), "design" | "reference") {
                a.save("voices",&json!({"id":id,"name":input["name"],"ref_text":input["text"],"description":input["description"],"engine":input["model"],"ref_wav":dir.join("voice.wav"),"seed":input["seed"]}))?;
            }
            return Ok(result);
        }
        let p = read(dir.join("progress.json"));
        if !p.is_null() && p != j["progress"] {
            j["progress"] = p;
            a.save("jobs", j)?;
        }
        sleep(Duration::from_millis(350)).await;
    }
}
fn voice_increment(need: u64) -> u64 {
    if need == 0 {
        0
    } else {
        (need.saturating_add(19) / 20).max(64)
    }
}
fn voice_diag(
    a: &App,
    decision: &str,
    reason: &str,
    outcome: &str,
    gpu: u64,
    g: &Value,
    cfg: &Value,
    increment: u64,
    full_need: u64,
    full_ram: u64,
    need_ram_inc: u64,
) -> Value {
    let card = &g["devices"][gpu as usize];
    let free = card["free"].as_u64();
    let reserve = cfg["reserve"].as_u64().unwrap_or(384);
    let raw_pending = a.scheduler.pending_for(gpu);
    // When the diagnostic describes an accepted reservation, report the pre-existing
    // pending amount so the recorded arithmetic explains the decision (available - need).
    let pending = if outcome == "reserved" {
        raw_pending.saturating_sub(if decision == "reuse" {
            increment
        } else {
            full_need
        })
    } else {
        raw_pending
    };
    let available = free.map(|f| f.saturating_sub(reserve).saturating_sub(pending));
    json!({
        "kind":"voice","decision":decision,"reason":reason,"outcome":outcome,
        "device":{"index":gpu,"name":card["name"].as_str().unwrap_or("GPU 0")},
        "availableMiB":available,"freeMiB":free,"reserveMiB":reserve,"pendingMiB":pending,
        "incrementMiB":increment,"fullNeedMiB":full_need,"fullRamNeedMiB":full_ram,
        "incrementRamMiB":need_ram_inc,
        "estimateBasis":"常驻推理增量按完整预算的 5%、最低 64 MiB 估算（RAM 同理）；不是实测峰值"
    })
}
fn voice_engine_context(
    a: &App,
    m: &Value,
    kind: &str,
) -> Result<(String, String, PathBuf, PathBuf)> {
    let eng = a.engine(&s(m, "engineId"))?;
    let adapter = s(&eng, "adapter").to_string();
    ensure!(
        voice::supported(&adapter),
        "引擎「{}」的适配器「{}」不支持语音常驻加载，将按任务加载",
        s(&eng, "name"),
        adapter
    );
    ensure!(
        engine_ok(&eng),
        "引擎「{}」不可用，请到设置 → 引擎与路径检查路径",
        s(&eng, "name")
    );
    let wanted = if kind == "asr" { "asr" } else { "tts" };
    ensure!(
        adapter_kind(&adapter) == wanted,
        "模型「{}」与引擎「{}」的适配器不匹配：该任务需要 {wanted} 引擎",
        s(m, "name"),
        s(&eng, "name")
    );
    let c = a.config();
    let root = PathBuf::from(if !s(&eng, "path").is_empty() {
        s(&eng, "path")
    } else {
        s(&c, "studio")
    });
    let py = if !s(&eng, "python").is_empty() {
        PathBuf::from(s(&eng, "python"))
    } else {
        root.join(if kind == "asr" {
            ".venv-asr"
        } else {
            ".venv-tts"
        })
        .join("Scripts/python.exe")
    };
    ensure!(
        py.is_file(),
        "未找到语音环境 {}：请添加语音引擎并填写 Python 环境可执行文件",
        py.display()
    );
    Ok((adapter, kind.to_string(), root, py))
}

pub(super) fn check_voice_gpu(req: &Value) -> Result<()> {
    ensure!(
        req["gpu"].is_null() || req["gpu"].as_u64() == Some(0),
        "当前内置语音引擎仅支持 GPU 0（cuda:0），请更换设备"
    );
    Ok(())
}

async fn run_voice_load(a: &App, j: &mut Value, m0: &Value, req: &Value) -> Result<Value> {
    let vk = if s(m0, "kind") == "asr" {
        "asr"
    } else if req["voiceKind"] == "design" {
        "design"
    } else {
        "synth"
    };
    check_voice_gpu(req)?;
    let (adapter, _, root, py_path) = voice_engine_context(a, m0, vk)?;
    let c = a.config();
    let timeout_s = voice::timeout_seconds(req, &c);
    let id = s(m0, "id").to_string();
    let gate = a.scheduler.gate(&id);
    loop {
        let lock = gate.lock().await;
        let slot = voice::get_or_create(a, m0, vk, &adapter, &root, &py_path)?;
        let reusable = voice::slot_reusable(&slot);
        let gpu = req["gpu"].as_u64().unwrap_or(0);
        let full = m0["need"].as_u64().unwrap_or(0);
        let full_ram = m0["needRam"].as_u64().unwrap_or(0);
        if reusable {
            let d = voice_diag(
                a,
                "reuse",
                &format!("resident_{}", voice::slot_state(&slot)),
                "reserved",
                gpu,
                &a.gpu.lock().unwrap().clone(),
                &c,
                0,
                full,
                full_ram,
                0,
            );
            j["admission"] = d.clone();
            j["state"] = json!("running");
            j["started"] = json!(now());
            j["progress"] = json!({"stage":"复用常驻语音模型","ready":true});
            a.save("recent", &json!({"id":id,"at":now()}))?;
            a.save("jobs", j)?;
            match voice::ensure_ready(a, m0, vk, &adapter, &root, &py_path, timeout_s, true, false)
                .await
            {
                Ok(out) => {
                    // Ensure returned without loading; reset timing like a normal completed load.
                    j["load_ms"] = json!(0);
                    j["progress"] = json!({"stage":"语音模型已就绪","ready":true});
                    a.save("jobs", j)?;
                    return Ok(json!({"ready":true,"voice":out,"admission":d}));
                }
                Err(e) if e.to_string() == voice::NEEDS_START => {
                    drop(lock);
                    continue;
                }
                Err(e) => return Err(e),
            }
        }
        let claim;
        let admission = a.scheduler.admission.lock().await;
        if full > 0 {
            refresh_gpu(a).await;
        }
        let g = a.gpu.lock().unwrap().clone();
        let mut mm = m0.clone();
        let reserve = a
            .scheduler
            .reserve(&mut mm, req, &c, &g, scheduler::free_ram(a));
        match reserve {
            Err(e) => {
                let d = voice_diag(
                    a,
                    "cold",
                    &format!(
                        "insufficient_full_budget:not_reusable:{}",
                        voice::slot_state(&slot)
                    ),
                    "rejected",
                    gpu,
                    &g,
                    &c,
                    full,
                    full,
                    full_ram,
                    full_ram,
                );
                j["admission"] = d;
                a.save("jobs", j)?;
                return Err(e);
            }
            Ok(None) => {
                let d = voice_diag(
                    a,
                    "cold",
                    &format!(
                        "full_budget_queued:not_reusable:{}",
                        voice::slot_state(&slot)
                    ),
                    "waiting",
                    gpu,
                    &g,
                    &c,
                    full,
                    full,
                    full_ram,
                    full_ram,
                );
                j["admission"] = d;
                if j["state"] != "waiting" {
                    j["state"] = json!("waiting");
                }
                a.save("jobs", j)?;
                drop(admission);
                drop(lock);
                sleep(Duration::from_millis(950)).await;
                continue;
            }
            Ok(Some(c)) => {
                claim = c;
            }
        }
        let d = voice_diag(
            a,
            "cold",
            &format!("not_reusable:{}", voice::slot_state(&slot)),
            "reserved",
            gpu,
            &g,
            &c,
            full,
            full,
            full_ram,
            full_ram,
        );
        j["admission"] = d.clone();
        j["state"] = json!("running");
        j["started"] = json!(now());
        j["progress"] = json!({"stage":"加载语音模型","ready":false});
        a.save("recent", &json!({"id":id,"at":now()}))?;
        a.save("jobs", j)?;
        drop(admission);
        let out = voice::ensure_ready(a, m0, vk, &adapter, &root, &py_path, timeout_s, true, true)
            .await?;
        drop(claim);
        j["load_ms"] = json!(j["started"]
            .as_u64()
            .map(|t0| now().saturating_sub(t0))
            .unwrap_or(0));
        j["progress"] = json!({"stage":"语音模型已就绪","ready":true});
        a.save("jobs", j)?;
        return Ok(json!({"ready":true,"voice":out,"admission":d}));
    }
}

async fn run_voice_task(
    a: &App,
    j: &mut Value,
    m: &Value,
    req: &Value,
    kind: &str,
) -> Result<Value> {
    check_voice_gpu(req)?;
    let (adapter, _, root, py_path) = voice_engine_context(a, m, kind)?;
    let c = a.config();
    let id = s(m, "id").to_string();
    let gate = a.scheduler.gate(&id);
    loop {
        let lock = gate.lock().await;
        let slot = voice::get_or_create(a, m, kind, &adapter, &root, &py_path)?;
        let reusable = voice::slot_reusable(&slot);
        let gpu = req["gpu"].as_u64().unwrap_or(0);
        let full = m["need"].as_u64().unwrap_or(0);
        let full_ram = m["needRam"].as_u64().unwrap_or(0);
        let inc = voice_increment(full);
        let inc_ram = voice_increment(full_ram);
        let admission = a.scheduler.admission.lock().await;
        if full > 0 {
            refresh_gpu(a).await;
        }
        let g = a.gpu.lock().unwrap().clone();
        let mut claim;
        let diag;
        if reusable {
            let mut mi = m.clone();
            mi["need"] = json!(inc);
            mi["needRam"] = json!(inc_ram);
            match a
                .scheduler
                .reserve(&mut mi, req, &c, &g, scheduler::free_ram(a))
            {
                Err(e) => {
                    diag = voice_diag(
                        a,
                        "reuse",
                        "insufficient_increment",
                        "rejected",
                        gpu,
                        &g,
                        &c,
                        inc,
                        full,
                        full_ram,
                        inc_ram,
                    );
                    j["admission"] = diag;
                    a.save("jobs", j)?;
                    return Err(e);
                }
                Ok(None) => {
                    diag = voice_diag(
                        a,
                        "reuse",
                        "increment_budget_queued",
                        "waiting",
                        gpu,
                        &g,
                        &c,
                        inc,
                        full,
                        full_ram,
                        inc_ram,
                    );
                    j["admission"] = diag;
                    j["state"] = json!("waiting");
                    a.save("jobs", j)?;
                    drop(admission);
                    drop(lock);
                    sleep(Duration::from_millis(950)).await;
                    continue;
                }
                Ok(Some(cc)) => {
                    claim = Some(cc);
                    diag = voice_diag(
                        a,
                        "reuse",
                        &format!("resident_{}", voice::slot_state(&slot)),
                        "reserved",
                        gpu,
                        &g,
                        &c,
                        inc,
                        full,
                        full_ram,
                        inc_ram,
                    );
                }
            }
        } else {
            match a
                .scheduler
                .reserve(&mut m.clone(), req, &c, &g, scheduler::free_ram(a))
            {
                Err(e) => {
                    diag = voice_diag(
                        a,
                        "cold",
                        &format!(
                            "insufficient_full_budget:not_reusable:{}",
                            voice::slot_state(&slot)
                        ),
                        "rejected",
                        gpu,
                        &g,
                        &c,
                        full,
                        full,
                        full_ram,
                        full_ram,
                    );
                    j["admission"] = diag;
                    a.save("jobs", j)?;
                    return Err(e);
                }
                Ok(None) => {
                    diag = voice_diag(
                        a,
                        "cold",
                        &format!(
                            "full_budget_queued:not_reusable:{}",
                            voice::slot_state(&slot)
                        ),
                        "waiting",
                        gpu,
                        &g,
                        &c,
                        full,
                        full,
                        full_ram,
                        full_ram,
                    );
                    j["admission"] = diag;
                    j["state"] = json!("waiting");
                    a.save("jobs", j)?;
                    drop(admission);
                    drop(lock);
                    sleep(Duration::from_millis(950)).await;
                    continue;
                }
                Ok(Some(cc)) => {
                    claim = Some(cc);
                    diag = voice_diag(
                        a,
                        "cold",
                        &format!("not_reusable:{}", voice::slot_state(&slot)),
                        "reserved",
                        gpu,
                        &g,
                        &c,
                        full,
                        full,
                        full_ram,
                        full_ram,
                    );
                }
            }
        }
        j["admission"] = diag.clone();
        j["state"] = json!("running");
        j["started"] = json!(now());
        j["progress"] =
            json!({"stage":if reusable {"复用常驻语音模型"} else {"加载语音模型"},"ready":false});
        a.save("recent", &json!({"id":id,"at":now()}))?;
        a.save("jobs", j)?;
        drop(admission);
        let timeout_s = voice::timeout_seconds(req, &c);
        match voice::ensure_ready(
            a, m, kind, &adapter, &root, &py_path, timeout_s, false, !reusable,
        )
        .await
        {
            Ok(_) => {
                if !reusable {
                    claim = None;
                }
            }
            Err(e) if e.to_string() == voice::NEEDS_START => {
                drop(claim);
                drop(lock);
                continue;
            }
            Err(e) => return Err(e),
        }
        match media(a, j).await {
            Ok(v) => return Ok(v),
            Err(e) if e.to_string() == voice::NEEDS_START => {
                drop(claim);
                drop(lock);
                continue;
            }
            Err(e) => return Err(e),
        }
    }
}

async fn pipe_bytes(
    pipe: impl tokio::io::AsyncRead + Unpin,
    limit: usize,
) -> std::io::Result<Vec<u8>> {
    use tokio::io::AsyncReadExt;
    let mut buf = Vec::new();
    pipe.take(limit as u64 + 1).read_to_end(&mut buf).await?;
    if buf.len() > limit {
        return Err(std::io::Error::other("外部适配器输出超过上限"));
    }
    Ok(buf)
}

pub(super) async fn exec_io(
    cmd: &mut tokio::process::Command,
    payload: &[u8],
    budget: Duration,
) -> Result<std::process::Output> {
    use tokio::io::AsyncWriteExt;
    let mut managed = Managed::start(cmd, Value::Null)?;
    let child = &mut managed.child;
    let mut input = child.stdin.take().context("stdin")?;
    let stdout = child.stdout.take().context("stdout")?;
    let stderr = child.stderr.take().context("stderr")?;
    // Move stdin into the writer so readers waiting for EOF cannot deadlock it.
    let write = async move {
        input.write_all(payload).await?;
        input.shutdown().await
    };
    let (_, stdout, stderr, status) = timeout(budget, async {
        tokio::try_join!(
            write,
            pipe_bytes(stdout, 16 * 1024 * 1024),
            pipe_bytes(stderr, 1024 * 1024),
            child.wait()
        )
    })
    .await
    .map_err(|_| anyhow::anyhow!("外部适配器超过 {} 秒未返回", budget.as_secs()))??;
    Ok(std::process::Output {
        status,
        stdout,
        stderr,
    })
}

async fn exec_adapter(a: &App, j: &mut Value, m: &Value, eng: &Value) -> Result<Value> {
    let mut req = j["input"].clone();
    if let Some(fields) = req.as_object_mut() {
        fields.remove("ownerSession");
    }
    let kind = s(&req, "kind").to_string();
    if kind == "chat" && req["context"]["messages"].is_array() {
        context_engine::verify(a, j)?;
        req["messages"] = req["context"]["messages"].clone();
    }
    j["state"] = json!("running");
    j["started"] = json!(now());
    j["progress"] = json!({"stage":"运行外部适配器"});
    a.save("jobs", j)?;
    if kind == "load" {
        return Ok(json!({"ready":true,"stateless":true,"adapter":s(eng,"id")}));
    }
    let mf = &eng["manifest"];
    let cmdv = mf["command"].as_array().context("外部适配器缺少 command")?;
    ensure!(
        !cmdv.is_empty() && cmdv.iter().all(Value::is_string),
        "外部适配器 command 必须是非空字符串数组"
    );
    let exe = cmdv[0].as_str().context("command[0] 必须是可执行程序")?;
    let id = s(m, "id");
    let sub = |x: &str| {
        x.replace("{model}", s(m, "path"))
            .replace("{model_id}", id)
            .replace("{ctx}", &req["ctx"].as_u64().unwrap_or(4096).to_string())
            .replace("{port}", "0")
    };
    let mut cmd = command(&sub(exe));
    for arg in cmdv.iter().skip(1) {
        cmd.arg(sub(arg.as_str().unwrap()));
    }
    if let Some(dir) = mf["cwd"].as_str().filter(|x| !x.is_empty()) {
        cmd.current_dir(dir);
    }
    if let Some(env) = mf["env"].as_object() {
        for (k, v) in env {
            if let Some(v) = v.as_str() {
                cmd.env(k, sub(v));
            }
        }
    }
    cmd.env("MODUHELM_MODEL_ID", id)
        .env("MODUHELM_MODEL_PATH", s(m, "path"))
        .env("MODUHELM_ENGINE_ID", s(eng, "id"))
        .env("MODUHELM_PROTOCOL", "exec");
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let payload = json!({"request":req,"kind":kind,"model":m,"engine":{"id":s(eng,"id"),"name":s(eng,"name")},"modelId":id,"engineId":s(eng,"id")});
    let secs = mf["timeout_s"].as_u64().unwrap_or(600).clamp(1, 3600);
    let out = exec_io(
        &mut cmd,
        &serde_json::to_vec(&payload)?,
        Duration::from_secs(secs),
    )
    .await?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if !out.status.success() {
        bail!(
            "外部适配器失败（{}）：{} {}",
            out.status,
            stdout
                .chars()
                .rev()
                .take(500)
                .collect::<String>()
                .chars()
                .rev()
                .collect::<String>(),
            stderr
                .chars()
                .rev()
                .take(800)
                .collect::<String>()
                .chars()
                .rev()
                .collect::<String>()
        )
    }
    let v: Value = serde_json::from_str(stdout.trim()).with_context(|| {
        format!(
            "外部适配器 stdout 不是有效 JSON：{}",
            stdout.chars().take(300).collect::<String>()
        )
    })?;
    if v["ok"].as_bool() == Some(false) {
        bail!(
            "外部适配器报告失败：{}",
            v["error"]
                .as_str()
                .or_else(|| v["message"].as_str())
                .unwrap_or("未知错误")
        )
    }
    let mut result = if v["result"].is_object() {
        v["result"].clone()
    } else {
        v.clone()
    };
    if kind == "chat" && s(&result, "text").is_empty() && s(&result, "reasoning").is_empty() {
        bail!("外部适配器 chat 结果需要非空 text 或 reasoning")
    }
    result["adapter"] = json!({"id":s(eng,"id"),"protocol":"exec","stateless":true});
    Ok(result)
}

async fn run(a: &App, j: &mut Value) -> Result<Value> {
    if j["binding"].is_object() {
        return capabilities::execute(a, j).await;
    }
    let req = j["input"].clone();
    let kind = s(&req, "kind");
    if kind == "load" {
        let m0 = a.model(s(&req, "model"))?;
        if matches!(s(&m0, "kind"), "tts" | "asr") {
            return run_voice_load(a, j, &m0, &req).await;
        }
    }
    if matches!(kind, "reference" | "audio" | "timeline") {
        j["state"] = json!("running");
        a.save("jobs", j)?;
        return media(a, j).await;
    }
    let mut m = a.model(s(&req, "model"))?;
    let audio = matches!(kind, "asr" | "synth" | "design");
    ensure!(
        match kind {
            "load" | "chat" | "benchmark" => m["kind"] == "chat",
            "synth" | "design" => m["kind"] == "tts",
            "asr" => m["kind"] == "asr",
            _ => false,
        },
        "模型与任务类型不匹配"
    );
    // Generic external adapter protocol: a plain script (any language) receives one JSON
    // request on stdin and writes one JSON result on stdout. Works for every job kind.
    if let Some(eid) = m["engineId"].as_str().filter(|x| !x.is_empty()) {
        if let Ok(eng) = a.engine(eid) {
            if s(&eng, "adapter") == "declarative" && s(&eng["manifest"], "protocol") == "exec" {
                return exec_adapter(a, j, &m, &eng).await;
            }
        }
    }
    if matches!(kind, "synth" | "design" | "asr") {
        ensure!(
            !s(&m, "engineId").is_empty(),
            "语音模型「{}」尚未选择引擎：请在模型坞编辑模型信息选择兼容引擎",
            s(&m, "name")
        );
        return run_voice_task(a, j, &m, &req, kind).await;
    }
    if !audio && (s(&m, "source") == "http" || m.get("remote").is_some()) {
        // External services are never launched or reserved by ModuHelm.
        if m["cloud"] == true {
            ensure!(kind == "chat", "云端模型仅支持聊天任务")
        } else {
            let probe = remote_probe(a, &m).await;
            ensure!(
                probe["status"] == "match",
                "{} 请在模型坞点击“重新连接”或“编辑连接”。",
                s(&probe, "detail")
            );
        }
        j["state"] = json!("running");
        j["started"] = json!(now());
        j["progress"] = json!({"stage":"外部服务 · 等待首字"});
        a.save("recent", &json!({"id":s(&m, "id"),"at":now()}))?;
        a.save("jobs", j)?;
        return chat(a, &m, j).await;
    }
    if !audio {
        let eid = s(&m, "engineId");
        ensure!(
            !eid.is_empty(),
            "模型「{}」尚未选择引擎：请在模型坞编辑模型信息选择兼容引擎，或到设置 → 引擎与路径添加 llama.cpp 引擎",
            s(&m, "name")
        );
        let eng = a.engine(eid)?;
        ensure!(
            adapter_supported(s(&eng, "adapter")),
            "引擎「{}」使用尚未支持的适配器「{}」，请更换引擎",
            s(&eng, "name"),
            s(&eng, "adapter")
        );
        if m["kind"] == "chat" {
            ensure!(
                engine_ok(&eng),
                "引擎「{}」不可用：未找到 {}。请到设置 → 引擎与路径检查路径",
                s(&eng, "name"),
                if s(&eng, "adapter") == "llama.cpp" {
                    s(&eng, "exe")
                } else {
                    s(&eng, "path")
                }
            );
        }
    }
    let mut options = req.clone();
    // Record the effective local-load defaults in the request so a later request
    // that omits a key cannot silently reuse an instance configured differently.
    if !audio && m["source"] != "http" && m["port"].is_number() {
        if options["ctx"].is_null() {
            let basalt_ctx = m["engineId"]
                .as_str()
                .filter(|x| !x.is_empty())
                .and_then(|eid| a.engine(eid).ok())
                .and_then(|eng| basalt::context_for(&eng, &m));
            options["ctx"] =
                json!(basalt_ctx.unwrap_or_else(|| m["suggested"]["ctx"].as_u64().unwrap_or(4096)));
        }
        if options["layers"].is_null() {
            options["layers"] = m["suggested"]["layers"].clone();
        }
    }
    if m["port"].is_number() {
        if req["layers"] == 0 {
            m["needRam"] = m["need"].clone();
            m["need"] = json!(0);
        } else if req["layers"].as_u64().is_some_and(|v| v < 99) {
            // Partial offload depends on the model architecture. Use an upper
            // bound for both pools until per-layer sizes can be read reliably.
            m["needRam"] = m["need"].clone();
        }
    } else {
        options.as_object_mut().unwrap().remove("gpu");
    }
    let mut cfg = a.config();
    if req["reserve"].is_u64() {
        cfg["reserve"] = req["reserve"].clone();
    }
    let id = s(&m, "id").to_owned();
    let gate = a.scheduler.gate(&id);
    let t = Instant::now();
    loop {
        let lock = gate.lock().await;
        let slot = if audio {
            Some(a.audio.lock().await)
        } else {
            None
        };
        let up = !audio && online(a, &m).await;
        let lease = if up {
            let children = a.children.lock().await;
            if let Some(existing) = children.get(&id) {
                // A load request declares its effective config (defaults included), while an
                // inference request that omits a knob accepts whichever instance is loaded.
                let compare = if kind == "load" { &options } else { &req };
                ensure!(
                    compatible(&existing.options, compare),
                    "该实例已按另一配置加载，请先卸载再应用新配置"
                );
            }
            None
        } else {
            let admission = a.scheduler.admission.lock().await;
            if m["need"].as_u64().unwrap_or(0) > 0 {
                refresh_gpu(a).await;
            }
            let g = a.gpu.lock().unwrap().clone();
            if m["port"].is_number() && req["layers"] != 0 && !req["gpu"].is_u64() {
                if let Some((index, _)) = g["devices"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .enumerate()
                    .max_by_key(|(i, card)| {
                        card["free"]
                            .as_u64()
                            .unwrap_or(0)
                            .saturating_sub(a.scheduler.pending_for(*i as u64))
                    })
                {
                    options["gpu"] = json!(index);
                }
            }
            let claim = a
                .scheduler
                .reserve(&mut m, &options, &cfg, &g, scheduler::free_ram(a))?;
            drop(admission);
            if claim.is_none() {
                drop(slot);
                drop(lock);
                if j["state"] != "waiting" {
                    j["state"] = json!("waiting");
                    a.save("jobs", j)?;
                }
                sleep(Duration::from_millis(950)).await;
                continue;
            }
            claim
        };
        j["state"] = json!("running");
        j["started"] = json!(now());
        j["progress"] =
            json!({"stage":if up{"已连接"}else if audio{"准备语音环境"}else{"启动引擎进程"}});
        a.save("recent", &json!({"id":id,"at":now()}))?;
        a.save("jobs", j)?;
        if audio {
            return media(a, j).await;
        }
        if !up {
            launch(a, &m, &options, Some(&mut *j)).await?;
        }
        drop(lease);
        drop(lock);
        j["load_ms"] = json!(t.elapsed().as_millis());
        j["progress"] = json!({"stage":if kind=="load"{"加载完成"}else{"等待首字"}});
        a.save("jobs", j)?;
        if kind == "load" {
            return Ok(json!({"ready":true}));
        }
        return chat(a, &m, j).await;
    }
}

fn compatible(active: &Value, req: &Value) -> bool {
    [
        "ctx", "layers", "gpu", "threads", "batch", "kv", "mmap", "ubatch", "parallel", "flash",
        "cacheK", "cacheV",
    ]
    .iter()
    .all(|k| req[*k].is_null() || req[*k] == active[*k])
}

fn digits_after(text: &str, key: &str) -> Option<u64> {
    let at = text.find(key)?;
    let rest = &text[at + key.len()..];
    let digits: String = rest
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    digits.parse().ok()
}

/// Provider context-window failures arrive as ordinary HTTP errors from many
/// adapters. Keep their raw text for diagnostics, but give callers and the UI a
/// stable, readable code instead of collapsing them into ENGINE_ERROR.
fn context_overflow_error(raw: &str) -> Option<Value> {
    let lower = raw.to_ascii_lowercase();
    let context_related = [
        "context window",
        "context length",
        "context size",
        "maximum context",
        "exceeds the context",
        "context_overflow",
        "leaves no room to answer",
    ]
    .iter()
    .any(|needle| lower.contains(needle));
    if !context_related {
        return None;
    }
    let prompt = digits_after(raw, "prompt (")
        .or_else(|| digits_after(raw, "prompt_tokens"))
        .or_else(|| digits_after(raw, "input tokens"));
    let capacity = digits_after(raw, "context (")
        .or_else(|| digits_after(raw, "context window:"))
        .or_else(|| digits_after(raw, "maximum context length"));
    let message = match (prompt, capacity) {
        (Some(p), Some(c)) if p > c => format!(
            "当前内容超过模型上下文容量。模型可容纳 {c} tokens，本次输入约 {p} tokens；请压缩历史、优化图片或调整上下文后再发送。"
        ),
        (_, Some(c)) => format!(
            "当前内容超过模型上下文容量（{c} tokens）。请压缩历史、优化图片或调整上下文后再发送。"
        ),
        _ => "当前内容超过模型上下文容量。请压缩历史、优化图片或调整上下文后再发送。".to_string(),
    };
    Some(json!({
        "code": "CONTEXT_OVERFLOW", "message": message, "retryable": false,
        "hint": "内容未被自动重发；调整上下文后由你决定重试",
        "details": {"raw": raw, "promptTokens": prompt, "capacity": capacity}
    }))
}

fn diagnose_length(job: &Value, out: &mut Value) {
    let usage = &out["usage"];
    let input = usage["prompt_tokens"].as_u64();
    let output = usage["completion_tokens"].as_u64();
    let capacity = job["context"]["declaredCapacity"].as_u64();
    let limit = job["context"]["outputLimit"].as_u64();
    let near_window =
        matches!((input,output,capacity),(Some(i),Some(o),Some(c)) if i.saturating_add(o)>=c);
    let capped = matches!((output,limit),(Some(o),Some(l)) if o>=l);
    let reason = match (near_window, capped) {
        (true, true) => "输入和输出已占满窗口，输出也达到请求上限",
        (true, false) => "输入和输出已占满模型窗口，请压缩历史或减少附件",
        (false, true) => "达到请求的最大输出长度，可调高最大输出",
        _ => "服务以 length 停止，无法确定是输出限制还是上下文不足",
    };
    let mut facts = Vec::new();
    for (key, v) in [
        ("输入", input),
        ("输出", output),
        ("其中推理", usage["reasoning_tokens"].as_u64()),
        ("请求上限", limit),
        ("窗口", capacity),
    ] {
        if let Some(n) = v {
            facts.push(format!("{key} {n}"));
        }
    }
    let blocked = out["tool_calls"].as_array().map_or(0, Vec::len);
    if blocked > 0 {
        facts.push(format!("{blocked} 个工具调用未执行"));
        out["tool_calls"] = json!([]);
    }
    out["blockedToolCalls"] = json!(blocked);
    out["diagnosis"] = json!(format!("回复已截断 · {reason} {}", facts.join(" · ")));
}

pub fn submit(a: App, req: Value, retry: Option<String>) -> Result<Value> {
    submit_for(a, req, retry, context::Purpose::Normal)
}
pub(crate) fn submit_summary(a: App, req: Value, retry: Option<String>) -> Result<Value> {
    submit_for(a, req, retry, context::Purpose::Summary)
}
pub(crate) fn configure(a: &App, req: &mut Value) -> Result<Value> {
    let Some(mut layers) = req
        .as_object_mut()
        .and_then(|m| m.remove("parameterLayers"))
    else {
        return Ok(Value::Null);
    };
    ensure!(layers.is_object(), "无效参数层");
    layers["model"] = req["model"].clone();
    let mut resolved = params::scoped(a, &layers)?;
    // An explicitly supplied top-level adapter key is a request override.
    for d in resolved["params"].as_array().unwrap() {
        let key = s(d, "key");
        if d["declaredBy"].is_string()
            && d["appliesAt"] != "load"
            && d["appliesAt"] != "startup"
            && !matches!(
                key,
                "kind"
                    | "model"
                    | "internal"
                    | "session"
                    | "agentRun"
                    | "ownerSession"
                    | "messages"
                    | "text"
                    | "voice"
                    | "file"
                    | "tools"
                    | "stream"
                    | "context"
                    | "conversation"
                    | "policy"
                    | "scopedContext"
                    | "parameterLayers"
            )
        {
            if let Some(v) = req.as_object_mut().unwrap().remove(key) {
                if layers["requestOverride"].get(key).is_none() {
                    layers["requestOverride"][key] = v;
                }
            }
        }
    }
    if layers["requestOverride"].is_object() {
        resolved = params::scoped(a, &layers)?;
    }

    for d in resolved["params"].as_array_mut().unwrap() {
        let k = s(d, "key").to_owned();
        let v = &d["effective"];
        if v.is_null() {
            continue;
        }
        if req["kind"] == "load" && d["requiresReload"] != true {
            continue;
        }
        // Never allow an engine declaration to replace job identity, controls or user content.
        if d["declaredBy"].is_string() {
            ensure!(
                !matches!(
                    k.as_str(),
                    "model"
                        | "kind"
                        | "session"
                        | "internal"
                        | "agentRun"
                        | "ownerSession"
                        | "file"
                        | "messages"
                        | "context"
                        | "conversation"
                        | "policy"
                        | "tools"
                        | "stream"
                        | "text"
                        | "voice"
                        | "parameterLayers"
                        | "scopedContext"
                ) && req.get(&k).is_none(),
                "参数与任务字段冲突 {k}"
            );
        }
        match k.as_str() {
            "context_limit" | "context_policy" | "reserve_output" | "image_max_side" => {
                req["scopedContext"][&k] = v.clone()
            }
            "stop" if v.is_string() => {
                req["stop"] = json!(s(d, "effective").lines().collect::<Vec<_>>())
            }
            "enable_thinking" if v != "engine" => {
                req["chat_template_kwargs"]["enable_thinking"] = json!(v == "on")
            }
            "enable_thinking" => continue,
            "response_format" => req["response_format"] = json!({"type":v}),
            _ => req[&k] = v.clone(),
        }
        d["status"] = json!("submitted");
    }
    Ok(resolved)
}
fn submit_for(
    a: App,
    mut req: Value,
    retry: Option<String>,
    purpose: context::Purpose,
) -> Result<Value> {
    ensure!(!a.scheduler.closing.load(Ordering::Acquire), "正在退出");
    let id = retry.clone().unwrap_or_else(uid);
    ensure!(
        !a.pending_jobs.lock().unwrap().contains_key(&id),
        "作业终态待写入，请先恢复存储后重启"
    );
    if let Some(obj) = req.as_object_mut() {
        obj.remove("contextPreview");
    }
    let old = if retry.is_some() {
        Some(a.get("jobs", &id)?)
    } else {
        None
    };
    if let Some(j) = &old {
        conversations::rebuild_retry(&a, j, &mut req)?;
    } else if req["kind"] == "chat" && req["internal"] != true {
        conversations::rebuild(&a, &mut req, "chat")?;
    }
    let resolution = configure(&a, &mut req)?;
    // Commit generated summaries with the job. A lost tip/attempt race
    // must leave neither an orphaned summary nor a cancelled marker change.
    let mut staged = None;
    let plan = context::prepare_for(&a, &mut req, purpose, &mut staged);
    if let Some(obj) = req.as_object_mut() {
        obj.remove("scopedContext");
    }
    let mut j = json!({"id":id,"input":req,"state":"queued","created":now()});
    j["attempt"] = json!(match &old {
        Some(row) => conversations::attempt(row)
            .checked_add(1)
            .context("尝试次数超限")?,
        None => 1,
    });
    if !resolution.is_null() {
        j["parameters"] = resolution;
    }
    if plan.is_object() {
        j["context"] = plan.clone();
        if plan["over"].as_bool() == Some(true) {
            j["state"] = json!("failed");
            j["error"] = json!({"code":plan["error"]["code"],"message":plan["error"]["message"],"retryable":false,"details":plan["error"]["details"],"hint":"保留草稿；可降低输出预留、管理历史或新建会话"});
            j["ended"] = json!(now());
            a.admit_job(&j, old.as_ref(), None)?;
            return Ok(j);
        }
    }
    schedule_attempt(a, j, old.as_ref(), staged.as_ref())
}
pub(crate) fn schedule(a: App, j: Value) -> Result<Value> {
    schedule_attempt(a, j, None, None)
}
fn schedule_attempt(
    a: App,
    j: Value,
    old: Option<&Value>,
    staged: Option<&Value>,
) -> Result<Value> {
    ensure!(!a.scheduler.closing.load(Ordering::Acquire), "正在退出");
    let id = s(&j, "id").to_owned();
    a.admit_job(&j, old, staged)?;
    let cancel_handles = a.live.job_cancel_handles(&id);
    let mut copy = j.clone();
    tokio::spawn(async move {
        let result = tokio::select! {
            r = async {
                let _permit = scheduler::admit(&a, &mut copy).await?;
                run(&a, &mut copy).await
            } => r,
            _ = async {
                loop {
                    if let Some((ref flag, ref notify)) = cancel_handles {
                        if flag.load(Ordering::Acquire) {
                            break;
                        }
                        let _ = timeout(Duration::from_millis(1000), notify.notified()).await;
                        if flag.load(Ordering::Acquire) {
                            break;
                        }
                    } else {
                        sleep(Duration::from_millis(500)).await;
                    }
                    if a.get("cancel", &id).is_ok_and(|v| v.is_object()) { break }
                }
            } => Err(anyhow::anyhow!("CANCELLED"))
        };
        if let Some(snap) = a.live.job_snapshot(&id) {
            if !snap.partial.is_null() {
                copy["partial"] = snap.partial;
            }
            if !snap.progress.is_null() {
                copy["progress"] = snap.progress;
            }
        }
        match result {
            Ok(mut out) => {
                if out["truncated"] == true {
                    diagnose_length(&copy, &mut out);
                }
                copy["result"] = out;
                copy["partial"] = Value::Null;
                copy["state"] = json!("done");
            }
            Err(e) => {
                if let Some(t) = copy["partial"]["reasoningStarted"].as_u64() {
                    if copy["partial"]["reasoningEnded"].is_null() {
                        let end = now().max(t);
                        copy["partial"]["reasoningEnded"] = json!(end);
                        copy["partial"]["reasoningMs"] = json!(end - t);
                    }
                }
                let msg = if e.to_string() == "STREAM_INCOMPLETE" {
                    "STREAM_INCOMPLETE".to_string()
                } else {
                    format!("{e:#}")
                };
                let (code, hint) = match msg.as_str() {
                    "STREAM_INCOMPLETE" => (
                        "STREAM_INCOMPLETE",
                        "响应流意外中断，未收到结束标记。已保留收到的文字，未执行本步工具。",
                    ),
                    "CANCELLED" => ("CANCELLED", "任务已取消，已生成的分段仍保留"),
                    "VRAM_LOW" => (
                        "VRAM_LOW",
                        "可用显存或内存可能不足，请卸载模型、排队或确认继续",
                    ),
                    _ => ("ENGINE_ERROR", "检查模型路径、运行环境及引擎日志"),
                };
                copy["state"] = json!(if code == "CANCELLED" {
                    "cancelled"
                } else {
                    "failed"
                });
                let mut err = json!({"code":code,"message":if code=="ENGINE_ERROR"{&msg}else{hint},"hint":hint,"retryable":true});
                if copy["admission"].is_object() {
                    let a = &copy["admission"];
                    let summary = format!(
                        "语音预算：{}（{}；可用 {:?} MiB，保留 {} MiB，待分配 {} MiB，本次增量 {} MiB，完整预算 {} MiB）",
                        a["decision"].as_str().unwrap_or("?"), a["reason"].as_str().unwrap_or("?"),
                        a["availableMiB"], a["reserveMiB"].as_u64().unwrap_or(0), a["pendingMiB"].as_u64().unwrap_or(0),
                        a["incrementMiB"].as_u64().unwrap_or(0), a["fullNeedMiB"].as_u64().unwrap_or(0)
                    );
                    err["diagnostics"] = copy["admission"].clone();
                    if code == "VRAM_LOW" {
                        err["message"] = json!(format!("{hint}。{summary}"));
                    } else if code == "ENGINE_ERROR" && msg.contains("权重") {
                        err["message"] = json!(format!("{}。{hint}", msg));
                    }
                }
                if code == "ENGINE_ERROR" && msg == "VOICE_WEIGHTS_MISSING" {
                    err["code"] = json!("VOICE_WEIGHTS_MISSING");
                    err["message"] = json!("未找到登记或配套的语音权重目录");
                }
                if code == "ENGINE_ERROR" {
                    if let Some(classified) = context_overflow_error(&msg) {
                        copy["state"] = json!("failed");
                        err = classified;
                    }
                }
                copy["error"] = err;
            }
        }
        if copy["progress"].is_object() {
            copy["progress"]["stage"] = json!(match s(&copy, "state") {
                "done" => "已完成",
                "cancelled" => "已取消",
                _ => "失败",
            });
            copy["progress"]["terminal"] = json!(true);
        }
        copy["ended"] = json!(now());
        context::record_anchor(&a, &mut copy);
        a.finish_job(copy).await;
    });
    Ok(j)
}
