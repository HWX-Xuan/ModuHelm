use super::*;
pub(super) async fn request_approval(
    a: &App,
    run_id: &str,
    step_id: &str,
    call_id: &str,
    name: &str,
    args: &Value,
    scope: &str,
) -> Result<&'static str> {
    let run = a.get("harness_runs", run_id)?;
    let session = s(&run, "session").to_string();
    // A previous "allow for this session in this scope" is an upper-bound grant made
    // by the user; it never grants a different tool or a different scope.
    let cfg = a.get("harness_sessions", &session)?;
    if !scope.starts_with("path:")
        && name != "run_terminal"
        && !name.starts_with("plugin_")
        && cfg["grants"]
            .as_array()
            .is_some_and(|g| g.iter().any(|x| x.as_str() == Some(scope)))
    {
        return Ok("ALLOWED");
    }
    let ap_id = uid();
    let mut approval = json!({
        "id": ap_id, "run": run_id, "session": session, "step": step_id,
        "toolCallId": call_id, "tool": name, "args": args, "scope": scope,
        "state": "pending", "created": now()
    });
    if let Some(path) = scope.strip_prefix("path:") {
        let p = Path::new(path);
        let root = p
            .ancestors()
            .find(|d| d.is_dir())
            .context("没有有效父目录")?;
        approval["path"] = json!(p);
        approval["grantRoot"] = json!(root);
        approval["directoryIdentity"] = json!(security::pin_directory(root)?.1);
    } else if name == "run_terminal" {
        approval["partialEffectsPossible"] = json!(true);
        approval["warning"] = json!("命令可能已部分执行。允许本次将以完全权限重新运行整条命令。");
        let path = terminal_cwd(&run, args)?;
        let (_, identity) = crate::security::pin_directory(&path)?;
        approval["approvedCwd"] = json!(path);
        approval["directoryIdentity"] = json!(identity);
        approval["permissionSnapshot"] = run["permission"].clone();
    }
    {
        let _guard = run_lock().lock().await;
        let mut current = a.get("harness_runs", run_id)?;
        if current["cancelRequested"] == true || current["state"] != "running" {
            return Ok("CANCELLED");
        }
        let r = &mut current;
        r["state"] = json!("waiting_approval");
        r["pendingApproval"] = json!(ap_id);
        update_step(r, step_id, |step| {
            step["status"] = json!("waiting_approval");
            step["approvalId"] = json!(ap_id);
            step["approvalScope"] = json!(scope);
        });
        push_event(
            r,
            "approval_requested",
            json!({
                "approvalId": ap_id, "step": step_id, "tool": name, "scope": scope
            }),
        );
        r["updated"] = json!(now());
        a.save_records(&[("harness_approvals", &approval), ("harness_runs", r)])?;
    }
    loop {
        tokio::time::sleep(Duration::from_millis(140)).await;
        let _guard = run_lock().lock().await;
        let mut current = a.get("harness_runs", run_id)?;
        let mut ap = a.get("harness_approvals", &ap_id)?;
        if current["cancelRequested"] == true
            || current["state"] != "waiting_approval"
            || current["pendingApproval"] != ap_id
        {
            if ap["state"] == "pending" {
                ap["state"] = json!("cancelled");
                ap["decided"] = json!(now());
                a.save("harness_approvals", &ap)?;
            }
            return Ok("CANCELLED");
        }
        let allowed = match s(&ap, "state") {
            "pending" => continue,
            "allowed" => true,
            "denied" => false,
            _ => return Ok("CANCELLED"),
        };
        current["state"] = json!("running");
        current["updated"] = json!(now());
        current["pendingApproval"] = Value::Null;
        if allowed {
            update_step(&mut current, step_id, |step| {
                step["status"] = json!("running")
            });
        }
        push_event(
            &mut current,
            "approval_resolved",
            json!({"approvalId":ap_id,"tool":name,"decision":ap["decision"]}),
        );
        a.save("harness_runs", &current)?;
        return Ok(if allowed { "ALLOWED" } else { "DENIED" });
    }
}

pub(super) async fn decide_approval(a: &App, id: &str, req: &Value) -> Result<Value> {
    let decision = req["decision"].as_str().unwrap_or("");
    ensure!(
        matches!(decision, "allow_once" | "allow_session" | "deny"),
        "无效的审批决定"
    );
    let _guard = run_lock().lock().await;
    let ap = a.get("harness_approvals", id)?;
    ensure!(ap.is_object(), "审批不存在");
    ensure!(s(&ap, "state") == "pending", "审批已处理或已取消");
    let run_id = s(&ap, "run").to_string();
    let session = s(&ap, "session").to_string();
    let scope = s(&ap, "scope").to_string();
    ensure!(
        decision != "allow_session"
            || ap["grantRoot"].is_string()
            || (ap["tool"] != "session_search"
                && ap["tool"] != "run_terminal"
                && !s(&ap, "tool").starts_with("plugin_")),
        "终端升级和插件工具仅允许本次批准"
    );
    let mut run = a.get("harness_runs", &run_id)?;
    ensure!(
        s(&run, "state") == "waiting_approval" && s(&run, "pendingApproval") == id,
        "运行当前不等待此审批"
    );
    let mut updated = ap.clone();
    updated["state"] = json!(if decision == "deny" {
        "denied"
    } else {
        "allowed"
    });
    updated["decision"] = json!(decision);
    updated["decided"] = json!(now());
    if decision == "allow_session" {
        let mut cfg = a.get("harness_sessions", &session).ok().filter(|v| v.is_object())
            .unwrap_or_else(|| json!({"id": session, "mode":"agent", "permission":run["permission"], "grants":[]}));
        if let Some(root) = ap["grantRoot"].as_str() {
            ensure!(
                security::pin_directory(Path::new(root))?.1 == ap["directoryIdentity"],
                "授权目录已变化"
            );
            // Keep read-only session path grants separate from writable sandbox roots so
            // approving `read_file("C:/Windows/win.ini")` for the session never tries to
            // modify system directory DACLs when launching `run_terminal`.
            let field = if is_read_only_path_tool(s(&ap, "tool")) {
                "sessionReadRoots"
            } else {
                "sessionGrantedRoots"
            };
            for v in [&mut cfg, &mut run["workspaceScope"]] {
                let mut roots = string_list(v.get(field));
                if !roots.iter().any(|d| d == root) {
                    roots.push(root.into())
                }
                v[field] = json!(roots)
            }
            a.save_records(&[
                ("harness_approvals", &updated),
                ("harness_sessions", &cfg),
                ("harness_runs", &run),
            ])?;
            return Ok(json!({"ok":true,"approval":updated}));
        }
        let mut grants = cfg["grants"].as_array().cloned().unwrap_or_default();
        if !grants.iter().any(|x| x.as_str() == Some(&scope)) {
            grants.push(json!(scope));
        }
        cfg["grants"] = json!(grants);
        cfg["updated"] = json!(now());
        a.save_records(&[("harness_approvals", &updated), ("harness_sessions", &cfg)])?;
    } else {
        a.save("harness_approvals", &updated)?;
    }
    // The worker is currently waiting on its 140 ms poll; persist the approval and
    // let it transition the run (no direct focus stealing or UI-thread blocking).
    Ok(json!({"ok":true,"approval":updated}))
}
