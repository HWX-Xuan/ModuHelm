use super::*;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, BufReader};

pub async fn monitor_system(a: App) {
    let Ok(mut child) = command("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("monitor.ps1"),
        ])
        .env("MODUHELM_OWNER", std::process::id().to_string())
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
    else {
        return;
    };
    let Some(stdout) = child.stdout.take() else {
        return;
    };
    let mut lines = BufReader::new(stdout).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Ok(mut data) = serde_json::from_str::<Value>(&line) {
            if data["cpus"].is_array() && data["total"].as_u64().unwrap_or(0) > 0 {
                data["sampled"] = json!(now());
                *a.system.lock().unwrap() = data;
            }
        }
    }
    let _ = child.wait().await;
}

pub fn timeline(a: &App, req: &Value) -> Result<Value> {
    let v = &req["timeline"];
    ensure!(
        v["clips"].as_array().is_some_and(|l| l.len() <= 500),
        "时间线片段不能超过 500 个"
    );
    for key in ["lanes", "marks"] {
        ensure!(
            v[key].as_array().is_some_and(|l| l.len() <= 20000),
            "无效时间线"
        );
    }
    let lanes = v["lanes"].as_array().unwrap();
    ensure!(
        !lanes.is_empty()
            && lanes.len() <= 256
            && lanes.iter().all(|n| n.as_u64().is_some_and(|t| t < 3)),
        "轨道类型无效"
    );
    for t in v["marks"].as_array().unwrap() {
        ensure!(
            t.as_f64().is_some_and(|x| (0.0..=86400.).contains(&x)),
            "标记超出范围"
        );
    }
    if !v["heights"].is_null() {
        let heights = v["heights"].as_object().context("轨道高度无效")?;
        ensure!(
            heights
                .iter()
                .all(|(k, n)| k.parse::<usize>().is_ok_and(|i| i < lanes.len())
                    && n.as_u64().is_some_and(|h| (22..=185).contains(&h))),
            "轨道高度超出范围"
        );
    }
    let mut ids = std::collections::HashSet::new();
    for c in v["clips"].as_array().unwrap() {
        ensure!(ids.insert(s(c, "id")), "片段 ID 重复");
        ensure!(
            c.get("rate")
                .is_none_or(|n| n.as_f64().is_some_and(|x| (0.5..=2.).contains(&x)))
                && c.get("offset")
                    .is_none_or(|n| n.as_f64().is_some_and(|x| (0.0..=86400.).contains(&x))),
            "片段倍速或偏移无效"
        );
        let start = c["start"].as_f64();
        let len = c["len"].as_f64();
        ensure!(
            valid(s(c, "id"))
                && c["lane"].as_u64().is_some_and(|n| n < lanes.len() as u64)
                && start.is_some_and(|s0| (0.0..86400.).contains(&s0))
                && len.is_some_and(|l0| l0 >= 0.01 && l0 <= 86400. - start.unwrap_or(0.0))
                && c["text"].is_string(),
            "片段无效"
        );
        if !c["job"].is_null() {
            ensure!(valid(s(c, "job")), "源任务无效")
        }
    }
    let record = json!({"id":"timeline","timeline":v,"updated":now()});
    a.save("desktop", &record)?;
    Ok(json!({"updated":record["updated"]}))
}

pub fn metadata(a: &App, req: &Value) -> Result<Value> {
    let id = s(req, "id");
    a.model(id)?;
    let mut meta = json!({"id":id});
    for key in ["alias", "tags", "notes", "format", "engine", "quant"] {
        let field = s(req, key).trim();
        ensure!(field.len() <= 4096, "字段过长");
        meta[key] = json!(field);
    }
    meta["types"] = req["types"].clone();
    a.save("metadata", &meta)?;
    Ok(meta)
}
