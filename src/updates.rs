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
    p["origin"] = json!({"kind":kind,"url":url.as_str(),"trusted":r["trusted"]==true});
    if kind == "registry" {
        let id = s(r, "sourceId");
        ensure!(package::id_ok(id), "目录标识无效");
        p["origin"]["sourceId"] = json!(id);
        p["origin"]["registryUrl"] = json!(endpoint(s(r, "registryUrl"))?.as_str());
        p["origin"]["bundleUrl"] = json!(endpoint(s(r, "bundleUrl"))?.as_str());
        p["origin"]["updateUrl"] = json!(url.as_str());
        p["origin"]["trusted"] = json!(false);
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
fn version(m: &Value) -> Result<Vec<u128>> {
    s(m, "version").split('.').map(|v| Ok(v.parse()?)).collect()
}
pub async fn request(a: &App, r: &Value) -> Result<Value> {
    let id = s(r, "id");
    let p = a.get("plugins", id)?;
    ensure!(p["source"] == "thirdParty" && !a.plugins.safe, "无法更新");
    let url = endpoint(s(&p["origin"], "url"))?;
    let raw = remote::download(url.as_str(), 16 << 20).await?;
    let mut feed: Value = serde_json::from_slice(&raw)?;
    let b = if feed.get("manifest").is_some() {
        feed.take()
    } else {
        feed["bundle"].take()
    };
    ensure!(b["manifest"]["id"] == id, "更新目标不符");
    let mut map = a.plugins.instances.lock().unwrap();
    ensure!(a.get("plugins", id)? == p, "插件状态已变化");
    let mut preview = package::preview(a, &b)?;
    let newer = version(&b["manifest"])? > version(&p["manifest"])?;
    // Source selection cannot authenticate unsigned code.
    preview["needsConfirmation"] = json!(true);
    preview["available"] = json!(newer);
    preview["notes"] = json!(s(&feed, "notes").chars().take(8192).collect::<String>());
    preview["currentDigest"] = p["digest"].clone();
    if r["action"] == "update.check" {
        return Ok(preview);
    }
    ensure!(
        newer && r["currentDigest"] == p["digest"] && r["digest"] == preview["digest"],
        "请重新检查更新"
    );
    if r["confirm"] != true {
        return Ok(preview);
    }
    let next = replacement(b, &p, &preview, r)?;
    plugins::save(a, &next, "updated", &mut map)
}
// Both delivery paths replace code only. Even a trusted feed cannot
// authorize a different digest. Grants and enablement require separate actions.
pub fn replacement(b: Value, old: &Value, preview: &Value, r: &Value) -> Result<Value> {
    ensure!(
        r["digest"] == preview["digest"] && old["digest"] != preview["digest"],
        "请重新预览更新"
    );
    if r.get("currentDigest").is_some() || preview["added"] != json!([]) {
        ensure!(
            r["currentDigest"] == old["digest"] && r["confirm"] == true,
            "请核对当前摘要并确认新增权限，旧版仍保留"
        );
    }
    let mut next = plugins::record(b, "thirdParty", Some(old))?;
    next["pendingActivation"] = json!(true);
    Ok(next)
}
pub fn rollback(p: &Value) -> Result<Value> {
    let mut prev = p["previous"].clone();
    ensure!(prev.is_object(), "没有快照");
    prev["enabled"] = json!(false);
    prev["pendingActivation"] = json!(false);
    prev["trust"] = Value::Null;
    prev["grants"] = json!([]);
    prev["workspaceGrants"] = Value::Null;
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
    p["pendingActivation"] = json!(false);
    a.save("plugins", p)?;
    Ok(plugins::public(a, p, map))
}
