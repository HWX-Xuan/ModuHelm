use super::*;
pub(super) async fn begin_exit(a: &App) -> bool {
    let _op = a.operations.lock().await;
    !busy(a) && !a.scheduler.closing.swap(true, Ordering::AcqRel)
}
pub(super) fn busy(a: &App) -> bool {
    a.scheduler.streaming()
        || a.active_jobs().map_or(true, |jobs| !jobs.is_empty())
        || harness::active(a)
}
pub(super) async fn cleanup(a: &App) {
    let ids = a.children.lock().await.keys().cloned().collect::<Vec<_>>();
    for id in ids {
        let _ = unload(a, &id).await;
    }
    voice::shutdown_all(a).await;
    let _ = images::clear(a, None);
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
                let viewer = Core::attach(root.clone(), base.clone(), safe)?;
                return desktop(viewer, false, true);
            }
            ensure!(
                !requested_safe,
                "无法确认已有 Core 的安全模式，请先退出后重启"
            );
            fs::write(root.join("show.request"), "show")?;
            return Ok(());
        }
    };
    // A fresh core (normal start or the supervisor restarting a crashed background core)
    // clears any graceful-exit marker before it starts serving again.
    let _ = fs::remove_file(root.join("core.exiting"));
    let a = Core::open(root, base)?;
    rt.block_on(platform::ipc::listen(port, a.management.clone()))?;
    plugins::init(&a)?;
    rt.spawn(plugins::watch(a.clone()));
    let app = a.clone();
    rt.spawn_blocking(move || search::backfill(app));
    platform::monitor(&rt, &a);
    let routes = Router::new()
        .route("/", axum::routing::get(index))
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
