//! Bounded immutable snapshots. No archive extraction.
use super::*;
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
pub fn keys(v: &Value, allowed: &[&str]) -> Result<()> {
    ensure!(v.is_object(), "$ expected object, got {}", kind(v));
    for k in v.as_object().unwrap().keys() {
        ensure!(
            allowed.contains(&k.as_str()),
            "$.{k} unknown field, expected {allowed:?}"
        )
    }
    Ok(())
}
pub fn id_ok(id: &str) -> bool {
    valid(id)
        && id.len() <= 40
        && id.as_bytes()[0].is_ascii_lowercase()
        && !id.bytes().any(|x| x.is_ascii_uppercase())
}

use base64::{engine::general_purpose::STANDARD, Engine};
const MAX_FILE: usize = 4 << 20;
const MAX_PACKAGE: usize = 8 << 20;
macro_rules! schema_file {
    ($id:literal) => {
        serde_json::from_str::<Value>(include_str!(concat!("../SDK/schema/", $id, ".json")))
            .unwrap()
    };
}
pub fn schema() -> Value {
    json!({"slots.v1.json":schema_file!("slots.v1"),"ui-kit.v1.json":schema_file!("ui-kit.v1"),"contributions.v2.json":schema_file!("contributions.v2"),"settings.v2.json":schema_file!("settings.v2"),"bundle.v2.json":schema_file!("bundle.v2"),"plugin.v2.json":schema_file!("plugin.v2"),"contributions.v1.json":schema_file!("contributions.v1"),"permissions.v1.json":schema_file!("permissions.v1")})
}
fn kind(v: &Value) -> &'static str {
    match v {
        Value::Object(_) => "object",
        Value::Array(_) => "array",
        Value::String(_) => "string",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        _ => "null",
    }
}
#[derive(Default)]
pub struct Errors(pub Vec<Value>);
impl Errors {
    pub fn issue(&mut self, code: &str, path: &str, expected: &str, actual: &str, allowed: Value) {
        let hint = if path == "$.manifest.contributions.widgets" {
            "将 widgets 改为 widget，挂件使用 widget: true".to_string()
        } else {
            format!("请使用 {expected}")
        };
        self.0.push(json!({"code":code,"path":path,"expected":expected,"actual":actual,"allowed":allowed,"hint":hint}));
    }
    pub fn check(&mut self, ok: bool, path: &str, expected: &str, v: &Value) {
        if !ok {
            self.issue("INVALID_VALUE", path, expected, kind(v), json!([]))
        }
    }
    // Closed SDK object definitions. Cross-field and encoding rules are checked separately.
    pub(crate) fn shape(&mut self, schemas: &Value, rule: &Value, v: &Value, path: &str) {
        if let Some(name) = rule["$ref"].as_str() {
            return self.shape(schemas, &schemas[name], v, path);
        }
        if let Some(t) = rule["type"].as_str() {
            if t != kind(v) {
                self.issue("TYPE_MISMATCH", path, t, kind(v), json!([]));
                return;
            }
        }
        if let Some(c) = rule.get("const") {
            if c != v {
                self.issue("INVALID_VALUE", path, &c.to_string(), kind(v), json!([c]))
            }
        }
        if let Some(opts) = rule["enum"].as_array() {
            if !opts.contains(v) {
                self.issue(
                    "INVALID_VALUE",
                    path,
                    &rule["enum"].to_string(),
                    kind(v),
                    rule["enum"].clone(),
                )
            }
        }
        if let Some(o) = v.as_object() {
            let props = &rule["properties"];
            for k in rule["required"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                if !o.contains_key(k) {
                    self.issue(
                        "REQUIRED",
                        &format!("{path}.{k}"),
                        &props[k].to_string(),
                        "missing",
                        json!([]),
                    )
                }
            }
            for (k, val) in o {
                if let Some(r) = props.get(k) {
                    self.shape(schemas, r, val, &format!("{path}.{k}"))
                } else if rule["additionalProperties"] == false {
                    self.issue(
                        "UNKNOWN_FIELD",
                        &format!("{path}.{k}"),
                        "declared field",
                        k,
                        json!(props.as_object().unwrap().keys().collect::<Vec<_>>()),
                    )
                }
            }
        }
        if let (Some(items), Some(rule)) = (v.as_array(), rule.get("items")) {
            for (i, item) in items.iter().enumerate() {
                self.shape(schemas, rule, item, &format!("{path}[{i}]"))
            }
        }
        if let Some(t) = v.as_str() {
            if let Some(pat) = rule["pattern"].as_str() {
                let ok = if pat.starts_with("^(?!") {
                    !t.trim().is_empty() && !t.chars().any(char::is_control)
                } else {
                    regex::Regex::new(pat).unwrap().is_match(t)
                };
                self.check(ok, path, pat, v)
            }
            if let Some(n) = rule["maxLength"].as_u64() {
                self.check(
                    t.chars().count() <= n as usize,
                    path,
                    &format!("length <= {n}"),
                    v,
                )
            }
        }
    }
}
pub fn diagnostics(b: &Value) -> Vec<Value> {
    let mut e = Errors::default();
    let schemas = schema();
    e.shape(&schemas, &schemas["bundle.v2.json"], b, "$");
    let m = &b["manifest"];
    if publisher::version(&m["version"]).is_err() {
        e.issue(
            "INVALID_PLUGIN_VERSION",
            "$.manifest.version",
            "三段 ASCII 十进制数字，总长不超过 32，不支持预发布后缀",
            kind(&m["version"]),
            json!([]),
        )
    }
    slots::validate(m, &mut e);
    settings::validate(&m["settingsSchema"], &mut e);
    let c = &m["contributions"];
    let perms = m["permissions"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    e.check(
        perms.len() <= 32,
        "$.manifest.permissions",
        "<=32 permissions",
        &m["permissions"],
    );
    for (i, p) in perms.iter().enumerate() {
        e.check(
            !perms[..i].contains(p) && p.as_str().is_some_and(access::permission),
            &format!("$.manifest.permissions[{i}]"),
            "unique permission per permissions.v1.json",
            p,
        );
    }
    if c.is_object() {
        let ui = c.get("panel").is_some() || c.get("web").is_some();
        e.check(
            ui || c.get("tool").is_some(),
            "$.manifest.contributions",
            "panel | web | tool",
            c,
        );
        if c.get("widget").is_some() {
            e.check(
                ui,
                "$.manifest.contributions.widget",
                "panel or web required",
                &c["widget"],
            )
        }
        if c.get("tool").is_some() {
            e.check(
                perms.contains(&json!("tools.execute")),
                "$.manifest.permissions",
                "include tools.execute",
                &m["permissions"],
            )
        }
    }
    e.check(m.to_string().len() <= 131072, "$.manifest", "<=128 KiB", m);
    let mut total = 0;
    if let Some(files) = b["files"].as_object() {
        e.check(files.len() <= 256, "$.files", "<=256 files", &b["files"]);
        for (k, file) in [("web", "index.html"), ("tool", "tool.ps1")] {
            if c.get(k).is_some() && !files.contains_key(file) {
                e.issue(
                    "REQUIRED",
                    &format!("$.files[\"{file}\"]"),
                    "entry text",
                    "missing",
                    json!([]),
                )
            }
        }
        let mut seen = std::collections::HashSet::new();
        for (name, v) in files {
            let path = format!("$.files[{}]", json!(name));
            let tool = name == "tool.ps1" && c.get("tool").is_some();
            let entry = tool || name == "index.html";
            e.check(
                seen.insert(name.to_lowercase()) && (tool || safe(name)),
                &path,
                "unique safe relative static asset path",
                v,
            );
            if entry {
                e.check(
                    v.as_str().is_some_and(|t| !t.is_empty()),
                    &path,
                    "nonempty UTF-8 entry",
                    v,
                )
            }
            match decode(v) {
                Ok(bytes) => {
                    total += bytes.len();
                    let limit = if tool {
                        10000
                    } else if name.ends_with(".md") {
                        262144
                    } else {
                        MAX_FILE
                    };
                    e.check(bytes.len() <= limit, &path, &format!("<= {limit} bytes"), v)
                }
                Err(_) => {
                    if let Some(obj) = v.as_object() {
                        for k in obj.keys().filter(|k| *k != "base64") {
                            e.issue(
                                "UNKNOWN_FIELD",
                                &format!("{path}.{k}"),
                                "base64",
                                k,
                                json!(["base64"]),
                            )
                        }
                        e.check(
                            false,
                            &format!("{path}.base64"),
                            "standard base64 string",
                            &v["base64"],
                        )
                    } else {
                        e.check(false, &path, "text or {base64:string}", v)
                    }
                }
            }
        }
    }
    e.check(
        total <= MAX_PACKAGE,
        "$.files",
        "<=8 MiB decoded",
        &b["files"],
    );
    if e.0.is_empty() {
        if let Err(err) = publisher::verify(b) {
            e.issue(
                "INVALID_SIGNATURE",
                "$.signature",
                &format!("Ed25519 验签失败，请停止安装 ({err})"),
                "invalid",
                json!([]),
            );
        }
    }
    e.0
}
pub fn validate(b: &Value) -> Result<String> {
    let errors = diagnostics(b);
    ensure!(errors.is_empty(), "{}", json!({"errors":errors}));
    Ok(sha(serde_json::to_vec(b)?))
}
pub fn mime(name: &str) -> Option<&'static str> {
    Some(
        match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
            "html" if name == "index.html" => "text/html",
            "css" => "text/css",
            "js" | "mjs" => "text/javascript",
            "json" => "application/json",
            "md" => "text/markdown",
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "mp3" => "audio/mpeg",
            "wav" => "audio/wav",
            "ogg" => "audio/ogg",
            "m4a" => "audio/mp4",
            _ => return None,
        },
    )
}
pub fn safe(name: &str) -> bool {
    !name.to_ascii_lowercase().starts_with("__host/")
        && name.len() <= 240
        && name.split('/').count() <= 12
        && name.split('/').all(|x| {
            !x.is_empty()
                && !x.starts_with('.')
                && !x.ends_with('.')
                && x.chars().all(|c| c.is_alphanumeric() || "._- ".contains(c))
                && !x.ends_with(' ')
        })
        && mime(name).is_some()
}
pub fn decode(v: &Value) -> Result<Vec<u8>> {
    if let Some(t) = v.as_str() {
        return Ok(t.as_bytes().to_vec());
    }
    ensure!(
        v.as_object().is_some_and(|o| o.len() == 1),
        "expected base64"
    );
    Ok(STANDARD.decode(v["base64"].as_str().context("expected base64")?)?)
}
fn read_file(p: &Path, limit: usize) -> Result<Vec<u8>> {
    use std::io::Read;
    let f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(0x00200000)
        .open(p)?;
    let meta = f.metadata()?;
    ensure!(
        meta.is_file() && meta.file_attributes() & 0x400 == 0,
        "拒绝重解析点"
    );
    let mut bytes = vec![];
    f.take(limit as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= limit, "开发文件过大");
    Ok(bytes)
}
fn collect(
    root: &Path,
    dir: &Path,
    files: &mut Value,
    left: &mut usize,
    count: &mut usize,
    probe: bool,
) -> Result<()> {
    for item in fs::read_dir(dir)? {
        let p = item?.path();
        let name = p
            .strip_prefix(root)?
            .to_str()
            .context("invalid unicode")?
            .replace('\\', "/");
        if !probe && matches!(name.as_str(), "plugin.json" | "plugin.signature.json") {
            continue;
        }
        *count += 1;
        ensure!(*count <= 512 && name.split('/').count() <= 12, "目录过大");
        let meta = fs::symlink_metadata(&p)?;
        ensure!(meta.file_attributes() & 0x400 == 0, "拒绝重解析点 {name}");
        if meta.is_dir() {
            let _pin = security::pin_directory(&p)?;
            collect(root, &p, files, left, count, probe)?;
        } else if probe {
            files[name] = json!([meta.last_write_time(), meta.file_size()]);
        } else {
            ensure!(
                safe(&name) || name == "tool.ps1",
                "$.files[{name}] 不支持的文件"
            );
            let bytes = read_file(&p, MAX_FILE.min(*left))
                .with_context(|| format!("$.files[{name}] 读取失败或超限"))?;
            *left -= bytes.len();
            files[name] = match String::from_utf8(bytes) {
                Ok(t) => json!(t),
                Err(e) => json!({"base64":STANDARD.encode(e.as_bytes())}),
            }
        }
    }
    Ok(())
}
pub fn directory(raw: &str) -> Result<(Value, String)> {
    scan(raw, false)
}
pub fn stamp(raw: &str) -> Result<(Value, String)> {
    scan(raw, true)
}
fn scan(raw: &str, probe: bool) -> Result<(Value, String)> {
    let p = Path::new(raw);
    ensure!(
        p.is_absolute()
            && raw.as_bytes().get(1) == Some(&b':')
            && !raw[2..].contains(':')
            && !p
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir)),
        "请显式指定本地绝对目录"
    );
    let mut pins = vec![];
    for parent in p.ancestors().collect::<Vec<_>>().into_iter().rev() {
        pins.push(security::pin_directory(parent)?)
    }
    let id = pins.last().unwrap().1.clone();
    if probe {
        let mut files = json!({});
        collect(p, p, &mut files, &mut 0, &mut 0, true)?;
        return Ok((files, id));
    }
    let raw = read_file(&p.join("plugin.json"), 131072)?;
    let m: Value = publisher::parse(raw.strip_prefix(&[239, 187, 191]).unwrap_or(&raw))?;
    let mut files = json!({});
    let mut left = MAX_PACKAGE;
    collect(p, p, &mut files, &mut left, &mut 0, false)?;
    let mut bundle = json!({"manifest":m,"files":files});
    let sidecar = p.join("plugin.signature.json");
    if sidecar.try_exists()? {
        bundle["signature"] = publisher::parse(&read_file(&sidecar, 4096)?)?;
    }
    Ok((bundle, id))
}
pub fn template(id: &str, name: &str) -> Value {
    json!({"manifest":{"id":id,"name":name,"version":"1.0.0","schemaVersion":1,"permissions":[],"contributions":{"panel":{"title":name,"text":"Hello, ModuHelm"},"widget":true}},"files":{}})
}
pub fn preview(a: &App, b: &Value) -> Result<Value> {
    let digest = validate(b)?;
    let m = &b["manifest"];
    let old = a.get("plugins", s(m, "id"))?;
    let mut out = updates::prepare(b, &old, digest)?;
    out["identity"] = publisher::preview_identity(&out["publisher"], false);
    Ok(out)
}
#[test]
fn strict_envelope() {
    let mut b = template("demo", "Demo");
    assert!(validate(&b).is_ok());
    let mut wrong = b.clone();
    wrong["manifest"]["contributions"]["widgets"] = json!(true);
    assert!(diagnostics(&wrong)
        .iter()
        .any(|e| s(e, "hint").contains("将 widgets 改为 widget")));
    b["files"]["../token"] = json!("x");
    assert!(validate(&b).is_err());
    b = template("bad.name", "Demo");
    assert!(validate(&b).is_err());
    b = template("demo", "Demo");
    b["manifest"]["source"] = json!("official");
    assert!(validate(&b).is_err());
}

pub fn detail(p: &Value, lang: &str) -> Result<Value> {
    let files = &p["files"];
    let mut file = "README.md".to_string();
    for l in [lang, lang.split('-').next().unwrap_or(""), "en"] {
        let loc = format!("locale/{l}.json");
        if !safe(&loc) || files[&loc].is_null() {
            continue;
        }
        let raw = decode(&files[&loc])?;
        let locale: Value =
            serde_json::from_slice(raw.strip_prefix(&[239, 187, 191]).unwrap_or(&raw))?;
        if let Some(path) = locale["meta"]["detail"].as_str() {
            ensure!(safe(path) && path.ends_with(".md"), "invalid meta.detail");
            if files.get(path).is_some() {
                file = path.into();
                break;
            }
        }
    }
    if files[&file].is_null() {
        return Ok(json!({"markdown":"","path":null,"identity":publisher::plugin_identity(p)}));
    }
    let md = String::from_utf8(decode(&files[&file])?)?.replace("\r\n", "\n");
    let md = md.trim_start_matches('\u{feff}');
    let body = md
        .strip_prefix("---\n")
        .and_then(|s| s.split_once("\n---\n"))
        .map(|x| x.1)
        .unwrap_or(md);
    Ok(
        json!({"path":file,"markdown":body,"digest":p["digest"],"identity":publisher::plugin_identity(p)}),
    )
}
pub fn asset(p: &Value, raw: &str, image: bool) -> Result<Response> {
    let mut bytes = vec![];
    let mut it = raw.bytes();
    while let Some(b) = it.next() {
        if b == b'%' {
            let mut n = 0;
            for _ in 0..2 {
                n = n * 16
                    + (it.next().context("escape")? as char)
                        .to_digit(16)
                        .context("escape")? as u8
            }
            ensure!(n != b'/', "separator");
            bytes.push(n)
        } else {
            bytes.push(b)
        }
    }
    let name = String::from_utf8(bytes)?;
    ensure!(safe(&name) && name != "index.html", "invalid asset");
    let ty = mime(&name).context("mime")?;
    ensure!(!image || ty.starts_with("image/"), "image only");
    Ok((
        [
            ("content-type", ty),
            ("content-security-policy", "sandbox; default-src 'none'"),
            ("x-content-type-options", "nosniff"),
            ("cache-control", "no-store"),
            ("access-control-allow-origin", "null"),
        ],
        decode(&p["files"][&name])?,
    )
        .into_response())
}

pub fn topic(r: &Value) -> Result<Value> {
    keys(r, &["topic"])?;
    if r.get("topic").is_none() {
        return Ok(schema());
    }
    const BASIC: &str = include_str!("../docs/ui/BASIC.md");
    const REC: &str = include_str!("../docs/ui/RECOMMENDED.md");
    Ok(match s(r, "topic") {
        "ui-basic" => json!({"basic":BASIC}),
        "ui-recommended" => json!({"recommended":REC}),
        "ui-design" => json!({"basic":BASIC,"recommended":REC}),
        "ui-kit" => {
            json!({"schema":schema_file!("ui-kit.v1"),"guide":include_str!("../SDK/docs/UI-KIT.md")})
        }
        "slots" => {
            json!({"schema":schema_file!("slots.v1"),"example":{"id":"open","title":"概览","location":"session-toolbar","action":"open-dock"}})
        }
        "host-env" => json!({"guide":include_str!("../SDK/docs/HOST-ENV.md")}),
        "bridge" => schema_file!("bridge.v1"),
        _ => bail!("未知主题"),
    })
}
pub fn kit(name: &str) -> Result<Response> {
    let (mime,body)=match name{
 "__host/ui/v1/moduhelm.css"=>("text/css; charset=utf-8",concat!("html,body{margin:0;min-height:100%;background:var(--bg)}html{box-sizing:border-box}",include_str!("../docs/ui/moduhelm.css"))),
 "__host/ui/v1/bootstrap.js"=>("text/javascript; charset=utf-8",include_str!("ui-bootstrap.js")),
 _=>bail!("unknown resource")
 };
    Ok((
        [
            ("Content-Type", mime),
            ("Cache-Control", "no-store"),
            ("X-Content-Type-Options", "nosniff"),
        ],
        body,
    )
        .into_response())
}

pub fn sha(bytes: impl AsRef<[u8]>) -> String {
    use sha2::{Digest, Sha256};
    harness::digest_hex(Sha256::digest(bytes))
}
