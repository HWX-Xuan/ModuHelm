//! Ephemeral delivery to a live desktop. The agent surface has no receipt-writing method.
use super::*;
#[derive(Default)]
pub struct Desk {
    seen: u64,
    pid: Option<u32>,
    client: String,
    preference: String,
    pending: Vec<Value>,
}
impl Desk {
    fn disconnect(&mut self) {
        self.seen = 0;
        self.pid = None;
        self.client.clear();
        for item in &mut self.pending {
            if item["status"] == "accepted" {
                item["status"] = json!("no_ui");
            }
        }
    }
}
pub fn disconnect(a: &App) {
    a.desk.lock().unwrap().disconnect();
    a.ui_ready.store(0, Ordering::Relaxed);
}
fn expire(d: &mut Desk) {
    for r in &mut d.pending {
        if r["status"] == "accepted" && r["expires"].as_u64().unwrap_or(u64::MAX) < now() {
            r["status"] = json!("timeout")
        }
    }
    d.pending
        .retain(|r| r["created"].as_u64().unwrap_or(0) + 300000 > now());
}
fn check(a: &App, x: &Value) -> Result<()> {
    let sid = s(x, "session");
    let session = || sid.starts_with('c') && valid(sid) && sid.len() <= 100;
    match s(x, "action") {
        "create_session" => ensure!(session(), "无效会话"),
        "bind_model" => {
            ensure!(session(), "无效会话");
            if let Some(id) = x["capability"].as_str() {
                let p = a.get("cap_providers", id)?;
                ensure!(
                    p["enabled"] == true && p["generation"] == x["generation"],
                    "能力绑定过期"
                );
            } else {
                ensure!(a.model(s(x, "model"))?["kind"] == "chat", "需要聊天模型")
            }
        }
        "apply_layout_preset" => ensure!(
            matches!(s(x, "preset"), "dual" | "single" | "triple") && session(),
            "布局不受支持"
        ),
        "open_params" => ensure!(session(), "无效会话"),
        "open_artifact" => {
            let j = a.get("jobs", s(x, "jobId"))?;
            ensure!(
                j["binding"].is_object()
                    && j["result"]["artifact"]["artifactId"].is_string()
                    && j["result"]["artifact"]["artifactId"] == x["artifactId"]
                    && a.get("artifacts", s(x, "artifactId"))?.is_object(),
                "产物不可用"
            )
        }
        "focus_task" => ensure!(a.get("jobs", s(x, "jobId"))?.is_object(), "任务不存在"),
        _ => bail!("不支持的工作台动作"),
    }
    Ok(())
}
pub fn request(a: &App, r: &Value) -> Result<Value> {
    let mut d = a.desk.lock().unwrap();
    expire(&mut d);
    if d.pid.is_some() && d.pid != viewer::display_pid(a) {
        d.disconnect();
    }
    if let Some(id) = r["receipt"].as_str() {
        return d
            .pending
            .iter()
            .find(|v| v["id"] == id)
            .cloned()
            .context("回执不存在");
    }
    let actions = r["actions"].as_array().context("需要 actions")?;
    ensure!(
        (1..=12).contains(&actions.len()) && r.to_string().len() <= 16384,
        "操作数量或大小超限"
    );
    for x in actions {
        if let Err(e) = check(a, x) {
            return Ok(json!({"status":"denied","reason":e.to_string()}));
        }
    }
    let mode = r["display"].as_str().unwrap_or("background");
    ensure!(
        matches!(mode, "background" | "observe" | "follow"),
        "显示偏好无效"
    );
    if d.pid.is_none() || now().saturating_sub(d.seen) > 3500 {
        return Ok(json!({"status":"no_ui"}));
    }
    if mode != "background"
        && (d.preference == "background" || mode == "follow" && d.preference != "follow")
    {
        return Ok(json!({"status":"denied","reason":"桌面显示偏好不允许自动跟随"}));
    }
    ensure!(d.pending.len() < 128, "回执队列已满");
    let mut row = json!({"id":uid(),"client":d.client,"status":"accepted","actions":actions,"display":mode,"created":now(),"presented":false});
    if mode != "background" {
        row["expires"] = json!(now() + r["timeoutMs"].as_u64().unwrap_or(15000).clamp(250, 60000));
    }
    d.pending.push(row.clone());
    Ok(row)
}
pub fn desktop_action(a: &App, r: &Value) -> Result<Value> {
    let pid = viewer::display_pid(a).context("no_ui")?;
    ensure!(r["instance"] == a.instance, "Core 已重启，请重新同步快照");
    let client = s(r, "client");
    ensure!(valid(client), "无效客户端");
    let mut d = a.desk.lock().unwrap();
    expire(&mut d);
    if let Some(id) = r["id"].as_str() {
        ensure!(d.client == client && d.pid == Some(pid), "回执客户端已更换");
        let row = d
            .pending
            .iter_mut()
            .find(|v| v["client"] == client && v["id"] == id)
            .context("无效回执")?;
        ensure!(
            row["status"] == "accepted" && row["delivered"] == true,
            "回执已失效"
        );
        row["status"] = json!(if r["applied"] == true {
            "applied"
        } else {
            "denied"
        });
        row["presented"] = json!(r["applied"] == true);
        row["reason"] = json!(s(r, "reason").chars().take(160).collect::<String>());
        return Ok(row.clone());
    }
    let pref = s(r, "preference");
    ensure!(
        matches!(pref, "background" | "observe" | "follow"),
        "无效偏好"
    );
    if d.client != client || d.pid != Some(pid) {
        d.disconnect();
    }
    d.pid = Some(pid);
    d.client = client.into();
    d.seen = now();
    d.preference = pref.into();
    for row in &mut d.pending {
        if row["status"] != "accepted"
            || row["client"] != client
            || row["display"] == "background"
            || row["delivered"] == true
        {
            continue;
        }
        if pref == "background" || row["display"] == "follow" && pref != "follow" {
            row["status"] = json!("denied");
            continue;
        }
        row["delivered"] = json!(true);
        return Ok(row.clone());
    }
    Ok(json!({}))
}
