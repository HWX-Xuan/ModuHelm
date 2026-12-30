//! The legacy local bearer never becomes a plugin credential.
use super::*;
use platform::Resource;

#[derive(Clone)]
pub enum Principal {
    Local { manager: bool },
    Client(String),
}
impl Principal {
    pub fn identify(a: &App, h: &HeaderMap) -> Option<Self> {
        if h.get("origin").is_some_and(|v| v != a.base.as_str()) {
            return None;
        }
        let key = h
            .get("authorization")?
            .to_str()
            .ok()?
            .strip_prefix("Bearer ")?;
        if secret_matches(&a.token, key) {
            return Some(Self::Local {
                manager: h
                    .get("x-moduhelm-management")
                    .and_then(|v| v.to_str().ok())
                    .is_some_and(|v| secret_matches(&a.management, v)),
            });
        }
        let (id, secret) = key.split_once('.')?;
        if !valid(id) || secret.len() != 64 {
            return None;
        }
        let c = a.get("clients", id).ok()?;
        secret_matches(s(&c, "hash"), &harness::digest_hex(secret)).then(|| Self::Client(id.into()))
    }
    pub fn scopes(&self, a: &App) -> Option<Vec<String>> {
        match self {
            Self::Local { .. } => Some(vec!["*".into()]),
            Self::Client(id) => {
                serde_json::from_value(a.get("clients", id).ok()?["resources"].clone()).ok()
            }
        }
    }
}
pub fn denied() -> Response {
    error(
        StatusCode::FORBIDDEN,
        "FORBIDDEN",
        "此身份没有对应资源权限".into(),
    )
}
pub fn clients(a: &App, r: &Value) -> Result<Value> {
    match s(r, "action") {
        "issue" => {
            ensure!(r["kind"] == "local", "仅支持本机客户端");
            let resources: Vec<String> = serde_json::from_value(r["resources"].clone())?;
            ensure!(
                (1..=64).contains(&resources.len())
                    && resources.iter().all(|v| Resource::parse(v)
                        .is_some_and(|x| matches!(x.kind, "run" | "job" | "session" | "plugin"))),
                "资源无效"
            );
            let id = uid();
            let secret = uid() + &uid();
            a.save("clients",&json!({"id":id,"kind":"local","resources":resources,"hash":harness::digest_hex(&secret)}))?;
            Ok(json!({"id":id,"accessToken":format!("{id}.{secret}"),"resources":resources}))
        }
        "list" => Ok(
            json!({"clients":a.list("clients")?.iter().map(|c|json!({"id":c["id"],"kind":c["kind"],"resources":c["resources"]})).collect::<Vec<_>>()}),
        ),
        "revoke" => {
            a.remove("clients", s(r, "id"))?;
            Ok(json!({"ok":true}))
        }
        _ => bail!("未知客户端操作"),
    }
}
pub fn permission(raw: &str) -> bool {
    matches!(
        raw,
        "statistics.workspace.read"
            | "sessions.metadata.read"
            | "data.read"
            | "data.write"
            | "widget.desktop"
            | "tools.execute"
    ) || raw
        .strip_prefix("credentials.probe@")
        .and_then(Resource::parse)
        .is_some_and(|v| v.kind == "provider" && valid(v.id))
}
pub fn allowed(p: &Value, scope: &str) -> bool {
    p["enabled"] == true
        && p["grants"]
            .as_array()
            .is_some_and(|g| g.iter().any(|v| v == scope))
}
pub fn trusted(p: &Value) -> bool {
    p["trust"].is_string() && p["trust"] == p["digest"]
}
// Caller holds registry lock. Persist this together with the plugin record.
pub fn change(p: &mut Value, r: &Value) -> Result<()> {
    ensure!(
        p["digest"].is_string() && p["digest"] == r["digest"],
        "插件版本已变化，请重新预览"
    );
    match s(r, "action") {
        "trust" => {
            p["trust"] = if r["trusted"].as_bool().context("缺少 trusted")? {
                p["digest"].clone()
            } else {
                Value::Null
            };
        }
        "grant" | "revoke" => {
            let scopes: Vec<String> = serde_json::from_value(r["permissions"].clone())?;
            for scope in scopes {
                ensure!(
                    !matches!(
                        scope.as_str(),
                        "statistics.workspace.read" | "sessions.metadata.read"
                    ) && permission(&scope)
                        && p["manifest"]["permissions"]
                            .as_array()
                            .is_some_and(|v| v.contains(&json!(scope))),
                    "未声明的权限"
                );
                let g = p["grants"].as_array_mut().context("授权记录无效")?;
                g.retain(|v| v != &scope);
                if r["action"] == "grant" {
                    g.push(json!(scope))
                }
            }
        }
        _ => bail!("未知授权操作"),
    }
    Ok(())
}
pub fn redact(text: &str) -> String {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(||regex::Regex::new(r#"(?i)(?:bearer\s+|(?:api[_-]?key|access[_-]?token|password|secret|authorization|token)["']?\s*[:=]\s*["']?)[^\s,"'}]+|sk-[a-z0-9_-]{12,}|\b[a-f0-9]{64}\b"#).unwrap()).replace_all(text,"[redacted]").into()
}
pub fn scrub(v: &mut Value) {
    match v {
        Value::Object(map) => {
            for (k, x) in map {
                if matches!(
                    k.to_lowercase().as_str(),
                    "token"
                        | "apikey"
                        | "api_key"
                        | "password"
                        | "secret"
                        | "authorization"
                        | "accesstoken"
                        | "management"
                ) {
                    *x = json!("[redacted]")
                } else {
                    scrub(x)
                }
            }
        }
        Value::Array(v) => v.iter_mut().for_each(scrub),
        Value::String(t) => *t = redact(t),
        _ => {}
    }
}
#[test]
fn authority_is_not_transitive() {
    let mut p =
        json!({"enabled":true,"digest":"a","manifest":{"permissions":["data.read"]},"grants":[]});
    change(
        &mut p,
        &json!({"action":"trust","trusted":true,"digest":"a"}),
    )
    .unwrap();
    assert!(trusted(&p) && !allowed(&p, "data.read"));
    assert!(change(
        &mut p,
        &json!({"action":"grant","digest":"a","permissions":["tools.execute"]})
    )
    .is_err());
    for action in ["grant", "revoke"] {
        change(
            &mut p,
            &json!({"action":action,"digest":"a","permissions":["data.read"]}),
        )
        .unwrap();
        assert_eq!(allowed(&p, "data.read"), action == "grant");
    }
    p["digest"] = json!("b");
    assert!(!trusted(&p));
    let mut sample = json!({"nested":[{"apiKey":"sample"},"Bearer sample"]});
    scrub(&mut sample);
    assert!(!sample.to_string().contains("sample"));
}
