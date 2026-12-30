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
    let confirm = p["origin"]["trusted"] != true || preview["added"] != json!([]);
    preview["needsConfirmation"] = json!(confirm);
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
    if confirm && r["confirm"] != true {
        return Ok(preview);
    }
    let mut next = plugins::record(b, "thirdParty", Some(&p))?;
    next["enabled"] = p["enabled"].clone();
    let mut grants = p["grants"].as_array().cloned().unwrap_or_default();
    grants.retain(|v| {
        next["manifest"]["permissions"]
            .as_array()
            .unwrap()
            .contains(v)
    });
    if confirm {
        grants.extend(
            preview["added"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|x| {
                    !matches!(
                        x.as_str(),
                        Some("statistics.workspace.read" | "sessions.metadata.read")
                    )
                })
                .cloned(),
        )
    }
    next["grants"] = json!(grants);
    if access::trusted(&p) {
        next["trust"] = next["digest"].clone()
    }
    next["pendingActivation"] = json!(true);
    plugins::save(a, &next, "updated", &mut map)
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
        let prev = p["previous"].take();
        ensure!(prev.is_object(), "无快照");
        return plugins::save(a, &prev, "autoRollback", map);
    }
    ensure!(r["ok"] == true, "需要激活结果");
    p["pendingActivation"] = json!(false);
    a.save("plugins", p)?;
    Ok(plugins::public(a, p, map))
}
