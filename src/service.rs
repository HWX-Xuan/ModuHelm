use super::*;
pub(super) fn write_exiting_marker(root: &Path, mode: &str) {
    let _ = fs::write(
        root.join("core.exiting"),
        json!({"at": now(), "pid": std::process::id(), "mode": mode}).to_string(),
    );
}

pub(super) struct ExitWatchdog {
    disarmed: Arc<(std::sync::Mutex<bool>, std::sync::Condvar)>,
}

impl ExitWatchdog {
    pub(super) fn arm(timeout: Duration) -> Result<Self> {
        // Independent of both Tokio runtimes and all application locks.
        let pair = Arc::new((std::sync::Mutex::new(false), std::sync::Condvar::new()));
        let pair2 = pair.clone();
        std::thread::Builder::new()
            .name("exit-watchdog".into())
            .spawn(move || {
                let (lock, cvar) = &*pair2;
                let mut disarmed = lock.lock().unwrap_or_else(|e| e.into_inner());
                let deadline = Instant::now() + timeout;
                while !*disarmed {
                    let Some(rem) = deadline.checked_duration_since(Instant::now()) else {
                        std::process::exit(1);
                    };
                    if rem.is_zero() {
                        std::process::exit(1);
                    }
                    let (guard, res) = cvar
                        .wait_timeout(disarmed, rem)
                        .unwrap_or_else(|e| e.into_inner());
                    disarmed = guard;
                    if !*disarmed && res.timed_out() && Instant::now() >= deadline {
                        std::process::exit(1);
                    }
                }
            })
            .context("无法启动退出看门狗")?;
        Ok(Self { disarmed: pair })
    }

    pub(super) fn disarm(&self) {
        let (lock, cvar) = &*self.disarmed;
        let mut disarmed = lock.lock().unwrap_or_else(|e| e.into_inner());
        *disarmed = true;
        cvar.notify_all();
    }
}

impl Drop for ExitWatchdog {
    fn drop(&mut self) {
        self.disarm();
    }
}

pub(super) async fn exit_status(a: &App) -> Result<Value> {
    let mut models = Vec::new();
    let mut model_names: HashMap<String, String> = HashMap::new();
    if let Ok(list) = a.models() {
        for m in list {
            model_names.insert(s(&m, "id").to_owned(), s(&m, "name").to_owned());
        }
    }
    {
        let mut children = a.children.lock().await;
        let mut dead = Vec::new();
        for (id, proc) in children.iter_mut() {
            if proc.child.try_wait().ok().flatten().is_some() {
                dead.push(id.clone());
                continue;
            }
            models.push(json!({
                "id": id,
                "name": model_names.get(id).cloned().unwrap_or_else(|| id.clone()),
                "kind": "chat",
                "state": "running",
                "managed": true,
                "pid": proc.child.id(),
            }));
        }
        for id in dead {
            children.remove(&id);
        }
    }
    for v in voice::instance_rows(a) {
        let state = s(&v, "state");
        let active_voice = v["pid"].is_u64()
            || matches!(
                state,
                "loading" | "running" | "ready" | "idle" | "unloading"
            );
        if !active_voice {
            continue;
        }
        let mid = s(&v, "modelId").to_owned();
        models.push(json!({
            "id": mid,
            "name": model_names.get(&mid).cloned().unwrap_or_else(|| mid.clone()),
            "kind": v["kind"],
            "state": state,
            "managed": v["managed"].as_bool().unwrap_or(true),
            "pid": v["pid"],
        }));
    }
    models.sort_by(|a, b| {
        s(a, "id")
            .cmp(s(b, "id"))
            .then_with(|| s(a, "kind").cmp(s(b, "kind")))
            .then_with(|| a["pid"].as_u64().cmp(&b["pid"].as_u64()))
    });

    let active_jobs = a.active_jobs()?;
    let mut jobs: Vec<Value> = active_jobs
        .into_iter()
        .map(|j| {
            json!({
                "id": j["id"],
                "kind": j["input"]["kind"],
                "model": j["input"]["model"],
                "session": j["input"]["session"],
                "state": j["state"],
            })
        })
        .collect();
    jobs.sort_by(|a, b| s(a, "id").cmp(s(b, "id")));

    let active_runs: Vec<String> = {
        let db = a.db.lock().unwrap();
        let mut q = db.prepare(
            "SELECT value FROM records WHERE bucket='harness_runs'
             AND json_extract(value,'$.state') IN ('queued','running','waiting_resource','waiting_approval','cancelling')",
        )?;
        let rows = q.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let mut runs: Vec<Value> = Vec::with_capacity(active_runs.len());
    for raw in active_runs {
        if let Ok(r) = serde_json::from_str::<Value>(&raw) {
            runs.push(json!({
                "id": r["id"],
                "session": r["session"],
                "model": r["model"],
                "state": r["state"],
            }));
        }
    }
    runs.sort_by(|a, b| s(a, "id").cmp(s(b, "id")));

    let streams: Vec<Value> = a
        .scheduler
        .stream_rows()
        .into_iter()
        .map(|(model_id, count)| json!({"modelId": model_id, "count": count}))
        .collect();
    let persistence_pending = a.pending_jobs.lock().unwrap().len();
    let can_exit_immediately = models.is_empty()
        && jobs.is_empty()
        && runs.is_empty()
        && streams.is_empty()
        && persistence_pending == 0;
    let revision =
        package::sha(json!([&models, &jobs, &runs, &streams, persistence_pending]).to_string());
    Ok(json!({
        "scope": "core",
        "revision": revision,
        "models": models,
        "jobs": jobs,
        "runs": runs,
        "streams": streams,
        "persistencePending": persistence_pending,
        "canExitImmediately": can_exit_immediately
    }))
}

async fn cancel_all_active(a: &App) {
    if let Ok(jobs) = a.active_jobs() {
        for j in jobs {
            let id = s(&j, "id").to_owned();
            if !id.is_empty() {
                let _ = harness::cancel_job(a, &id).await;
            }
        }
    }
    let active_runs: Vec<String> = {
        let db = a.db.lock().unwrap();
        db.prepare(
            "SELECT id FROM records WHERE bucket='harness_runs'
             AND json_extract(value,'$.state') IN ('queued','running','waiting_resource','waiting_approval','cancelling')",
        )
        .ok()
        .and_then(|mut q| {
            q.query_map([], |r| r.get::<_, String>(0))
                .ok()
                .map(|rows| rows.filter_map(std::result::Result::ok).collect())
        })
        .unwrap_or_default()
    };
    for rid in active_runs {
        let _ = harness::handle(a, &["runs", &rid, "cancel"], true, &json!({}), None).await;
    }
}

fn cancel_all_fast(a: &App) {
    if let Ok(jobs) = a.active_jobs() {
        for j in jobs {
            let id = s(&j, "id");
            if !id.is_empty() {
                a.live.cancel_job(id);
            }
        }
    }
    let active_runs: Vec<String> = {
        let db = a.db.lock().unwrap();
        db.prepare(
            "SELECT id FROM records WHERE bucket='harness_runs'
             AND json_extract(value,'$.state') IN ('queued','running','waiting_resource','waiting_approval','cancelling')",
        )
        .ok()
        .and_then(|mut q| {
            q.query_map([], |r| r.get::<_, String>(0))
                .ok()
                .map(|rows| rows.filter_map(std::result::Result::ok).collect())
        })
        .unwrap_or_default()
    };
    for rid in active_runs {
        a.live.cancel_run(&rid);
    }
}

pub(super) enum ExitDecision {
    Proceeding(Value),
    Conflict(Value),
    PersistencePending(Value),
}

pub(super) async fn request_exit(a: &App, req: &Value) -> Result<ExitDecision> {
    let mode = req
        .get("mode")
        .and_then(Value::as_str)
        .unwrap_or("graceful");
    ensure!(
        matches!(mode, "graceful" | "force"),
        "退出模式必须是 graceful 或 force"
    );
    let confirm = req["confirm"].as_bool().unwrap_or(false);
    let expected_revision = req["expectedRevision"]
        .as_str()
        .filter(|x| !x.is_empty())
        .map(str::to_owned);
    if a.scheduler.closing.load(Ordering::Acquire) {
        return Ok(ExitDecision::Proceeding(json!({
            "ok": true,
            "mode": mode,
            "alreadyExiting": true
        })));
    }
    if mode == "force" {
        ensure!(confirm, "强制退出需要 confirm=true");
    }
    let op = tokio::time::timeout(Duration::from_secs(2), a.operations.lock())
        .await
        .context("操作繁忙，请稍后重试")?;
    if a.scheduler.closing.load(Ordering::Acquire) {
        return Ok(ExitDecision::Proceeding(json!({
            "ok": true,
            "mode": mode,
            "alreadyExiting": true
        })));
    }
    let status = exit_status(a).await?;
    if let Some(exp) = expected_revision.as_deref() {
        if exp != s(&status, "revision") {
            return Ok(ExitDecision::Conflict(status));
        }
    }
    let has_models = !status["models"].as_array().is_none_or(Vec::is_empty);
    let has_tasks = !status["jobs"].as_array().is_none_or(Vec::is_empty)
        || !status["runs"].as_array().is_none_or(Vec::is_empty)
        || !status["streams"].as_array().is_none_or(Vec::is_empty);
    let persistence_pending = status["persistencePending"].as_u64().unwrap_or(0);
    let has_active_work = has_models || has_tasks || persistence_pending > 0;
    if mode == "graceful" && has_active_work && !confirm {
        bail!("当前仍有活动模型、执行中任务或未落盘结果，请确认后再退出");
    }
    if a.scheduler.closing.swap(true, Ordering::AcqRel) {
        return Ok(ExitDecision::Proceeding(json!({
            "ok": true,
            "mode": mode,
            "alreadyExiting": true
        })));
    }
    if mode == "graceful" && persistence_pending > 0 {
        let (_remaining, unjournaled) = a.flush_pending_jobs(Duration::from_millis(1200)).await;
        if unjournaled > 0 {
            a.scheduler.closing.store(false, Ordering::Release);
            let latest = exit_status(a).await?;
            return Ok(ExitDecision::PersistencePending(latest));
        }
    }
    let watchdog = match ExitWatchdog::arm(Duration::from_secs(8)) {
        Ok(w) => w,
        Err(e) => {
            a.scheduler.closing.store(false, Ordering::Release);
            return Err(e);
        }
    };
    drop(op);
    write_exiting_marker(&a.root, mode);
    let app = a.clone();
    let force = mode == "force";
    let should_cancel = has_tasks;
    tokio::spawn(async move {
        if force {
            if should_cancel {
                cancel_all_fast(&app);
            }
            tokio::time::sleep(Duration::from_millis(60)).await;
            let _ = tokio::time::timeout(Duration::from_millis(1200), cleanup(&app)).await;
        } else {
            if should_cancel {
                let _ = tokio::time::timeout(Duration::from_secs(2), cancel_all_active(&app)).await;
                let deadline = Instant::now() + Duration::from_millis(1200);
                while Instant::now() < deadline && busy(&app) {
                    tokio::time::sleep(Duration::from_millis(60)).await;
                }
                let _ = app.flush_pending_jobs(Duration::from_millis(300)).await;
            }
            tokio::time::sleep(Duration::from_millis(150)).await;
            let _ = tokio::time::timeout(Duration::from_millis(3500), cleanup(&app)).await;
        }
        watchdog.disarm();
        std::process::exit(0);
    });
    Ok(ExitDecision::Proceeding(json!({
        "ok": true,
        "mode": mode,
        "alreadyExiting": false,
        "revision": status["revision"]
    })))
}

pub(super) async fn begin_exit(a: &App) -> Option<ExitWatchdog> {
    // Never force an exit while admission is undecided. A busy database or
    // operation returns control to the tray instead of blocking the event loop.
    let check = async {
        let _op = a.operations.lock().await;
        let app = a.clone();
        if tokio::task::spawn_blocking(move || {
            busy(&app) || !app.pending_jobs.lock().unwrap().is_empty()
        })
        .await
        .unwrap_or(true)
            || a.scheduler.closing.swap(true, Ordering::AcqRel)
        {
            return None;
        }
        match ExitWatchdog::arm(Duration::from_secs(8)) {
            Ok(w) => Some(w),
            Err(_) => {
                a.scheduler.closing.store(false, Ordering::Release);
                None
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(2), check)
        .await
        .ok()
        .flatten()
}
pub(super) fn busy(a: &App) -> bool {
    a.scheduler.streaming()
        || a.active_jobs().map_or(true, |jobs| !jobs.is_empty())
        || harness::active(a)
}
pub(super) async fn cleanup(a: &App) {
    let children = async {
        let ids = a.children.lock().await.keys().cloned().collect::<Vec<_>>();
        futures_util::future::join_all(ids.iter().map(|id| unload(a, id))).await;
    };
    let images = a.clone();
    let _ = tokio::time::timeout(Duration::from_secs(5), async {
        tokio::join!(children, voice::shutdown_all(a), async move {
            let _ = tokio::task::spawn_blocking(move || images::clear(&images, None)).await;
        });
    })
    .await;
}

fn local_authority(raw: &str) -> bool {
    ["localhost", "127.0.0.1", "[::1]"].into_iter().any(|name| {
        raw.eq_ignore_ascii_case(name)
            || raw.rsplit_once(':').is_some_and(|(host, port)| {
                host.eq_ignore_ascii_case(name)
                    && port.bytes().all(|b| b.is_ascii_digit())
                    && port.parse::<u16>().is_ok_and(|p| p != 0)
            })
    })
}
pub(super) async fn loopback_host(
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let mut hosts = req.headers().get_all("host").iter();
    if !hosts
        .next()
        .and_then(|v| v.to_str().ok())
        .is_some_and(local_authority)
        || hosts.next().is_some()
        || req
            .uri()
            .authority()
            .is_some_and(|a| !local_authority(a.as_str()))
    {
        return error(
            StatusCode::FORBIDDEN,
            "INVALID_HOST",
            "需要本机 Host".into(),
        );
    }
    next.run(req).await
}

pub(super) fn start(root: PathBuf) -> Result<()> {
    let rt = tokio::runtime::Runtime::new()?;
    let port = std::env::var("MODUHELM_PORT")
        .unwrap_or_else(|_| "17846".into())
        .parse::<u16>()?;
    let addr = format!("127.0.0.1:{port}");
    let base = format!("http://{addr}");
    let hidden = std::env::args().any(|s| s == "--background");
    let headless = std::env::args().any(|s| s == "--serve");
    let requested_safe = std::env::args().any(|x| x == "--safe-mode");
    if requested_safe && !hidden && !headless && core_mode(&addr, &root) == Some(false) {
        bail!("已有 Core 处于普通模式。请先处理活动任务，退出 Core 后再用 --safe-mode 启动。");
    }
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
            if let Some(safe) = core_mode(&addr, &root) {
                ensure!(
                    !requested_safe || safe,
                    "已有 Core 未进入安全模式，请先退出后重启"
                );
                if rt.block_on(activate_existing_viewer(&root, Duration::from_millis(0))) {
                    return Ok(());
                }
                let token = fs::read_to_string(root.join("token"))?;
                return desktop(
                    Viewer {
                        root,
                        base,
                        token,
                        safe,
                        attached: true,
                        core: None,
                    },
                    false,
                    None,
                );
            }
            ensure!(
                !requested_safe,
                "无法确认已有 Core 的安全模式，请先退出后重启"
            );
            bail!("无法确认端口上的 Core 属于此数据目录");
        }
    };
    // A fresh core (normal start or the supervisor restarting a crashed background core)
    // clears any graceful-exit marker before it starts serving again.
    let a = Core::open(root.clone(), base)?;
    let _ = fs::remove_file(root.join("core.exiting"));
    security::recover_leases(&root);
    rt.block_on(platform::ipc::listen(port, a.management.clone()))?;
    plugins::init(&a)?;
    rt.spawn(plugins::watch(a.clone()));
    rt.spawn(plugins::watch_pending_activations(a.clone()));
    let app = a.clone();
    rt.spawn_blocking(move || search::backfill(app));
    let shrink_app = a.clone();
    rt.spawn(async move {
        let mut last_rev = shrink_app.revision();
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            if shrink_app.scheduler.closing.load(Ordering::Acquire) {
                break;
            }
            if shrink_app.live.active_job_count() == 0
                && shrink_app.live.active_run_count() == 0
                && !shrink_app.scheduler.streaming()
            {
                let rev = shrink_app.revision();
                if rev != last_rev {
                    let a2 = shrink_app.clone();
                    let _ = tokio::task::spawn_blocking(move || a2.shrink_memory()).await;
                    last_rev = rev;
                }
            }
        }
    });
    platform::monitor(&rt, &a);
    let routes = Router::new()
        .route("/", axum::routing::get(index))
        .route("/recovery", axum::routing::get(index))
        .route("/classic", axum::routing::get(index))
        .fallback(api)
        .layer(axum::middleware::map_response(
            |mut response: Response| async move {
                response.headers_mut().insert(
                    "cache-control",
                    axum::http::HeaderValue::from_static("no-store"),
                );
                response
            },
        ))
        .layer(DefaultBodyLimit::max(24 * 1024 * 1024))
        .layer(axum::middleware::from_fn(loopback_host))
        .with_state(a.clone());
    if !headless {
        a.ui_starting.store(true, Ordering::Release);
    }
    rt.spawn(async move {
        let _ = axum::serve(listener, routes).await;
    });
    if headless {
        rt.block_on(std::future::pending::<()>())
    } else {
        rt.spawn(viewer::observe(a.clone()));
        let res = desktop(Viewer::local(&a), hidden, Some(a.clone()));
        a.ui_starting.store(false, Ordering::Release);
        a.ui_window_notify.notify_waiters();
        res?
    }
    Ok(())
}

#[test]
fn cp1_loopback_host_policy() {
    for host in [
        "localhost",
        "LOCALHOST:1",
        "[::1]",
        "[::1]:65535",
        "127.0.0.1:17846",
    ] {
        assert!(local_authority(host));
    }
    for host in [
        "localhost.",
        "127.0.0.1:",
        "localhost:0",
        "localhost:65536",
        "[::1]:-1",
        "localhost@evil.invalid",
        "example.test",
        "127.0.0.1.invalid",
        "::1",
        "127.1",
        "localhost,localhost",
    ] {
        assert!(!local_authority(host));
    }
}

#[test]
fn n05_disarmable_exit_watchdog_never_exits_after_disarm() -> Result<()> {
    let watchdog = ExitWatchdog::arm(Duration::from_millis(80))?;
    watchdog.disarm();
    std::thread::sleep(Duration::from_millis(160));
    Ok(())
}
