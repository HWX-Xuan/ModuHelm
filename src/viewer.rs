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
    pub core: Option<App>,
}
impl Viewer {
    pub fn local(a: &App) -> Self {
        Self {
            root: a.root.clone(),
            base: a.base.clone(),
            token: a.token.clone(),
            safe: a.plugins.safe,
            attached: false,
            core: Some(a.clone()),
        }
    }
}

pub const MAX_CHILD_WINDOWS: usize = 16;

#[derive(Clone, Debug, PartialEq)]
pub struct MonitorWorkArea {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub monitor: String,
    pub x_dip: f64,
    pub y_dip: f64,
    pub width_dip: f64,
    pub height_dip: f64,
    #[serde(default)]
    pub maximized: bool,
    #[serde(default)]
    pub always_on_top: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ResolvedPlacement {
    pub monitor: String,
    pub x_px: i32,
    pub y_px: i32,
    pub width_px: u32,
    pub height_px: u32,
    pub maximized: bool,
    pub always_on_top: bool,
    pub migrated: bool,
}

#[derive(Clone)]
struct ChildMeta {
    panel: String,
    kind: String,
}

fn child_registry() -> &'static std::sync::Mutex<HashMap<String, ChildMeta>> {
    static REG: OnceLock<std::sync::Mutex<HashMap<String, ChildMeta>>> = OnceLock::new();
    REG.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

pub fn url_encode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            use std::fmt::Write;
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

pub fn validate_child_panel(panel: &str) -> Result<()> {
    ensure!(
        !panel.is_empty()
            && panel.len() <= 128
            && !panel.starts_with(['.', ':'])
            && !panel.ends_with(['.', ':'])
            && !panel.contains("..")
            && !panel.contains("::")
            && panel
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':')),
        "面板或会话 ID 无效"
    );
    Ok(())
}

pub fn validate_child_kind(kind: &str) -> Result<()> {
    if kind.is_empty() {
        return Ok(());
    }
    ensure!(
        kind.len() <= 32
            && kind
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')),
        "子窗口类型 kind 无效"
    );
    Ok(())
}

pub fn is_child_label(lbl: &str) -> bool {
    (lbl.starts_with("child_") || lbl.starts_with("childh_"))
        && lbl
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn child_label(panel: &str) -> String {
    if panel.len() <= 64
        && panel
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        format!("child_{panel}")
    } else {
        let prefix: String = panel
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .take(28)
            .collect();
        let digest = package::sha(panel);
        format!("childh_{prefix}_{}", &digest[..12])
    }
}

pub fn child_url(
    base: &str,
    token: &str,
    panel: &str,
    label: &str,
    kind: &str,
    recover: Option<u64>,
) -> String {
    let query = match recover {
        Some(ts) => format!("/?recover={ts}"),
        None => "/".to_string(),
    };
    let kind_part = if kind.is_empty() {
        String::new()
    } else {
        format!("&kind={}", url_encode(kind))
    };
    format!(
        "{base}{query}#{token}?child={}&label={}{kind_part}",
        url_encode(panel),
        url_encode(label)
    )
}

pub fn theme_bg(theme_id: &str) -> Option<[u8; 3]> {
    match theme_id {
        "深灰" | "dark" => Some([0x13, 0x16, 0x1b]),
        "云白" => Some([0xff, 0xff, 0xff]),
        "暖砂" => Some([0xff, 0xfd, 0xf8]),
        "松林" => Some([0x10, 0x1a, 0x18]),
        "雾蓝" => Some([0x18, 0x23, 0x31]),
        "高对比" => Some([0x00, 0x00, 0x00]),
        "light" => Some([0xf5, 0xf7, 0xfa]),
        _ => None,
    }
}

pub fn parse_bg_rgb(v: &Value) -> Option<[u8; 3]> {
    if let Some(arr) = v.as_array() {
        if arr.len() == 3 {
            let r = u8::try_from(arr[0].as_u64()?).ok()?;
            let g = u8::try_from(arr[1].as_u64()?).ok()?;
            let b = u8::try_from(arr[2].as_u64()?).ok()?;
            return Some([r, g, b]);
        }
    }
    if let Some(hex) = v.as_str() {
        let h = hex.trim().trim_start_matches('#');
        if h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()) {
            let r = u8::from_str_radix(&h[0..2], 16).ok()?;
            let g = u8::from_str_radix(&h[2..4], 16).ok()?;
            let b = u8::from_str_radix(&h[4..6], 16).ok()?;
            return Some([r, g, b]);
        }
    }
    None
}

pub fn load_theme_rgb(root: &Path) -> (String, [u8; 3]) {
    let saved = read(root.join("theme-surface.json"));
    let theme_id = s(&saved, "themeId").to_owned();
    if let Some(rgb) = parse_bg_rgb(&saved["bg"]) {
        return (
            if theme_id.is_empty() {
                "深灰".to_owned()
            } else {
                theme_id
            },
            rgb,
        );
    }
    if let Some(rgb) = theme_bg(&theme_id) {
        return (theme_id, rgb);
    }
    ("深灰".to_owned(), [0x13, 0x16, 0x1b])
}

pub fn load_theme_color(root: &Path) -> tauri::window::Color {
    let (_, [r, g, b]) = load_theme_rgb(root);
    tauri::window::Color(r, g, b, 255)
}

pub fn save_theme_surface(root: &Path, theme_id: &str, bg: Option<[u8; 3]>) -> Result<[u8; 3]> {
    let rgb = bg
        .or_else(|| theme_bg(theme_id))
        .context("无效的主题或背景色")?;
    let payload = json!({
        "themeId": theme_id,
        "bg": [rgb[0], rgb[1], rgb[2]],
        "updatedAt": now()
    });
    let dest = root.join("theme-surface.json");
    let tmp = root.join(format!("theme-surface-{}.tmp", uid()));
    let _ = fs::create_dir_all(root);
    security::replace_bytes(&tmp, &dest, &serde_json::to_vec(&payload)?)?;
    if let Some(main) = main_window() {
        let color = tauri::window::Color(rgb[0], rgb[1], rgb[2], 255);
        for (k, win) in main.app_handle().webview_windows() {
            if k == "main" || is_child_label(&k) || k.starts_with("panel_") {
                let _ = win.set_background_color(Some(color));
            }
        }
    }
    Ok(rgb)
}

pub fn capture_dip_geometry(
    monitor: &MonitorWorkArea,
    outer_pos_px: (i32, i32),
    inner_size_px: (u32, u32),
    maximized: bool,
    always_on_top: bool,
) -> WindowGeometry {
    let scale = if monitor.scale.is_finite() && monitor.scale > 0.1 {
        monitor.scale
    } else {
        1.0
    };
    WindowGeometry {
        monitor: monitor.name.clone(),
        x_dip: (outer_pos_px.0 - monitor.x) as f64 / scale,
        y_dip: (outer_pos_px.1 - monitor.y) as f64 / scale,
        width_dip: inner_size_px.0 as f64 / scale,
        height_dip: inner_size_px.1 as f64 / scale,
        maximized,
        always_on_top,
    }
}

pub fn resolve_dip_geometry(
    saved: &WindowGeometry,
    monitors: &[MonitorWorkArea],
    fallback_monitor: Option<&str>,
    min_dip: (f64, f64),
) -> Option<ResolvedPlacement> {
    if monitors.is_empty() {
        return None;
    }
    let (target, migrated) = if let Some(m) = monitors.iter().find(|m| m.name == saved.monitor) {
        (m, false)
    } else if let Some(m) =
        fallback_monitor.and_then(|name| monitors.iter().find(|m| m.name == name))
    {
        (m, true)
    } else {
        (&monitors[0], true)
    };
    let scale = if target.scale.is_finite() && target.scale > 0.1 {
        target.scale
    } else {
        1.0
    };
    let min_w = (min_dip.0 * scale).round().max(1.0) as u32;
    let min_h = (min_dip.1 * scale).round().max(1.0) as u32;
    let max_w = target.width.max(min_w);
    let max_h = target.height.max(min_h);
    let width_px = ((saved.width_dip * scale).round() as u32).clamp(min_w, max_w);
    let height_px = ((saved.height_dip * scale).round() as u32).clamp(min_h, max_h);
    let max_dx = target.width.saturating_sub(width_px) as i32;
    let max_dy = target.height.saturating_sub(height_px) as i32;
    let dx = ((saved.x_dip * scale).round() as i32).clamp(0, max_dx);
    let dy = ((saved.y_dip * scale).round() as i32).clamp(0, max_dy);
    Some(ResolvedPlacement {
        monitor: target.name.clone(),
        x_px: target.x + dx,
        y_px: target.y + dy,
        width_px,
        height_px,
        maximized: saved.maximized,
        always_on_top: saved.always_on_top,
        migrated,
    })
}

fn geometry_file(root: &Path) -> PathBuf {
    root.join("window-geometry.json")
}

pub fn load_geometry_map(root: &Path) -> HashMap<String, WindowGeometry> {
    let raw = read(geometry_file(root));
    serde_json::from_value(raw).unwrap_or_default()
}

pub fn save_geometry_entry(root: &Path, key: &str, geo: WindowGeometry) -> Result<()> {
    let mut map = load_geometry_map(root);
    if map.len() >= 128 && !map.contains_key(key) {
        if let Some(first) = map.keys().next().cloned() {
            map.remove(&first);
        }
    }
    map.insert(key.to_owned(), geo);
    let dest = geometry_file(root);
    let tmp = root.join(format!("window-geometry-{}.tmp", uid()));
    let _ = fs::create_dir_all(root);
    security::replace_bytes(&tmp, &dest, &serde_json::to_vec(&map)?)?;
    Ok(())
}

fn monitor_work_area(m: &tauri::Monitor) -> MonitorWorkArea {
    let area = m.work_area();
    MonitorWorkArea {
        name: m.name().cloned().unwrap_or_else(|| "primary".to_owned()),
        x: area.position.x,
        y: area.position.y,
        width: area.size.width,
        height: area.size.height,
        scale: m.scale_factor(),
    }
}

fn available_work_areas(w: &tauri::WebviewWindow) -> Vec<MonitorWorkArea> {
    w.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(monitor_work_area)
        .collect()
}

fn capture_window_geometry(w: &tauri::WebviewWindow) -> Option<WindowGeometry> {
    let m = w.current_monitor().ok()??;
    let pos = w.outer_position().ok()?;
    let size = w.inner_size().ok()?;
    let maximized = w.is_maximized().unwrap_or(false);
    let always_on_top = w.is_always_on_top().unwrap_or(false);
    Some(capture_dip_geometry(
        &monitor_work_area(&m),
        (pos.x, pos.y),
        (size.width, size.height),
        maximized,
        always_on_top,
    ))
}

fn apply_saved_geometry(
    root: &Path,
    key: &str,
    w: &tauri::WebviewWindow,
    fallback_monitor: Option<&str>,
    min_dip: (f64, f64),
) {
    let map = load_geometry_map(root);
    let Some(saved) = map.get(key) else {
        return;
    };
    let monitors = available_work_areas(w);
    let Some(placed) = resolve_dip_geometry(saved, &monitors, fallback_monitor, min_dip) else {
        return;
    };
    let _ = w.set_size(tauri::PhysicalSize::new(placed.width_px, placed.height_px));
    let _ = w.set_position(tauri::PhysicalPosition::new(placed.x_px, placed.y_px));
    if placed.always_on_top {
        let _ = w.set_always_on_top(true);
    }
    if placed.maximized {
        let _ = w.maximize();
    }
}

/// Preserve native Windows frameless drag, Aero Snap and Win+Shift+Left/Right
/// monitor moves without adding a titlebar caption.
#[cfg(windows)]
fn ensure_frameless_snap(w: &tauri::WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, GWL_STYLE, WS_MAXIMIZEBOX, WS_MINIMIZEBOX,
        WS_SYSMENU, WS_THICKFRAME,
    };
    if let Ok(h) = w.hwnd() {
        let hwnd = h.0 as windows_sys::Win32::Foundation::HWND;
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let want = (WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX | WS_SYSMENU) as isize;
            if (style & want) != want {
                SetWindowLongPtrW(hwnd, GWL_STYLE, style | want);
            }
        }
    }
}
#[cfg(not(windows))]
fn ensure_frameless_snap(_w: &tauri::WebviewWindow) {}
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
    let action = s(&req, "action");
    if action == "setTheme" {
        let theme = s(req, "themeId");
        let bg = parse_bg_rgb(&req["bg"]);
        let rgb = save_theme_surface(&a.root, theme, bg)?;
        return Ok(json!({"ok":true,"themeId":theme,"bg":[rgb[0],rgb[1],rgb[2]]}));
    }
    if action == "geometry" {
        let key = s(req, "key");
        if req["op"] == "save" && !key.is_empty() {
            let geo: WindowGeometry = serde_json::from_value(req["geometry"].clone())?;
            save_geometry_entry(&a.root, key, geo.clone())?;
            return Ok(json!({"ok":true,"key":key,"geometry":geo}));
        }
        return Ok(json!({"geometry":load_geometry_map(&a.root)}));
    }
    if action == "children" {
        let reg = child_registry().lock().unwrap();
        let mut panels = Vec::new();
        let mut items = Vec::new();
        for k in handle.webview_windows().into_keys() {
            if is_child_label(&k) {
                let fallback = k
                    .strip_prefix("childh_")
                    .or_else(|| k.strip_prefix("child_"))
                    .unwrap_or(&k);
                let (panel, kind) = reg
                    .get(&k)
                    .map(|m| (m.panel.clone(), m.kind.clone()))
                    .unwrap_or_else(|| (fallback.to_string(), String::new()));
                panels.push(panel.clone());
                items.push(json!({"label":k,"panel":panel,"kind":kind}));
            }
        }
        return Ok(json!({"panels":panels,"windows":items}));
    }
    if action == "closeOrphans" {
        for (k, win) in handle.webview_windows() {
            if is_child_label(&k) {
                let _ = win.close();
            }
        }
        return Ok(json!({"ok":true}));
    }
    if action == "recallAll" {
        let target_mon = main
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| main.primary_monitor().ok().flatten())
            .or_else(|| main.available_monitors().ok()?.into_iter().next());
        let Some(mon) = target_mon else {
            return Ok(json!({"ok":true,"recalled":[]}));
        };
        let area = monitor_work_area(&mon);
        let mut recalled = Vec::new();
        let mut idx = 0i32;
        for (k, win) in handle.webview_windows() {
            if !is_child_label(&k) && !k.starts_with("panel_") && !k.starts_with("widget_") {
                continue;
            }
            let size = win
                .inner_size()
                .unwrap_or(tauri::PhysicalSize::new(820, 630));
            let w_px = size.width.min(area.width.max(320));
            let h_px = size.height.min(area.height.max(240));
            let step = ((28.0 * area.scale).round() as i32).max(16);
            let max_dx = area.width.saturating_sub(w_px) as i32;
            let max_dy = area.height.saturating_sub(h_px) as i32;
            let x = area.x + (step * (idx + 1)).min(max_dx).max(0);
            let y = area.y + (step * (idx + 1)).min(max_dy).max(0);
            let _ = win.unminimize();
            let _ = win.set_size(tauri::PhysicalSize::new(w_px, h_px));
            let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
            let _ = win.show();
            recalled.push(k);
            idx += 1;
        }
        return Ok(json!({"ok":true,"monitor":area.name,"recalled":recalled}));
    }
    if action == "openChild" {
        let panel = if !s(req, "panel").is_empty() {
            s(req, "panel")
        } else {
            s(req, "child")
        };
        let kind = s(req, "kind");
        validate_child_panel(panel)?;
        validate_child_kind(kind)?;
        let label = child_label(panel);
        if let Some(existing) = handle.get_webview_window(&label) {
            let reg_meta = child_registry().lock().unwrap().get(&label).cloned();
            if let Some(meta) = reg_meta {
                ensure!(
                    meta.panel == panel && (kind.is_empty() || meta.kind == kind),
                    "子窗口标签冲突：已有窗口 ({}, {}) 与请求 ({panel}, {kind}) 不匹配",
                    meta.panel,
                    meta.kind
                );
                let _ = existing.show();
                let _ = existing.unminimize();
                let _ = existing.set_focus();
                return Ok(
                    json!({"label":label,"panel":meta.panel,"kind":meta.kind,"existing":true}),
                );
            }
            let _ = existing.show();
            let _ = existing.unminimize();
            let _ = existing.set_focus();
            return Ok(json!({"label":label,"panel":panel,"kind":kind,"existing":true}));
        }
        let open_count = handle
            .webview_windows()
            .keys()
            .filter(|k| is_child_label(k))
            .count();
        ensure!(
            open_count < MAX_CHILD_WINDOWS,
            "已达到独立子窗口上限（最多 {MAX_CHILD_WINDOWS} 个）"
        );
        let url = child_url(&a.base, &a.token, panel, &label, kind, None);
        let origin = a.base.clone();
        let management_origin = origin.clone();
        let bg_color = load_theme_color(&a.root);
        let bwin = tauri::WebviewWindowBuilder::new(
            &handle,
            &label,
            tauri::WebviewUrl::External(url.parse()?),
        )
        .on_navigation(move |u| u.origin().ascii_serialization() == origin)
        .data_directory(a.root.join("webview"))
        .title("ModuHelm 独立面板")
        .decorations(false)
        .resizable(true)
        .maximizable(true)
        .minimizable(true)
        .background_color(bg_color)
        .initialization_script("if(window.top===window){window.moduHelmNative=true;window.__mhAdmin=new Promise(resolve=>{window.__mhAuthorize=k=>{delete window.__mhAuthorize;resolve(k)}})}")
        .on_page_load(move |w,event|{if event.event()==tauri::webview::PageLoadEvent::Finished{inject(&w,&management_origin)}})
        .inner_size(820., 630.)
        .min_inner_size(360., 260.)
        .visible(false)
        .build()?;
        ensure_frameless_snap(&bwin);
        let main_mon = main
            .current_monitor()
            .ok()
            .flatten()
            .and_then(|m| m.name().cloned());
        apply_saved_geometry(&a.root, panel, &bwin, main_mon.as_deref(), (360., 260.));
        child_registry().lock().unwrap().insert(
            label.clone(),
            ChildMeta {
                panel: panel.to_owned(),
                kind: kind.to_owned(),
            },
        );
        native::bridge(&bwin, a.base.clone());
        let win_ref = bwin.clone();
        let root_ref = a.root.clone();
        let panel_owned = panel.to_owned();
        let kind_owned = kind.to_owned();
        let label_owned = label.clone();
        let core_ref = a.core.clone();
        let viewer_base = a.base.clone();
        let viewer_token = a.token.clone();
        bwin.on_window_event(move |e| match e {
            tauri::WindowEvent::CloseRequested { .. } => {
                if let Some(geo) = capture_window_geometry(&win_ref) {
                    let _ = save_geometry_entry(&root_ref, &panel_owned, geo);
                }
            }
            tauri::WindowEvent::Destroyed => {
                child_registry().lock().unwrap().remove(&label_owned);
                let payload =
                    json!({"label":label_owned,"panel":panel_owned,"kind":kind_owned});
                if let Some(ref core) = core_ref {
                    core.events.emit(
                        "window.closed",
                        "window",
                        &Value::Null,
                        &Value::Null,
                        payload,
                    );
                } else {
                    // Attached Viewer: notify main WebView immediately AND forward to Core
                    // so the event bus / SSE subscribers observe window.closed without waiting.
                    if let Some(main_win) = main_window() {
                        let p_js =
                            serde_json::to_string(&panel_owned).unwrap_or_else(|_| "\"\"".into());
                        let l_js =
                            serde_json::to_string(&label_owned).unwrap_or_else(|_| "\"\"".into());
                        let k_js =
                            serde_json::to_string(&kind_owned).unwrap_or_else(|_| "\"\"".into());
                        let _ = main_win.eval(&format!(
                            "if(typeof handleNativeWindowClosed==='function')handleNativeWindowClosed({p_js},{l_js},{k_js});window.dispatchEvent(new CustomEvent('mh:window-closed',{{detail:{payload}}}))"
                        ));
                    }
                    let base = viewer_base.clone();
                    let token = viewer_token.clone();
                    let lbl = label_owned.clone();
                    let pnl = panel_owned.clone();
                    let knd = kind_owned.clone();
                    std::thread::spawn(move || {
                        notify_core_child_closed(&base, &token, &lbl, &pnl, &knd);
                    });
                }
            }
            _ => {}
        });
        let _ = bwin.show();
        let _ = bwin.set_focus();
        return Ok(json!({"label":label,"panel":panel,"kind":kind,"existing":false}));
    }
    let resolved_label = if label.is_empty() && !s(req, "panel").is_empty() {
        child_label(s(req, "panel"))
    } else {
        label.to_owned()
    };
    let valid_child_label = is_child_label;
    if action == "closeChild" {
        ensure!(valid_child_label(&resolved_label), "子窗口 ID 无效");
        if let Some(win) = handle.get_webview_window(&resolved_label) {
            let _ = win.close();
        }
        let _ = main.show();
        let _ = main.set_focus();
        return Ok(json!({"ok":true}));
    }
    if action == "focusChild" {
        ensure!(valid_child_label(&resolved_label), "子窗口 ID 无效");
        if let Some(win) = handle.get_webview_window(&resolved_label) {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
        return Ok(json!({"ok":true}));
    }
    let w = if resolved_label.is_empty() || resolved_label == "main" {
        main.clone()
    } else {
        ensure!(valid_child_label(&resolved_label), "子窗口 ID 无效");
        handle
            .get_webview_window(&resolved_label)
            .context("子窗口不存在")?
    };
    match action {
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
        "top" | "setAlwaysOnTop" => {
            let on = req
                .get("on")
                .or_else(|| req.get("alwaysOnTop"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            w.set_always_on_top(on)?;
            if let Some(mut geo) = capture_window_geometry(&w) {
                geo.always_on_top = on;
                let geo_key = if resolved_label.is_empty() || resolved_label == "main" {
                    "main".to_owned()
                } else {
                    child_registry()
                        .lock()
                        .unwrap()
                        .get(&resolved_label)
                        .map(|m| m.panel.clone())
                        .unwrap_or_else(|| resolved_label.clone())
                };
                let _ = save_geometry_entry(&a.root, &geo_key, geo);
            }
        }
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
                .layer(axum::middleware::from_fn(loopback_host))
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
            let bg_color = load_theme_color(&a.root);
            let w = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::External(format!("{}/{}#{}", a.base, if std::env::args().any(|x|x=="--recovery"){"recovery"}else{""}, a.token).parse()?),
            )
            .on_navigation(move |u| u.origin().ascii_serialization() == origin)
            .data_directory(a.root.join("webview"))
            .title("ModuHelm 万象坞")
            .decorations(false)
            .resizable(true)
            .maximizable(true)
            .minimizable(true)
            .background_color(bg_color)
            .initialization_script("if(window.top===window){window.moduHelmNative=true;window.__mhAdmin=new Promise(resolve=>{window.__mhAuthorize=k=>{delete window.__mhAuthorize;resolve(k)}})}")
        .on_page_load(move |w,event|{if event.event()==tauri::webview::PageLoadEvent::Finished{inject(&w,&management_origin)}})
            .inner_size(1320., 840.)
            .min_inner_size(900., 600.)
            .visible(false)
            .build()?;
            ensure_frameless_snap(&w);
            apply_saved_geometry(&a.root, "main", &w, None, (900., 600.));
            if !hidden {
                let _ = w.show();
            }
            native::bridge(&w,a.base.clone());
            MAIN.set(w.clone()).map_err(|_| "重复的桌面窗口")?;
            if let Some(ep) = window_endpoint.as_ref() {
                let _ = fs::write(
                    a.root.join("viewer-window.json"),
                    json!({"base": a.base, "endpoint": ep, "pid": std::process::id(), "at": now()}).to_string(),
                );
            }
            if let Some(ref core) = owner {
                core.ui_starting.store(false, Ordering::Release);
                core.ui_window_notify.notify_waiters();
            }
            let win = w.clone();
            let main_root = a.root.clone();
            w.on_window_event(move |e| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    if let Some(geo) = capture_window_geometry(&win) {
                        let _ = save_geometry_entry(&main_root, "main", geo);
                    }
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
                            let status = service::exit_status(&core).await.ok();
                            let can_exit = status
                                .as_ref()
                                .and_then(|s| s["canExitImmediately"].as_bool())
                                .unwrap_or(false);
                            let main_online = h.get_webview_window("main").is_some()
                                && core.ui_ready.load(Ordering::Relaxed) == std::process::id();
                            if !can_exit && main_online {
                                show(&h);
                                let payload = status.unwrap_or_else(|| json!({"scope":"core","canExitImmediately":false}));
                                core.events.emit(
                                    "exit.confirm",
                                    "core",
                                    &Value::Null,
                                    &Value::Null,
                                    payload.clone(),
                                );
                                if let Some(main) = h.get_webview_window("main") {
                                    let _ = main.eval(&format!(
                                        "window.dispatchEvent(new CustomEvent('mh:exit-confirm',{{detail:{payload}}}))"
                                    ));
                                }
                                return;
                            }
                            let Some(watchdog) = begin_exit(&core).await else {
                                show(&h);
                                return;
                            };
                            service::write_exiting_marker(&core.root, "graceful");
                            cleanup(&core).await;
                            watchdog.disarm();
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
        } else if is_child_label(&label) {
            let fallback = label
                .strip_prefix("childh_")
                .or_else(|| label.strip_prefix("child_"))
                .unwrap_or(&label);
            let (panel, kind) = child_registry()
                .lock()
                .unwrap()
                .get(&label)
                .map(|m| (m.panel.clone(), m.kind.clone()))
                .unwrap_or_else(|| (fallback.to_string(), String::new()));
            child_url(&a.base, &a.token, &panel, &label, &kind, Some(now()))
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

fn notify_core_child_closed(base: &str, token: &str, label: &str, panel: &str, kind: &str) {
    use std::io::Read;
    let Ok(port) = base.rsplit(':').next().unwrap_or("").parse::<u16>() else {
        return;
    };
    let mut buf = [0u8; 64];
    let Ok(admin_key) = fs::File::open(security::pipe(port)).and_then(|mut f| {
        f.read_exact(&mut buf)?;
        Ok(String::from_utf8_lossy(&buf).into_owned())
    }) else {
        return;
    };
    let body = json!({
        "action": "childClosed",
        "label": label,
        "panel": panel,
        "kind": kind
    })
    .to_string();
    let addr = format!("127.0.0.1:{port}");
    let Ok(sock) = addr.parse() else { return };
    let Ok(mut stream) = std::net::TcpStream::connect_timeout(&sock, Duration::from_millis(500))
    else {
        return;
    };
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    use std::io::Write;
    let _ = write!(
        stream,
        "POST /api/window HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\nX-ModuHelm-Management: {admin_key}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let mut sink = [0u8; 256];
    let _ = stream.read(&mut sink);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn child_panel_whitelist_and_url_encoding() {
        for ok in [
            "s_abc-123",
            "550e8400-e29b-41d4-a716-446655440000",
            "dialog:settings",
            "dialog:dock",
            "dialog:plugins",
            "params.v1",
        ] {
            assert!(validate_child_panel(ok).is_ok(), "{ok}");
            let lbl = child_label(ok);
            assert!(is_child_label(&lbl), "{lbl}");
        }
        // N-09: hashed child labels use distinct childh_ namespace and can never collide with direct labels.
        let hashed = child_label("dialog:settings");
        assert!(hashed.starts_with("childh_"), "{hashed}");
        let suffix = hashed.strip_prefix("childh_").unwrap();
        let direct = child_label(suffix);
        assert!(direct.starts_with("child_"), "{direct}");
        assert_ne!(hashed, direct);
        for bad in [
            "",
            "../secret",
            "dialog::settings",
            ":leading",
            "trailing:",
            "has space",
            "a?b=1",
            "a#frag",
            "a/b",
            "a\\b",
        ] {
            assert!(validate_child_panel(bad).is_err(), "{bad}");
        }
        let lbl = child_label("dialog:settings");
        let url = child_url(
            "http://127.0.0.1:17846",
            "tok",
            "dialog:settings",
            &lbl,
            "dialog",
            None,
        );
        assert!(url.contains("child=dialog%3Asettings"));
        assert!(url.contains("&kind=dialog"));
    }

    #[test]
    fn dip_geometry_mixed_dpi_negative_coords_and_unplugged_fallback() {
        let primary = MonitorWorkArea {
            name: "DISPLAY1".into(),
            x: 0,
            y: 0,
            width: 2560,
            height: 1440,
            scale: 1.5,
        };
        let left_secondary = MonitorWorkArea {
            name: "DISPLAY2".into(),
            x: -1920,
            y: 120,
            width: 1920,
            height: 1080,
            scale: 1.0,
        };
        // Window located on negative-X secondary monitor at (-1800, 200) size 800x600.
        let saved = capture_dip_geometry(&left_secondary, (-1800, 200), (800, 600), false, true);
        assert_eq!(saved.monitor, "DISPLAY2");
        assert_eq!(saved.x_dip, 120.0);
        assert_eq!(saved.y_dip, 80.0);
        assert_eq!(saved.width_dip, 800.0);
        assert_eq!(saved.height_dip, 600.0);
        assert!(saved.always_on_top);

        // Restoring with both monitors connected preserves exact negative-X coordinates.
        let same = resolve_dip_geometry(
            &saved,
            &[primary.clone(), left_secondary.clone()],
            Some("DISPLAY1"),
            (360.0, 260.0),
        )
        .unwrap();
        assert!(!same.migrated);
        assert_eq!(same.monitor, "DISPLAY2");
        assert_eq!((same.x_px, same.y_px), (-1800, 200));
        assert_eq!((same.width_px, same.height_px), (800, 600));

        // Secondary monitor unplugged -> auto-migrates to DISPLAY1 (1.5x scale) in DIP!
        let migrated =
            resolve_dip_geometry(&saved, &[primary], Some("DISPLAY1"), (360.0, 260.0)).unwrap();
        assert!(migrated.migrated);
        assert_eq!(migrated.monitor, "DISPLAY1");
        assert_eq!((migrated.width_px, migrated.height_px), (1200, 900));
        assert_eq!((migrated.x_px, migrated.y_px), (180, 120));
        assert!(migrated.always_on_top);
    }

    #[test]
    fn theme_surface_persists_rgb() -> Result<()> {
        let dir = std::env::temp_dir().join(format!("mh-theme-{}", uid()));
        fs::create_dir_all(&dir)?;
        let rgb = save_theme_surface(&dir, "云白", None)?;
        assert_eq!(rgb, [255, 255, 255]);
        let (tid, loaded) = load_theme_rgb(&dir);
        assert_eq!(tid, "云白");
        assert_eq!(loaded, [255, 255, 255]);
        let _ = fs::remove_dir_all(&dir);
        Ok(())
    }
}
