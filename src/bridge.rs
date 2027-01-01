use super::*;
use plugins::Surface;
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
    // A sandboxed frame's load event also fires when its startup script throws.
    let body = if p["pendingActivation"] == true {
        let probe = r#"<script>(()=>{let failed=false;
        addEventListener('error',e=>{if(e.target===window||e.target?.tagName==='SCRIPT')failed=true},true);
        addEventListener('unhandledrejection',()=>failed=true);
        addEventListener('load',()=>setTimeout(()=>parent.postMessage({type:'mh:activation',ok:!failed},'*'),0),{once:true})
        })()</script>"#;
        format!("<!doctype html><meta charset=utf-8>{probe}{body}")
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
enum Call {
    Immediate(Value),
    Probe(String),
    Service(Value),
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
        "mh.service.invoke" => {
            package::keys(params, &["text"])?;
            ensure!(services::eligible(a, &p), "未授权");
            return Ok(Call::Service(services::identity(&p)));
        }
        "mh.settings.get" => package::keys(params, &[])?,
        "mh.settings.set" => package::keys(params, &["values"])?,
        "__window" if !i.window.is_empty() => {
            if let Some(ok) = params["activation"].as_bool() {
                package::keys(params, &["activation"])?;
                let result = json!({"digest":i.digest,"ok":ok});
                updates::activation(a, &mut p.clone(), &result, &mut map)?;
                return Ok(Call::Immediate(json!({"ok":true})));
            }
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
        Ok(Call::Service(caller)) => {
            let Ok(v) = services::invoke(a, &caller, s(&r["params"], "text")).await else {
                return Ok(access::denied());
            };
            if !a
                .plugins
                .instances
                .lock()
                .unwrap()
                .contains_key(s(r, "instance"))
            {
                return Ok(access::denied());
            }
            json!({"output":v["output"],"traceId":v["traceId"]})
        }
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
