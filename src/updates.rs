//! Explicit, credential-free, single-response update feeds.
use super::*;
use remote::endpoint;
pub fn configure(p: &mut Value, r: &Value) -> Result<()> {
    ensure!(p["source"] == "thirdParty", "仅支持独立安装的插件");
    let kind = s(r, "kind");
    ensure!(
        matches!(kind, "official" | "github" | "url" | "registry"),
        "来源类型无效"
    );
    let url = endpoint(s(r, "url"))?;
    if kind == "github" {
        ensure!(
            url.host_str() == Some("raw.githubusercontent.com"),
            "需要 GitHub 原始文件地址"
        )
    }
    p["origin"] = json!({"kind":kind,"url":url.as_str(),"trusted":false});
    if kind == "registry" {
        let id = s(r, "sourceId");
        ensure!(package::id_ok(id), "目录标识无效");
        p["origin"]["sourceId"] = json!(id);
        p["origin"]["registryUrl"] = json!(endpoint(s(r, "registryUrl"))?.as_str());
        p["origin"]["bundleUrl"] = json!(endpoint(s(r, "bundleUrl"))?.as_str());
        p["origin"]["updateUrl"] = json!(url.as_str());
        p["origin"]["trusted"] = json!(false);
    }
    if r["downloadSha256"].is_string() {
        p["origin"]["downloadSha256"] = r["downloadSha256"].clone()
    }
    Ok(())
}
pub fn origin(p: &Value) -> Value {
    let mut o = if p["origin"].is_object() {
        p["origin"].clone()
    } else {
        json!({"kind":match s(p,"source"){"development"=>"local-dev","thirdParty"=>"local",other=>other},"url":p["directory"],"trusted":false})
    };
    o["version"] = p["manifest"]["version"].clone();
    o["digest"] = p["digest"].clone();
    o
}
use publisher::version;
fn actual(old: &Value) -> Vec<Value> {
    let mut out = old["grants"].as_array().cloned().unwrap_or_default();
    for row in old["workspaceGrants"]
        .as_object()
        .into_iter()
        .flat_map(|o| o.values())
    {
        for (perm, nonce) in row.as_object().into_iter().flatten() {
            if nonce.is_string() && !out.contains(&json!(perm)) {
                out.push(json!(perm))
            }
        }
    }
    out
}
pub fn prepare(b: &Value, old: &Value, digest: String) -> Result<Value> {
    let m = &b["manifest"];
    let current = &old["manifest"];
    let installed = old.is_object();
    let publisher = publisher::verify(b)?;
    let same = publisher::pinned(old) && publisher["fingerprint"] == old["publisherPin"];
    let prev = current["permissions"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let next = m["permissions"].as_array().unwrap();
    let added = next
        .iter()
        .filter(|v| !prev.contains(v))
        .collect::<Vec<_>>();
    let removed = prev
        .iter()
        .filter(|v| !next.contains(v))
        .collect::<Vec<_>>();
    let changed = installed && m["dataSchema"]["version"] != current["dataSchema"]["version"];
    let safe = !changed || m["dataSchema"]["rollbackSafe"] == true;
    let signed = publisher["status"] == "verified";
    let next_version = version(&m["version"])?;
    let newer = !installed || next_version > version(&current["version"])?;
    let replay = installed
        && signed
        && (!newer
            || old["highestSigned"].is_string() && next_version <= version(&old["highestSigned"])?);
    let direct = same && added.is_empty() && !changed && !replay;
    let mut v = json!({"state":"preview","id":m["id"],"manifest":m,"digest":digest,"publisher":publisher,"publisherTrusted":same,
        "installed":installed,"origin":origin(old),"currentDigest":old["digest"],"currentVersion":current["version"],
        "currentTrusted":access::trusted(old),"requested":next,"previousRequested":prev,"granted":actual(old),"added":added,"removed":removed,
        "data":{"before":current["dataSchema"]["version"],"after":m["dataSchema"]["version"],"changed":changed,"rollbackSafe":safe},
        "needsConfirmation":!direct,"resetsAuthorization":installed&&!same,"replay":replay,
        "available":installed&&old["digest"]!=digest&&!replay&&(newer||(!signed&&old["source"]=="development"))});
    if !installed {
        v["origin"] = json!({"kind":"local"})
    }
    Ok(v)
}
fn development(old: &Value) -> Result<Value> {
    let (b, pin) = package::directory(s(old, "directory"))?;
    ensure!(
        pin == old["pin"] && b["manifest"]["id"] == old["id"],
        "开发目录身份变化"
    );
    Ok(b)
}
pub fn inspect_directory(a: &App, p: &Value) -> Result<Value> {
    package::preview(a, &development(p)?)
}
pub fn activation_timeout_ms() -> u64 {
    std::env::var("MODUHELM_ACTIVATION_TIMEOUT_MS")
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|&ms| (100..=600_000).contains(&ms))
        .unwrap_or(45_000)
}

pub async fn request(a: &App, r: &Value) -> Result<Value> {
    let id = s(r, "id");
    let p = a.get("plugins", id)?;
    ensure!(!a.plugins.safe, "安全模式");
    let (b, notes, download) = if p["source"] == "development" {
        (development(&p)?, String::new(), Value::Null)
    } else {
        ensure!(p["source"] == "thirdParty", "无法更新");
        let url = endpoint(s(&p["origin"], "url"))?;
        let raw = remote::download(url.as_str(), 16 << 20).await?;
        let mut feed = publisher::parse(&raw)?;
        let b = if feed.get("manifest").is_some() {
            feed.take()
        } else {
            package::keys(&feed, &["bundle", "notes", "schemaVersion"])?;
            feed["bundle"].take()
        };
        (
            b,
            s(&feed, "notes").chars().take(8192).collect(),
            json!(package::sha(raw)),
        )
    };
    ensure!(b["manifest"]["id"] == id, "更新目标不符");
    let plock = a.plugins.lock_plugin(id);
    let _pguard = plock.lock().unwrap_or_else(|e| e.into_inner());
    let mut map = a.plugins.instances.lock().unwrap();
    ensure!(a.get("plugins", id)? == p, "插件状态已变化");
    let mut preview = package::preview(a, &b)?;
    if download.is_string() {
        preview["origin"]["lastDownload"] = p["origin"]["url"].clone()
    }
    preview["notes"] = json!(notes);
    preview["downloadSha256"] = download;
    if r["action"] == "update.check" {
        return Ok(preview);
    }
    ensure!(
        r["downloadSha256"] == preview["downloadSha256"]
            && r["currentDigest"] == p["digest"]
            && r["digest"] == preview["digest"],
        "内容或下载摘要变化，请重新检查更新"
    );
    if r["confirm"] == false || preview["needsConfirmation"] == true && r["confirm"] != true {
        return Ok(preview);
    }
    let mut next = replacement(b, &p, &preview, r)?;
    if preview["downloadSha256"].is_string() {
        next["origin"]["downloadSha256"] = preview["downloadSha256"].clone();
        next["origin"]["lastDownload"] = p["origin"]["url"].clone();
        next["delivery"] = next["origin"].clone();
    }
    plugins::save(a, &next, "updated", &mut map)
}
// All callers hold the instance lock. Never copy grants from the rollback snapshot.
pub fn replacement(b: Value, old: &Value, preview: &Value, r: &Value) -> Result<Value> {
    ensure!(
        old["pendingActivation"] != true,
        "请先完成当前版本的激活验证或回滚"
    );
    ensure!(
        r["digest"] == preview["digest"]
            && r["currentDigest"] == old["digest"]
            && preview["available"] == true,
        "版本重复、回退或摘要变化，请重新预览"
    );
    ensure!(
        preview["data"]["rollbackSafe"] == true,
        "数据格式不可安全回退，未应用更新"
    );
    ensure!(
        r["confirm"] != false && (preview["needsConfirmation"] == false || r["confirm"] == true),
        "需要明确确认更新，旧版仍保留"
    );
    let mut next = plugins::record(b, s(old, "source"), Some(old))?;
    for key in ["directory", "pin"] {
        if let Some(v) = old.get(key) {
            next[key] = v.clone()
        }
    }
    if preview["publisherTrusted"] == true {
        next["publisherPin"] = old["publisherPin"].clone();
        next["enabled"] = old["enabled"].clone();
        if access::trusted(old) {
            next["trust"] = next["digest"].clone()
        }
        let requested = preview["requested"].as_array().unwrap();
        next["grants"] = json!(old["grants"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|g| requested.contains(g))
            .collect::<Vec<_>>());
        let mut work = old["workspaceGrants"].clone();
        for row in work
            .as_object_mut()
            .into_iter()
            .flat_map(|o| o.values_mut())
        {
            if let Some(perms) = row.as_object_mut() {
                perms.retain(|k, v| v.is_string() && requested.contains(&json!(k)))
            }
        }
        next["workspaceGrants"] = work;
    }
    let started = now();
    next["pendingActivation"] = json!(true);
    next["pendingActivationAt"] = json!(started);
    next["pendingActivationDeadline"] = json!(started.saturating_add(activation_timeout_ms()));
    next["updateState"] = json!("pendingActivation");
    Ok(next)
}
pub fn rollback(p: &Value) -> Result<Value> {
    let mut prev = p["previous"].clone();
    ensure!(prev.is_object(), "没有快照");
    publisher::check_record(&prev)?;
    prev["enabled"] = json!(false);
    prev["pendingActivation"] = json!(false);
    prev["pendingActivationAt"] = Value::Null;
    prev["pendingActivationDeadline"] = Value::Null;
    prev["updateState"] = json!("rolledBack");
    prev["highestSigned"] = p["highestSigned"].clone();
    prev["publisherPin"] =
        if publisher::pinned(p) && p["publisherPin"] == prev["publisher"]["fingerprint"] {
            p["publisherPin"].clone()
        } else {
            Value::Null
        };
    prev["trust"] = Value::Null;
    prev["grants"] = json!([]);
    prev["workspaceGrants"] = Value::Null;
    prev["epoch"] = json!(uid());
    Ok(prev)
}
pub fn activation(
    a: &App,
    p: &mut Value,
    r: &Value,
    map: &mut HashMap<String, plugins::Instance>,
) -> Result<Value> {
    ensure!(
        p["pendingActivation"] == true && p["digest"] == r["digest"],
        "无待确认版本"
    );
    if r["ok"] == false {
        let prev = rollback(p)?;
        return plugins::save(a, &prev, "autoRollback", map);
    }
    ensure!(r["ok"] == true, "需要激活结果");
    p["updateState"] = json!("active");
    p["pendingActivation"] = json!(false);
    p["pendingActivationAt"] = Value::Null;
    p["pendingActivationDeadline"] = Value::Null;
    plugins::persist(a, p)?;
    a.events.plugin(s(p, "id"), "activated");
    Ok(plugins::public(a, p, map))
}
