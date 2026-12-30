use super::*;
use plugins::{Instance, Surface};
pub fn session(a: &App, r: &Value, fixed: bool) -> Result<String> {
    let id = s(r, "sessionId");
    ensure!(!fixed || !id.is_empty(), "需要固定会话");
    if !id.is_empty() {
        let exists = a.db.lock().unwrap().query_row(
            "SELECT EXISTS(SELECT 1 FROM conversation_sessions WHERE id=?)",
            [id],
            |r| r.get::<_, bool>(0),
        )?;
        if !exists {
            ensure!(!fixed, "会话不存在");
            return Ok(String::new());
        }
    }
    Ok(id.into())
}
use tauri::Manager;
fn page(body: String, sandbox: bool) -> Response {
    let csp = if sandbox {
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
    } else {
        "default-src 'none'; frame-src 'self'; script-src 'unsafe-inline'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
    };
    (
        [
            ("Content-Security-Policy", csp),
            ("Cache-Control", "no-store"),
            ("Referrer-Policy", "no-referrer"),
            ("X-Content-Type-Options", "nosniff"),
            (
                "Permissions-Policy",
                "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()",
            ),
        ],
        Html(body),
    )
        .into_response()
}
pub fn render(a: &App, path: &str) -> Result<Response> {
    let map = a.plugins.instances.lock().unwrap();
    let mut relative = "";
    let (key, i, wrapper) = if let Some(k) = path.strip_prefix("/widget/") {
        let (key, i) = map
            .iter()
            .find(|(_, i)| i.window == k && !k.is_empty())
            .context("invalid")?;
        (key.as_str(), i, true)
    } else {
        let asset = path.strip_prefix("/plugin-ui/").context("invalid")?;
        let (asset, name) = asset.split_once('/').unwrap_or((asset, ""));
        relative = name;
        let (k, i) = map
            .iter()
            .find(|(_, v)| v.asset == asset)
            .context("invalid")?;
        (k.as_str(), i, false)
    };
    let p = a.get("plugins", &i.plugin)?;
    ensure!(
        plugins::available(a, &p) && p["digest"] == i.digest,
        "失效实例"
    );
    let kit = p["manifest"]["contributions"]["uiKit"]["version"] == 1;
    if kit && relative.starts_with("__host/") {
        return package::kit(relative);
    }
    if !relative.is_empty() {
        return package::asset(&p, relative, false);
    }
    if wrapper {
        return Ok(page(
            include_str!("widget.html")
                .replace("__ASSET__", &format!("{}/", i.asset))
                .replace("__INSTANCE__", key),
            false,
        ));
    }
    let c = &p["manifest"]["contributions"];
    let body = if c["web"].is_string() {
        s(&p["files"], "index.html").to_string()
    } else {
        let escape = |t: &str| {
            t.replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
        };
        format!(
            "<meta charset=utf-8><h3>{}</h3><p>{}</p>",
            escape(s(&c["panel"], "title")),
            escape(s(&c["panel"], "text"))
        )
    };

    let body = if kit {
        format!(
            r#"<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="__host/ui/v1/moduhelm.css"><script src="__host/ui/v1/bootstrap.js"></script>{body}"#
        )
    } else {
        body
    };
    let mut res = page(body, true);
    let src = format!("{}/plugin-ui/{}/", a.base, i.asset);
    let policy=format!("sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' {src}; style-src 'unsafe-inline' {src}; img-src data: {src}; media-src {src}; connect-src {src}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");
    res.headers_mut()
        .insert("content-security-policy", policy.parse()?);
    Ok(res)
}
pub fn close(a: &App, id: &str) {
    close_label(a, &format!("widget_{id}"))
}
pub fn close_label(a: &App, label: &str) {
    if let Some(w) = a.window.lock().unwrap().clone() {
        if let Some(child) = w.app_handle().get_webview_window(label) {
            let _ = child.destroy();
        }
    }
}
pub fn activate(
    a: &App,
    p: &Value,
    r: &Value,
    map: &mut HashMap<String, Instance>,
) -> Result<Value> {
    let id = s(p, "id");
    let desktop = r["target"] == "desktop";
    let widget = r["action"] != "activate";
    if r["action"] == "widget.close" {
        if desktop {
            close(a, id)
        }
        map.retain(|key, i| {
            !(i.plugin == id
                && (i.surface == Surface::DesktopWidget) == desktop
                && i.surface != Surface::DetachedPanel
                && (desktop || key == s(r, "instance")))
        });
        return Ok(json!({"ok":true}));
    }
    ensure!(plugins::available(a, p), "插件不可用");
    let c = &p["manifest"]["contributions"];
    ensure!(c["web"].is_string() || c["panel"].is_object(), "无 UI 贡献");
    ensure!(!widget || c["widget"] == true, "无挂件贡献");
    ensure!(
        !desktop || widget && access::allowed(p, "widget.desktop"),
        "未授权桌面挂件"
    );
    ensure!(
        !widget || matches!(s(r, "target"), "desktop" | "app"),
        "未知挂件目标"
    );
    ensure!(map.len() < 128, "实例数量超限");
    let surface = if desktop {
        Surface::DesktopWidget
    } else if widget {
        Surface::AppWidget
    } else {
        Surface::Dock
    };
    ensure!(
        r.get("binding").is_none() || matches!(s(r, "binding"), "session" | "follow"),
        "无效绑定"
    );
    let fixed = r["binding"] == "session";
    let session = session(a, r, fixed)?;
    let slot = if fixed && r.get("instanceId").is_none() {
        package::sha(format!("{}:{session}", s(p, "store")))
    } else {
        settings::slot(r)?.to_owned()
    };
    let key = uid() + &uid();
    let asset = uid();
    let label = format!("widget_{id}");
    let window = if desktop {
        uid() + &uid()
    } else {
        String::new()
    };
    ensure!(
        !map.values().any(|i| i.plugin == id
            && i.slot == slot
            && i.surface == Surface::DetachedPanel
            && surface == Surface::Dock),
        "面板已移出"
    );
    if surface == Surface::Dock {
        if let Some((k, i)) = map
            .iter()
            .find(|(_, i)| i.plugin == id && i.slot == slot && i.surface == Surface::Dock)
        {
            ensure!(
                i.fixed == fixed && (!fixed || i.session == session),
                "实例已绑定其他会话"
            );
            return Ok(
                json!({"existing":true,"surface":surface,"binding":if fixed{"session"}else{"follow"},"instanceId":slot,"instance":k,"assetUrl":format!("/plugin-ui/{}/",i.asset),"panel":c["panel"],"pluginId":id}),
            );
        }
    }
    if desktop {
        let main = a
            .window
            .lock()
            .unwrap()
            .clone()
            .context("DESKTOP_UNAVAILABLE")?;
        let handle = main.app_handle();
        if let Some(existing) = handle.get_webview_window(&label) {
            existing.show()?;
            existing.set_focus()?;
            return Ok(json!({"label":label,"existing":true}));
        }
        map.retain(|_, i| !((i.surface == Surface::DesktopWidget) && i.plugin == id));
        let url = format!("{}/widget/{window}", a.base);
        let origin = a.base.clone();
        let frame = format!("/plugin-ui/{asset}/");
        let top = format!("/widget/{window}");
        let widget = tauri::WebviewWindowBuilder::new(
            handle,
            &label,
            tauri::WebviewUrl::External(url.parse()?),
        )
        .data_directory(a.root.join("widget-webview"))
        .on_navigation(move |u| {
            u.origin().ascii_serialization() == origin && (u.path() == top || u.path() == frame)
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .title(format!("ModuHelm · {id}"))
        .inner_size(360., 260.)
        .min_inner_size(180., 120.)
        .max_inner_size(1200., 900.)
        .build()?;
        let weak = Arc::downgrade(a);
        let instance = key.clone();
        widget.on_window_event(move |e| {
            if matches!(e, tauri::WindowEvent::Destroyed) {
                let weak = weak.clone();
                let instance = instance.clone();
                std::thread::spawn(move || {
                    if let Some(a) = weak.upgrade() {
                        a.plugins.instances.lock().unwrap().remove(&instance);
                    }
                });
            }
        });
    }
    let out = if desktop {
        json!({"label":label,"existing":false})
    } else {
        json!({"surface":surface,"binding":if fixed{"session"}else{"follow"},"instanceId":slot,"instance":key,"assetUrl":format!("/plugin-ui/{asset}/"),"panel":c["panel"],"pluginId":id})
    };
    map.insert(
        key,
        Instance {
            plugin: id.into(),
            digest: s(p, "digest").into(),
            asset,
            surface,
            session,
            fixed,
            slot,
            window,
            label,
            view: Value::Null,
        },
    );
    Ok(out)
}
enum Call {
    Immediate(Value),
    Probe(String),
}
fn dispatch(a: &App, r: &Value) -> Result<Call> {
    package::keys(r, &["schemaVersion", "instance", "method", "params"])?;
    ensure!(
        r["schemaVersion"] == 1 && r["params"].is_object(),
        "协议无效"
    );
    let mut map = a.plugins.instances.lock().unwrap();
    let i = map.get_mut(s(r, "instance")).context("失效实例")?;
    let p = a.get("plugins", &i.plugin)?;
    ensure!(
        plugins::available(a, &p) && p["digest"] == i.digest,
        "失效实例"
    );
    let params = &r["params"];
    match s(r, "method") {
        "mh.settings.get" => package::keys(params, &[])?,
        "mh.settings.set" => package::keys(params, &["values"])?,
        "__window" if !i.window.is_empty() => {
            package::keys(params, &["state", "error"])?;
            if let Some(state) = params.get("state") {
                ensure!(state.to_string().len() <= 32768, "view state");
                i.view = state.clone();
            }
            if let Some(msg) = params["error"].as_str() {
                plugins::log(a, &i.plugin, "error", msg)
            }
            return Ok(Call::Immediate(
                json!({"appearance":*a.plugins.appearance.lock().unwrap(),"state":i.view}),
            ));
        }
        "mh.statistics.get" => return Ok(Call::Immediate(statistics::get(a, i, params)?)),
        "mh.context" => package::keys(params, &[])?,
        "mh.data.get" => package::keys(params, &["key"])?,
        "mh.data.set" => {
            package::keys(params, &["key", "value"])?;
            ensure!(params.get("value").is_some(), "缺少 value");
        }
        "mh.credentials.probe" => package::keys(params, &["ref"])?,
        _ => bail!("未知方法"),
    }
    let result = match s(r, "method") {
        "mh.settings.get" | "mh.settings.set" => {
            settings::apply(a, &p, &s(r, "method")[3..], &i.slot, params)?
        }
        "mh.context" => {
            json!({"id":i.plugin,"version":p["manifest"]["version"],"grants":p["grants"],"surface":i.surface,"instanceId":i.slot,"binding":if i.fixed{"session"}else{"follow"},"desktop":(i.surface==Surface::DesktopWidget)})
        }
        "mh.data.get" | "mh.data.set" => {
            let write = r["method"] == "mh.data.set";
            ensure!(
                access::allowed(&p, if write { "data.write" } else { "data.read" }),
                "未授权"
            );
            let key = s(params, "key");
            ensure!(package::id_ok(key), "无效 key");
            let dir = a.root.join("plugin-data").join(s(&p, "store"));
            security::private_dir(&dir)?;
            let _pin = security::pin_directory(&dir)?;
            let path = dir.join("data.json");
            let mut data = if path.exists() {
                serde_json::from_slice::<Value>(&fs::read(&path)?)?
            } else {
                json!({})
            };
            if write {
                data[key] = params["value"].clone();
                let raw = serde_json::to_vec(&data)?;
                ensure!(raw.len() <= 65536, "数据配额已满");
                let tmp = dir.join(uid());
                fs::write(&tmp, raw)?;
                fs::rename(tmp, path)?;
                json!({"ok":true})
            } else {
                json!({"value":data[key]})
            }
        }
        "mh.credentials.probe" => {
            let raw = s(params, "ref");
            ensure!(
                access::allowed(&p, &format!("credentials.probe@{raw}")),
                "未授权"
            );
            let provider = platform::Resource::parse(raw)
                .filter(|v| v.kind == "provider")
                .context("引用无效")?;
            return Ok(Call::Probe(provider.id.to_owned()));
        }
        _ => bail!("未开放的方法"),
    };
    Ok(Call::Immediate(result))
}
pub async fn invoke(a: &App, r: &Value) -> Result<Response> {
    let result = match dispatch(a, r) {
        Err(_) => return Ok(access::denied()),
        Ok(Call::Immediate(v)) => v,
        Ok(Call::Probe(id)) => cloud::credential_probe(a, &id)
            .await
            .unwrap_or_else(|_| json!({"available":false})),
    };
    if r["method"] == "mh.credentials.probe"
        && !a
            .plugins
            .instances
            .lock()
            .unwrap()
            .contains_key(s(r, "instance"))
    {
        return Ok(access::denied());
    }
    Ok(js(json!({"schemaVersion":1,"result":result})))
}

fn window_event(a: &App, id: &str, label: &str, phase: &str) {
    a.events.emit(
        "plugin.panel.changed",
        &platform::reference("plugin", id),
        &Value::Null,
        &Value::Null,
        json!({"label":label,"phase":phase}),
    )
}
pub fn panel(a: &App, p: &Value, r: &Value, map: &mut HashMap<String, Instance>) -> Result<Value> {
    let id = s(p, "id");
    ensure!(plugins::available(a, p), "插件不可用");
    let action = s(r, "action");
    let label = s(r, "label");
    let mut pending = a.plugins.returns.lock().unwrap();
    pending.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
    if action == "panel.list" {
        let open = map
            .values()
            .filter(|i| i.plugin == id && i.surface == Surface::DetachedPanel)
            .map(|i| json!({"label":i.label,"instanceId":i.slot}))
            .collect::<Vec<_>>();
        let closed = pending
            .iter()
            .filter(|(_, (_, i))| i.plugin == id)
            .map(|(l, _)| l)
            .collect::<Vec<_>>();
        return Ok(json!({"open":open,"closed":closed}));
    }
    if action == "panel.attach" {
        ensure!(map.len() < 128, "实例数量超限");
        let (_, i) = pending.get(label).context("尚未关闭或交接已过期")?;
        ensure!(
            i.plugin == id
                && p["digest"] == i.digest
                && !map
                    .values()
                    .any(|x| x.plugin == id && x.slot == i.slot && x.surface == Surface::Dock),
            "失效交接"
        );
        let (_, mut i) = pending.remove(label).unwrap();
        i.surface = Surface::Dock;
        i.window.clear();
        i.label.clear();
        i.asset = uid();
        let key = uid() + &uid();
        let out = json!({"pluginId":id,"instanceId":i.slot,"instance":key,"surface":i.surface,"binding":if i.fixed{"session"}else{"follow"},"assetUrl":format!("/plugin-ui/{}/",i.asset),"panel":p["manifest"]["contributions"]["panel"],"viewState":i.view.take()});
        map.insert(key, i);
        return Ok(out);
    }
    drop(pending);
    let main = a
        .window
        .lock()
        .unwrap()
        .clone()
        .context("DESKTOP_UNAVAILABLE")?;
    let handle = main.app_handle();
    if matches!(action, "panel.focus" | "panel.close") {
        ensure!(
            map.values()
                .any(|i| i.plugin == id && i.label == label && i.surface == Surface::DetachedPanel),
            "面板不存在"
        );
        let w = handle.get_webview_window(label).context("面板已关闭")?;
        if action == "panel.close" {
            w.close()?
        } else {
            w.show()?;
            w.unminimize()?;
            w.set_focus()?;
        }
        return Ok(json!({"ok":true}));
    }
    ensure!(action == "panel.detach", "未知窗口操作");
    let old = s(r, "instance");
    let mut i = map
        .get(old)
        .filter(|i| i.plugin == id && i.surface == Surface::Dock && p["digest"] == i.digest)
        .context("失效面板")?
        .clone();
    ensure!(
        !map.iter().any(|(k, x)| k != old
            && x.plugin == id
            && x.slot == i.slot
            && matches!(x.surface, Surface::Dock | Surface::DetachedPanel)),
        "重复面板"
    );
    i.view = r["viewState"].clone();
    ensure!(i.view.to_string().len() <= 32768, "状态超过 32 KiB");
    i.surface = Surface::DetachedPanel;
    i.asset = uid();
    i.window = uid() + &uid();
    i.label = format!("panel_{}", uid());
    let key = uid() + &uid();
    let top = format!("/widget/{}", i.window);
    let frame = format!("/plugin-ui/{}/", i.asset);
    let origin = a.base.clone();
    let url = format!("{}{}", origin, top);
    let w = tauri::WebviewWindowBuilder::new(
        handle,
        &i.label,
        tauri::WebviewUrl::External(url.parse()?),
    )
    .data_directory(a.root.join("widget-webview"))
    .on_navigation(move |u| {
        u.origin().ascii_serialization() == origin && (u.path() == top || u.path() == frame)
    })
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
    .title(format!("ModuHelm · {id}"))
    .inner_size(820., 630.)
    .min_inner_size(300., 220.)
    .visible(false)
    .build()?;
    let geo = format!("{}:{}", s(p, "store"), i.slot);
    let saved = a.plugins.geometry.lock().unwrap().get(&geo).cloned();
    if let Some((name, x, y, width, height)) = saved {
        if let Some(m) = w
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .find(|m| m.name() == Some(&name))
        {
            let area = m.work_area();
            let scale = m.scale_factor();
            let width = (width * scale).min(area.size.width as f64) as u32;
            let height = (height * scale).min(area.size.height as f64) as u32;
            let _ = w.set_size(tauri::PhysicalSize::new(width, height));
            let _ = w.set_position(tauri::PhysicalPosition::new(
                area.position.x + x.clamp(0, (area.size.width - width) as i32),
                area.position.y + y.clamp(0, (area.size.height - height) as i32),
            ));
        } else {
            let _ = w.center();
        }
    }
    let weak = Arc::downgrade(a);
    let instance = key.clone();
    let win = w.clone();
    w.on_window_event(move |e| {
        if let Some(a) = weak.upgrade() {
            match e {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let delayed = win.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(300));
                        let _ = delayed.destroy();
                    });
                    let _ = win.eval("window.prepareReturn?.()");
                    if let (Ok(Some(m)), Ok(pos), Ok(size)) = (
                        win.current_monitor(),
                        win.outer_position(),
                        win.inner_size(),
                    ) {
                        let scale = m.scale_factor();
                        let pt = m.work_area().position;
                        let mut cache = a.plugins.geometry.lock().unwrap();
                        if cache.len() >= 128 {
                            cache.clear()
                        }
                        cache.insert(
                            geo.clone(),
                            (
                                m.name().cloned().unwrap_or_default(),
                                pos.x - pt.x,
                                pos.y - pt.y,
                                size.width as f64 / scale,
                                size.height as f64 / scale,
                            ),
                        );
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    let key = instance.clone();
                    std::thread::spawn(move || {
                        let mut map = a.plugins.instances.lock().unwrap();
                        if let Some(i) = map.remove(&key) {
                            let label = i.label.clone();
                            let id = i.plugin.clone();
                            let mut q = a.plugins.returns.lock().unwrap();
                            q.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(60));
                            if q.len() >= 128 {
                                q.clear()
                            }
                            q.insert(label.clone(), (Instant::now(), i));
                            window_event(&a, &id, &label, "closed");
                        }
                    });
                }
                _ => {}
            }
        }
    });
    if let Err(e) = w.show() {
        let _ = w.destroy();
        return Err(e.into());
    }
    let label = i.label.clone();
    map.remove(old);
    map.insert(key, i);
    window_event(a, id, &label, "detached");
    Ok(json!({"label":label,"surface":"detached-panel"}))
}

pub fn notify(a: &App, msg: Value) {
    if let Some(w) = a.window.lock().unwrap().clone() {
        for (key, win) in w.app_handle().webview_windows() {
            if key.starts_with("panel_") || key.starts_with("widget_") {
                let _ = win.eval(&format!("window.notifyPlugin?.({msg})"));
            }
        }
    }
}

pub fn changed(a: &Core, sid: &str) {
    let Some(w) = a.window.lock().unwrap().clone() else {
        return;
    };
    let Ok(map) = a.plugins.instances.try_lock() else {
        return;
    };
    for i in map
        .values()
        .filter(|i| i.session == sid && !i.window.is_empty())
    {
        if let Some(child) = w.app_handle().get_webview_window(&i.label) {
            let _ = child.eval("window.notifyPlugin?.({type:'mh:statistics-changed'})");
        }
    }
}
