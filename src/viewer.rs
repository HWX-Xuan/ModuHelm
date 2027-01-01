use super::*;
use tauri::Manager;
pub mod surfaces;

// An attached viewer holds no Core, database connection, credentials pipe server or scheduler.
#[derive(Clone)]
pub(super) struct Viewer {
    pub root: PathBuf,
    pub base: String,
    pub token: String,
    pub safe: bool,
    pub attached: bool,
}
impl Viewer {
    pub fn local(a: &App) -> Self {
        Self {
            root: a.root.clone(),
            base: a.base.clone(),
            token: a.token.clone(),
            safe: a.plugins.safe,
            attached: false,
        }
    }
}
static MAIN: OnceLock<tauri::WebviewWindow> = OnceLock::new();
pub fn main_window() -> Option<tauri::WebviewWindow> {
    MAIN.get().cloned()
}
pub fn display_pid(a: &App) -> Option<u32> {
    if MAIN.get().is_some() {
        return Some(std::process::id());
    }
    let info = read(a.root.join("viewer-window.json"));
    let pid = u32::try_from(info["pid"].as_u64()?).ok()?;
    (pid > 0 && info["base"] == a.base && !security::owner_dead(pid)).then_some(pid)
}
pub fn inject(w: &tauri::WebviewWindow, base: &str) {
    if w.url().ok().is_none_or(|url| {
        url.origin().ascii_serialization() != base || !matches!(url.path(), "/" | "/recovery")
    }) {
        return;
    }
    let Ok(port) = base.rsplit(':').next().unwrap_or("").parse() else {
        return;
    };
    use std::io::Read;
    let mut buf = [0u8; 64];
    if fs::File::open(security::pipe(port))
        .and_then(|mut f| f.read_exact(&mut buf))
        .is_ok()
    {
        let Ok(key) = std::str::from_utf8(&buf) else {
            return;
        };
        if key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()) {
            let _=w.eval(format!("if(location.origin==='{base}'&&['/','/recovery'].includes(location.pathname))window.__mhAuthorize?.('{key}')"));
        }
    }
}

fn push_appearance(a: &App) {
    let appearance = a.plugins.appearance.lock().unwrap().clone();
    surfaces::notify(json!({"type":"mh:host-env","appearance":appearance}));
}

// Native plugin surfaces consume the same replay ring as the main WebView.
pub async fn observe(a: App) {
    let mut wake = a.events.subscribe_local();
    let mut pos = a.events.cursor();
    let scopes = ["*".to_string()];
    loop {
        while let Some(evt) = a.events.next(&mut pos, &scopes) {
            match s(&evt, "type") {
                "stream.gap" => {
                    surfaces::notify(json!({"type":"mh:statistics-changed"}));
                    surfaces::notify(json!({"type":"mh:settings-changed"}));
                    push_appearance(&a);
                }
                "host.appearance.changed" => push_appearance(&a),
                "plugin.settings.changed" => {
                    surfaces::notify(json!({"type":"mh:settings-changed"}))
                }
                "plugin.binding.changed" => {
                    surfaces::notify(json!({"type":"mh:statistics-changed"}))
                }
                "job.state" | "run.state"
                    if !matches!(s(&evt["data"], "state"), "running" | "waiting" | "queued") =>
                {
                    if let Some(sid) = evt["sessionId"].as_str().filter(|id| !id.is_empty()) {
                        surfaces::changed(&a, sid)
                    }
                }
                _ => {}
            }
        }
        if wake.changed().await.is_err() {
            break;
        }
    }
}

pub(super) fn reveal_window(w: &tauri::WebviewWindow) {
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
pub(super) fn window_action(a: &Viewer, req: &Value) -> Result<Value> {
    let main = main_window().context("不在桌面应用中")?;
    let handle = main.app_handle().clone();
    let label = s(&req, "label");
    if s(req, "action") == "detach" {
        // Only an independent viewer may exit while the Core has live work.
        ensure!(a.attached, "主窗口与 Core 同进程，请使用隐藏窗口");
        let pid = std::process::id();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            handle.exit(0);
        });
        return Ok(json!({"ok":true,"pid":pid}));
    }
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
        .on_page_load(move |w,event|{if event.event()==tauri::webview::PageLoadEvent::Finished{inject(&w,&management_origin)}})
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
    State(st): State<(Viewer, String)>,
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
        native::notify(&st.0.base, &req["payload"]).await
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
fn start_window_server(a: &Viewer) -> Option<String> {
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

pub fn no_display() -> Response {
    error(
        StatusCode::BAD_REQUEST,
        "no_ui",
        "没有可用的桌面窗口，请打开 ModuHelm 后重试".into(),
    )
}

/// Used by the headless core (or any core without a window handle): forward the window
/// operation to the attached GUI process registered in viewer-window.json.
pub(super) async fn proxy_window(a: &App, req: &Value) -> Result<Response> {
    if display_pid(a).is_none() {
        return Ok(no_display());
    }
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
        .timeout(Duration::from_secs(8))
        .json(req)
        .send()
        .await
        .context("桌面窗口已关闭或无法连接，请重新打开 ModuHelm")?;
    let status = r.status();
    let body: Value = r.json().await.unwrap_or_else(
        |_| json!({"error":{"code":"WINDOW_CONTROL","message":"窗口控制回复无效"}}),
    );
    let code = StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    Ok((code, js(body)).into_response())
}

pub(super) fn desktop(a: Viewer, hidden: bool, owner: Option<App>) -> Result<()> {
    use tauri::{menu::MenuBuilder, tray::TrayIconBuilder, WebviewUrl, WebviewWindowBuilder};
    // The viewer process exposes its own window controls; the core proxies to this file.
    let supervise = owner.is_none();
    let window_endpoint = start_window_server(&a);
    tauri::Builder::default()
        .setup(move |app| {
            let origin = a.base.clone();let management_origin=origin.clone();
            let w = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::External(format!("{}/{}#{}", a.base, if std::env::args().any(|x|x=="--recovery"){"recovery"}else{""}, a.token).parse()?),
            )
            .on_navigation(move |u| u.origin().ascii_serialization() == origin)
            .data_directory(a.root.join("webview"))
            .title("ModuHelm 万象坞")
            .decorations(false)

            .initialization_script("if(window.top===window){window.moduHelmNative=true;window.__mhAdmin=new Promise(resolve=>{window.__mhAuthorize=k=>{delete window.__mhAuthorize;resolve(k)}})}")
        .on_page_load(move |w,event|{if event.event()==tauri::webview::PageLoadEvent::Finished{inject(&w,&management_origin)}})
            .inner_size(1320., 840.)
            .min_inner_size(900., 600.)
            .visible(!hidden)
            .build()?;
            native::bridge(&w,a.base.clone());
            MAIN.set(w.clone()).map_err(|_| "重复的桌面窗口")?;
            if let Some(ep) = window_endpoint.as_ref() {
                let _ = fs::write(
                    a.root.join("viewer-window.json"),
                    json!({"base": a.base, "endpoint": ep, "pid": std::process::id(), "at": now()}).to_string(),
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
                .text("recovery", "宿主恢复")
                .text("exit", if supervise {"关闭桌面，保留后台任务"} else {"退出（任务运行时请先取消）"})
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
                    if event.id.as_ref()=="recovery" {
                        if let Some(main)=app.get_webview_window("main"){
                            if let Ok(url)=format!("{}/recovery#{}",b.base,b.token).parse(){let _=main.navigate(url);}
                            reveal_window(&main);
                        }
                    } else if event.id.as_ref() == "exit" {
                        let Some(core) = owner.clone() else { app.exit(0); return; };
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
            if supervise {
                std::thread::spawn(move || supervise_backend(a));
            }
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}
pub(super) fn core_mode(addr: &str, root: &Path) -> Option<bool> {
    use std::io::{Read, Write};
    let token = fs::read_to_string(root.join("token")).ok()?;
    let mut stream =
        std::net::TcpStream::connect_timeout(&addr.parse().ok()?, Duration::from_millis(400))
            .ok()?;
    stream
        .set_read_timeout(Some(Duration::from_millis(700)))
        .ok()?;
    write!(stream,"GET /api/status HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nConnection: close\r\n\r\n").ok()?;
    let mut response = String::new();
    stream.take(32768).read_to_string(&mut response).ok()?;
    let (headers, body) = response.split_once("\r\n\r\n")?;
    if !headers.starts_with("HTTP/1.1 200 ") {
        return None;
    }
    let status: Value = serde_json::from_str(body).ok()?;
    // Never report an unverified older Core as safe.
    status["safeMode"].as_bool()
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
fn reload_viewer_windows(a: &Viewer) {
    let main = match main_window() {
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
                    recovery_log(
                        &a.root,
                        &format!("reload {label} failed: {}", access::redact(&e.to_string())),
                    );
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
fn supervise_backend(a: Viewer) {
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
    let mut safe = a.safe;
    let mut missing = 0u32;
    let mut recovering = false;
    let mut last_spawn: Option<Instant> = None;
    loop {
        if let Some(mode) = core_mode(&addr, &a.root) {
            safe = mode;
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
            if let Some(w) = main_window() {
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
            if safe {
                cmd.arg("--safe-mode");
            }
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
pub(super) fn single_instance_claim(root: &Path, port: u16) -> bool {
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
pub(super) fn single_instance_claim(_root: &Path, _port: u16) -> bool {
    true
}

/// A second launch never creates another viewer (or another core). It asks the
/// process that owns the window helper to reveal + focus its existing window.
pub(super) async fn activate_existing_viewer(root: &Path, timeout: Duration) -> bool {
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
