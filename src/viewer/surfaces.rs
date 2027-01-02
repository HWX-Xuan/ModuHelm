//! Native widget and detached panel lifecycle. Only the window owner can create these surfaces.
use super::*;
use crate::bridge::session;
use plugins::{Instance, Surface};

pub fn close(id: &str) {
    close_label(&format!("widget_{id}"))
}
pub fn close_label(label: &str) {
    if let Some(w) = viewer::main_window() {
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
            close(id)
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
        let main = viewer::main_window().context("DESKTOP_UNAVAILABLE")?;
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
    let main = viewer::main_window().context("DESKTOP_UNAVAILABLE")?;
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
    let bg_color = viewer::load_theme_color(&a.root);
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
    .background_color(bg_color)
    .inner_size(820., 630.)
    .min_inner_size(300., 220.)
    .visible(false)
    .build()?;
    let geo = format!("{}:{}", s(p, "store"), i.slot);
    let saved = a.plugins.geometry.lock().unwrap().get(&geo).cloned();
    if let Some((name, x_px_rel, y_px_rel, width_dip, height_dip)) = saved {
        let monitors: Vec<viewer::MonitorWorkArea> = w
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|m| {
                let area = m.work_area();
                viewer::MonitorWorkArea {
                    name: m.name().cloned().unwrap_or_else(|| "primary".to_owned()),
                    x: area.position.x,
                    y: area.position.y,
                    width: area.size.width,
                    height: area.size.height,
                    scale: m.scale_factor(),
                }
            })
            .collect();
        let fallback = main
            .current_monitor()
            .ok()
            .flatten()
            .and_then(|m| m.name().cloned());
        let saved_geo = viewer::WindowGeometry {
            monitor: name,
            x_dip: x_px_rel as f64,
            y_dip: y_px_rel as f64,
            width_dip,
            height_dip,
            maximized: false,
            always_on_top: false,
        };
        if let Some(placed) =
            viewer::resolve_dip_geometry(&saved_geo, &monitors, fallback.as_deref(), (300., 220.))
        {
            let _ = w.set_size(tauri::PhysicalSize::new(placed.width_px, placed.height_px));
            let _ = w.set_position(tauri::PhysicalPosition::new(placed.x_px, placed.y_px));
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
                        let scale = m.scale_factor().max(0.1);
                        let pt = m.work_area().position;
                        let mut cache = a.plugins.geometry.lock().unwrap();
                        if cache.len() >= 128 {
                            cache.clear()
                        }
                        cache.insert(
                            geo.clone(),
                            (
                                m.name().cloned().unwrap_or_default(),
                                ((pos.x - pt.x) as f64 / scale).round() as i32,
                                ((pos.y - pt.y) as f64 / scale).round() as i32,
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

pub fn notify(msg: Value) {
    if let Some(w) = viewer::main_window() {
        for (key, win) in w.app_handle().webview_windows() {
            if key.starts_with("panel_") || key.starts_with("widget_") {
                let _ = win.eval(&format!("window.notifyPlugin?.({msg})"));
            }
        }
    }
}

pub fn changed(a: &Core, sid: &str) {
    let Some(w) = viewer::main_window() else {
        return;
    };
    let labels = a
        .plugins
        .instances
        .lock()
        .unwrap()
        .values()
        .filter(|i| i.session == sid && !i.window.is_empty())
        .map(|i| i.label.clone())
        .collect::<Vec<_>>();
    for label in labels {
        if let Some(child) = w.app_handle().get_webview_window(&label) {
            let _ = child.eval("window.notifyPlugin?.({type:'mh:statistics-changed'})");
        }
    }
}
