use super::*;
use std::sync::Mutex;
#[derive(Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Surface {
    Dock,
    AppWidget,
    DetachedPanel,
    DesktopWidget,
}
#[derive(Clone)]
pub struct Instance {
    pub plugin: String,
    pub digest: String,
    pub asset: String,
    pub surface: Surface,
    pub session: String,
    pub fixed: bool,
    pub slot: String,
    pub view: Value,
    pub window: String,
    pub label: String,
}
#[derive(Default)]
pub struct Registry {
    pub instances: Mutex<HashMap<String, Instance>>,
    plugin_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    pub safe: bool,
    pub stats_cache: Mutex<(u64, HashMap<String, Value>)>,
    pub downloads: Mutex<HashMap<String, remote::Preview>>,
    pub returns: Mutex<HashMap<String, (Instant, Instance)>>,
    pub geometry: Mutex<HashMap<String, (String, i32, i32, f64, f64)>>,
    pub appearance: Mutex<Value>,
    watching: Mutex<HashMap<String, (String, String)>>,
    wake: tokio::sync::Notify,
    pub activation_wake: tokio::sync::Notify,
    pub proposals: Mutex<HashMap<String, Value>>,
    pub logs: Mutex<HashMap<String, std::collections::VecDeque<Value>>>,
}
impl Registry {
    pub fn new() -> Self {
        Self {
            safe: std::env::args().any(|x| x == "--safe-mode"),
            ..Default::default()
        }
    }

    pub(crate) fn lock_plugin(&self, id: &str) -> Arc<Mutex<()>> {
        let mut locks = self.plugin_locks.lock().unwrap_or_else(|e| e.into_inner());
        locks
            .entry(id.to_owned())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }
}
pub(super) fn track(a: &App, p: &Value) {
    let mut index = a.plugins.watching.lock().unwrap();
    let id = s(p, "id");
    if !a.plugins.safe && p["source"] == "development" && p["enabled"] == true {
        index.insert(id.into(), (s(p, "directory").into(), uid()));
        a.plugins.wake.notify_one();
    } else {
        index.remove(id);
    }
}
pub fn init(a: &App) -> Result<()> {
    security::private_dir(&a.root.join("plugin-data"))?;
    for (source, id, title) in [
        ("builtin", "mh-core", "Core"),
        ("official", "mh-welcome", "ModuHelm"),
        ("experimental", "mh-lab", "Lab"),
    ] {
        if a.get("plugins", id)?.is_null() {
            let b = package::template(id, title);
            let mut p = record(b, source, None)?;
            p["enabled"] = json!(source == "builtin");
            persist(a, &mut p)?;
        }
    }
    for mut p in a.list("plugins")? {
        if !p["epoch"].is_string() || !p["revision"].is_string() {
            persist(a, &mut p)?;
        }
        if migrate_digest(&mut p)? {
            persist(a, &mut p)?;
        }
        // A single SQLite row contains both versions. Never run an unacknowledged candidate on restart.
        if p["pendingActivation"] == true {
            p = updates::rollback(&p)?;
            p["updateState"] = json!("recovered");
            persist(a, &mut p)?;
        }
        if publisher::check_record(&p).is_err() {
            p["enabled"] = json!(false);
            p["trust"] = Value::Null;
            p["publisherPin"] = Value::Null;
            p["publisher"] = json!({"status":"invalid"});
            p["grants"] = json!([]);
            p["workspaceGrants"] = Value::Null;
            p["updateState"] = json!("invalidSignature");
            persist(a, &mut p)?;
        }
        track(a, &p);
    }
    Ok(())
}
pub(super) fn record(b: Value, source: &str, old: Option<&Value>) -> Result<Value> {
    let digest = package::validate(&b)?;
    let publisher = publisher::verify(&b)?;
    let mut p = json!({"publisher":publisher,"signature":b["signature"],"id":b["manifest"]["id"],"digest":digest,"source":source,"manifest":b["manifest"],"files":b["files"],"enabled":false,"grants":[],"trust":null,"store":uid(),"failures":0});
    p["delivery"] = json!({"kind":if source=="development"{"local-dev"}else{"local"}});
    if p["publisher"]["status"] == "verified" {
        p["highestSigned"] = p["manifest"]["version"].clone()
    } else if let Some(prev) = old {
        p["highestSigned"] = prev["highestSigned"].clone()
    }
    if let Some(prev) = old {
        p["origin"] = prev["origin"].clone();
        p["store"] = prev["store"].clone();
        let mut snapshot = prev.clone();
        snapshot.as_object_mut().unwrap().remove("previous");
        p["previous"] = snapshot;
    }
    Ok(p)
}
pub fn available(a: &App, p: &Value) -> bool {
    !a.plugins.safe && p["enabled"] == true && p["publisher"]["status"] != "invalid"
}
pub fn public(a: &App, p: &Value, instances: &HashMap<String, Instance>) -> Value {
    json!({"epoch":p["epoch"],"revision":p["revision"],"publisher":p["publisher"],"publisherTrusted":publisher::pinned(p),"identity":publisher::plugin_identity(p),"updateState":p["updateState"],"delivery":p["delivery"],"origin":updates::origin(p),"pendingActivation":p["pendingActivation"]==true,"id":p["id"],"manifest":p["manifest"],"source":p["source"],"digest":p["digest"],"trusted":access::trusted(p),"enabled":p["enabled"],"available":available(a,p),"active":instances.values().any(|i|i.plugin==p["id"]),"grants":p["grants"],"canRollback":p["previous"].is_object(),"failures":p["failures"]})
}
pub fn invalidate(a: &App, id: &str, map: &mut HashMap<String, Instance>) {
    a.plugins.stats_cache.lock().unwrap().1.clear();
    let labels: Vec<_> = map
        .values()
        .filter(|i| i.plugin == id && i.surface == Surface::DetachedPanel)
        .map(|i| i.label.clone())
        .collect();
    map.retain(|_, i| i.plugin != id);
    a.plugins
        .returns
        .lock()
        .unwrap()
        .retain(|_, (_, i)| i.plugin != id);
    for label in labels {
        viewer::surfaces::close_label(&label);
    }
    viewer::surfaces::close(id);
}
// Security snapshots are stable across metadata saves. A revoked authority
// cannot become valid again by re-enabling the same digest.
fn rotate_epoch(old: &Value, next: &Value) -> bool {
    !old["epoch"].is_string()
        || ["digest", "store", "source", "enabled", "trust", "publisher"]
            .iter()
            .any(|key| old[*key] != next[*key])
        || (old["publisherPin"].is_string() && old["publisherPin"] != next["publisherPin"])
        || old["grants"].as_array().into_iter().flatten().any(|g| {
            !next["grants"]
                .as_array()
                .is_some_and(|list| list.contains(g))
        })
        || old["workspaceGrants"]
            .as_object()
            .into_iter()
            .flatten()
            .any(|(dir, grants)| {
                grants
                    .as_object()
                    .into_iter()
                    .flatten()
                    .any(|(scope, grant)| {
                        grant.is_string() && !next["workspaceGrants"][dir][scope].is_string()
                    })
            })
}
pub(super) fn persist(a: &App, row: &mut Value) -> Result<bool> {
    let old = a.get("plugins", s(row, "id"))?;
    let rotate = rotate_epoch(&old, row);
    row["epoch"] = if rotate {
        json!(uid())
    } else {
        old["epoch"].clone()
    };
    row["revision"] = json!(uid());
    a.save("plugins", row)?;
    Ok(rotate)
}
pub(super) fn save(
    a: &App,
    p: &Value,
    action: &str,
    map: &mut HashMap<String, Instance>,
) -> Result<Value> {
    let mut row = p.clone();
    let rotated = persist(a, &mut row)?;
    track(a, &row);
    let id = s(p, "id");
    if rotated || matches!(action, "grant" | "workspace.grant") {
        invalidate(a, id, map);
    }
    if row["pendingActivation"] == true {
        a.plugins.activation_wake.notify_one();
    }
    log(a, id, "info", action);
    a.events.plugin(id, action);
    Ok(public(a, &row, map))
}
pub fn manage(a: &App, r: &Value) -> Result<Value> {
    if matches!(
        s(r, "action"),
        "proposal.get" | "proposal.confirm" | "proposal.reject"
    ) {
        let key = s(r, "proposalId");
        let mut q = a.plugins.proposals.lock().unwrap();
        let v = q.get(key).context("提案不存在")?;
        ensure!(v["expires"].as_u64().unwrap_or(0) > now(), "提案已过期");
        if r["action"] == "proposal.get" {
            return Ok(v["preview"].clone());
        }
        if r["action"] == "proposal.reject" {
            q.remove(key);
            return Ok(json!({"ok":true}));
        }
        ensure!(v["request"]["digest"] == r["digest"], "摘要已变化");
        let request = q.remove(key).unwrap()["request"].take();
        drop(q);
        return manage(a, &request);
    }
    let action = s(r, "action");
    let id = s(r, "id");
    if action == "appearance.set" {
        let theme = s(r, "themeId");
        ensure!(
            matches!(theme, "深灰" | "云白" | "暖砂" | "松林" | "雾蓝" | "高对比")
                && r["reducedMotion"].is_boolean(),
            "无效主题"
        );
        let mut x = json!({"themeId":theme,"reducedMotion":r["reducedMotion"]});
        for key in ["--mh-font-sans", "--mh-font-mono"] {
            if let Some(font) = r["fonts"][key].as_str() {
                ensure!(
                    font.len() <= 2048
                        && !font.contains([';', '{', '}', '(', ')'])
                        && !font.chars().any(char::is_control),
                    "无效字体栈"
                );
                x["fonts"][key] = json!(font);
            }
        }
        *a.plugins.appearance.lock().unwrap() = x.clone();
        let bg = r["bg"].as_array().and_then(|arr| {
            if arr.len() == 3 {
                Some([
                    arr[0].as_u64()? as u8,
                    arr[1].as_u64()? as u8,
                    arr[2].as_u64()? as u8,
                ])
            } else {
                None
            }
        });
        let _ = viewer::save_theme_surface(&a.root, theme, bg);
        a.events.emit(
            "host.appearance.changed",
            "core",
            &Value::Null,
            &Value::Null,
            json!({}),
        );
        return Ok(x);
    }
    if action.starts_with("slots.") {
        return slots::manage(a, r);
    }
    if action == "list" {
        let plugin_rows = a.list("plugins")?;
        let adapters_list = runtime::adapters(a)?;
        let rows = {
            let map = a.plugins.instances.lock().unwrap();
            plugin_rows
                .iter()
                .map(|p| public(a, p, &map))
                .collect::<Vec<_>>()
        };
        let legacy=adapters_list.iter().map(|v|json!({"id":v["id"],"name":v["name"],"version":v["version"],"resource":platform::reference("adapter",s(v,"id"))})).collect::<Vec<_>>();
        return Ok(json!({"plugins":rows,"safeMode":a.plugins.safe,"adapters":legacy}));
    }
    if matches!(action, "preview" | "install" | "update" | "develop") {
        let dev = r.get("directory").is_some();
        ensure!(
            action == "preview" || dev == (action == "develop"),
            "开发模式须显式指定目录"
        );
        let (b, pin) = if dev {
            package::directory(s(r, "directory"))?
        } else {
            let b = if let Some(text) = r["bundleText"].as_str() {
                ensure!(r.get("bundle").is_none(), "包内容重复");
                publisher::parse(text.as_bytes())?
            } else {
                r["bundle"].clone()
            };
            (b, String::new())
        };
        let mut preview = package::preview(a, &b)?;
        if dev {
            preview["origin"] = json!({"kind":"local-dev","url":r["directory"]});
            preview["identity"] = publisher::preview_identity(&preview["publisher"], true);
        }
        if !dev {
            preview["origin"] = json!({"kind":"local"})
        }
        let official_signed = preview["identity"]["officialVerified"] == true;
        if action == "preview" {
            return Ok(preview);
        }
        ensure!(r["digest"] == preview["digest"], "请确认预览摘要");
        publisher::check_reserved_plugin(&b["manifest"], official_signed)?;
        let target = s(&b["manifest"], "id").to_owned();
        let plock = a.plugins.lock_plugin(&target);
        let _pguard = plock.lock().unwrap_or_else(|e| e.into_inner());
        let prev = a.get("plugins", &target)?;
        ensure!(
            !target.starts_with("mh-")
                && !target.starts_with("official-")
                && (if action == "update" {
                    prev["source"] == "thirdParty" && target == id && prev["digest"] != r["digest"]
                } else {
                    prev.is_null()
                }),
            "插件冲突或来源不符"
        );
        let mut p = if action == "update" {
            ensure!(!a.plugins.safe, "安全模式");
            updates::replacement(b, &prev, &preview, r)?
        } else {
            record(b, if dev { "development" } else { "thirdParty" }, None)?
        };
        if let Some(origin) = r.get("origin") {
            updates::configure(&mut p, origin)?;
            p["delivery"] = p["origin"].clone();
        }
        if dev {
            p["directory"] = r["directory"].clone();
            p["pin"] = json!(pin);
        }
        security::private_dir(&a.root.join("plugin-data").join(s(&p, "store")))?;
        let mut map = a.plugins.instances.lock().unwrap();
        return save(a, &p, action, &mut map);
    }
    ensure!(package::id_ok(id), "无效插件 id");
    let mutates_plugin_row = matches!(
        action,
        "publisher.trust"
            | "source.set"
            | "activation.result"
            | "enable"
            | "disable"
            | "workspace.grant"
            | "workspace.revoke"
            | "trust"
            | "grant"
            | "revoke"
            | "rollback"
            | "uninstall"
    );
    let _plock_arc;
    let _pguard = if mutates_plugin_row {
        _plock_arc = a.plugins.lock_plugin(id);
        Some(_plock_arc.lock().unwrap_or_else(|e| e.into_inner()))
    } else {
        None
    };
    let mut p = a.get("plugins", id)?;
    ensure!(p.is_object(), "未安装");
    if matches!(action, "enable" | "activate") && r.get("digest").is_some() {
        ensure!(p["digest"] == r["digest"], "插件摘要已变化，请重新审核");
    }
    if action.starts_with("panel.") {
        let mut map = a.plugins.instances.lock().unwrap();
        return viewer::surfaces::panel(a, &p, r, &mut map);
    }
    match action {
        "env.get" => {
            let inst = {
                let map = a.plugins.instances.lock().unwrap();
                map.get(s(r, "instance"))
                    .filter(|i| i.plugin == id)
                    .cloned()
                    .context("失效实例")?
            };
            let context = if inst.session.is_empty() {
                Value::Null
            } else {
                statistics::get(a, &inst, &json!({"view":"session"}))?["data"].take()
            };
            return Ok(
                json!({"type":"mh:host-env","appearance":*a.plugins.appearance.lock().unwrap(),"context":context}),
            );
        }
        "binding.set" => {
            let session = bridge::session(a, r, false)?;
            let emit_changed = {
                let mut map = a.plugins.instances.lock().unwrap();
                let i = if let Some(label) = r["label"].as_str() {
                    map.values_mut()
                        .find(|i| i.label == label && i.surface == Surface::DetachedPanel)
                } else {
                    map.get_mut(s(r, "instance"))
                }
                .context("失效实例")?;
                ensure!(i.plugin == id && !i.fixed, "不能修改固定会话");
                i.session = session;
                !i.window.is_empty()
            };
            if emit_changed {
                a.events.emit(
                    "plugin.binding.changed",
                    &platform::reference("plugin", id),
                    &Value::Null,
                    &Value::Null,
                    json!({}),
                );
            }
            return Ok(json!({"ok":true}));
        }
        "report" => {
            {
                let map = a.plugins.instances.lock().unwrap();
                let i = map.get(s(r, "instance")).context("失效实例")?;
                ensure!(i.plugin == id && p["digest"] == i.digest, "实例不匹配");
            }
            log(a, id, s(r, "level"), s(r, "message"));
            return Ok(json!({"ok":true}));
        }
        "logs" | "errors" => {
            let logs = a.plugins.logs.lock().unwrap();
            return Ok(
                json!({"trust":"untrusted_data","entries":logs.get(id).into_iter().flatten().filter(|v|action=="logs"||v["level"]=="error").collect::<Vec<_>>()}),
            );
        }
        "reload" => {
            ensure!(
                !a.plugins.safe && p["source"] == "development",
                "仅允许开发实例"
            );
            return updates::inspect_directory(a, &p);
        }
        "publisher.trust" => publisher::change(&mut p, r)?,
        "source.set" => updates::configure(&mut p, r)?,
        "activation.result" => {
            let mut map = a.plugins.instances.lock().unwrap();
            return updates::activation(a, &mut p, r, &mut map);
        }
        "settings.get" | "settings.set" | "settings.reset" => {
            return settings::apply(a, &p, action, settings::slot(r)?, r)
        }
        "get" => {
            let map = a.plugins.instances.lock().unwrap();
            return Ok(public(a, &p, &map));
        }
        "detail" => return package::detail(&p, s(r, "lang")),
        "enable" => {
            ensure!(!a.plugins.safe, "安全模式");
            ensure!(
                p["publisher"]["status"] != "invalid",
                "存储的签名无效，请重新安装"
            );
            p["enabled"] = json!(true);
            p["failures"] = json!(0);
        }
        "disable" => p["enabled"] = json!(false),
        "workspace.permissions" => return statistics::permissions(a, &p, r),
        "workspace.grant" | "workspace.revoke" => statistics::authorize(a, &mut p, r)?,
        "trust" | "grant" | "revoke" => {
            access::change(&mut p, r)?;
        }
        "rollback" => p = updates::rollback(&p)?,
        "uninstall" => {
            ensure!(!id.starts_with("mh-"), "随附插件仅支持禁用");
            a.remove("plugins", id)?;
            a.plugins.watching.lock().unwrap().remove(id);
            a.plugins.logs.lock().unwrap().remove(id);
            {
                let mut map = a.plugins.instances.lock().unwrap();
                invalidate(a, id, &mut map);
            }
            a.events.plugin(id, action);
            return Ok(json!({"ok":true,"dataRetained":true}));
        }
        "activate" | "widget.open" | "widget.close" => {
            let result = {
                let mut map = a.plugins.instances.lock().unwrap();
                viewer::surfaces::activate(a, &p, r, &mut map)
            };
            if result.is_err() && action == "activate" {
                let plock = a.plugins.lock_plugin(id);
                let _pguard = plock.lock().unwrap_or_else(|e| e.into_inner());
                let fresh = a.get("plugins", id)?;
                if fresh["pendingActivation"] == true && available(a, &fresh) {
                    let mut map = a.plugins.instances.lock().unwrap();
                    save(a, &updates::rollback(&fresh)?, "autoRollback", &mut map)?;
                }
            }
            return result;
        }
        _ => bail!("未知插件操作"),
    }
    let mut map = a.plugins.instances.lock().unwrap();
    save(a, &p, action, &mut map)
}
pub async fn watch_pending_activations(a: App) {
    let mut first_seen: HashMap<(String, String), u64> = HashMap::new();
    loop {
        if a.scheduler.closing.load(Ordering::Acquire) {
            break;
        }
        let timeout_ms = updates::activation_timeout_ms();
        let poll_ms = (timeout_ms / 4).clamp(50, 2000);
        let app = a.clone();
        first_seen = tokio::task::spawn_blocking(move || {
            let Ok(rows) = app.list("plugins") else {
                return first_seen;
            };
            let now_ms = now();
            let mut live_keys = std::collections::HashSet::new();
            for row in rows {
                if row["pendingActivation"] != true {
                    continue;
                }
                let id = s(&row, "id").to_owned();
                let digest = s(&row, "digest").to_owned();
                if id.is_empty() {
                    continue;
                }
                let key = (id.clone(), digest.clone());
                live_keys.insert(key.clone());
                let deadline = row["pendingActivationDeadline"]
                    .as_u64()
                    .unwrap_or_else(|| {
                        let seen = *first_seen.entry(key.clone()).or_insert(now_ms);
                        seen.saturating_add(timeout_ms)
                    });
                if now_ms < deadline {
                    continue;
                }
                let plock = app.plugins.lock_plugin(&id);
                let _pguard = plock.lock().unwrap_or_else(|e| e.into_inner());
                let Ok(mut fresh) = app.get("plugins", &id) else {
                    continue;
                };
                if fresh["pendingActivation"] != true || s(&fresh, "digest") != digest {
                    continue;
                }
                let mut map = app.plugins.instances.lock().unwrap();
                let rolled = if fresh["previous"].is_object() {
                    updates::rollback(&fresh).ok()
                } else {
                    None
                };
                let next = match rolled {
                    Some(prev) => prev,
                    None => {
                        fresh["enabled"] = json!(false);
                        fresh["pendingActivation"] = json!(false);
                        fresh["pendingActivationAt"] = Value::Null;
                        fresh["pendingActivationDeadline"] = Value::Null;
                        fresh["updateState"] = json!("activationTimeout");
                        fresh["trust"] = Value::Null;
                        fresh["grants"] = json!([]);
                        fresh["workspaceGrants"] = Value::Null;
                        fresh["epoch"] = json!(uid());
                        fresh
                    }
                };
                if save(&app, &next, "autoRollback", &mut map).is_ok() {
                    log(&app, &id, "error", "插件激活超时，已自动回滚并清除授权");
                }
            }
            first_seen.retain(|k, _| live_keys.contains(k));
            first_seen
        })
        .await
        .unwrap_or_default();
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(poll_ms)) => {}
            _ = a.plugins.activation_wake.notified() => {}
        }
    }
}

pub async fn watch(a: App) {
    if a.plugins.safe {
        return;
    }
    let mut stamps: HashMap<String, _> = HashMap::new();
    loop {
        if a.plugins.watching.lock().unwrap().is_empty() {
            stamps.clear();
            a.plugins.wake.notified().await;
            continue;
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
        let app = a.clone();
        stamps = tokio::task::spawn_blocking(move || {
            let index = app.plugins.watching.lock().unwrap().clone();
            stamps.retain(|k, _| index.contains_key(k));
            for (key, (dir, generation)) in index {
                let id = key.as_str();
                let stamp = package::stamp(&dir).ok().map(|x| (generation.clone(), x));
                if stamp.is_some() && stamps.get(id) == stamp.as_ref() {
                    continue;
                }
                let Ok(p) = app.get("plugins", id) else {
                    continue;
                };
                if !app
                    .plugins
                    .watching
                    .lock()
                    .unwrap()
                    .get(id)
                    .is_some_and(|x| x.1 == generation)
                {
                    continue;
                }
                // Watching never authorizes changed bytes. Review and apply read the directory again.
                match updates::inspect_directory(&app, &p) {
                    Ok(v) if v["digest"] != p["digest"] => {
                        log(&app, id, "info", "开发目录已变化，请在更新页预览");
                        app.events.plugin(id, "reviewRequired");
                    }
                    Err(e) => log(&app, id, "error", &e.to_string()),
                    _ => {}
                }
                if let Some(v) = stamp {
                    stamps.insert(key, v);
                }
            }
            stamps
        })
        .await
        .unwrap_or_default();
    }
}
pub fn propose(a: &App, mut preview: Value, request: Value, run: &Value) -> Result<Value> {
    ensure!(preview["installed"] != true, "同名插件已安装，不能重复提案");
    let id = s(&preview["manifest"], "id").to_owned();
    let key = uid();
    preview["proposalId"] = json!(key);
    preview["develop"] = json!(request["action"] == "develop");
    let mut queue = a.plugins.proposals.lock().unwrap();
    queue.retain(|_, v| v["expires"].as_u64().unwrap_or(0) > now());
    ensure!(queue.len() < 8, "待确认安装过多");
    queue.insert(
        key.clone(),
        json!({"request":request,"preview":preview,"expires":now()+600000}),
    );
    drop(queue);
    a.events.emit(
        "plugin.install.requested",
        &platform::reference("plugin", &id),
        &run["session"],
        &run["id"],
        json!({"proposalId":key}),
    );
    Ok(preview)
}

pub fn create(a: &App, op: &str, r: &Value) -> Result<Value> {
    let b = match op {
        "create" => package::template(s(r, "id"), s(r, "name")),
        "preview" | "package" => r["bundle"].clone(),
        _ => bail!("未知创造操作"),
    };
    let mut view = package::preview(a, &b)?;
    if op != "preview" {
        view["bundle"] = b;
    }
    Ok(view)
}
pub async fn route(
    a: &App,
    path: &str,
    method: Method,
    data: Bytes,
    manager: bool,
) -> Result<Response> {
    ensure!(data.len() <= 16 * 1024 * 1024, "请求过大");
    let r: Value = if data.is_empty() {
        json!({})
    } else {
        publisher::parse(&data)?
    };

    if !manager {
        return Ok(access::denied());
    }

    if path == "/api/plugins"
        && method == Method::POST
        && (s(&r, "action").starts_with("remote.") || s(&r, "action").starts_with("catalog."))
    {
        return Ok(js(remote::handle(a, &r).await?));
    }
    if let Some(rest) = path.strip_prefix("/api/plugin-dev/image/") {
        let (id, name) = rest.split_once('/').context("image")?;
        ensure!(method == Method::GET && package::id_ok(id), "invalid image");
        return package::asset(&a.get("plugins", id)?, name, true);
    }
    if method == Method::POST && path == "/api/plugin-dev/propose" {
        package::keys(&r, &["bundle", "digest"])?;
        let preview = package::preview(a, &r["bundle"])?;
        ensure!(preview["digest"] == r["digest"], "摘要变化，请重新预览");
        let request = json!({"action":"install","bundle":r["bundle"],"digest":r["digest"]});
        return Ok(js(propose(a, preview, request, &Value::Null)?));
    }
    if method == Method::POST && path == "/api/plugin-dev/schema" {
        return Ok(js(package::topic(&r)?));
    }
    if method == Method::POST && path == "/api/plugin-dev/validate" {
        let b = if r.get("directory").is_some() {
            package::directory(s(&r, "directory"))?.0
        } else {
            r["bundle"].clone()
        };
        let errors = package::diagnostics(&b);
        return Ok(js(json!({"ok":errors.is_empty(),"errors":errors})));
    }
    if path == "/api/plugins"
        && method == Method::POST
        && matches!(s(&r, "action"), "update.check" | "update.apply")
    {
        return Ok(js(updates::request(a, &r).await?));
    }
    if path == "/api/plugins" && method == Method::POST && r["action"] == "tool.call" {
        let id = s(&r, "id");
        ensure!(package::id_ok(id), "无效插件");
        let snapshot = rpc::snapshot(a)?;
        let snap = &snapshot[rpc::tool_name(id)];
        ensure!(
            snap.is_object() && snap["digest"] == r["digest"],
            "工具未授权或版本已变化"
        );
        return Ok(js(rpc::call(a, snap, r["arguments"].clone(), None).await?));
    }
    let out = match (method, path) {
        (Method::GET, "/api/plugins") => manage(a, &json!({"action":"list"}))?,
        (Method::POST, "/api/plugins") => manage(a, &r)?,
        (Method::POST, p) if p.starts_with("/api/plugin-dev/") => {
            create(a, p.trim_start_matches("/api/plugin-dev/"), &r)?
        }
        _ => bail!("未知插件接口"),
    };
    Ok(js(out))
}

pub fn log(a: &App, id: &str, level: &str, message: &str) {
    let mut logs = a.plugins.logs.lock().unwrap();
    let q = logs.entry(id.to_owned()).or_default();
    if q.len() >= 100 {
        q.pop_front();
    }
    q.push_back(json!({"at":now(),"level":if level=="error"{"error"}else{"info"},"message":access::redact(message).chars().take(1024).collect::<String>()}))
}

// Older records used the hexadecimal encoding of the serialized bundle.
fn migrate_digest(p: &mut Value) -> Result<bool> {
    let mut changed = false;
    if p["previous"].is_object() {
        changed = migrate_digest(&mut p["previous"])?;
    }
    let old = s(p, "digest");
    if old.len() <= 64 {
        return Ok(changed);
    }
    let bytes = serde_json::to_vec(&json!({"manifest":p["manifest"],"files":p["files"]}))?;
    let matches = old.len() == bytes.len() * 2
        && old.as_bytes().chunks_exact(2).zip(&bytes).all(|(pair, b)| {
            std::str::from_utf8(pair)
                .ok()
                .and_then(|v| u8::from_str_radix(v, 16).ok())
                == Some(*b)
        });
    let trust = matches && access::trusted(p);
    if !matches {
        p["enabled"] = json!(false);
        p["grants"] = json!([]);
        p["workspaceGrants"] = Value::Null;
    }
    p["digest"] = json!(package::sha(bytes));
    p["trust"] = if trust {
        p["digest"].clone()
    } else {
        Value::Null
    };
    Ok(true)
}
#[test]
fn legacy_digest() {
    let bundle = package::template("demo", "Demo");
    let old = harness::digest_hex(serde_json::to_vec(&bundle).unwrap());
    let mut p = record(bundle, "thirdParty", None).unwrap();
    let new = p["digest"].clone();
    assert_eq!(new.as_str().unwrap().len(), 64);
    p["digest"] = json!(old);
    p["trust"] = json!(old);
    let mut bad = p.clone();
    bad["files"]["index.html"] = json!("different");
    assert!(migrate_digest(&mut p).unwrap() && access::trusted(&p) && p["digest"] == new);
    assert!(!migrate_digest(&mut p).unwrap());
    assert!(migrate_digest(&mut bad).unwrap() && !access::trusted(&bad) && bad["enabled"] == false);
}

#[test]
fn n01_concurrent_revoke_and_trust_never_resurrects_grant() -> Result<()> {
    struct TemporaryHome(PathBuf);
    impl Drop for TemporaryHome {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let root = TemporaryHome(std::env::temp_dir().join(format!("mh-n01-{}", uid())));
    let app = Core::open(root.0.join("home"), "http://127.0.0.1:17846".into())?;
    init(&app)?;
    let mut bundle = package::template("race-plugin", "Race Plugin");
    bundle["manifest"]["permissions"] = json!(["tools.execute", "data.read"]);
    let preview = manage(&app, &json!({"action": "preview", "bundle": bundle}))?;
    let digest = s(&preview, "digest").to_owned();
    manage(
        &app,
        &json!({"action": "install", "bundle": bundle, "digest": digest}),
    )?;

    for _ in 0..40 {
        manage(
            &app,
            &json!({"action": "trust", "id": "race-plugin", "trusted": true, "digest": digest}),
        )?;
        manage(
            &app,
            &json!({"action": "grant", "id": "race-plugin", "digest": digest, "permissions": ["tools.execute", "data.read"]}),
        )?;

        let barrier = Arc::new(std::sync::Barrier::new(2));
        let a1 = app.clone();
        let b1 = barrier.clone();
        let d1 = digest.clone();
        let t1 = std::thread::spawn(move || {
            b1.wait();
            manage(
                &a1,
                &json!({"action": "revoke", "id": "race-plugin", "digest": d1, "permissions": ["tools.execute"]}),
            )
            .unwrap();
        });
        let a2 = app.clone();
        let b2 = barrier.clone();
        let d2 = digest.clone();
        let t2 = std::thread::spawn(move || {
            b2.wait();
            manage(
                &a2,
                &json!({"action": "trust", "id": "race-plugin", "trusted": true, "digest": d2}),
            )
            .unwrap();
        });
        t1.join().unwrap();
        t2.join().unwrap();

        let row = app.get("plugins", "race-plugin")?;
        let grants = row["grants"].as_array().unwrap();
        assert!(
            !grants.contains(&json!("tools.execute")),
            "revoked tools.execute was resurrected by concurrent trust: {row}"
        );
    }
    Ok(())
}
