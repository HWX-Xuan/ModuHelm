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
    pub safe: bool,
    pub stats_cache: Mutex<(u64, HashMap<String, Value>)>,
    pub downloads: Mutex<HashMap<String, remote::Preview>>,
    pub returns: Mutex<HashMap<String, (Instant, Instance)>>,
    pub geometry: Mutex<HashMap<String, (String, i32, i32, f64, f64)>>,
    pub appearance: Mutex<Value>,
    watching: Mutex<HashMap<String, (String, String)>>,
    wake: tokio::sync::Notify,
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
            a.save("plugins", &p)?;
        }
    }
    for mut p in a.list("plugins")? {
        if migrate_digest(&mut p)? {
            a.save("plugins", &p)?
        }
        // A single SQLite row contains both versions. Never run an unacknowledged candidate on restart.
        if p["pendingActivation"] == true {
            p = updates::rollback(&p)?;
            p["updateState"] = json!("recovered");
            a.save("plugins", &p)?;
        }
        if publisher::check_record(&p).is_err() {
            p["enabled"] = json!(false);
            p["trust"] = Value::Null;
            p["publisherPin"] = Value::Null;
            p["publisher"] = json!({"status":"invalid"});
            p["grants"] = json!([]);
            p["workspaceGrants"] = Value::Null;
            p["updateState"] = json!("invalidSignature");
            a.save("plugins", &p)?;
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
    json!({"publisher":p["publisher"],"publisherTrusted":publisher::pinned(p),"updateState":p["updateState"],"delivery":p["delivery"],"origin":updates::origin(p),"pendingActivation":p["pendingActivation"]==true,"id":p["id"],"manifest":p["manifest"],"source":p["source"],"digest":p["digest"],"trusted":access::trusted(p),"enabled":p["enabled"],"available":available(a,p),"active":instances.values().any(|i|i.plugin==p["id"]),"grants":p["grants"],"canRollback":p["previous"].is_object(),"failures":p["failures"]})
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
pub(super) fn save(
    a: &App,
    p: &Value,
    action: &str,
    map: &mut HashMap<String, Instance>,
) -> Result<Value> {
    let mut row = p.clone();
    row["epoch"] = json!(uid());
    a.save("plugins", &row)?;
    track(a, &row);
    let id = s(p, "id");
    invalidate(a, id, map);
    log(a, id, "info", action);
    a.events.plugin(id, action);
    Ok(public(a, p, map))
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
    let mut map = a.plugins.instances.lock().unwrap();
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
        let rows = a
            .list("plugins")?
            .iter()
            .map(|p| public(a, p, &map))
            .collect::<Vec<_>>();
        let legacy=runtime::adapters(a)?.iter().map(|v|json!({"id":v["id"],"name":v["name"],"version":v["version"],"resource":platform::reference("adapter",s(v,"id"))})).collect::<Vec<_>>();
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
            preview["origin"] = json!({"kind":"local-dev","url":r["directory"]})
        }
        if !dev {
            preview["origin"] = json!({"kind":"local"})
        }
        if action == "preview" {
            return Ok(preview);
        }
        ensure!(r["digest"] == preview["digest"], "请确认预览摘要");
        let target = s(&b["manifest"], "id");
        let prev = a.get("plugins", target)?;
        ensure!(
            !target.starts_with("mh-")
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
        return save(a, &p, action, &mut map);
    }
    ensure!(package::id_ok(id), "无效插件 id");
    let mut p = a.get("plugins", id)?;
    ensure!(p.is_object(), "未安装");
    if matches!(action, "enable" | "activate") && r.get("digest").is_some() {
        ensure!(p["digest"] == r["digest"], "插件摘要已变化，请重新审核");
    }
    if action.starts_with("panel.") {
        return viewer::surfaces::panel(a, &p, r, &mut map);
    }
    match action {
        "env.get" => {
            let i = map
                .get(s(r, "instance"))
                .filter(|i| i.plugin == id)
                .context("失效实例")?;
            let context = if i.session.is_empty() {
                Value::Null
            } else {
                statistics::get(a, i, &json!({"view":"session"}))?["data"].take()
            };
            return Ok(
                json!({"type":"mh:host-env","appearance":*a.plugins.appearance.lock().unwrap(),"context":context}),
            );
        }
        "binding.set" => {
            let i = if let Some(label) = r["label"].as_str() {
                map.values_mut()
                    .find(|i| i.label == label && i.surface == Surface::DetachedPanel)
            } else {
                map.get_mut(s(r, "instance"))
            }
            .context("失效实例")?;
            ensure!(i.plugin == id && !i.fixed, "不能修改固定会话");
            i.session = bridge::session(a, r, false)?;
            if !i.window.is_empty() {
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
            let i = map.get(s(r, "instance")).context("失效实例")?;
            ensure!(i.plugin == id && p["digest"] == i.digest, "实例不匹配");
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
        "activation.result" => return updates::activation(a, &mut p, r, &mut map),
        "settings.get" | "settings.set" | "settings.reset" => {
            return settings::apply(a, &p, action, settings::slot(r)?, r)
        }
        "get" => return Ok(public(a, &p, &map)),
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
            invalidate(a, id, &mut map);
            a.events.plugin(id, action);
            return Ok(json!({"ok":true,"dataRetained":true}));
        }
        "activate" | "widget.open" | "widget.close" => {
            let result = viewer::surfaces::activate(a, &p, r, &mut map);
            if result.is_err()
                && action == "activate"
                && p["pendingActivation"] == true
                && available(a, &p)
            {
                save(a, &updates::rollback(&p)?, "autoRollback", &mut map)?;
            }
            return result;
        }
        _ => bail!("未知插件操作"),
    }
    save(a, &p, action, &mut map)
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
