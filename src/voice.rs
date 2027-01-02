//! P1-E persistent voice workers. One Python process per (model, task-kind), real
//! loading handshake, sequential JSON-line requests, policy-driven idle release.
use super::*;
use crate::managed::Managed;
use std::{process::Stdio, sync::Mutex as SyncMutex};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{ChildStdin, ChildStdout},
    sync::{mpsc, oneshot},
    time::{sleep, timeout},
};

pub const MAX_TIMEOUT_SECS: f64 = 600.0;
pub fn timeout_seconds(req: &Value, cfg: &Value) -> f64 {
    req["timeout_s"]
        .as_f64()
        .or_else(|| cfg["voiceTimeoutSeconds"].as_f64())
        .unwrap_or(120.0)
        .clamp(0.05, MAX_TIMEOUT_SECS)
}

pub fn supported(adapter: &str) -> bool {
    matches!(adapter, "voxcpm" | "qwen3tts" | "qwen3asr")
}

#[derive(Clone)]
pub struct VoiceSpec {
    pub key: String,
    pub model_id: String,
    pub kind: String,
    pub adapter: String,
    pub engine_id: String,
    pub studio: String,
    pub python: PathBuf,
    pub weights: String,
    pub device: String,
    pub dtype: String,
    pub fingerprint: String,
    pub binding: Value,
    pub dir: PathBuf,
}

#[derive(Clone)]
pub struct VoiceInfo {
    pub state: String,
    pub pid: Option<u32>,
    pub init_count: u64,
    pub init_ms: u64,
    pub request_ids: Vec<String>,
    pub last_used: u64,
    pub started_at: Option<u64>,
    pub ready_at: Option<u64>,
    pub explicit: bool,
    pub current: Option<String>,
    pub error: Option<String>,
}
impl VoiceInfo {
    fn new() -> Self {
        Self {
            state: "released".into(),
            pid: None,
            init_count: 0,
            init_ms: 0,
            request_ids: vec![],
            last_used: 0,
            started_at: None,
            ready_at: None,
            explicit: false,
            current: None,
            error: None,
        }
    }
    fn reusable(&self) -> bool {
        self.pid.is_some() && matches!(self.state.as_str(), "ready" | "idle" | "running")
    }
    fn json(&self, spec: &VoiceSpec) -> Value {
        let label = match self.state.as_str() {
            "loading" => "加载中",
            "ready" => "已就绪",
            "running" => "运行中",
            "idle" => "空闲驻留",
            "unloading" => "卸载中",
            "crashed" => "异常退出",
            _ => "已释放",
        };
        json!({
            "key": spec.key, "modelId": spec.model_id, "kind": spec.kind, "adapter": spec.adapter,
            "engineId": spec.engine_id, "weights": spec.weights, "device": spec.device, "dtype": spec.dtype,
            "binding": spec.binding, "fingerprint": spec.fingerprint,
            "state": self.state, "label": label, "ready": matches!(self.state.as_str(), "ready" | "idle" | "running"),
            "pid": self.pid, "initCount": self.init_count, "initMs": self.init_ms,
            "requestIds": self.request_ids, "lastUsed": self.last_used, "startedAt": self.started_at,
            "readyAt": self.ready_at, "explicit": self.explicit, "currentJob": self.current,
            "error": self.error, "logPath": spec.dir.join("worker.log"),
        })
    }
}

enum VoiceCmd {
    Ensure {
        reply: oneshot::Sender<Result<Value, String>>,
        accepted: oneshot::Receiver<()>,
        timeout_s: f64,
        explicit: bool,
        allow_start: bool,
    },
    Request {
        id: String,
        dir: PathBuf,
        reply: oneshot::Sender<Result<Value, String>>,
        timeout_s: f64,
        allow_start: bool,
        started: Option<oneshot::Sender<()>>,
    },
    Unload {
        reply: oneshot::Sender<Result<Value, String>>,
    },
    Shutdown,
}

pub struct VoiceSlot {
    pub spec: VoiceSpec,
    pub info: Arc<SyncMutex<VoiceInfo>>,
    tx: mpsc::UnboundedSender<VoiceCmd>,
    actor: tokio::task::AbortHandle,
}

pub const NEEDS_START: &str = "__VOICE_NEEDS_START__";

// Rust's canonicalize() returns a Windows verbatim path (`\\?\D:\...`). Python/Hugging Face
// file probes mis-handle that prefix on some installs, so the worker gets a normal absolute path.
fn plain_path(p0: &Path) -> PathBuf {
    let p = p0.canonicalize().unwrap_or_else(|_| p0.to_path_buf());
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    p
}

/// Resolve the actual weight directory and the complete runtime binding that must be part of a
/// resident instance's identity. Installed workers read fixed module globals; we only override
/// those in-process (never edit the user's studio), so the path handed to the final loader is
/// exactly what is recorded and matched here.
pub fn resolve_binding(
    m: &Value,
    kind: &str,
    adapter: &str,
    studio: &Path,
    python: &Path,
) -> Result<(String, Value)> {
    let canonical = match (adapter, kind) {
        ("voxcpm", _) => "VoxCPM2",
        ("qwen3asr", "asr") => "Qwen3-ASR-1.7B",
        ("qwen3tts", "design") => "Qwen3-TTS-12Hz-1.7B-VoiceDesign",
        ("qwen3tts", "synth") => "Qwen3-TTS-12Hz-1.7B-Base",
        _ => bail!("引擎适配器「{adapter}」不支持语音用途「{kind}」"),
    };
    let mp = PathBuf::from(s(m, "path"));
    let root_candidate = studio.join("models").join(canonical);
    let name = mp.file_name().and_then(|x| x.to_str()).unwrap_or("");
    let standard_dir_names = [
        "Qwen3-TTS-12Hz-1.7B-Base",
        "Qwen3-TTS-12Hz-1.7B-VoiceDesign",
        "VoxCPM2",
        "Qwen3-ASR-1.7B",
    ];
    let weights =
        if standard_dir_names.contains(&name) {
            // Standard layout belongs to the bound engine root, so rebinding A -> B can never
            // silently keep loading A's weights. Missing required directory is a hard error.
            if !root_candidate.is_dir() {
                bail!(
                "绑定引擎缺少所需权重目录：{}（用途 {adapter}/{kind}）；登记路径为 {}，期望路径 {}",
                root_candidate.display(), mp.display(), root_candidate.display()
            );
            }
            root_candidate
        } else if adapter == "qwen3tts" && kind == "design" {
            let sibling = mp.parent().map(|p| p.join(canonical));
            match sibling.filter(|p| p.is_dir()) {
                Some(p) => p,
                None if root_candidate.is_dir() => root_candidate,
                None => bail!(
                    "未找到 Qwen3-TTS 音色设计权重目录：{} 或 {}",
                    mp.parent()
                        .map(|p| p.join(canonical).display().to_string())
                        .unwrap_or_default(),
                    root_candidate.display()
                ),
            }
        } else {
            ensure!(
                mp.is_dir(),
                "登记权重目录不存在：{}；该引擎可用路径：{}",
                mp.display(),
                root_candidate.display()
            );
            mp
        };
    ensure!(weights.is_dir(), "权重目录不存在：{}", weights.display());
    let weights = plain_path(&weights).to_string_lossy().to_string();
    let studio_c = plain_path(studio).to_string_lossy().to_string();
    let py_c = plain_path(python).to_string_lossy().to_string();
    let engine_id = s(m, "engineId").to_string();
    let device = "cuda:0".to_string();
    let dtype = "bfloat16".to_string();
    let mut cfg = json!({
        "engineId": engine_id, "adapter": adapter, "purpose": kind,
        "studio": studio_c, "python": py_c, "weights": weights,
        "device": device, "dtype": dtype, "loadConfig": {
            "device": device, "dtype": dtype,
            "maxNewTokens": if adapter == "qwen3asr" { json!(512) } else { Value::Null }
        }
    });
    let fp_src = cfg.to_string();
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    use std::hash::{Hash, Hasher};
    fp_src.hash(&mut hasher);
    let fingerprint = format!("{:016x}", hasher.finish());
    cfg["fingerprint"] = json!(fingerprint);
    Ok((weights, cfg))
}

struct WorkerProc {
    proc: Managed,
    stdin: ChildStdin,
    lines: Lines<BufReader<ChildStdout>>,
    pid: u32,
    log: PathBuf,
}

fn log_tail(p: &Path) -> String {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut file) = fs::File::open(p) else {
        return String::new();
    };
    let start = file
        .metadata()
        .map(|m| m.len().saturating_sub(8192))
        .unwrap_or(0);
    let _ = file.seek(SeekFrom::Start(start));
    let mut bytes = Vec::new();
    let _ = file.take(8192).read_to_end(&mut bytes);
    let text = String::from_utf8_lossy(&bytes);
    let tail: String = text
        .chars()
        .rev()
        .take(1200)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    if tail.trim().is_empty() {
        String::new()
    } else {
        format!("；日志末尾：{}", tail.trim().replace('\n', " | "))
    }
}
fn update<F: FnOnce(&mut VoiceInfo)>(info: &Arc<SyncMutex<VoiceInfo>>, f: F) {
    if let Ok(mut i) = info.lock() {
        f(&mut i);
    }
}

pub fn get_or_create(
    a: &App,
    m: &Value,
    kind: &str,
    adapter: &str,
    studio: &Path,
    python: &Path,
) -> Result<Arc<VoiceSlot>> {
    let id = s(m, "id").to_string();
    let (weights, binding) = resolve_binding(m, kind, adapter, studio, python)?;
    let fingerprint = s(&binding, "fingerprint").to_string();
    let engine_id = s(m, "engineId").to_string();
    let key = format!("{id}:{kind}:{fingerprint}");
    let mut hub = a.voice.lock().unwrap();
    ensure!(!a.scheduler.closing.load(Ordering::Acquire), "正在退出");
    if let Some(slot) = hub.get(&key) {
        return Ok(slot.clone());
    }
    let dir = a
        .root
        .join("voice")
        .join(format!("{}-{}", id.replace('-', "_"), fingerprint));
    let spec = VoiceSpec {
        key: key.clone(),
        model_id: id.clone(),
        kind: kind.into(),
        adapter: adapter.into(),
        engine_id,
        studio: studio.to_string_lossy().to_string(),
        python: python.to_path_buf(),
        weights,
        device: s(&binding, "device").to_string(),
        dtype: s(&binding, "dtype").to_string(),
        fingerprint,
        binding,
        // Hash keeps directory names bounded even after long absolute binding strings.
        dir,
    };
    let info = Arc::new(SyncMutex::new(VoiceInfo::new()));
    let (tx, rx) = mpsc::unbounded_channel();
    let task = tokio::spawn(actor(a.clone(), spec.clone(), info.clone(), rx));
    let slot = Arc::new(VoiceSlot {
        spec,
        info,
        tx,
        actor: task.abort_handle(),
    });
    hub.insert(key, slot.clone());
    Ok(slot)
}

pub async fn ensure_ready(
    a: &App,
    m: &Value,
    kind: &str,
    adapter: &str,
    studio: &Path,
    python: &Path,
    timeout_s: f64,
    explicit: bool,
    allow_start: bool,
) -> Result<Value> {
    let slot = get_or_create(a, m, kind, adapter, studio, python)?;
    let (tx, rx) = oneshot::channel();
    let (accept, accepted) = oneshot::channel();
    if slot
        .tx
        .send(VoiceCmd::Ensure {
            accepted,
            reply: tx,
            timeout_s,
            explicit,
            allow_start,
        })
        .is_err()
    {
        bail!("语音工作进程管理器已退出");
    }
    match rx.await {
        Ok(Ok(v)) => {
            accept
                .send(())
                .map_err(|_| anyhow::anyhow!("语音管理器已退出"))?;
            Ok(v)
        }
        Ok(Err(e)) => bail!("{}", e),
        Err(_) => bail!("语音工作进程管理器已退出"),
    }
}

pub fn spawn_request(
    a: &App,
    m: &Value,
    kind: &str,
    adapter: &str,
    studio: &Path,
    python: &Path,
    job_id: &str,
    dir: &Path,
    timeout_s: f64,
    allow_start: bool,
    started: Option<oneshot::Sender<()>>,
) -> Result<oneshot::Receiver<Result<Value, String>>> {
    let slot = get_or_create(a, m, kind, adapter, studio, python)?;
    let (tx, rx) = oneshot::channel();
    if slot
        .tx
        .send(VoiceCmd::Request {
            id: job_id.to_string(),
            dir: dir.to_path_buf(),
            reply: tx,
            timeout_s,
            allow_start,
            started,
        })
        .is_err()
    {
        bail!("语音工作进程管理器已退出");
    }
    Ok(rx)
}

pub fn resident(a: &App, model_id: &str) -> bool {
    let slots: Vec<_> = a
        .voice
        .lock()
        .unwrap()
        .values()
        .filter(|s| s.spec.model_id == model_id)
        .cloned()
        .collect();
    slots.iter().any(|s| {
        s.info.lock().map_or(true, |i| {
            i.pid.is_some() || matches!(i.state.as_str(), "loading" | "unloading")
        })
    })
}

/// Read-only snapshot of voice worker slots for the unified instance view.
pub fn instance_rows(a: &App) -> Vec<Value> {
    let slots: Vec<_> = a.voice.lock().unwrap().values().cloned().collect();
    slots
        .into_iter()
        .map(|s| {
            let i = s.info.lock().unwrap();
            json!({
                "modelId": s.spec.model_id, "engineId": s.spec.engine_id,
                "adapter": s.spec.adapter, "kind": s.spec.kind,
                "state": i.state, "managed": true, "pid": i.pid,
                "startedAt": i.started_at, "readyAt": i.ready_at,
                "lastUsed": i.last_used, "explicit": i.explicit, "reusable": i.reusable(),
                "initCount": i.init_count, "initMs": i.init_ms, "error": i.error,
                "fingerprint": s.spec.fingerprint, "device": s.spec.device, "dtype": s.spec.dtype,
                "current": i.current
            })
        })
        .collect()
}

/// Only a live, ready process with a PID counts as reusable. Loading/crashed/released slots
/// must always take the cold-start path with a full reservation.
pub fn slot_reusable(slot: &VoiceSlot) -> bool {
    slot.info.lock().is_ok_and(|i| i.reusable())
}

pub fn slot_state(slot: &VoiceSlot) -> String {
    slot.info
        .lock()
        .map(|i| i.state.clone())
        .unwrap_or_else(|_| "crashed".into())
}

pub async fn unload(a: &App, model_id: &str) -> Result<()> {
    let slots: Vec<_> = {
        a.voice
            .lock()
            .unwrap()
            .values()
            .filter(|s| s.spec.model_id == model_id)
            .cloned()
            .collect()
    };
    // Caller holds only this model's gate. Queue all stops before awaiting any.
    let mut replies = Vec::new();
    for slot in slots {
        let (tx, rx) = oneshot::channel();
        slot.tx
            .send(VoiceCmd::Unload { reply: tx })
            .map_err(|_| anyhow::anyhow!("语音管理器已退出"))?;
        replies.push(rx);
    }
    timeout(Duration::from_secs(3), async {
        for rx in replies {
            rx.await
                .context("语音管理器已退出")?
                .map_err(anyhow::Error::msg)?;
        }
        Ok(())
    })
    .await
    .context("卸载语音模型超时，请刷新实例状态")?
}

pub async fn shutdown_all(a: &App) {
    let slots: Vec<_> = a.voice.lock().unwrap().values().cloned().collect();
    for slot in &slots {
        let _ = slot.tx.send(VoiceCmd::Shutdown);
    }
    // Covers startup too, before a PID is published. Aborting drops the Managed job.
    if timeout(Duration::from_secs(3), async {
        for slot in &slots {
            slot.tx.closed().await;
        }
    })
    .await
    .is_err()
    {
        for slot in slots {
            slot.actor.abort();
        }
    }
}

pub fn primary<'a>(slots: impl Iterator<Item = &'a Value>) -> Option<&'a Value> {
    // Several fingerprints and purposes can coexist for one model. A released
    // slot from an earlier binding must never hide a live process.
    const ORDER: [&str; 7] = [
        "running",
        "loading",
        "idle",
        "ready",
        "unloading",
        "crashed",
        "released",
    ];
    slots.min_by_key(|v| {
        (
            ORDER
                .iter()
                .position(|&state| v["state"] == state)
                .unwrap_or(ORDER.len()),
            std::cmp::Reverse(v["lastUsed"].as_u64().unwrap_or(0)),
            s(v, "kind"),
            s(v, "fingerprint"),
        )
    })
}

pub fn model_state(a: &App, m: &Value) -> Value {
    let eng = a.engine(s(m, "engineId")).ok();
    let adapter = eng
        .as_ref()
        .map(|e| s(e, "adapter").to_string())
        .unwrap_or_default();
    let is_voice = matches!(s(m, "kind"), "tts" | "asr");
    let supported_here = is_voice && supported(&adapter);
    let cfg = a.config();
    let locked = m["locked"].as_bool().unwrap_or(false);
    let per = s(m, "voicePolicy");
    let global = s(&cfg, "voicePolicy");
    let validate =
        |x: &str| matches!(x, "auto" | "always" | "idle" | "task").then(|| x.to_string());
    let mode = validate(per)
        .or_else(|| validate(global))
        .unwrap_or_else(|| "auto".into());
    let idle_minutes = cfg["voiceIdleMinutes"].as_f64().unwrap_or(5.0).max(0.0);
    let timeout_s = timeout_seconds(&Value::Null, &cfg);
    let instances: Vec<Value> = if supported_here {
        let mut list: Vec<_> = a
            .voice
            .lock()
            .unwrap()
            .values()
            .filter(|slot| slot.spec.model_id == s(m, "id"))
            .cloned()
            .collect();
        list.retain(|slot| {
            slot.info.lock().is_ok_and(|i| {
                i.init_count != 0
                    || i.pid.is_some()
                    || !i.request_ids.is_empty()
                    || i.state == "loading"
            })
        });
        list.sort_by(|x, y| x.spec.kind.cmp(&y.spec.kind));
        list.iter()
            .map(|slot| {
                slot.info
                    .lock()
                    .map(|i| i.json(&slot.spec))
                    .unwrap_or(Value::Null)
            })
            .collect()
    } else {
        vec![]
    };
    let primary = primary(instances.iter());
    let state = primary.map(|v| s(v, "state")).unwrap_or("released");
    let online = matches!(state, "running" | "idle" | "ready" | "loading");
    json!({
        "supported": supported_here, "resident": supported_here, "mode": if supported_here { "resident" } else if is_voice { "batch" } else { "none" },
        "adapter": adapter, "policy": mode, "locked": locked, "idleMinutes": idle_minutes, "timeoutSeconds": timeout_s,
        "capabilities": [{"adapter":"voxcpm","resident":true},{"adapter":"qwen3tts","resident":true},{"adapter":"qwen3asr","resident":true}],
        "state": state, "online": online, "managed": primary.and_then(|v| v["pid"].as_u64()).is_some(),
        "pid": primary.map(|v| v["pid"].clone()).unwrap_or(Value::Null),
        "initCount": instances.iter().filter_map(|v| v["initCount"].as_u64()).sum::<u64>(),
        "initMs": primary.map(|v| v["initMs"].clone()).unwrap_or(Value::from(0)),
        "requestIds": primary.map(|v| v["requestIds"].clone()).unwrap_or_else(|| json!([])),
        "explicit": primary.and_then(|v| v["explicit"].as_bool()).unwrap_or(false),
        "error": primary.map(|v| v["error"].clone()).unwrap_or(Value::Null),
        "instances": instances,
    })
}

fn policy_deadline(
    a: &App,
    spec: &VoiceSpec,
    info: &Arc<SyncMutex<VoiceInfo>>,
    has_proc: bool,
) -> Option<tokio::time::Instant> {
    if !has_proc {
        return None;
    }
    let (explicit, last) = {
        let i = info.lock().ok()?;
        (i.explicit, i.last_used)
    };
    let model = a.model(&spec.model_id).ok();
    if model
        .as_ref()
        .is_some_and(|m| m["locked"].as_bool() == Some(true))
    {
        return None;
    }
    let cfg = a.config();
    let valid = |x: &str| matches!(x, "auto" | "always" | "idle" | "task").then(|| x.to_string());
    let per = model.as_ref().map(|m| s(m, "voicePolicy")).and_then(valid);
    let mode = per
        .or_else(|| valid(s(&cfg, "voicePolicy")))
        .unwrap_or_else(|| "auto".into());
    let idle = cfg["voiceIdleMinutes"].as_f64().unwrap_or(5.0).max(0.0);
    match mode.as_str() {
        "always" => None,
        "task" => Some(tokio::time::Instant::now()),
        "idle" => Some(deadline_from(last, idle)),
        _ => {
            if explicit {
                None
            } else {
                Some(deadline_from(last, idle))
            }
        }
    }
}
fn deadline_from(last_ms: u64, idle_minutes: f64) -> tokio::time::Instant {
    let now_ms = now();
    let target = last_ms.saturating_add((idle_minutes * 60000.0) as u64);
    let delta = target.saturating_sub(now_ms);
    tokio::time::Instant::now() + Duration::from_millis(delta.min(365 * 86400 * 1000))
}

async fn start_worker(
    _a: &App,
    spec: &VoiceSpec,
    info: &Arc<SyncMutex<VoiceInfo>>,
    timeout_s: f64,
) -> Result<WorkerProc, String> {
    if let Err(e) = fs::create_dir_all(&spec.dir) {
        return Err(format!("无法创建语音工作目录：{e}"));
    }
    let _ = fs::write(
        spec.dir.join("voice_worker.py"),
        include_str!("voice_worker.py"),
    );
    let _ = fs::write(spec.dir.join("media.py"), include_str!("media.py"));
    let cfg_path = spec.dir.join("worker-cfg.json");
    fs::write(
        &cfg_path,
        json!({
            "studio":spec.studio,"adapter":spec.adapter,"modelId":spec.model_id,"kind":spec.kind,
            "weights":spec.weights,"device":spec.device,"dtype":spec.dtype,
            "fingerprint":spec.fingerprint,"binding":spec.binding
        })
        .to_string(),
    )
    .map_err(|e| format!("无法写入语音配置：{e}"))?;
    let log = fs::File::create(spec.dir.join("worker.log"))
        .map_err(|e| format!("无法创建语音日志：{e}"))?;
    update(info, |i| {
        i.state = "loading".into();
        i.pid = None;
        i.started_at = Some(now());
        i.ready_at = None;
        i.current = None;
        i.error = None;
        i.init_ms = 0;
    });
    let mut cmd = command(&spec.python);
    cmd.args(["-B", "-u", "voice_worker.py", "worker-cfg.json"])
        .current_dir(&spec.dir)
        .envs([
            ("HF_HUB_OFFLINE", "1"),
            ("TRANSFORMERS_OFFLINE", "1"),
            ("PYTHONUTF8", "1"),
            ("PYTHONIOENCODING", "utf-8"),
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(log);
    let mut proc = Managed::start(&mut cmd, json!({"kind":"voice","adapter":spec.adapter}))
        .map_err(|e| format!("语音引擎启动失败：{e:#}"))?;
    let pid = proc.child.id().unwrap_or(0);
    let stdin = proc
        .child
        .stdin
        .take()
        .ok_or_else(|| "无法连接语音工作进程输入".to_string())?;
    let stdout = proc
        .child
        .stdout
        .take()
        .ok_or_else(|| "无法连接语音工作进程输出".to_string())?;
    let mut lines = BufReader::new(stdout).lines();
    let log_path = spec.dir.join("worker.log");
    let secs = timeout_s.clamp(0.05, MAX_TIMEOUT_SECS);
    let wait = async {
        loop {
            match lines.next_line().await {
                Ok(Some(line)) => {
                    let v: Value = match serde_json::from_str(&line) {
                        Ok(v) => v,
                        Err(_) => continue,
                    };
                    match s(&v, "event") {
                        "ready" => return Ok(v),
                        "startup_error" => {
                            return Err(format!(
                                "语音模型装载失败：{}{}",
                                s(&v, "message"),
                                log_tail(&log_path)
                            ))
                        }
                        _ => continue,
                    }
                }
                Ok(None) => return Err(format!("语音工作进程在就绪前退出{}", log_tail(&log_path))),
                Err(e) => return Err(format!("读取语音工作进程输出失败：{e}")),
            }
        }
    };
    match timeout(Duration::from_secs_f64(secs), wait).await {
        Ok(Ok(v)) => {
            let init_ms = v["init_s"]
                .as_f64()
                .map(|x| (x * 1000.0) as u64)
                .unwrap_or(0);
            update(info, |i| {
                i.state = "ready".into();
                i.pid = Some(pid);
                i.ready_at = Some(now());
                i.init_ms = init_ms;
                i.init_count += 1;
                i.last_used = now();
                i.started_at = Some(now());
                i.error = None;
                i.current = None;
            });
            Ok(WorkerProc {
                proc,
                stdin,
                lines,
                pid,
                log: log_path,
            })
        }
        Ok(Err(e)) => {
            let _ = proc.child.start_kill();
            update(info, |i| {
                i.state = "crashed".into();
                i.pid = None;
                i.ready_at = None;
                i.current = None;
                i.error = Some(e.clone());
            });
            Err(e)
        }
        Err(_) => {
            let _ = proc.child.start_kill();
            let e = format!(
                "语音模型加载超时（实际等待 {secs:.1} 秒）{}",
                log_tail(&log_path)
            );
            update(info, |i| {
                i.state = "crashed".into();
                i.pid = None;
                i.ready_at = None;
                i.current = None;
                i.error = Some(e.clone());
            });
            Err(e)
        }
    }
}

async fn stop_worker(mut p: WorkerProc, info: &Arc<SyncMutex<VoiceInfo>>) {
    update(info, |i| i.state = "unloading".into());
    let _ = timeout(Duration::from_secs(2), async {
        p.stdin.write_all(b"{\"cmd\":\"shutdown\"}\n").await?;
        p.stdin.flush().await?;
        p.proc.child.wait().await
    })
    .await;
    drop(p);
    released(info);
}

fn released(info: &Arc<SyncMutex<VoiceInfo>>) {
    update(info, |i| {
        i.state = "released".into();
        i.pid = None;
        i.ready_at = None;
        i.current = None;
        i.explicit = false;
    });
}

async fn wait_start(
    a: &App,
    spec: &VoiceSpec,
    info: &Arc<SyncMutex<VoiceInfo>>,
    timeout_s: f64,
    reply: &mut oneshot::Sender<Result<Value, String>>,
) -> Result<WorkerProc, String> {
    let result = tokio::select! {
        biased;
        _ = reply.closed() => Err("任务已取消".to_string()),
        r = start_worker(a,spec,info,timeout_s) => r,
    };
    if let Err(e) = &result {
        released(info);
        if !reply.is_closed() {
            update(info, |i| {
                i.state = "crashed".into();
                i.error = Some(e.clone());
            });
        }
    }
    result
}

async fn wait_result(p: &mut WorkerProc, id: &str) -> Result<Result<Value, String>, String> {
    loop {
        match p.lines.next_line().await {
            Ok(Some(line)) => {
                let v: Value = match serde_json::from_str(&line) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if s(&v, "id") != id {
                    continue;
                }
                if s(&v, "event") == "result" {
                    return Ok(if v["ok"] == true {
                        Ok(v["result"].clone())
                    } else {
                        Err(format!("语音任务失败：{}", s(&v, "message")))
                    });
                }
            }
            Ok(None) => {
                return Err(format!(
                    "语音工作进程异常退出（PID {}）{}",
                    p.pid,
                    log_tail(&p.log)
                ))
            }
            Err(e) => return Err(format!("读取语音工作进程输出失败：{e}")),
        }
    }
}

async fn actor(
    a: App,
    spec: VoiceSpec,
    info: Arc<SyncMutex<VoiceInfo>>,
    mut rx: mpsc::UnboundedReceiver<VoiceCmd>,
) {
    let mut proc: Option<WorkerProc> = None;
    loop {
        let deadline = policy_deadline(&a, &spec, &info, proc.is_some());
        tokio::select! {
            biased;
            cmd = rx.recv() => {
                let Some(cmd) = cmd else {
                    if let Some(p) = proc.take() { stop_worker(p, &info).await; }
                    break;
                };
                match cmd {
                    VoiceCmd::Ensure { mut reply, accepted, timeout_s, explicit, allow_start } => {
                        if reply.is_closed() { continue; }
                        let cold = proc.is_none();
                        let was_explicit = info.lock().unwrap().explicit;
                        if proc.is_none() {
                            if !allow_start {
                                let _ = reply.send(Err(NEEDS_START.to_string()));
                                continue;
                            }
                            update(&info, |i| i.explicit = explicit);
                            match wait_start(&a, &spec, &info, timeout_s, &mut reply).await {
                                Ok(p) => proc = Some(p),
                                Err(e) => { let _ = reply.send(Err(e)); continue; }
                            }
                        } else {
                            update(&info, |i| { if explicit { i.explicit = true; } if i.state == "idle" { i.state = "ready".into(); } i.last_used = now(); });
                        }
                        let out = info.lock().ok().map(|i| i.json(&spec)).unwrap_or(Value::Null);
                        // A successful send can still race cancellation before the caller polls.
                        if reply.send(Ok(out)).is_err() || accepted.await.is_err() {
                            if cold { drop(proc.take()); released(&info); }
                            else { update(&info, |i| i.explicit=was_explicit); }
                        }
                    }
                    VoiceCmd::Request { id, dir, mut reply, timeout_s, allow_start, started } => {
                        if reply.is_closed() { continue; }
                        if proc.is_none() {
                            if !allow_start {
                                let _ = reply.send(Err(NEEDS_START.to_string()));
                                continue;
                            }
                            update(&info, |i| i.explicit = false);
                            match wait_start(&a, &spec, &info, timeout_s, &mut reply).await {
                                Ok(p) => {
                                    proc = Some(p);
                                    if reply.is_closed() {
                                        if let Some(p) = proc.take() { stop_worker(p, &info).await; }
                                        continue;
                                    }
                                    if let Some(tx) = started { let _ = tx.send(()); }
                                }
                                Err(e) => { let _ = reply.send(Err(e)); continue; }
                            }
                        } else if let Some(tx) = started {
                            let _ = tx.send(());
                        }
                        let p = proc.as_mut().expect("worker started");
                        update(&info, |i| {
                            i.state = "running".into(); i.current = Some(id.clone()); i.last_used = now(); i.error = None;
                            i.request_ids.push(id.clone());
                            let n = i.request_ids.len();
                            if n > 30 { i.request_ids.drain(0..n - 30); }
                        });
                        let line = json!({"cmd":"request","id":id,"dir":dir.to_string_lossy()}).to_string() + "\n";
                        let io = async {
                            p.stdin.write_all(line.as_bytes()).await.map_err(|e|format!("写入语音工作进程失败：{e}"))?;
                            p.stdin.flush().await.map_err(|e|e.to_string())?;
                            wait_result(p, &id).await
                        };
                        let secs = timeout_s.clamp(0.05,MAX_TIMEOUT_SECS);
                        let outcome = tokio::select! {
                            biased;
                            _ = reply.closed() => {drop(proc.take()); released(&info); continue;}
                            r = timeout(Duration::from_secs_f64(secs), io) => r.unwrap_or_else(|_|Err(format!("语音任务超时（{secs:.1} 秒），已释放语音工作进程"))),
                        };
                        match outcome {
                            Ok(Ok(v)) => {
                                update(&info, |i| { i.state = "idle".into(); i.current = None; i.last_used = now(); i.error = None; });
                                let _ = reply.send(Ok(v));
                            }
                            Ok(Err(e)) => {
                                update(&info, |i| { i.state = "idle".into(); i.current = None; i.last_used = now(); i.error = Some(e.clone()); });
                                let _ = reply.send(Err(e));
                            }
                            Err(fatal) => {
                                drop(proc.take()); released(&info);
                                update(&info, |i| { i.state = "crashed".into(); i.pid = None; i.ready_at = None; i.current = None; i.error = Some(fatal.clone()); });
                                let _ = reply.send(Err(fatal));
                            }
                        }
                    }
                    VoiceCmd::Unload { reply } => {
                        if let Some(p) = proc.take() { stop_worker(p, &info).await; } else { released(&info); }
                        let _ = reply.send(Ok(json!({"ok": true})));
                    }
                    VoiceCmd::Shutdown => {
                        if let Some(p) = proc.take() { stop_worker(p, &info).await; }
                        break;
                    }
                }
            }
            _ = async {
                match deadline {
                    Some(d) => tokio::time::sleep_until(d).await,
                    None => std::future::pending::<()>().await,
                }
            }, if deadline.is_some() => {
                if let Some(p) = proc.take() { stop_worker(p, &info).await; }
            }
            _ = sleep(Duration::from_millis(300)), if proc.is_some() => {
                let exited = proc.as_mut().and_then(|p| p.proc.child.try_wait().ok().flatten());
                if let Some(status) = exited {
                    let log = proc.as_ref().map(|p| p.log.clone()).unwrap_or_default();
                    let tail=log_tail(&log);
                    update(&info, |i| {
                        i.state = "crashed".into(); i.pid = None; i.ready_at = None; i.current = None;
                        i.error = Some(format!("语音工作进程异常退出（{status}）{tail}"));
                    });
                    proc = None;
                }
            }
        }
    }
}
