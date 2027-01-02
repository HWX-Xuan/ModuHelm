//! Native management only. No plugin callbacks are needed to recover the desk.
use super::*;

fn shell(a: &App) -> Result<Value> {
    let selected = a.get("settings", "desk-shell")?["subject"].clone();
    let p = a.get("plugins", s(&selected, "id"))?;
    let active =
        services::matches(&p, &selected) && plugins::available(a, &p) && access::trusted(&p);
    let selected_identity = if selected.is_object() {
        if p.is_object() {
            publisher::plugin_identity(&p)
        } else {
            publisher::native_identity(false)
        }
    } else {
        publisher::builtin_identity()
    };
    let (effective_id, effective_identity) = if active {
        (s(&selected, "id").to_owned(), selected_identity.clone())
    } else {
        (
            "official-workbench".to_owned(),
            publisher::builtin_identity(),
        )
    };
    Ok(json!({
        "selected": selected,
        "selectedIdentity": selected_identity,
        "active": active,
        "safeMode": a.plugins.safe,
        "effective": {
            "id": effective_id,
            "official": !active,
            "identity": effective_identity
        },
        "identity": effective_identity
    }))
}

fn state(a: &App) -> Result<Value> {
    let mut out = shell(a)?;
    let mut tasks = vec![];
    for (kind, rows) in [
        ("run", a.list_harness_runs_page(None, 200, None)?),
        ("job", a.active_jobs()?),
    ] {
        for row in rows {
            if kind == "job" || harness::active_state(s(&row, "state")) {
                tasks.push(json!({"kind":kind,"id":row["id"],"state":row["state"]}));
            }
        }
    }
    let capabilities=capabilities::registered(a)?.into_iter().filter(|v|v["enabled"]==true)
        .map(|v|json!({"id":v["id"],"provider":v["declaration"]["provider"],"generation":v["generation"],"revision":v["revision"],"active":v["authorized"]==true && v["runnable"]==true,"identity":v["identity"]})).collect::<Vec<_>>();
    out["bindings"] = json!({"nativeWarning":capabilities::NATIVE_WARNING,"capabilities":capabilities,"harness":harness::native_overview(a)?,
        "context":context_engine::overview(a)?,"scheduler":scheduler::overview(a)?,"shell":{"selected":out["selected"],"selectedIdentity":out["selectedIdentity"],"active":out["active"],"effective":out["effective"],"identity":out["identity"]}});
    out["tasks"] = json!(tasks);
    out["plugins"] = json!(a
        .list("plugins")?
        .iter()
        .filter(|p| access::trusted(p)
            || p["grants"].as_array().is_some_and(|g| !g.is_empty())
            || p["workspaceGrants"]
                .as_object()
                .is_some_and(|m| !m.is_empty()))
        .map(|p| {
            let mut row = services::identity(p);
            row["identity"] = publisher::plugin_identity(p);
            row
        })
        .collect::<Vec<_>>());
    Ok(out)
}

// Include sibling branches but never package the host database, secrets or grants.
fn export(a: &App) -> Result<Value> {
    let mut sessions = vec![];
    {
        let db = a.db.lock().unwrap();
        let mut q = db.prepare("SELECT id FROM conversation_sessions ORDER BY rowid")?;
        for row in q.query_map([], |r| r.get::<_, String>(0))? {
            let id = row?;
            let meta = conversations::session(&db, &id)?;
            let mut nodes = conversations::nodes(&db, &id)?;
            for n in &mut nodes {
                if let Some(m) = n.as_object_mut() {
                    m.remove("searchWorkspace");
                }
            }
            sessions.push(json!({"id":id,"title":meta["title"],"tip":meta["tip"],"selected":meta["selected"],"nodes":nodes}));
        }
    }
    let dir = a.root.join(format!("recovery-{}", uid()));
    struct Export<'a>(&'a Path);
    impl Drop for Export<'_> {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.0);
        }
    }
    fs::create_dir(&dir)?;
    let cleanup = Export(&dir);
    security::private_dir(&dir)?;
    let mut files = vec![];
    for row in a.list("artifacts")? {
        let (src, m) = artifacts::locate(a, &row["meta"])?;
        let dst = dir.join(s(&m, "artifactId"));
        let n = fs::copy(src, &dst)?;
        ensure!(
            m["bytes"] == n
                && m["sha256"] == capabilities::digest(dst.to_str().context("无效路径")?)?,
            "产物校验失败"
        );
        files.push(m);
    }
    let report = json!({"path":dir,"sessions":sessions.len(),"artifacts":files.len()});
    fs::write(
        dir.join("manifest.json"),
        serde_json::to_vec(&json!({"major":1,"sessions":sessions,"artifacts":files}))?,
    )?;
    std::mem::forget(cleanup);
    Ok(report)
}

pub async fn action(a: &App, r: &Value) -> Result<Value> {
    let id = s(r, "id");
    match s(r, "action") {
        "state" => {
            let app = a.clone();
            tokio::task::spawn_blocking(move || state(&app)).await?
        }
        "shell" => shell(a),
        "activate_shell" => {
            let mut map = a.plugins.instances.lock().unwrap();
            let v = shell(a)?;
            ensure!(
                v["active"] == true && v["selected"] == r["selected"],
                "外壳授权已变化"
            );
            let p = a.get("plugins", s(&v["selected"], "id"))?;
            viewer::surfaces::activate(
                a,
                &p,
                &json!({"action":"activate","instanceId":"daily-shell"}),
                &mut map,
            )
        }
        "bind_shell" => {
            let _registry = a.plugins.instances.lock().unwrap();
            let p = a.get("plugins", id)?;
            ensure!(
                r["confirm"] == true
                    && p["digest"] == r["digest"]
                    && plugins::available(a, &p)
                    && access::trusted(&p)
                    && p["manifest"]["contributions"]["web"].is_string(),
                "必须确认已信任且启用的网页插件"
            );
            a.save(
                "settings",
                &json!({"id":"desk-shell","subject":services::identity(&p)}),
            )?;
            shell(a)
        }
        "stop" if r["kind"] == "run" => {
            harness::handle(a, &["runs", id, "cancel"], true, &json!({}), None)
                .await
                .map(|_| json!({"requested":true}))
        }
        "stop" => {
            ensure!(
                r["kind"] == "job" && a.active_jobs()?.iter().any(|j| j["id"] == id),
                "任务已结束或不存在"
            );
            harness::cancel_job(a, id).await?;
            Ok(json!({"requested":true}))
        }
        "revoke" => {
            let mut map = a.plugins.instances.lock().unwrap();
            let mut p = a.get("plugins", id)?;
            ensure!(services::matches(&p, r), "插件已变化，请刷新");
            p["trust"] = Value::Null;
            p["grants"] = json!([]);
            p["workspaceGrants"] = json!({});
            plugins::save(a, &p, "revoke", &mut map)?;
            Ok(json!({"revoked":true}))
        }
        "export" => {
            let a = a.clone();
            tokio::task::spawn_blocking(move || export(&a)).await?
        }
        "restore" => {
            let mut map = a.plugins.instances.lock().unwrap();
            let snap = a.get("settings", "desk-shell")?["subject"].clone();
            ensure!(snap.is_object() && snap == r["selected"], "外壳选择已变化");
            let mut p = a.get("plugins", s(&snap, "id"))?;
            if p.is_object() && p["digest"] == snap["digest"] {
                p["enabled"] = json!(false);
                plugins::save(a, &p, "disable", &mut map)?;
            }
            a.remove("settings", "desk-shell")?;
            Ok(json!({"official":true}))
        }
        _ => bail!("未知恢复操作"),
    }
}
