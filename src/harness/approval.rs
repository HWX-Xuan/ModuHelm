use super::*;
pub(super) enum ApprovalOutcome {
    Allowed,
    Cancelled,
    Denied(Option<String>),
}

pub(super) async fn request_approval(
    a: &App,
    run_id: &str,
    step_id: &str,
    call_id: &str,
    name: &str,
    args: &Value,
    scope: &str,
) -> Result<ApprovalOutcome> {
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
        return Ok(ApprovalOutcome::Allowed);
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
        approval["pinRoot"] = json!(root);
        if matches!(
            name,
            "read_file" | "read_image" | "write_file" | "edit_file" | "preview_write"
        ) && !p.is_dir()
        {
            approval["grantFile"] = json!(p);
        } else if matches!(name, "list_dir" | "search_files")
            && p.is_dir()
            && security::check_grant_root(p, &a.root).is_ok()
        {
            approval["grantRoot"] = json!(p);
        }
        approval["grantReadOnly"] = json!(is_read_only_path_tool(name));
        approval["directoryIdentity"] = json!(security::pin_directory(root)?.1);
    } else if name == "run_terminal" {
        let path = terminal_cwd(&run, args)?;
        approval["warning"] =
            json!("升级申请由模型发起，未经沙箱证实，且完全权限下读取、写入与网络均无隔离");
        if let Some(last) = run["steps"]
            .as_array()
            .into_iter()
            .flatten()
            .rev()
            .find(|step| {
                step["name"] == "run_terminal"
                    && step["args"]["command"] == args["command"]
                    && step["output"]["sandboxEnforced"] == true
                    && step["output"]["cwd"] == json!(path)
            })
        {
            approval["priorExitCode"] = last["output"]["exitCode"].clone();
        }
        let (_, identity) = crate::security::pin_directory(&path)?;
        approval["approvedCwd"] = json!(path);
        approval["directoryIdentity"] = json!(identity);
        approval["permissionSnapshot"] = run["permission"].clone();
    }
    {
        let _guard = run_lock().lock().await;
        let mut current = a.get("harness_runs", run_id)?;
        if current["cancelRequested"] == true || current["state"] != "running" {
            return Ok(ApprovalOutcome::Cancelled);
        }
        let r = &mut current;
        r["state"] = json!("waiting_approval");
        r["pendingApproval"] = json!(ap_id);
        update_step(r, step_id, |step| {
            step["status"] = json!("waiting_approval");
            step["approvalId"] = json!(ap_id);
            step["approvalScope"] = json!(scope);
            step["priorExitCode"] = approval["priorExitCode"].clone();
            step["grantRoot"] = approval["grantRoot"].clone();
            step["grantFile"] = approval["grantFile"].clone();
            step["grantReadOnly"] = approval["grantReadOnly"].clone();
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
            return Ok(ApprovalOutcome::Cancelled);
        }
        let allowed = match s(&ap, "state") {
            "pending" => continue,
            "allowed" => true,
            "denied" => false,
            _ => return Ok(ApprovalOutcome::Cancelled),
        };
        let deny_note = if !allowed {
            ap["note"]
                .as_str()
                .map(str::trim)
                .filter(|x| !x.is_empty())
                .map(str::to_string)
        } else {
            None
        };
        current["state"] = json!("running");
        current["updated"] = json!(now());
        current["pendingApproval"] = Value::Null;
        if allowed {
            update_step(&mut current, step_id, |step| {
                step["status"] = json!("running")
            });
        }
        let mut ev = json!({"approvalId":ap_id,"tool":name,"decision":ap["decision"]});
        if let Some(ref n) = deny_note {
            ev["note"] = json!(n);
        }
        push_event(&mut current, "approval_resolved", ev);
        a.save("harness_runs", &current)?;
        return Ok(if allowed {
            ApprovalOutcome::Allowed
        } else {
            ApprovalOutcome::Denied(deny_note)
        });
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
    if let Some(expected) = req.get("run") {
        ensure!(expected == &ap["run"], "审批与运行不匹配")
    }
    let session = s(&ap, "session").to_string();
    let scope = s(&ap, "scope").to_string();
    ensure!(
        decision != "allow_session" || ap["tool"] != "session_search",
        "跨工作区检索仅支持单次审批，请允许本次或拒绝"
    );
    ensure!(
        decision != "allow_session"
            || ap["grantFile"].is_string()
            || ap["grantRoot"].is_string()
            || (!scope.starts_with("path:")
                && ap["tool"] != "session_search"
                && ap["tool"] != "run_terminal"
                && !s(&ap, "tool").starts_with("plugin_")),
        "该路径、终端或插件操作仅支持单次批准"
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
    if decision == "deny" {
        let note = req["note"]
            .as_str()
            .or_else(|| req["instruction"].as_str())
            .map(str::trim)
            .filter(|x| !x.is_empty())
            .map(|x| x.chars().take(2000).collect::<String>());
        if let Some(n) = note {
            updated["note"] = json!(n);
        }
    }
    if decision == "allow_session" {
        let mut cfg = a.get("harness_sessions", &session).ok().filter(|v| v.is_object())
            .unwrap_or_else(|| json!({"id": session, "mode":"agent", "permission":run["permission"], "grants":[]}));
        if scope.starts_with("path:") {
            let root = s(&ap, "path");
            let p = Path::new(root);
            ensure!(
                security::pin_directory(Path::new(s(&ap, "pinRoot")))?.1 == ap["directoryIdentity"]
                    && resolve_candidate(p)? == p,
                "授权目标已变化"
            );
            check_tool_path(&run, p, is_read_only_path_tool(s(&ap, "tool")))?;
            let field = if ap["grantFile"].is_string() {
                ensure!(!p.is_dir(), "授权目标已变为目录");
                if ap["grantReadOnly"] == true {
                    "sessionReadFiles"
                } else {
                    "sessionWriteFiles"
                }
            } else {
                security::check_grant_root(p, &a.root)?;
                ensure!(
                    p.is_dir() && ap["grantReadOnly"] == true,
                    "仅可授权读取目录"
                );
                "sessionDirectoryReads"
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
