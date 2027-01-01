//! Manager-only download and one-shot installation of an immutable preview.
use super::*;
use std::net::{IpAddr, SocketAddr};
fn local(url: &reqwest::Url) -> bool {
    matches!(url.host_str(), Some("127.0.0.1" | "[::1]"))
}
pub fn endpoint(raw: &str) -> Result<reqwest::Url> {
    let u = reqwest::Url::parse(raw).map_err(|_| anyhow::anyhow!("无效插件地址"))?;
    ensure!(
        raw.len() <= 2048
            && u.username().is_empty()
            && u.password().is_none()
            && u.fragment().is_none()
            && u.query().is_none()
            && !raw.contains('\\'),
        "需要无凭据、不含查询参数的插件地址"
    );
    if local(&u) {
        ensure!(
            u.scheme() == "http"
                && std::env::var("MODUHELM_PLUGIN_TEST_LOOPBACK").as_deref() == Ok("1"),
            "仅测试配置可用回环源"
        );
    } else {
        ensure!(
            u.scheme() == "https"
                && u.host_str().is_some_and(|h| h.contains('.')
                    && !h.ends_with(".local")
                    && !h.ends_with(".localhost")),
            "需要公网 HTTPS 地址"
        );
    }
    Ok(u)
}
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(x) => {
            let [a, b, _, _] = x.octets();
            !x.is_loopback()
                && !x.is_private()
                && !x.is_link_local()
                && a != 0
                && a < 224
                && !(a == 100 && (64..128).contains(&b))
                && !(a == 198 && matches!(b, 18 | 19))
                && !x.is_documentation()
                && !(a == 192 && b == 0)
        }
        IpAddr::V6(x) => {
            (x.segments()[0] & 0xe000) == 0x2000
                && x.segments()[0] != 0x2002
                && !(x.segments()[0] == 0x2001 && matches!(x.segments()[1], 0 | 0xdb8))
        }
    }
}
pub async fn download(raw: &str, max: usize) -> Result<Vec<u8>> {
    let url = endpoint(raw)?;
    let client = if local(&url) {
        reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()?
    } else {
        ensure!(
            std::env::var("MODUHELM_PLUGIN_TEST_LOOPBACK").as_deref() != Ok("1"),
            "测试模式禁止外网"
        );
        let host = url.host_str().context("缺少主机")?;
        if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
            ensure!(public(ip), "拒绝非公网插件源");
        }
        if cloud::has_system_proxy(host) {
            cloud::https_builder(host)?.build()?
        } else {
            let addrs: Vec<SocketAddr> = tokio::time::timeout(
                Duration::from_secs(6),
                tokio::net::lookup_host((host, url.port_or_known_default().unwrap_or(443))),
            )
            .await
            .context("离线或 DNS 超时")?
            .context("离线或无法解析插件源")?
            .collect();
            let fake_ip = |ip: IpAddr| matches!(ip, IpAddr::V4(x) if x.octets()[0] == 198 && matches!(x.octets()[1], 18 | 19));
            ensure!(
                !addrs.is_empty() && addrs.iter().all(|a| public(a.ip()) || fake_ip(a.ip())),
                "拒绝非公网插件源"
            );
            cloud::https_builder(host)?
                .resolve_to_addrs(host, &addrs)
                .build()?
        }
    };
    let mut resp = client
        .get(url)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| anyhow::anyhow!("PLUGIN_OFFLINE 插件源不可达，可更换来源或使用本地目录"))?;
    ensure!(
        resp.status().is_success(),
        "插件源 HTTP {}，可改用其他来源",
        resp.status()
    );
    let mut raw = vec![];
    while let Some(chunk) = resp.chunk().await.context("下载中断")? {
        ensure!(raw.len() + chunk.len() <= max, "下载过大");
        raw.extend_from_slice(&chunk)
    }
    Ok(raw)
}
fn github(raw: &str) -> Result<String> {
    let raw = raw
        .strip_prefix("https://github.com/")
        .unwrap_or(raw)
        .trim_end_matches('/');
    let (pair, branch) = raw.split_once('@').unwrap_or((raw, "main"));
    let (owner, repo) = pair.split_once('/').context("需要 owner/repo")?;
    for k in [owner, repo, branch] {
        ensure!(
            !k.is_empty()
                && k.len() <= 128
                && k != "."
                && k != ".."
                && k.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)),
            "无效 GitHub 名称或 ref"
        );
    }
    Ok(format!(
        "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/plugin.bundle.json"
    ))
}

pub struct Preview {
    expires: u64,
    request: Value,
    size: usize,
}
fn remember(a: &App, mut preview: Value, request: Value) -> Result<Value> {
    let key = uid() + &uid();
    let now = now();
    let expires = now + 600000;
    let size = request.to_string().len();
    let mut map = a.plugins.downloads.lock().unwrap();
    map.retain(|_, p| p.expires > now);
    ensure!(
        map.len() < 16 && map.values().map(|p| p.size).sum::<usize>() + size <= 48 << 20,
        "预览缓存已满，请取消旧预览"
    );
    preview["previewId"] = json!(key);
    preview["expires"] = json!(expires);
    map.insert(
        key,
        Preview {
            expires,
            request,
            size,
        },
    );
    Ok(preview)
}
pub async fn handle(a: &App, r: &Value) -> Result<Value> {
    ensure!(!a.plugins.safe, "安全模式");
    if s(r, "action").starts_with("catalog.") {
        return registry(a, r).await;
    }
    match s(r, "action") {
        "remote.cancel" => {
            a.plugins
                .downloads
                .lock()
                .unwrap()
                .remove(s(r, "previewId"));
            return Ok(json!({"ok":true}));
        }
        "remote.install" => {
            package::keys(r, &["action", "previewId", "digest", "confirm"])?;
            ensure!(r["confirm"] == true, "需要确认");
            let item = a
                .plugins
                .downloads
                .lock()
                .unwrap()
                .remove(s(r, "previewId"))
                .context("预览不存在或已消费")?;
            ensure!(
                item.expires > now() && r["digest"] == item.request["digest"],
                "预览已过期或摘要已变"
            );
            if item.request["action"] == "update" {
                let o = &item.request["origin"];
                let url = o["bundleUrl"].as_str().unwrap_or(s(o, "url"));
                let raw = download(url, 16 << 20).await?;
                ensure!(
                    o["downloadSha256"] == package::sha(raw),
                    "下载摘要变化，请重新预览"
                );
            }
            return plugins::manage(a, &item.request);
        }
        "remote.preview" => {}
        _ => bail!("未知网络安装操作"),
    }
    let input = s(r, "input").trim();
    if Path::new(input).is_absolute() {
        let preview = plugins::manage(a, &json!({"action":"preview","directory":input}))?;
        ensure!(
            preview["installed"] != true,
            "请从已安装插件的更新页检查开发目录"
        );
        let request = json!({"action":"develop","directory":input,"digest":preview["digest"]});
        return remember(a, preview, request);
    }
    let indexed = package::id_ok(input);
    let mut origin = json!({});
    let mut entry = Value::Null;
    let (kind, url) = if indexed {
        let listing = registry(a, r).await?;
        entry = listing["plugins"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["id"] == input)
            .context("索引无此插件")?
            .clone();
        origin = json!({"sourceId":listing["sourceId"],"registryUrl":listing["registryUrl"],"updateUrl":entry["updateUrl"],"bundleUrl":entry["bundleUrl"]});
        ("registry", s(&entry, "bundleUrl").into())
    } else if input.starts_with("https://github.com/")
        || (!input.contains("://") && input.contains('/'))
    {
        ("github", github(input)?)
    } else {
        ("url", input.to_string())
    };
    let raw = download(&url, 16 << 20).await.with_context(|| {
        format!(
            "包下载失败（{}），请检查来源或手动切换索引源",
            endpoint(&url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_owned))
                .unwrap_or_default()
        )
    })?;
    let sha = package::sha(&raw);
    if let Some(expected) = r.get("sha256") {
        ensure!(expected == &sha, "下载摘要不一致")
    }
    let bundle: Value = publisher::parse(&raw).context("无效 bundle JSON")?;
    let mut preview = package::preview(a, &bundle)?;
    if indexed {
        ensure!(
            bundle["manifest"]["id"] == input && entry["version"] == bundle["manifest"]["version"],
            "索引身份或版本不符"
        );
        ensure!(
            s(&entry, "sha256").is_empty() || entry["sha256"] == sha,
            "包 SHA-256 与索引摘要不符，已停止安装"
        );
    }
    origin["downloadSha256"] = json!(sha);
    origin["kind"] = json!(kind);
    origin["trusted"] = json!(false);
    origin["url"] = if indexed {
        entry["updateUrl"].clone()
    } else {
        json!(url)
    };
    let request = json!({"action":if preview["installed"]==true{"update"}else{"install"},"id":bundle["manifest"]["id"],"bundle":bundle,"currentDigest":preview["currentDigest"],"confirm":true,"digest":preview["digest"],"origin":origin});
    preview["origin"] = origin;
    preview["sha256"] = json!(sha);
    preview["verified"] = json!(r.get("sha256").is_some() || !s(&entry, "sha256").is_empty());
    remember(a, preview, request)
}
#[test]
fn mapping() {
    assert_eq!(
        github("a/b@v1").unwrap(),
        "https://raw.githubusercontent.com/a/b/v1/plugin.bundle.json"
    );
    assert_eq!(
        github("https://github.com/a/b").unwrap(),
        github("a/b").unwrap()
    );
    for bad in ["a/b/c", "a/b@..", "a/b?query"] {
        assert!(github(bad).is_err())
    }
    for raw in [
        "https://user:pass@example.org/",
        "https://example.org/?secret",
        "http://example.org/",
    ] {
        assert!(endpoint(raw).is_err())
    }
    for ip in [
        "127.0.0.1",
        "10.0.1.2",
        "::1",
        "::ffff:127.0.0.1",
        "169.254.169.254",
    ] {
        assert!(!public(ip.parse().unwrap()))
    }
}
const OFFICIAL: &str =
    "https://raw.githubusercontent.com/HWX-Xuan/ModuHelm-Plugins/main/registry.json";
fn bundle_source(key: &str, raw: &str) -> Result<reqwest::Url> {
    let url = endpoint(raw)?;
    if key == "mirror" {
        if let Some(path) = url
            .as_str()
            .strip_prefix("https://raw.githubusercontent.com/HWX-Xuan/ModuHelm-Plugins/")
        {
            let (rev, file) = path.split_once('/').context("官方仓库包地址缺少路径")?;
            ensure!(
                !rev.is_empty()
                    && rev
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
                    && !file.is_empty(),
                "官方仓库包地址无效"
            );
            return endpoint(&format!(
                "https://cdn.jsdelivr.net/gh/HWX-Xuan/ModuHelm-Plugins@{rev}/{file}"
            ));
        }
    }
    Ok(url)
}
#[test]
fn official_mirror() {
    let raw =
        "https://raw.githubusercontent.com/HWX-Xuan/ModuHelm-Plugins/main/test/plugin.bundle.json";
    assert_eq!(
        bundle_source("mirror", raw).unwrap().as_str(),
        "https://cdn.jsdelivr.net/gh/HWX-Xuan/ModuHelm-Plugins@main/test/plugin.bundle.json"
    );
    assert_eq!(bundle_source("official", raw).unwrap().as_str(), raw);
    let other = raw.replace("HWX-Xuan", "third-party");
    assert_eq!(bundle_source("mirror", &other).unwrap().as_str(), other);
}
const MIRROR: &str = "https://cdn.jsdelivr.net/gh/HWX-Xuan/ModuHelm-Plugins@main/registry.json";
fn sources(a: &App) -> Result<Value> {
    let mut cfg = a.get("plugin_catalog", "sources")?;
    if cfg.is_null() {
        cfg = json!({"id":"sources","selected":"official","sources":{}})
    }
    for (name, default, var) in [
        ("official", OFFICIAL, "MODUHELM_PLUGIN_REGISTRY"),
        ("mirror", MIRROR, "MODUHELM_PLUGIN_MIRROR"),
    ] {
        let mut url = default.to_owned();
        if std::env::var("MODUHELM_PLUGIN_TEST_LOOPBACK").as_deref() == Ok("1") {
            if let Ok(raw) = std::env::var(var) {
                ensure!(local(&endpoint(&raw)?), "仅支持回环测试源");
                url = raw;
            }
        }
        cfg["sources"][name] = json!(url);
    }
    Ok(cfg)
}
fn valid_sha(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
async fn registry(a: &App, r: &Value) -> Result<Value> {
    let mut cfg = sources(a)?;
    let action = s(r, "action");
    let key = r["sourceId"]
        .as_str()
        .unwrap_or(s(&cfg, "selected"))
        .to_string();
    if action == "catalog.sources" {
        return Ok(cfg);
    }
    if action == "catalog.set" {
        ensure!(package::id_ok(&key), "无效源 ID");
        if let Some(raw) = r["url"].as_str() {
            ensure!(
                !matches!(key.as_str(), "official" | "mirror"),
                "保留来源不能覆盖"
            );
            cfg["sources"][&key] = json!(endpoint(raw)?.as_str());
        }
        ensure!(
            cfg["sources"][&key].is_string() && cfg["sources"].as_object().unwrap().len() <= 34,
            "来源不存在或超限"
        );
        cfg["selected"] = json!(key);
        let mut saved = cfg.clone();
        for k in ["official", "mirror"] {
            saved["sources"].as_object_mut().unwrap().remove(k);
        }
        a.save("plugin_catalog", &saved)?;
        return Ok(cfg);
    }
    ensure!(
        matches!(action, "catalog.list" | "remote.preview"),
        "未知目录操作"
    );
    let url = cfg["sources"][&key].as_str().context("未知来源")?;
    let official = matches!(key.as_str(), "official" | "mirror");
    let bytes = match download(url, 1 << 20).await {
        Ok(x) => x,
        Err(e) if action == "catalog.list" => {
            return Ok(
                json!({"sourceId":key,"offline":true,"code":"CATALOG_OFFLINE","message":format!("{e}。可切换来源或使用本地目录"),"plugins":if official{json!([{"id":"context-insights","name":"上下文洞察","offline":true},{"id":"jiqimao-widget","name":"极其猫桌面挂件","offline":true}])}else{json!([])}}),
            )
        }
        Err(e) => return Err(e),
    };
    let index: Value = serde_json::from_slice(&bytes).context("索引 JSON 无效")?;
    ensure!(index["schemaVersion"] == 1, "索引版本无效");
    let items = index["plugins"].as_array().context("插件列表缺失")?;
    ensure!(items.len() <= 512, "索引过大");
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for x in items {
        let id = s(x, "id");
        ensure!(
            package::id_ok(id)
                && !id.starts_with("mh-")
                && seen.insert(id)
                && !s(x, "name").is_empty()
                && s(x, "name").chars().count() <= 80,
            "重复或无效插件"
        );
        let version = s(x, "version");
        ensure!(
            version.len() <= 32
                && version.split('.').count() == 3
                && version
                    .split('.')
                    .all(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit())),
            "无效版本"
        );
        let bundle = bundle_source(&key, s(x, "bundleUrl"))?;
        let update = endpoint(x["updateUrl"].as_str().unwrap_or(bundle.as_str()))?;
        let sha = s(x, "sha256").to_ascii_lowercase();
        ensure!(
            (!official && x.get("sha256").is_none()) || valid_sha(&sha),
            "缺少有效 SHA-256"
        );
        out.push(json!({"id":id,"name":x["name"],"version":version,"description":s(x,"description").chars().take(512).collect::<String>(),"publisher":s(x,"publisher").chars().take(80).collect::<String>(),"bundleUrl":bundle.as_str(),"updateUrl":update.as_str(),"sha256":sha,"official":official}));
    }
    Ok(json!({"sourceId":key,"registryUrl":url,"offline":false,"plugins":out}))
}
